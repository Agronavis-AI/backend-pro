import json
import tempfile
import unittest
from pathlib import Path

from eo_pipeline.geometry import (
    bbox_of,
    load_fields_geojson,
    point_in_ring,
    project_lonlat_to_utm,
    ring_of,
    utm_epsg_for,
)


class GeometryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.square = [
            [87.859, 23.229],
            [87.861, 23.229],
            [87.861, 23.231],
            [87.859, 23.231],
            [87.859, 23.229],
        ]

    def test_ring_of_accepts_polygon_and_bare_ring_and_rejects_invalid(self) -> None:
        ring = ring_of({"type": "Polygon", "coordinates": [self.square]})
        self.assertIsNotNone(ring)
        self.assertEqual(len(ring), 5)

        bare = ring_of(self.square)
        self.assertEqual(bare, ring)

        self.assertIsNone(ring_of(None))
        self.assertIsNone(ring_of({"type": "Point", "coordinates": [87.8, 23.2]}))
        self.assertIsNone(ring_of({"type": "Polygon", "coordinates": [[[1, 2]]]}))
        self.assertIsNone(
            ring_of({"type": "Polygon", "coordinates": [[[1, 2], [3, True], [4, 5], [1, 2]]]})
        )

    def test_bbox_and_point_in_ring_concave(self) -> None:
        ring = ring_of(self.square)
        assert ring is not None
        self.assertEqual(bbox_of(ring), (87.859, 23.229, 87.861, 23.231))
        self.assertTrue(point_in_ring(87.860, 23.230, ring))
        self.assertFalse(point_in_ring(87.850, 23.230, ring))

        # L-shaped concave polygon
        ell = [(0.0, 0.0), (2.0, 0.0), (2.0, 1.0), (1.0, 1.0), (1.0, 2.0), (0.0, 2.0), (0.0, 0.0)]
        self.assertTrue(point_in_ring(0.5, 0.5, ell))
        self.assertFalse(point_in_ring(1.5, 1.5, ell))

    def test_utm_epsg_and_projection_accuracy(self) -> None:
        # Bardhaman, West Bengal (~87.86E, 23.23N) -> UTM Zone 45N (EPSG:32645)
        epsg = utm_epsg_for(87.86, 23.23)
        self.assertEqual(epsg, 32645)

        # Central meridian of Zone 45N is 87.0E -> easting must be 500,000 m
        easting, northing = project_lonlat_to_utm(87.0, 0.0, 32645)
        self.assertAlmostEqual(easting, 500_000.0, places=3)
        self.assertAlmostEqual(northing, 0.0, places=3)

        # Southern hemisphere check
        self.assertEqual(utm_epsg_for(87.86, -10.0), 32745)

    def test_load_fields_geojson(self) -> None:
        geojson = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": "f-001",
                    "geometry": {"type": "Polygon", "coordinates": [self.square]},
                    "properties": {
                        "field_id": "f-001",
                        "area_acres": 2.47,
                        "area_hectares": 1.0,
                        "state": "West Bengal",
                        "district": "Bardhaman",
                        "irrigated": True,
                        "quality_flags": {"has_valid_polygon": True},
                    },
                }
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "fields.geojson"
            path.write_text(json.dumps(geojson), encoding="utf-8")
            fields = load_fields_geojson(path)

        self.assertEqual(len(fields), 1)
        self.assertEqual(fields[0].field_id, "f-001")
        self.assertEqual(fields[0].district, "Bardhaman")
        self.assertAlmostEqual(fields[0].center_latitude or 0.0, 23.2298, places=4)
        self.assertAlmostEqual(fields[0].center_longitude or 0.0, 87.8598, places=4)


if __name__ == "__main__":
    unittest.main()
