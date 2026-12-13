"""Core BEE BM AG04.002 rice methane & carbon credit calculations with salted hashing."""

from __future__ import annotations

import hashlib
import hmac
import json
from dataclasses import asdict, dataclass
from typing import Any

from eo_pipeline import COPERNICUS_ATTRIBUTION

from .factors import FactorsConfig

WATER_REGIMES: tuple[str, ...] = ("continuous", "single_aeration", "multiple_aeration")


@dataclass(frozen=True)
class CreditCalculation:
    methodology: str
    field_id: str
    season: str
    district: str
    water_regime: str
    area_ha: float
    cultivation_days: int
    ef_c: float
    sf_w: float
    sf_p: float
    sf_o: float
    baseline_tco2e: float
    project_tco2e: float
    gross_reduction_tco2e: float
    net_credits_tco2e: float
    record_hash: str
    attribution: str = COPERNICUS_ATTRIBUTION


def compute_salted_record_hash(payload: dict[str, Any], salt: str) -> str:
    """Compute a deterministic HMAC-SHA256 salted hash for an emission/credit record."""
    if not salt or not salt.strip():
        raise ValueError("CARBON_HASH_SALT must be a non-empty secret string")
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hmac.new(salt.encode("utf-8"), canonical, hashlib.sha256).hexdigest()


def _emissions_tco2e(
    ef_c: float,
    sf_w: float,
    sf_p: float,
    sf_o: float,
    area_ha: float,
    cultivation_days: int,
    gwp_ch4: float,
    kg_to_tonnes: float,
) -> float:
    ef_daily = ef_c * sf_w * sf_p * sf_o
    ch4_kg = ef_daily * area_ha * cultivation_days
    return ch4_kg * kg_to_tonnes * gwp_ch4


def calculate_field_season_credits(
    field_id: str,
    season: str,
    area_ha: float,
    water_regime: str,
    factors: FactorsConfig,
    salt: str,
    district: str = "",
    cultivation_days: int | None = None,
    preseason_status: str | None = None,
    organic_amendment_type: str = "none",
    organic_amendment_t_per_ha: float = 0.0,
    ef_c_override: float | None = None,
    sf_w_override: float | None = None,
    gwp_override: float | None = None,
) -> CreditCalculation:
    """Compute BM AG04.002 baseline, project, and net carbon credits for one field-season."""
    if area_ha <= 0:
        raise ValueError(f"area_ha must be positive for field {field_id}, got {area_ha}")
    if water_regime not in factors.water_regimes:
        raise ValueError(f"Unknown water_regime '{water_regime}'")

    days = cultivation_days if cultivation_days is not None else factors.default_cultivation_days
    days = max(factors.min_cultivation_days, min(factors.max_cultivation_days, int(days)))

    preseason_key = preseason_status or factors.default_preseason
    if preseason_key not in factors.preseason_factors:
        raise ValueError(f"Unknown preseason_status '{preseason_key}'")
    sf_p = factors.preseason_factors[preseason_key]

    if organic_amendment_type not in factors.organic_cfoa:
        raise ValueError(f"Unknown organic_amendment_type '{organic_amendment_type}'")
    if organic_amendment_t_per_ha < 0:
        raise ValueError("organic_amendment_t_per_ha cannot be negative")
    cfoa = factors.organic_cfoa[organic_amendment_type]
    sf_o = (1.0 + organic_amendment_t_per_ha * cfoa) ** factors.organic_exponent

    ef_c = ef_c_override if ef_c_override is not None else factors.ef_c
    sf_w_baseline = factors.water_regimes["continuous"]
    sf_w_project = sf_w_override if sf_w_override is not None else factors.water_regimes[water_regime]
    sf_w_project = max(0.0, sf_w_project)
    gwp = gwp_override if gwp_override is not None else factors.gwp_ch4

    baseline_tco2e = _emissions_tco2e(
        ef_c, sf_w_baseline, sf_p, sf_o, area_ha, days, gwp, factors.kg_to_tonnes
    )
    project_tco2e = _emissions_tco2e(
        ef_c, sf_w_project, sf_p, sf_o, area_ha, days, gwp, factors.kg_to_tonnes
    )
    gross_reduction = max(0.0, baseline_tco2e - project_tco2e)

    total_deduction = min(
        1.0,
        max(
            0.0,
            factors.uncertainty_discount_fraction
            + factors.leakage_fraction
            + factors.monitoring_buffer_fraction,
        ),
    )
    net_credits = gross_reduction * (1.0 - total_deduction)

    methodology_label = f"{factors.methodology_code}@{factors.methodology_version}"
    hash_payload = {
        "methodology": methodology_label,
        "field_id": field_id,
        "season": season,
        "district": district,
        "water_regime": water_regime,
        "area_ha": round(area_ha, 6),
        "cultivation_days": days,
        "ef_c": round(ef_c, 6),
        "sf_w": round(sf_w_project, 6),
        "sf_p": round(sf_p, 6),
        "sf_o": round(sf_o, 6),
        "baseline_tco2e": round(baseline_tco2e, 6),
        "project_tco2e": round(project_tco2e, 6),
        "gross_reduction_tco2e": round(gross_reduction, 6),
        "net_credits_tco2e": round(net_credits, 6),
    }
    record_hash = compute_salted_record_hash(hash_payload, salt)

    return CreditCalculation(
        methodology=methodology_label,
        field_id=field_id,
        season=season,
        district=district,
        water_regime=water_regime,
        area_ha=round(area_ha, 6),
        cultivation_days=days,
        ef_c=round(ef_c, 6),
        sf_w=round(sf_w_project, 6),
        sf_p=round(sf_p, 6),
        sf_o=round(sf_o, 6),
        baseline_tco2e=round(baseline_tco2e, 6),
        project_tco2e=round(project_tco2e, 6),
        gross_reduction_tco2e=round(gross_reduction, 6),
        net_credits_tco2e=round(net_credits, 6),
        record_hash=record_hash,
    )


def credit_to_dict(calc: CreditCalculation) -> dict[str, Any]:
    """Convert a CreditCalculation into a JSON/CSV serializable dict."""
    return asdict(calc)
