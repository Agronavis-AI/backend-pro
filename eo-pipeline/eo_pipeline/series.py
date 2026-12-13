"""Unified Sentinel-1 + Sentinel-2 per-field time-series builder and CSV/Parquet writer."""

from __future__ import annotations

import csv
import json
from dataclasses import asdict, dataclass
from pathlib import Path

from . import COPERNICUS_ATTRIBUTION
from .geometry import FieldRecord
from .sentinel1 import CDSEClient, Sentinel1Observation
from .sentinel2 import Sentinel2Observation, fetch_field_ndvi_series

SERIES_COLUMNS = [
    "field_id",
    "date",
    "sensor",
    "ndvi",
    "vv_db",
    "vh_db",
    "vh_vv_db",
    "pixel_count",
    "cloud_percent",
    "scene_id",
    "orbit_direction",
    "attribution",
]


@dataclass(frozen=True)
class SeriesRow:
    field_id: str
    date: str
    sensor: str  # "sentinel-2-l2a" | "sentinel-1-grd"
    ndvi: float | None
    vv_db: float | None
    vh_db: float | None
    vh_vv_db: float | None
    pixel_count: int
    cloud_percent: float | None
    scene_id: str
    orbit_direction: str | None
    attribution: str = COPERNICUS_ATTRIBUTION


def build_series_rows(
    s2_obs: list[Sentinel2Observation],
    s1_obs: list[Sentinel1Observation],
) -> list[SeriesRow]:
    """Merge Sentinel-2 and Sentinel-1 observations chronologically."""
    rows: list[SeriesRow] = []
    for obs in s2_obs:
        rows.append(
            SeriesRow(
                field_id=obs.field_id,
                date=obs.date,
                sensor="sentinel-2-l2a",
                ndvi=obs.ndvi,
                vv_db=None,
                vh_db=None,
                vh_vv_db=None,
                pixel_count=obs.pixel_count,
                cloud_percent=obs.cloud_percent,
                scene_id=obs.scene_id,
                orbit_direction=None,
            )
        )
    for obs in s1_obs:
        rows.append(
            SeriesRow(
                field_id=obs.field_id,
                date=obs.date,
                sensor="sentinel-1-grd",
                ndvi=None,
                vv_db=obs.vv_db,
                vh_db=obs.vh_db,
                vh_vv_db=obs.vh_vv_db,
                pixel_count=obs.pixel_count,
                cloud_percent=None,
                scene_id=obs.scene_id,
                orbit_direction=obs.orbit_direction,
            )
        )
    rows.sort(key=lambda r: (r.date, r.sensor, r.scene_id))
    return rows


def write_series(rows: list[SeriesRow], out_path: str | Path, fmt: str = "csv") -> Path:
    """Write a field's radar + greenness series to CSV or Parquet with Copernicus attribution."""
    target = Path(out_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    fmt_norm = fmt.lower().strip()

    if fmt_norm == "csv":
        with target.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=SERIES_COLUMNS)
            writer.writeheader()
            for r in rows:
                writer.writerow(asdict(r))
        meta_path = target.with_suffix(target.suffix + ".meta.json")
        meta_path.write_text(
            json.dumps(
                {
                    "attribution": COPERNICUS_ATTRIBUTION,
                    "row_count": len(rows),
                    "columns": SERIES_COLUMNS,
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        return target

    if fmt_norm == "parquet":
        try:
            import pyarrow as pa
            import pyarrow.parquet as pq
        except ImportError as exc:
            raise RuntimeError(
                "Writing Parquet requires 'pyarrow'. Install with: pip install pyarrow "
                "or use '--format csv'."
            ) from exc

        schema = pa.schema(
            [
                ("field_id", pa.string()),
                ("date", pa.string()),
                ("sensor", pa.string()),
                ("ndvi", pa.float64()),
                ("vv_db", pa.float64()),
                ("vh_db", pa.float64()),
                ("vh_vv_db", pa.float64()),
                ("pixel_count", pa.int64()),
                ("cloud_percent", pa.float64()),
                ("scene_id", pa.string()),
                ("orbit_direction", pa.string()),
                ("attribution", pa.string()),
            ],
            metadata={"attribution": COPERNICUS_ATTRIBUTION},
        )
        data_cols = {col: [getattr(r, col) for r in rows] for col in SERIES_COLUMNS}
        table = pa.table(data_cols, schema=schema)
        pq.write_table(table, target)
        return target

    raise ValueError(f"Unsupported output format '{fmt}'. Expected 'csv' or 'parquet'.")


def fetch_field_series(
    field: FieldRecord,
    start_date: str = "2017-01-01",
    end_date: str | None = None,
    include_s1: bool = True,
    include_s2: bool = True,
    cdse_client: CDSEClient | None = None,
) -> list[SeriesRow]:
    """Fetch both Sentinel-2 NDVI and Sentinel-1 VV/VH series for one field."""
    if field.center_latitude is None or field.center_longitude is None:
        raise ValueError(f"Field {field.field_id} has no coordinates or polygon")

    s2_obs: list[Sentinel2Observation] = []
    if include_s2:
        s2_obs = fetch_field_ndvi_series(
            field_id=field.field_id,
            lat=field.center_latitude,
            lon=field.center_longitude,
            ring=field.ring,
            start_date=start_date,
            end_date=end_date,
        )

    s1_obs: list[Sentinel1Observation] = []
    if include_s1:
        if not field.polygon or not field.ring:
            raise ValueError(f"Field {field.field_id} requires a valid GeoJSON Polygon for Sentinel-1")
        client = cdse_client or CDSEClient()
        s1_obs = client.fetch_polygon_backscatter(
            field_id=field.field_id,
            polygon=field.polygon,
            ring=field.ring,
            start_date=start_date,
            end_date=end_date,
        )

    return build_series_rows(s2_obs, s1_obs)
