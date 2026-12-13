"""Sentinel-1 radar backscatter (VV & VH) via Copernicus Data Space Ecosystem (CDSE)."""

from __future__ import annotations

import math
import os
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

import requests

from .geometry import Ring, bbox_of

CDSE_TOKEN_URL = (
    "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token"
)
CDSE_STAC_URL = "https://catalogue.dataspace.copernicus.eu/stac/search"
CDSE_STATS_URL = "https://sh.dataspace.copernicus.eu/api/v1/statistics"
CDSE_S1_COLLECTION = "sentinel-1-grd"

# Evalscript requesting linear backscatter (gamma0/sigma0) for VV and VH so we can
# obtain accurate spatial statistics and convert mean linear power -> dB cleanly.
S1_STATISTICAL_EVALSCRIPT = """//VERSION=3
function setup() {
  return {
    input: [{ bands: ["VV", "VH", "dataMask"] }],
    output: [
      { id: "vv", bands: 1, sampleType: "FLOAT32" },
      { id: "vh", bands: 1, sampleType: "FLOAT32" },
      { id: "dataMask", bands: 1 }
    ]
  };
}
function evaluatePixel(sample) {
  return {
    vv: [sample.VV],
    vh: [sample.VH],
    dataMask: [sample.dataMask]
  };
}
"""


@dataclass(frozen=True)
class Sentinel1Scene:
    scene_id: str
    date: str
    orbit_direction: str | None


@dataclass(frozen=True)
class Sentinel1Observation:
    field_id: str
    date: str
    vv_db: float
    vh_db: float
    vh_vv_db: float
    pixel_count: int
    scene_id: str
    orbit_direction: str | None = None


def linear_to_db(linear: float) -> float:
    """Convert linear backscatter power (>0) to decibels (10 * log10(x))."""
    if linear <= 0.0 or not math.isfinite(linear):
        raise ValueError(f"Backscatter linear value must be positive, got {linear}")
    return round(10.0 * math.log10(linear), 3)


def _date_chunks(start_date: str, end_date: str, chunk_days: int = 365) -> list[tuple[str, str]]:
    start = datetime.strptime(start_date, "%Y-%m-%d").date()
    end = datetime.strptime(end_date, "%Y-%m-%d").date()
    chunks: list[tuple[str, str]] = []
    cur = start
    while cur <= end:
        nxt = min(end, cur + timedelta(days=chunk_days - 1))
        chunks.append((cur.isoformat(), nxt.isoformat()))
        cur = nxt + timedelta(days=1)
    return chunks


