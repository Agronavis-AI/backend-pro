"""Load BEE BM AG04.002 emission factors and sensitivity settings from factors.toml."""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class FactorsConfig:
    methodology_code: str
    methodology_version: str
    gwp_ch4: float
    acres_to_ha: float
    kg_to_tonnes: float
    default_cultivation_days: int
    min_cultivation_days: int
    max_cultivation_days: int
    ef_c: float
    default_preseason: str
    preseason_factors: dict[str, float]
    water_regimes: dict[str, float]
    organic_exponent: float
    organic_cfoa: dict[str, float]
    uncertainty_discount_fraction: float
    leakage_fraction: float
    monitoring_buffer_fraction: float
    ef_c_multipliers: list[float]
    sf_w_deltas: list[float]
    gwp_values: list[float]
    cultivation_days_deltas: list[int]


def load_factors(path: str | Path) -> FactorsConfig:
    """Parse factors.toml into an immutable FactorsConfig."""
    raw = tomllib.loads(Path(path).read_text(encoding="utf-8"))
    m = raw["methodology"]
    b = raw["baseline"]
    d = raw["deductions"]
    s = raw["sensitivity"]
    org = dict(raw["organic_amendments"])
    exp = float(org.pop("exponent"))

    return FactorsConfig(
        methodology_code=str(m["code"]),
        methodology_version=str(m["version"]),
        gwp_ch4=float(m["gwp_ch4"]),
        acres_to_ha=float(m["acres_to_ha"]),
        kg_to_tonnes=float(m["kg_to_tonnes"]),
        default_cultivation_days=int(m["default_cultivation_days"]),
        min_cultivation_days=int(m["min_cultivation_days"]),
        max_cultivation_days=int(m["max_cultivation_days"]),
        ef_c=float(b["ef_c"]),
        default_preseason=str(b["default_preseason"]),
        preseason_factors={k: float(v) for k, v in raw["preseason_factors"].items()},
        water_regimes={k: float(v) for k, v in raw["water_regimes"].items()},
        organic_exponent=exp,
        organic_cfoa={k: float(v) for k, v in org.items()},
        uncertainty_discount_fraction=float(d["uncertainty_discount_fraction"]),
        leakage_fraction=float(d["leakage_fraction"]),
        monitoring_buffer_fraction=float(d["monitoring_buffer_fraction"]),
        ef_c_multipliers=[float(x) for x in s["ef_c_multipliers"]],
        sf_w_deltas=[float(x) for x in s["sf_w_deltas"]],
        gwp_values=[float(x) for x in s["gwp_values"]],
        cultivation_days_deltas=[int(x) for x in s["cultivation_days_deltas"]],
    )
