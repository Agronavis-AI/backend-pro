import unittest
from unittest.mock import MagicMock

import numpy as np

from eo_pipeline.geometry import project_lonlat_to_utm
from eo_pipeline.sentinel2 import (
    BandWindow,
    Sentinel2Scene,
    compute_ndvi_from_windows,
    read_scene_ndvi,
    search_clear_scenes,
)


class Sentinel2Tests(unittest.TestCase):
    def test_search_clear_scenes_paginates_back_to_2017(self) -> None:
        session = MagicMock()
        page1 = MagicMock()
        page1.json.return_value = {
            "features": [
                {
                    "id": "S2A_2017_07_10",
                    "properties": {
                        "datetime": "2017-07-10T04:45:00Z",
                        "eo:cloud_cover": 8.5,
                        "proj:epsg": 32645,
                    },
                    "assets": {
                        "red": {"href": "https://example.com/red1.tif"},
                        "nir": {"href": "https://example.com/nir1.tif"},
                        "scl": {"href": "https://example.com/scl1.tif"},
                    },
                }
            ],
            "links": [{"rel": "next", "href": "https://earth-search.aws.element84.com/v1/search?page=2", "method": "GET"}],
        }
        page2 = MagicMock()
        page2.json.return_value = {
            "features": [
                {
                    "id": "S2B_2025_10_01",
                    "properties": {
                        "datetime": "2025-10-01T04:45:00Z",
                        "eo:cloud_cover": 3.0,
                        "proj:epsg": 32645,
                    },
                    "assets": {
                        "red": {"href": "https://example.com/red2.tif"},
                        "nir": {"href": "https://example.com/nir2.tif"},
                        "scl": {"href": "https://example.com/scl2.tif"},
                    },
                }
            ],
            "links": [],
        }
        session.post.return_value = page1
        session.get.return_value = page2

        scenes = search_clear_scenes(23.23, 87.86, start_date="2017-01-01", end_date="2025-12-31", session=session)
        self.assertEqual([s.scene_id for s in scenes], ["S2A_2017_07_10", "S2B_2025_10_01"])
        self.assertEqual(scenes[0].date, "2017-07-10")

    def test_scl_masking_and_polygon_masking(self) -> None:
        scene = Sentinel2Scene(
            scene_id="S2_TEST_SCENE",
            date="2024-09-15",
            cloud_percent=5.0,
            epsg=32645,
            red_href="red.tif",
            nir_href="nir.tif",
            scl_href="scl.tif",
        )
        # 4x4 10m grid (side=4) with 2x2 20m SCL grid (side=2)
        ox, oy = 580_000.0, 2_570_000.0
        rx, ry = 10.0, -10.0

        red_arr = np.full((4, 4), 1000.0)
        nir_arr = np.full((4, 4), 4000.0)  # NDVI = 3000/5000 = 0.6
        # Top-left quadrant has cloud (SCL=9) -> masked out; rest vegetation (SCL=4)
        scl_arr = np.array([[9, 4], [4, 4]], dtype=np.int32)

        # Polygon covering the entire 40x40 m window
        proj_ring = [
            (ox, oy),
            (ox + 40.0, oy),
            (ox + 40.0, oy - 40.0),
            (ox, oy - 40.0),
            (ox, oy),
        ]

        obs = compute_ndvi_from_windows(
            field_id="field-1",
            scene=scene,
            red_band=BandWindow(red_arr.ravel(), 4, ox, oy, rx, ry, 0, 0),
            nir_band=BandWindow(nir_arr.ravel(), 4, ox, oy, rx, ry, 0, 0),
            scl_band=BandWindow(scl_arr.ravel(), 2, ox, oy, 20.0, -20.0, 0, 0),
            proj_ring=proj_ring,
        )
        self.assertIsNotNone(obs)
        assert obs is not None
        self.assertEqual(obs.pixel_count, 12)  # 16 total minus 4 cloudy pixels
        self.assertAlmostEqual(obs.ndvi, 0.6, places=3)
        self.assertEqual(obs.scene_id, "S2_TEST_SCENE")

    def test_mostly_cloud_pass_is_rejected(self) -> None:
        scene = Sentinel2Scene("S2_CLOUDY", "2024-08-01", 15.0, 32645, "r", "n", "s")
        red = BandWindow(np.full(16, 1000.0), 4, 0.0, 0.0, 10.0, -10.0, 0, 0)
        nir = BandWindow(np.full(16, 3000.0), 4, 0.0, 0.0, 10.0, -10.0, 0, 0)
        # Only 1 of 4 20m SCL pixels is usable (25% < 40%)
        scl = BandWindow(np.array([4, 9, 9, 9]), 2, 0.0, 0.0, 20.0, -20.0, 0, 0)

        obs = compute_ndvi_from_windows("field-1", scene, red, nir, scl, proj_ring=None)
        self.assertIsNone(obs)

    def test_read_scene_ndvi_with_injected_reader(self) -> None:
        lat, lon = 23.23, 87.86
        cx, cy = project_lonlat_to_utm(lon, lat, 32645)
        scene = Sentinel2Scene("S2_INJECTED", "2023-10-10", 4.0, 32645, "red", "nir", "scl")

        def fake_reader(href: str, centre: tuple[float, float], half_m: float) -> BandWindow:
            if href == "scl":
                return BandWindow(np.full(36, 4.0), 6, centre[0] - 60, centre[1] + 60, 20.0, -20.0, 0, 0)
            val = 1000.0 if href == "red" else 3000.0
            return BandWindow(np.full(144, val), 12, centre[0] - 60, centre[1] + 60, 10.0, -10.0, 0, 0)

        obs = read_scene_ndvi("field-1", scene, lat, lon, ring=None, reader=fake_reader)
        self.assertIsNotNone(obs)
        assert obs is not None
        self.assertAlmostEqual(obs.ndvi, 0.5, places=3)
        self.assertEqual(obs.pixel_count, 144)


if __name__ == "__main__":
    unittest.main()