class CDSEClient:
    """Authenticated Copernicus Data Space Ecosystem (CDSE) client."""

    def __init__(
        self,
        client_id: str | None = None,
        client_secret: str | None = None,
        username: str | None = None,
        password: str | None = None,
        session: requests.Session | None = None,
    ) -> None:
        self.client_id = client_id if client_id is not None else os.environ.get("CDSE_CLIENT_ID")
        self.client_secret = (
            client_secret if client_secret is not None else os.environ.get("CDSE_CLIENT_SECRET")
        )
        self.username = username if username is not None else os.environ.get("CDSE_USERNAME")
        self.password = password if password is not None else os.environ.get("CDSE_PASSWORD")
        self.session = session or requests.Session()
        self._token: str | None = None

    def authenticate(self) -> str:
        """Obtain an OAuth2 access token from CDSE using environment credentials."""
        if self._token:
            return self._token

        if self.client_id and self.client_secret:
            form = {
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret,
            }
        elif self.username and self.password:
            form = {
                "grant_type": "password",
                "client_id": "cdse-public",
                "username": self.username,
                "password": self.password,
            }
        else:
            raise RuntimeError(
                "Missing CDSE credentials. Set CDSE_CLIENT_ID & CDSE_CLIENT_SECRET "
                "(or CDSE_USERNAME & CDSE_PASSWORD) in your environment."
            )

        resp = self.session.post(CDSE_TOKEN_URL, data=form, timeout=30)
        resp.raise_for_status()
        token = resp.json().get("access_token")
        if not token:
            raise RuntimeError("CDSE OAuth response did not contain access_token")
        self._token = str(token)
        return self._token

    def search_scenes(
        self,
        ring: Ring,
        start_date: str = "2017-01-01",
        end_date: str | None = None,
    ) -> dict[str, Sentinel1Scene]:
        """Search CDSE STAC for Sentinel-1 GRD scenes covering the field, keyed by ISO date."""
        min_lon, min_lat, max_lon, max_lat = bbox_of(ring)
        end_str = end_date or date.today().isoformat()

        by_date: dict[str, Sentinel1Scene] = {}
        next_url: str | None = CDSE_STAC_URL
        next_body: dict[str, Any] | None = {
            "collections": [CDSE_S1_COLLECTION],
            "bbox": [min_lon, min_lat, max_lon, max_lat],
            "datetime": f"{start_date}T00:00:00Z/{end_str}T23:59:59Z",
            "limit": 200,
        }

        while next_url:
            if next_body is not None:
                resp = self.session.post(next_url, json=next_body, timeout=30)
            else:
                resp = self.session.get(next_url, timeout=30)
            resp.raise_for_status()
            data = resp.json()

            for feat in data.get("features") or []:
                props = feat.get("properties") or {}
                sid = str(feat.get("id") or "")
                dt = str(props.get("datetime") or "")[:10]
                orbit = props.get("sat:orbit_state")
                if sid and dt and dt not in by_date:
                    by_date[dt] = Sentinel1Scene(
                        scene_id=sid,
                        date=dt,
                        orbit_direction=str(orbit) if orbit else None,
                    )

            next_link = next(
                (lnk for lnk in (data.get("links") or []) if lnk.get("rel") == "next"),
                None,
            )
            if not next_link or not next_link.get("href"):
                break
            next_url = str(next_link["href"])
            method = str(next_link.get("method") or "GET").upper()
            next_body = dict(next_link.get("body") or {}) if method == "POST" else None

        return by_date

    def fetch_polygon_backscatter(
        self,
        field_id: str,
        polygon: dict[str, Any],
        ring: Ring,
        start_date: str = "2017-01-01",
        end_date: str | None = None,
    ) -> list[Sentinel1Observation]:
        """Fetch polygon-averaged Sentinel-1 VV and VH backscatter (dB) back to 2017."""
        token = self.authenticate()
        end_str = end_date or date.today().isoformat()
        scenes_by_date = self.search_scenes(ring, start_date=start_date, end_date=end_str)

        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

        observations: dict[str, Sentinel1Observation] = {}

        for chunk_start, chunk_end in _date_chunks(start_date, end_str, chunk_days=365):
            request_body = {
                "input": {
                    "bounds": {"geometry": polygon},
                    "data": [
                        {
                            "type": "sentinel-1-grd",
                            "dataFilter": {
                                "acquisitionMode": "IW",
                                "polarization": "DV",
                                "mosaickingOrder": "mostRecent",
                            },
                            "processing": {
                                "backCoeff": "GAMMA0_TERRAIN",
                                "orthorectify": True,
                            },
                        }
                    ],
                },
                "aggregation": {
                    "timeRange": {
                        "from": f"{chunk_start}T00:00:00Z",
                        "to": f"{chunk_end}T23:59:59Z",
                    },
                    "aggregationInterval": {"of": "P1D"},
                    "resx": 10,
                    "resy": 10,
                    "evalscript": S1_STATISTICAL_EVALSCRIPT,
                },
            }

            resp = self.session.post(CDSE_STATS_URL, json=request_body, headers=headers, timeout=60)
            resp.raise_for_status()
            payload = resp.json()

            for entry in payload.get("data") or []:
                obs = parse_statistical_entry(field_id, entry, scenes_by_date)
                if obs is not None and obs.date not in observations:
                    observations[obs.date] = obs

        return [observations[d] for d in sorted(observations)]


def parse_statistical_entry(
    field_id: str,
    entry: dict[str, Any],
    scenes_by_date: dict[str, Sentinel1Scene],
) -> Sentinel1Observation | None:
    """Parse one daily CDSE Statistical API bucket into a Sentinel1Observation."""
    interval = entry.get("interval") or {}
    obs_date = str(interval.get("from") or "")[:10]
    if not obs_date:
        return None

    outputs = entry.get("outputs") or {}
    vv_stats = ((outputs.get("vv") or {}).get("bands") or {}).get("B0", {}).get("stats") or {}
    vh_stats = ((outputs.get("vh") or {}).get("bands") or {}).get("B0", {}).get("stats") or {}

    vv_mean = vv_stats.get("mean")
    vh_mean = vh_stats.get("mean")
    sample_count = int(vv_stats.get("sampleCount") or 0)
    no_data_count = int(vv_stats.get("noDataCount") or 0)
    valid_pixels = max(0, sample_count - no_data_count)

    if vv_mean is None or vh_mean is None or valid_pixels <= 0:
        return None
    if float(vv_mean) <= 0.0 or float(vh_mean) <= 0.0:
        return None

    vv_db = linear_to_db(float(vv_mean))
    vh_db = linear_to_db(float(vh_mean))
    vh_vv_db = round(vh_db - vv_db, 3)

    scene = scenes_by_date.get(obs_date)
    scene_id = scene.scene_id if scene else f"S1_GRD_{obs_date}"
    orbit = scene.orbit_direction if scene else None

    return Sentinel1Observation(
        field_id=field_id,
        date=obs_date,
        vv_db=vv_db,
        vh_db=vh_db,
        vh_vv_db=vh_vv_db,
        pixel_count=valid_pixels,
        scene_id=scene_id,
        orbit_direction=orbit,
    )
