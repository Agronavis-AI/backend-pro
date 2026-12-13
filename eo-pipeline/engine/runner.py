"""Batch credit runner across all 3 water regimes and factor sensitivity tables (B3)."""

from __future__ import annotations

import csv
import hashlib
import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any

from eo_pipeline import COPERNICUS_ATTRIBUTION

from .bm_ag04_002 import WATER_REGIMES, calculate_field_season_credits, credit_to_dict
from .factors import FactorsConfig, load_factors

CREDIT_COLUMNS = [
    "methodology",
    "field_id",
    "season",
    "district",
    "water_regime",
    "area_ha",
    "cultivation_days",
    "ef_c",
    "sf_w",
    "sf_p",
    "sf_o",
    "baseline_tco2e",
    "project_tco2e",
    "gross_reduction_tco2e",
    "net_credits_tco2e",
    "record_hash",
    "attribution",
]

SUMMARY_COLUMNS = [
    "water_regime",
    "field_seasons",
    "total_area_ha",
    "total_baseline_tco2e",
    "total_project_tco2e",
    "total_gross_reduction_tco2e",
    "total_net_credits_tco2e",
    "attribution",
]

SENSITIVITY_COLUMNS = [
    "parameter",
    "parameter_value",
    "water_regime",
    "field_seasons",
    "total_baseline_tco2e",
    "total_project_tco2e",
    "total_net_credits_tco2e",
    "delta_vs_base_net_credits_pct",
    "attribution",
]


def _cultivation_days_from_row(row: dict[str, Any], factors: FactorsConfig) -> int:
    t_str = str(row.get("transplanting_date") or "").strip()
    h_str = str(row.get("harvest_date") or "").strip()
    if t_str and h_str:
        t_dt = datetime.strptime(t_str, "%Y-%m-%d").date()
        h_dt = datetime.strptime(h_str, "%Y-%m-%d").date()
        diff = (h_dt - t_dt).days
        if diff > 0:
            return max(factors.min_cultivation_days, min(factors.max_cultivation_days, diff))
    return factors.default_cultivation_days


def _area_ha_from_row(row: dict[str, Any], factors: FactorsConfig) -> float:
    ha_raw = row.get("area_hectares")
    if ha_raw not in (None, ""):
        ha = float(ha_raw)
        if ha > 0:
            return ha
    acres = float(row.get("area_acres") or 0.0)
    return acres * factors.acres_to_ha


def _load_w2_overrides(path: str | Path | None) -> dict[tuple[str, str], dict[str, Any]]:
    if not path:
        return {}
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    items = raw if isinstance(raw, list) else raw.get("records", [])
    by_key: dict[tuple[str, str], dict[str, Any]] = {}
    for item in items:
        fid = str(item.get("field_id") or "")
        season = str(item.get("season") or "")
        if fid and season:
            by_key[(fid, season)] = item
    return by_key


