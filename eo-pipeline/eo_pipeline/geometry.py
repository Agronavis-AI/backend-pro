"""Field polygon geometry, UTM projection, and W1 GeoJSON loading."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

Ring = list[tuple[float, float]]

# WGS84 ellipsoid constants for Transverse Mercator (UTM) projection
_WGS84_A = 6_378_137.0
_WGS84_F = 1.0 / 298.257223563
_WGS84_E2 = 2.0 * _WGS84_F - _WGS84_F * _WGS84_F
_WGS84_EP2 = _WGS84_E2 / (1.0 - _WGS84_E2)
_UTM_K0 = 0.9996


@dataclass(frozen=True)
class FieldRecord:
    """PII-free field metadata loaded from a W1 GeoJSON export."""

    field_id: str
    area_acres: float
    area_hectares: float | None
    state: str | None
    district: str | None
    irrigated: bool | None
    center_latitude: float | None
    center_longitude: float | None
    polygon: dict[str, Any] | None
    ring: Ring | None
    quality_flags: dict[str, Any]


def ring_of(polygon: Any) -> Ring | None:
    """Extract the outer ring of a GeoJSON Polygon (ignoring holes), mirroring polygon.ts."""
    if isinstance(polygon, list):
        polygon = {"type": "Polygon", "coordinates": [polygon]}
    if not isinstance(polygon, dict):
        return None
    if polygon.get("type") != "Polygon":
        return None
    coords = polygon.get("coordinates")
    if not isinstance(coords, list) or not coords:
        return None
    outer = coords[0]
    if not isinstance(outer, list) or len(outer) < 4:
        return None

    ring: Ring = []
    for pt in outer:
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            return None
        lon, lat = pt[0], pt[1]
        if not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)):
            return None
        if isinstance(lon, bool) or isinstance(lat, bool):
            return None
        flon, flat = float(lon), float(lat)
        if not (math.isfinite(flon) and math.isfinite(flat)):
            return None
        ring.append((flon, flat))
    return ring


def bbox_of(ring: Ring) -> tuple[float, float, float, float]:
    """Return (min_x, min_y, max_x, max_y) for a coordinate ring."""
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return (min(xs), min(ys), max(xs), max(ys))


def point_in_ring(x: float, y: float, ring: Ring) -> bool:
    """Ray-casting point-in-polygon check in planar coordinates."""
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < ((xj - xi) * (y - yi)) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def utm_epsg_for(lon: float, lat: float) -> int:
    """Return the WGS84 UTM EPSG code (326xx north / 327xx south) for (lon, lat)."""
    zone = int(math.floor((lon + 180.0) / 6.0)) + 1
    zone = max(1, min(60, zone))
    return (32600 if lat >= 0.0 else 32700) + zone


def project_lonlat_to_utm(lon: float, lat: float, epsg: int) -> tuple[float, float]:
    """Project WGS84 (lon, lat) in degrees to UTM (easting, northing) in metres."""
    if 32601 <= epsg <= 32660:
        zone = epsg - 32600
        south = False
    elif 32701 <= epsg <= 32760:
        zone = epsg - 32700
        south = True
    else:
        raise ValueError(f"Unsupported EPSG code for UTM projection: {epsg}")

    lat_rad = math.radians(lat)
    lon_rad = math.radians(lon)
    lon0_rad = math.radians((zone - 1) * 6 - 180 + 3)

    sin_lat = math.sin(lat_rad)
    cos_lat = math.cos(lat_rad)
    tan_lat = math.tan(lat_rad)

    n_val = _WGS84_A / math.sqrt(1.0 - _WGS84_E2 * sin_lat * sin_lat)
    t_val = tan_lat * tan_lat
    c_val = _WGS84_EP2 * cos_lat * cos_lat
    a_val = cos_lat * (lon_rad - lon0_rad)

    e2 = _WGS84_E2
    e4 = e2 * e2
    e6 = e4 * e2
    m_val = _WGS84_A * (
        (1.0 - e2 / 4.0 - 3.0 * e4 / 64.0 - 5.0 * e6 / 256.0) * lat_rad
        - (3.0 * e2 / 8.0 + 3.0 * e4 / 32.0 + 45.0 * e6 / 1024.0) * math.sin(2.0 * lat_rad)
        + (15.0 * e4 / 256.0 + 45.0 * e6 / 1024.0) * math.sin(4.0 * lat_rad)
        - (35.0 * e6 / 3072.0) * math.sin(6.0 * lat_rad)
    )

    easting = _UTM_K0 * n_val * (
        a_val
        + (1.0 - t_val + c_val) * (a_val**3) / 6.0
        + (5.0 - 18.0 * t_val + t_val * t_val + 72.0 * c_val - 58.0 * _WGS84_EP2)
        * (a_val**5)
        / 120.0
    ) + 500_000.0

    northing = _UTM_K0 * (
        m_val
        + n_val
        * tan_lat
        * (
            (a_val * a_val) / 2.0
            + (5.0 - t_val + 9.0 * c_val + 4.0 * c_val * c_val) * (a_val**4) / 24.0
            + (61.0 - 58.0 * t_val + t_val * t_val + 600.0 * c_val - 330.0 * _WGS84_EP2)
            * (a_val**6)
            / 720.0
        )
    )
    if south:
        northing += 10_000_000.0

    return (easting, northing)


def load_fields_geojson(path: str | Path) -> list[FieldRecord]:
    """Load fields from a W1 GeoJSON FeatureCollection."""
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    if raw.get("type") != "FeatureCollection" or not isinstance(raw.get("features"), list):
        raise ValueError("Expected a GeoJSON FeatureCollection")

    records: list[FieldRecord] = []
    for feat in raw["features"]:
        props = feat.get("properties") or {}
        geom = feat.get("geometry")
        ring = ring_of(geom)
        field_id = str(props.get("field_id") or feat.get("id") or "")
        if not field_id:
            raise ValueError("Every feature must carry properties.field_id or feature.id")

        clat = props.get("center_latitude")
        clon = props.get("center_longitude")
        if (clat is None or clon is None) and ring:
            clon = sum(p[0] for p in ring) / len(ring)
            clat = sum(p[1] for p in ring) / len(ring)

        records.append(
            FieldRecord(
                field_id=field_id,
                area_acres=float(props.get("area_acres") or 0.0),
                area_hectares=(
                    float(props["area_hectares"])
                    if props.get("area_hectares") is not None
                    else None
                ),
                state=props.get("state"),
                district=props.get("district"),
                irrigated=props.get("irrigated"),
                center_latitude=float(clat) if clat is not None else None,
                center_longitude=float(clon) if clon is not None else None,
                polygon=geom if isinstance(geom, dict) else None,
                ring=ring,
                quality_flags=dict(props.get("quality_flags") or {}),
            )
        )
    return records
