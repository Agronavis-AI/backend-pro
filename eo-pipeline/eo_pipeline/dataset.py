"""Dataset v1 builder: config-driven radar flags, NDVI phenology, Data Card, and SHA-256 freeze."""

from __future__ import annotations

import csv
import hashlib
import json
import tomllib
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from . import COPERNICUS_ATTRIBUTION
from .geometry import FieldRecord, load_fields_geojson


@dataclass(frozen=True)
class RadarThresholds:
    flooded_vv_max_db: float
    flooded_vh_max_db: float
    drained_vv_min_db: float
    drained_vh_min_db: float
    require_both_polarizations: bool
    min_pixel_count: int


@dataclass(frozen=True)
class PhenologyThresholds:
    flooded_ndvi_max: float
    canopy_ndvi_min: float
    harvest_ndvi_drop: float
    harvest_ndvi_max: float
    min_season_days: int


@dataclass(frozen=True)
class SeasonWindows:
    kharif_start_month: int
    kharif_end_month: int
    rabi_start_month: int
    rabi_end_month: int


@dataclass(frozen=True)
class QualityThresholds:
    min_radar_passes_per_season: int


@dataclass(frozen=True)
class ThresholdConfig:
    radar: RadarThresholds
    phenology: PhenologyThresholds
    seasons: SeasonWindows
    quality: QualityThresholds


def load_thresholds(path: str | Path) -> ThresholdConfig:
    """Load radar, phenology, season, and quality thresholds from a TOML config file."""
    data = tomllib.loads(Path(path).read_text(encoding="utf-8"))
    r = data["radar"]
    p = data["phenology"]
    s = data["seasons"]
    q = data["quality"]
    return ThresholdConfig(
        radar=RadarThresholds(
            flooded_vv_max_db=float(r["flooded_vv_max_db"]),
            flooded_vh_max_db=float(r["flooded_vh_max_db"]),
            drained_vv_min_db=float(r["drained_vv_min_db"]),
            drained_vh_min_db=float(r["drained_vh_min_db"]),
            require_both_polarizations=bool(r["require_both_polarizations"]),
            min_pixel_count=int(r["min_pixel_count"]),
        ),
        phenology=PhenologyThresholds(
            flooded_ndvi_max=float(p["flooded_ndvi_max"]),
            canopy_ndvi_min=float(p["canopy_ndvi_min"]),
            harvest_ndvi_drop=float(p["harvest_ndvi_drop"]),
            harvest_ndvi_max=float(p["harvest_ndvi_max"]),
            min_season_days=int(p["min_season_days"]),
        ),
        seasons=SeasonWindows(
            kharif_start_month=int(s["kharif_start_month"]),
            kharif_end_month=int(s["kharif_end_month"]),
            rabi_start_month=int(s["rabi_start_month"]),
            rabi_end_month=int(s["rabi_end_month"]),
        ),
        quality=QualityThresholds(
            min_radar_passes_per_season=int(q["min_radar_passes_per_season"]),
        ),
    )


def assign_season(date_str: str, config: ThresholdConfig) -> str:
    """Assign an agricultural season label (e.g. 2024_kharif or 2024_25_rabi) from YYYY-MM-DD."""
    dt = datetime.strptime(date_str, "%Y-%m-%d").date()
    m = dt.month
    y = dt.year
    sw = config.seasons
    if sw.kharif_start_month <= m <= sw.kharif_end_month:
        return f"{y}_kharif"
    if m >= sw.rabi_start_month:
        next_yy = str(y + 1)[-2:]
        return f"{y}_{next_yy}_rabi"
    prev_y = y - 1
    yy = str(y)[-2:]
    return f"{prev_y}_{yy}_rabi"