def _write_csv(path: Path, columns: list[str], rows: list[dict[str, Any]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        for r in rows:
            writer.writerow({c: r.get(c, "") for c in columns})


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def run_credit_suite(
    seasons_csv: str | Path,
    factors_path: str | Path,
    out_dir: str | Path,
    salt: str | None = None,
    field_records_path: str | Path | None = None,
) -> dict[str, Any]:
    """Regenerate every B3 credit table & factor sensitivity check in one command."""
    resolved_salt = salt if salt is not None else os.environ.get("CARBON_HASH_SALT", "")
    if not resolved_salt.strip():
        raise RuntimeError(
            "Missing CARBON_HASH_SALT. Set CARBON_HASH_SALT in the environment or pass --salt."
        )

    factors = load_factors(factors_path)
    w2_map = _load_w2_overrides(field_records_path)

    with Path(seasons_csv).open("r", encoding="utf-8", newline="") as fh:
        season_rows = [r for r in csv.DictReader(fh) if r.get("field_id") and r.get("season")]

    season_rows.sort(key=lambda r: (r["field_id"], r["season"]))
    out_root = Path(out_dir)
    out_root.mkdir(parents=True, exist_ok=True)

    # 1. Per-field-season credits across all three water regimes
    credit_rows: list[dict[str, Any]] = []
    for row in season_rows:
        fid = str(row["field_id"])
        season = str(row["season"])
        district = str(row.get("district") or "")
        area_ha = _area_ha_from_row(row, factors)
        if area_ha <= 0:
            continue

        w2 = w2_map.get((fid, season), {})
        days = _cultivation_days_from_row(
            {
                "transplanting_date": w2.get("transplanting_date") or row.get("transplanting_date"),
                "harvest_date": w2.get("harvest_date") or row.get("harvest_date"),
            },
            factors,
        )
        org_type = str(w2.get("organic_amendment_type") or "none")
        org_rate = float(w2.get("organic_amendment_t_per_ha") or 0.0)

        for regime in WATER_REGIMES:
            calc = calculate_field_season_credits(
                field_id=fid,
                season=season,
                area_ha=area_ha,
                water_regime=regime,
                factors=factors,
                salt=resolved_salt,
                district=district,
                cultivation_days=days,
                organic_amendment_type=org_type,
                organic_amendment_t_per_ha=org_rate,
            )
            credit_rows.append(credit_to_dict(calc))

    # 2. Aggregate summary by water regime
    summary_rows: list[dict[str, Any]] = []
    base_net_by_regime: dict[str, float] = {}
    for regime in WATER_REGIMES:
        subset = [r for r in credit_rows if r["water_regime"] == regime]
        total_net = round(sum(float(r["net_credits_tco2e"]) for r in subset), 6)
        base_net_by_regime[regime] = total_net
        summary_rows.append(
            {
                "water_regime": regime,
                "field_seasons": len(subset),
                "total_area_ha": round(sum(float(r["area_ha"]) for r in subset), 6),
                "total_baseline_tco2e": round(sum(float(r["baseline_tco2e"]) for r in subset), 6),
                "total_project_tco2e": round(sum(float(r["project_tco2e"]) for r in subset), 6),
                "total_gross_reduction_tco2e": round(
                    sum(float(r["gross_reduction_tco2e"]) for r in subset), 6
                ),
                "total_net_credits_tco2e": total_net,
                "attribution": COPERNICUS_ATTRIBUTION,
            }
        )

    # 3. Factor sensitivity sweeps (one-at-a-time over aeration regimes + continuous)
    sensitivity_rows: list[dict[str, Any]] = []

    def _run_sweep(
        param: str,
        param_val: Any,
        regime: str,
        ef_c_override: float | None = None,
        sf_w_override: float | None = None,
        gwp_override: float | None = None,
        days_delta: int = 0,
    ) -> None:
        calcs = []
        for row in season_rows:
            fid = str(row["field_id"])
            season = str(row["season"])
            area_ha = _area_ha_from_row(row, factors)
            if area_ha <= 0:
                continue
            w2 = w2_map.get((fid, season), {})
            base_days = _cultivation_days_from_row(
                {
                    "transplanting_date": w2.get("transplanting_date")
                    or row.get("transplanting_date"),
                    "harvest_date": w2.get("harvest_date") or row.get("harvest_date"),
                },
                factors,
            )
            org_type = str(w2.get("organic_amendment_type") or "none")
            org_rate = float(w2.get("organic_amendment_t_per_ha") or 0.0)
            calcs.append(
                calculate_field_season_credits(
                    field_id=fid,
                    season=season,
                    area_ha=area_ha,
                    water_regime=regime,
                    factors=factors,
                    salt=resolved_salt,
                    district=str(row.get("district") or ""),
                    cultivation_days=base_days + days_delta,
                    organic_amendment_type=org_type,
                    organic_amendment_t_per_ha=org_rate,
                    ef_c_override=ef_c_override,
                    sf_w_override=sf_w_override,
                    gwp_override=gwp_override,
                )
            )
        tot_base = round(sum(c.baseline_tco2e for c in calcs), 6)
        tot_proj = round(sum(c.project_tco2e for c in calcs), 6)
        tot_net = round(sum(c.net_credits_tco2e for c in calcs), 6)
        ref_net = base_net_by_regime[regime]
        delta_pct = round(((tot_net - ref_net) / ref_net) * 100.0, 3) if ref_net > 0 else 0.0
        sensitivity_rows.append(
            {
                "parameter": param,
                "parameter_value": param_val,
                "water_regime": regime,
                "field_seasons": len(calcs),
                "total_baseline_tco2e": tot_base,
                "total_project_tco2e": tot_proj,
                "total_net_credits_tco2e": tot_net,
                "delta_vs_base_net_credits_pct": delta_pct,
                "attribution": COPERNICUS_ATTRIBUTION,
            }
        )

    for regime in ("single_aeration", "multiple_aeration"):
        for mult in factors.ef_c_multipliers:
            _run_sweep("ef_c", round(factors.ef_c * mult, 4), regime, ef_c_override=factors.ef_c * mult)
        for delta in factors.sf_w_deltas:
            _run_sweep(
                "sf_w",
                round(factors.water_regimes[regime] + delta, 4),
                regime,
                sf_w_override=factors.water_regimes[regime] + delta,
            )
        for gwp in factors.gwp_values:
            _run_sweep("gwp_ch4", gwp, regime, gwp_override=gwp)
        for d_delta in factors.cultivation_days_deltas:
            _run_sweep("cultivation_days_delta", d_delta, regime, days_delta=d_delta)

    credits_path = out_root / "credits_by_regime.csv"
    summary_path = out_root / "credits_summary_by_regime.csv"
    sensitivity_path = out_root / "factor_sensitivity.csv"

    _write_csv(credits_path, CREDIT_COLUMNS, credit_rows)
    _write_csv(summary_path, SUMMARY_COLUMNS, summary_rows)
    _write_csv(sensitivity_path, SENSITIVITY_COLUMNS, sensitivity_rows)

    files = {
        credits_path.name: _sha256(credits_path),
        summary_path.name: _sha256(summary_path),
        sensitivity_path.name: _sha256(sensitivity_path),
    }
    manifest = {
        "methodology": f"{factors.methodology_code}@{factors.methodology_version}",
        "attribution": COPERNICUS_ATTRIBUTION,
        "credit_rows": len(credit_rows),
        "summary_rows": len(summary_rows),
        "sensitivity_rows": len(sensitivity_rows),
        "files": files,
    }
    (out_root / "RUN_MANIFEST.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return manifest
