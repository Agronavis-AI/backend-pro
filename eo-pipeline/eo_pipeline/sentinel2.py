"""Sentinel-2 L2A greenness (NDVI) reader reusing backend-pro's COG + SCL approach."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any, Callable

import numpy as np
import requests

from .geometry import Ring, bbox_of, point_in_ring, project_lonlat_to_utm

STAC_URL = "https://earth-search.aws.element84.com/v1/search"
COLLECTION = "sentinel-2-l2a"

# Mirror backend-pro src/modules/satellite/ndvi.service.ts constants
MAX_CLOUD = 20.0
HALF_M = 100.0
MIN_HALF_M = 60.0
MAX_HALF_M = 800.0
MIN_FIELD_PIXELS = 4
USABLE_SCL = frozenset({4, 5, 7})  # vegetation, bare ground, unclassified
MIN_USABLE_SHARE = 0.4


@dataclass(frozen=True)
class Sentinel2Scene:
    scene_id: str
    date: str
    cloud_percent: float
    epsg: int
    red_href: str
    nir_href: str
    scl_href: str


@dataclass(frozen=True)
class BandWindow:
    values: np.ndarray  # 2D (height, width) or 1D flattened float array
    side: int
    ox: float
    oy: float
    rx: float
    ry: float
    left: int
    top: int


@dataclass(frozen=True)
class Sentinel2Observation:
    field_id: str
    date: str
    ndvi: float
    pixel_count: int
    cloud_percent: float
    scene_id: str


RasterReader = Callable[[str, tuple[float, float], float], BandWindow]


def search_clear_scenes(
    lat: float,
    lon: float,
    start_date: str = "2017-01-01",
    end_date: str | None = None,
    max_cloud: float = MAX_CLOUD,
    page_limit: int = 200,
    session: requests.Session | None = None,
) -> list[Sentinel2Scene]:
    """Search Earth Search STAC for Sentinel-2 L2A scenes back to 2017 with pagination."""
    pad = 0.02
    end_iso = f"{end_date or date.today().isoformat()}T23:59:59Z"
    start_iso = f"{start_date}T00:00:00Z"

    http = session or requests.Session()
    payload: dict[str, Any] = {
        "collections": [COLLECTION],
        "bbox": [lon - pad, lat - pad, lon + pad, lat + pad],
        "datetime": f"{start_iso}/{end_iso}",
        "query": {"eo:cloud_cover": {"lt": max_cloud}},
        "limit": min(250, page_limit),
    }

    scenes: list[Sentinel2Scene] = []
    seen_ids: set[str] = set()
    next_url: str | None = STAC_URL
    next_body: dict[str, Any] | None = payload

    while next_url:
        if next_body is not None:
            resp = http.post(next_url, json=next_body, timeout=30)
        else:
            resp = http.get(next_url, timeout=30)
        resp.raise_for_status()
        data = resp.json()

        for feat in data.get("features") or []:
            props = feat.get("properties") or {}
            assets = feat.get("assets") or {}
            sid = str(feat.get("id") or "")
            dt = str(props.get("datetime") or "")[:10]
            epsg = int(props.get("proj:epsg") or 0)
            red = (assets.get("red") or {}).get("href") or ""
            nir = (assets.get("nir") or {}).get("href") or ""
            scl = (assets.get("scl") or {}).get("href") or ""
            cloud = float(props.get("eo:cloud_cover") or 100.0)
            if sid and sid not in seen_ids and dt and epsg and red and nir:
                seen_ids.add(sid)
                scenes.append(
                    Sentinel2Scene(
                        scene_id=sid,
                        date=dt,
                        cloud_percent=round(cloud, 1),
                        epsg=epsg,
                        red_href=red,
                        nir_href=nir,
                        scl_href=scl,
                    )
                )

        # Follow STAC pagination link if present
        next_link = next(
            (lnk for lnk in (data.get("links") or []) if lnk.get("rel") == "next"),
            None,
        )
        if not next_link or not next_link.get("href"):
            break
        next_url = str(next_link["href"])
        method = str(next_link.get("method") or "GET").upper()
        if method == "POST":
            next_body = dict(next_link.get("body") or payload)
        else:
            next_body = None

    scenes.sort(key=lambda s: s.date)
    return scenes


def default_cog_window_reader(href: str, centre: tuple[float, float], half_m: float) -> BandWindow:
    """Read a UTM window over a field from a Cloud-Optimised GeoTIFF using rasterio."""
    try:
        import rasterio
        from rasterio.windows import Window
    except ImportError as exc:
        raise RuntimeError(
            "Reading remote Sentinel-2 COGs requires 'rasterio'. "
            "Install optional geo dependencies: pip install -e '.[geo]'"
        ) from exc

    env_opts = {
        "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
        "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF",
    }
    with rasterio.Env(**env_opts), rasterio.open(href) as src:
        ox, oy = src.transform.c, src.transform.f
        rx, ry = src.transform.a, src.transform.e
        left = int(round((centre[0] - half_m - ox) / rx))
        top = int(round((centre[1] + half_m - oy) / ry))
        side = max(1, int(round((half_m * 2.0) / abs(rx))))
        data = src.read(1, window=Window(left, top, side, side), boundless=True, fill_value=0)
        return BandWindow(
            values=np.asarray(data, dtype=np.float64).ravel(),
            side=side,
            ox=float(ox),
            oy=float(oy),
            rx=float(rx),
            ry=float(ry),
            left=left,
            top=top,
        )


def compute_ndvi_from_windows(
    field_id: str,
    scene: Sentinel2Scene,
    red_band: BandWindow,
    nir_band: BandWindow,
    scl_band: BandWindow | None,
    proj_ring: Ring | None,
) -> Sentinel2Observation | None:
    """Compute polygon-masked, SCL-filtered NDVI matching backend-pro's ndvi.service.ts."""
    red = np.asarray(red_band.values, dtype=np.float64).ravel()
    nir = np.asarray(nir_band.values, dtype=np.float64).ravel()
    if red.size == 0 or red.size != nir.size:
        return None

    side = red_band.side
    if side <= 0 or red.size != side * side:
        return None

    # Field polygon mask in UTM coordinates
    if proj_ring is not None:
        in_field = np.zeros(red.size, dtype=bool)
        for i in range(red.size):
            col = i % side
            row = i // side
            px = red_band.ox + (red_band.left + col + 0.5) * red_band.rx
            py = red_band.oy + (red_band.top + row + 0.5) * red_band.ry
            in_field[i] = point_in_ring(px, py, proj_ring)
        inside_count = int(in_field.sum())
        masked = inside_count >= MIN_FIELD_PIXELS
        if not masked:
            in_field[:] = True
            inside_count = red.size
    else:
        in_field = np.ones(red.size, dtype=bool)
        inside_count = red.size
        masked = False

    # SCL 20 m mask scaled to 10 m grid
    if scl_band is not None:
        scl_vals = np.asarray(scl_band.values).ravel()
        scl_side = scl_band.side
        scale = scl_side / side
        usable_scl = np.zeros(red.size, dtype=bool)
        for i in range(red.size):
            s_row = int((i // side) * scale)
            s_col = int((i % side) * scale)
            idx = s_row * scl_side + s_col
            if 0 <= idx < scl_vals.size:
                usable_scl[i] = int(scl_vals[idx]) in USABLE_SCL
    else:
        usable_scl = np.ones(red.size, dtype=bool)

    valid = (red + nir != 0.0) & usable_scl & (in_field if masked else True)
    usable_pixels = int(valid.sum())

    if inside_count == 0 or (usable_pixels / inside_count) < MIN_USABLE_SHARE:
        return None

    ndvi_vals = (nir[valid] - red[valid]) / (nir[valid] + red[valid])
    mean_ndvi = round(float(np.mean(ndvi_vals)), 3)

    return Sentinel2Observation(
        field_id=field_id,
        date=scene.date,
        ndvi=mean_ndvi,
        pixel_count=usable_pixels,
        cloud_percent=round(scene.cloud_percent, 1),
        scene_id=scene.scene_id,
    )


def sample_window_params(
    lat: float,
    lon: float,
    epsg: int,
    ring: Ring | None,
) -> tuple[tuple[float, float], float, Ring | None]:
    """Compute UTM sample centre, half-width (m), and projected polygon ring."""
    if ring:
        proj_ring = [project_lonlat_to_utm(plon, plat, epsg) for plon, plat in ring]
        min_x, min_y, max_x, max_y = bbox_of(proj_ring)
        extent = max(max_x - min_x, max_y - min_y) / 2.0
        half_m = min(MAX_HALF_M, max(MIN_HALF_M, extent))
        centre = ((min_x + max_x) / 2.0, (min_y + max_y) / 2.0)
        return centre, half_m, proj_ring

    centre = project_lonlat_to_utm(lon, lat, epsg)
    return centre, HALF_M, None


def read_scene_ndvi(
    field_id: str,
    scene: Sentinel2Scene,
    lat: float,
    lon: float,
    ring: Ring | None = None,
    reader: RasterReader | None = None,
) -> Sentinel2Observation | None:
    """Read red, NIR, and SCL COG windows for a scene and compute field NDVI."""
    fn = reader or default_cog_window_reader
    centre, half_m, proj_ring = sample_window_params(lat, lon, scene.epsg, ring)
    red_band = fn(scene.red_href, centre, half_m)
    nir_band = fn(scene.nir_href, centre, half_m)
    scl_band = fn(scene.scl_href, centre, half_m) if scene.scl_href else None
    return compute_ndvi_from_windows(field_id, scene, red_band, nir_band, scl_band, proj_ring)


def fetch_field_ndvi_series(
    field_id: str,
    lat: float,
    lon: float,
    ring: Ring | None = None,
    start_date: str = "2017-01-01",
    end_date: str | None = None,
    reader: RasterReader | None = None,
    session: requests.Session | None = None,
) -> list[Sentinel2Observation]:
    """Fetch full historical Sentinel-2 NDVI series for a field back to 2017."""
    scenes = search_clear_scenes(lat, lon, start_date=start_date, end_date=end_date, session=session)
    by_date: dict[str, Sentinel2Observation] = {}
    for scene in scenes:
        obs = read_scene_ndvi(field_id, scene, lat, lon, ring=ring, reader=reader)
        if obs is not None and obs.date not in by_date:
            by_date[obs.date] = obs
    return [by_date[d] for d in sorted(by_date)]