def classify_radar_pass(
    vv_db: float | None,
    vh_db: float | None,
    pixel_count: int,
    config: ThresholdConfig,
) -> str:
    """Classify a Sentinel-1 pass as flooded, drained, transitional, or low_pixel_count."""
    if vv_db is None or vh_db is None:
        return "na"
    r = config.radar
    if pixel_count < r.min_pixel_count:
        return "low_pixel_count"

    vv_flood = vv_db <= r.flooded_vv_max_db
    vh_flood = vh_db <= r.flooded_vh_max_db
    vv_drain = vv_db >= r.drained_vv_min_db
    vh_drain = vh_db >= r.drained_vh_min_db

    if r.require_both_polarizations:
        if vv_flood and vh_flood:
            return "flooded"
        if vv_drain and vh_drain:
            return "drained"
        return "transitional"

    if vh_flood:
        return "flooded"
    if vh_drain:
        return "drained"
    return "transitional"


@dataclass(frozen=True)
class SeasonPhenology:
    transplanting_date: str | None
    harvest_date: str | None
    peak_ndvi: float | None
    peak_date: str | None


def detect_phenology(
    ndvi_points: list[tuple[str, float]],
    config: ThresholdConfig,
) -> SeasonPhenology:
    """Estimate transplanting and harvest dates from a single season's sorted (date, ndvi) curve."""
    if not ndvi_points:
        return SeasonPhenology(None, None, None, None)

    pts = sorted(ndvi_points, key=lambda x: x[0])
    peak_idx = max(range(len(pts)), key=lambda i: pts[i][1])
    peak_date, peak_ndvi = pts[peak_idx]
    p = config.phenology

    if peak_ndvi < p.canopy_ndvi_min:
        return SeasonPhenology(None, None, round(peak_ndvi, 3), peak_date)

    # Transplanting: latest low-NDVI (flooded/bare) point before the sustained green-up to peak
    transplanting_date: str | None = None
    pre_peak = pts[: peak_idx + 1]
    low_candidates = [d for d, val in pre_peak if val <= p.flooded_ndvi_max]
    if low_candidates:
        transplanting_date = low_candidates[-1]
    elif len(pre_peak) >= 2:
        # Fallback: minimum NDVI point prior to peak if canopy rise started from higher baseline
        min_idx = min(range(len(pre_peak) - 1), key=lambda i: pre_peak[i][1])
        transplanting_date = pre_peak[min_idx][0]

    # Harvest: first post-peak drop of >= harvest_ndvi_drop or fall below harvest_ndvi_max
    harvest_date: str | None = None
    t_dt = datetime.strptime(transplanting_date, "%Y-%m-%d").date() if transplanting_date else None
    for d, val in pts[peak_idx + 1 :]:
        if (peak_ndvi - val) >= p.harvest_ndvi_drop or val <= p.harvest_ndvi_max:
            if t_dt is not None:
                h_dt = datetime.strptime(d, "%Y-%m-%d").date()
                if (h_dt - t_dt).days < p.min_season_days:
                    continue
            harvest_date = d
            break

    return SeasonPhenology(
        transplanting_date=transplanting_date,
        harvest_date=harvest_date,
        peak_ndvi=round(peak_ndvi, 3),
        peak_date=peak_date,
    )


def _read_series_file(path: Path) -> list[dict[str, Any]]:
    """Load a field's B1 series from CSV or Parquet."""
    if path.suffix.lower() == ".csv":
        with path.open("r", encoding="utf-8", newline="") as fh:
            return list(csv.DictReader(fh))
    if path.suffix.lower() == ".parquet":
        try:
            import pyarrow.parquet as pq
        except ImportError as exc:
            raise RuntimeError("Reading Parquet series requires 'pyarrow'.") from exc
        return pq.read_table(path).to_pylist()
    raise ValueError(f"Unsupported series file extension: {path.suffix}")


def _opt_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    return float(val)


def _find_series_file(series_dir: Path, field_id: str) -> Path | None:
    for ext in (".parquet", ".csv"):
        candidate = series_dir / f"{field_id}{ext}"
        if candidate.exists():
            return candidate
    return None


def sha256_file(path: Path) -> str:
    """Compute hex SHA-256 digest of a file."""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


PASSES_COLUMNS = [
    "field_id",
    "season",
    "date",
    "sensor",
    "ndvi",
    "vv_db",
    "vh_db",
    "vh_vv_db",
    "water_flag",
    "pixel_count",
    "cloud_percent",
    "scene_id",
    "area_acres",
    "area_hectares",
    "district",
    "state",
    "attribution",
]

SEASONS_COLUMNS = [
    "field_id",
    "season",
    "area_acres",
    "area_hectares",
    "district",
    "state",
    "transplanting_date",
    "harvest_date",
    "peak_ndvi",
    "peak_date",
    "s1_pass_count",
    "flooded_passes",
    "drained_passes",
    "transitional_passes",
    "s2_pass_count",
    "radar_gap_flag",
    "attribution",
]


def _write_csv(path: Path, columns: list[str], rows: list[dict[str, Any]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({c: row.get(c, "") for c in columns})


def _render_data_card(
    fields_count: int,
    passes_rows: list[dict[str, Any]],
    season_rows: list[dict[str, Any]],
    config: ThresholdConfig,
    hashes: dict[str, str],
) -> str:
    gap_seasons = [r for r in season_rows if r["radar_gap_flag"]]
    missing_phenology = [
        r for r in season_rows if not r["transplanting_date"] or not r["harvest_date"]
    ]
    missing_district = [r for r in season_rows if not r["district"]]
    s1_years = sorted({r["date"][:4] for r in passes_rows if r["sensor"] == "sentinel-1-grd"})
    s1b_note = (
        "Sentinel-1B ceased operations in December 2021; seasons in 2022-2024 may have "
        "12-day rather than 6-day revisit density prior to Sentinel-1C."
    )

    lines = [
        "# Agronavis Rice Carbon MRV — Dataset v1 Data Card",
        "",
        f"**Attribution:** {COPERNICUS_ATTRIBUTION}",
        "**Privacy Guarantee:** Contains field IDs only (`field_id`). No farmer names, phone numbers, or Aadhaar numbers are included.",
        "",
        "## Overview",
        f"- **Fields covered:** {fields_count}",
        f"- **Field-seasons:** {len(season_rows)}",
        f"- **Total pass observations:** {len(passes_rows)}",
        f"- **Sentinel-1 years observed:** {', '.join(s1_years) if s1_years else 'None'}",
        "",
        "## Threshold Configuration Snapshot",
        f"- `flooded_vv_max_db`: `{config.radar.flooded_vv_max_db}` dB",
        f"- `flooded_vh_max_db`: `{config.radar.flooded_vh_max_db}` dB",
        f"- `drained_vv_min_db`: `{config.radar.drained_vv_min_db}` dB",
        f"- `drained_vh_min_db`: `{config.radar.drained_vh_min_db}` dB",
        f"- `require_both_polarizations`: `{config.radar.require_both_polarizations}`",
        f"- `min_pixel_count`: `{config.radar.min_pixel_count}`",
        f"- `min_radar_passes_per_season`: `{config.quality.min_radar_passes_per_season}`",
        "",
        "## Column Dictionary — `passes_v1.csv`",
        "| Column | Source | Meaning |",
        "|---|---|---|",
        "| `field_id` | W1 GeoJSON (`farm_fields.id`) | Anonymous UUID of the field boundary |",
        "| `season` | Derived (`thresholds.toml`) | Agricultural season (`YYYY_kharif` or `YYYY_YY_rabi`) |",
        "| `date` | Sentinel-1/2 STAC | Acquisition UTC date (`YYYY-MM-DD`) |",
        "| `sensor` | Pipeline | `sentinel-1-grd` or `sentinel-2-l2a` |",
        "| `ndvi` | Earth Search Sentinel-2 L2A | Polygon-mean `(NIR-Red)/(NIR+Red)` over SCL `{4,5,7}` pixels |",
        "| `vv_db` | CDSE Sentinel-1 GRD | Polygon-mean VV backscatter in decibels |",
        "| `vh_db` | CDSE Sentinel-1 GRD | Polygon-mean VH backscatter in decibels |",
        "| `vh_vv_db` | Derived | Cross-polarization ratio `vh_db - vv_db` in dB |",
        "| `water_flag` | Derived (`thresholds.toml`) | `flooded`, `drained`, `transitional`, `low_pixel_count`, or `na` |",
        "| `pixel_count` | Sentinel-1/2 | Usable pixels inside field polygon |",
        "| `cloud_percent` | Sentinel-2 STAC | Scene-level cloud cover % (null for Sentinel-1) |",
        "| `scene_id` | STAC | Source product/scene identifier |",
        "| `area_acres` / `area_hectares` | `farm_fields` | Field area from boundary |",
        "| `district` / `state` | `farm_fields` | Administrative district and state |",
        "| `attribution` | Policy | `Contains modified Copernicus Sentinel data` |",
        "",
        "## Column Dictionary — `seasons_v1.csv`",
        "| Column | Source | Meaning |",
        "|---|---|---|",
        "| `field_id`, `season` | Derived | Field UUID and agricultural season key |",
        "| `area_acres`, `area_hectares`, `district`, `state` | `farm_fields` | Field metadata joined from W1 GeoJSON |",
        "| `transplanting_date` | Sentinel-2 NDVI curve | Estimated transplanting date prior to seasonal peak |",
        "| `harvest_date` | Sentinel-2 NDVI curve | Estimated harvest date after seasonal peak drop |",
        "| `peak_ndvi`, `peak_date` | Sentinel-2 NDVI curve | Maximum observed clear NDVI and its date |",
        "| `s1_pass_count` | Sentinel-1 | Total Sentinel-1 passes in this field-season |",
        "| `flooded_passes`, `drained_passes`, `transitional_passes` | Derived | Counts per `water_flag` |",
        "| `s2_pass_count` | Sentinel-2 | Total usable clear Sentinel-2 passes in this field-season |",
        "| `radar_gap_flag` | Derived | `true` when `s1_pass_count < min_radar_passes_per_season` |",
        "| `attribution` | Policy | `Contains modified Copernicus Sentinel data` |",
        "",
        "## Known Gaps & Limitations",
        f"- **Sparse radar seasons (`s1_pass_count < {config.quality.min_radar_passes_per_season}`):** {len(gap_seasons)} of {len(season_rows)} field-seasons flagged with `radar_gap_flag = true`.",
        f"- **Incomplete NDVI phenology (missing transplanting or harvest date, often due to monsoon cloud cover):** {len(missing_phenology)} of {len(season_rows)} field-seasons.",
        f"- **Missing district metadata:** {len(missing_district)} of {len(season_rows)} field-seasons.",
        f"- **Constellation note:** {s1b_note}",
        "",
        "## Frozen v1 SHA-256 Checksums",
    ]
    for fname in sorted(hashes):
        lines.append(f"- `{fname}`: `{hashes[fname]}`")
    lines.append("")
    return "\n".join(lines)


def build_dataset_v1(
    fields_geojson: str | Path,
    series_dir: str | Path,
    config_path: str | Path,
    out_dir: str | Path,
) -> dict[str, Any]:
    """Build and freeze Dataset v1 with thresholds config, phenology, Data Card, and SHA-256 hashes."""
    config = load_thresholds(config_path)
    fields: list[FieldRecord] = sorted(
        load_fields_geojson(fields_geojson),
        key=lambda f: f.field_id,
    )
    series_root = Path(series_dir)
    out_root = Path(out_dir)
    out_root.mkdir(parents=True, exist_ok=True)

    passes_rows: list[dict[str, Any]] = []
    season_rows: list[dict[str, Any]] = []
    covered_fields = 0

    for field in fields:
        series_file = _find_series_file(series_root, field.field_id)
        if series_file is None:
            continue
        raw_rows = _read_series_file(series_file)
        if not raw_rows:
            continue
        covered_fields += 1

        by_season: dict[str, list[dict[str, Any]]] = {}
        for raw in raw_rows:
            obs_date = str(raw["date"])
            season = assign_season(obs_date, config)
            sensor = str(raw["sensor"])
            ndvi = _opt_float(raw.get("ndvi"))
            vv_db = _opt_float(raw.get("vv_db"))
            vh_db = _opt_float(raw.get("vh_db"))
            vh_vv_db = _opt_float(raw.get("vh_vv_db"))
            pixel_count = int(raw.get("pixel_count") or 0)
            cloud_percent = _opt_float(raw.get("cloud_percent"))
            scene_id = str(raw.get("scene_id") or "")

            water_flag = (
                classify_radar_pass(vv_db, vh_db, pixel_count, config)
                if sensor == "sentinel-1-grd"
                else "na"
            )

            enriched = {
                "field_id": field.field_id,
                "season": season,
                "date": obs_date,
                "sensor": sensor,
                "ndvi": ndvi,
                "vv_db": vv_db,
                "vh_db": vh_db,
                "vh_vv_db": vh_vv_db,
                "water_flag": water_flag,
                "pixel_count": pixel_count,
                "cloud_percent": cloud_percent,
                "scene_id": scene_id,
                "area_acres": field.area_acres,
                "area_hectares": field.area_hectares,
                "district": field.district or "",
                "state": field.state or "",
                "attribution": COPERNICUS_ATTRIBUTION,
            }
            passes_rows.append(enriched)
            by_season.setdefault(season, []).append(enriched)

        for season in sorted(by_season):
            s_rows = by_season[season]
            ndvi_pts = [
                (r["date"], float(r["ndvi"]))
                for r in s_rows
                if r["sensor"] == "sentinel-2-l2a" and r["ndvi"] is not None
            ]
            phen = detect_phenology(ndvi_pts, config)
            s1_rows = [r for r in s_rows if r["sensor"] == "sentinel-1-grd"]
            s2_rows = [r for r in s_rows if r["sensor"] == "sentinel-2-l2a"]
            s1_count = len(s1_rows)

            season_rows.append(
                {
                    "field_id": field.field_id,
                    "season": season,
                    "area_acres": field.area_acres,
                    "area_hectares": field.area_hectares,
                    "district": field.district or "",
                    "state": field.state or "",
                    "transplanting_date": phen.transplanting_date or "",
                    "harvest_date": phen.harvest_date or "",
                    "peak_ndvi": phen.peak_ndvi if phen.peak_ndvi is not None else "",
                    "peak_date": phen.peak_date or "",
                    "s1_pass_count": s1_count,
                    "flooded_passes": sum(1 for r in s1_rows if r["water_flag"] == "flooded"),
                    "drained_passes": sum(1 for r in s1_rows if r["water_flag"] == "drained"),
                    "transitional_passes": sum(
                        1 for r in s1_rows if r["water_flag"] == "transitional"
                    ),
                    "s2_pass_count": len(s2_rows),
                    "radar_gap_flag": s1_count < config.quality.min_radar_passes_per_season,
                    "attribution": COPERNICUS_ATTRIBUTION,
                }
            )

    passes_rows.sort(key=lambda r: (r["field_id"], r["date"], r["sensor"], r["scene_id"]))
    season_rows.sort(key=lambda r: (r["field_id"], r["season"]))

    passes_csv = out_root / "passes_v1.csv"
    seasons_csv = out_root / "seasons_v1.csv"
    _write_csv(passes_csv, PASSES_COLUMNS, passes_rows)
    _write_csv(seasons_csv, SEASONS_COLUMNS, season_rows)

    frozen_files = [passes_csv, seasons_csv]
    hashes = {f.name: sha256_file(f) for f in frozen_files}

    data_card_path = out_root / "DATA_CARD.md"
    data_card_path.write_text(
        _render_data_card(covered_fields, passes_rows, season_rows, config, hashes),
        encoding="utf-8",
    )
    hashes[data_card_path.name] = sha256_file(data_card_path)

    sha_lines = [f"{hashes[name]}  {name}" for name in sorted(hashes)]
    sha_path = out_root / "SHA256SUMS.txt"
    sha_path.write_text("\n".join(sha_lines) + "\n", encoding="utf-8")

    manifest = {
        "version": "v1",
        "frozen": True,
        "attribution": COPERNICUS_ATTRIBUTION,
        "fields_count": covered_fields,
        "seasons_count": len(season_rows),
        "passes_count": len(passes_rows),
        "thresholds": asdict(config),
        "files": hashes,
    }
    manifest_path = out_root / "MANIFEST_v1.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    return manifest
