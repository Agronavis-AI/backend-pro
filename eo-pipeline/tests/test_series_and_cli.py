import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from eo_pipeline import COPERNICUS_ATTRIBUTION
from eo_pipeline.cli import main as cli_main
from eo_pipeline.sentinel1 import Sentinel1Observation
from eo_pipeline.sentinel2 import Sentinel2Observation
from eo_pipeline.series import SeriesRow, build_series_rows, write_series


class SeriesAndCliTests(unittest.TestCase):
    def test_build_and_write_csv_with_attribution(self) -> None:
        s2 = [Sentinel2Observation("f1", "2024-09-05", 0.62, 120, 4.0, "S2_001")]
        s1 = [Sentinel1Observation("f1", "2024-09-02", -11.5, -19.2, -7.7, 96, "S1_001", "DESCENDING")]

        rows = build_series_rows(s2, s1)
        self.assertEqual([r.date for r in rows], ["2024-09-02", "2024-09-05"])

        with tempfile.TemporaryDirectory() as tmp:
            out_csv = Path(tmp) / "f1.csv"
            write_series(rows, out_csv, fmt="csv")
            self.assertTrue(out_csv.exists())
            with out_csv.open(encoding="utf-8") as fh:
                parsed = list(csv.DictReader(fh))
            self.assertEqual(len(parsed), 2)
            self.assertEqual(parsed[0]["attribution"], COPERNICUS_ATTRIBUTION)
            self.assertEqual(parsed[0]["vv_db"], "-11.5")
            self.assertEqual(parsed[1]["ndvi"], "0.62")

            meta = json.loads((Path(tmp) / "f1.csv.meta.json").read_text(encoding="utf-8"))
            self.assertEqual(meta["attribution"], COPERNICUS_ATTRIBUTION)

    def test_cli_fetch_single_command_produces_field_series(self) -> None:
        geojson = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": "field-99",
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [
                            [
                                [87.859, 23.229],
                                [87.861, 23.229],
                                [87.861, 23.231],
                                [87.859, 23.231],
                                [87.859, 23.229],
                            ]
                        ],
                    },
                    "properties": {
                        "field_id": "field-99",
                        "area_acres": 2.0,
                        "state": "West Bengal",
                        "district": "Bardhaman",
                    },
                }
            ],
        }
        mock_rows = [
            SeriesRow("field-99", "2017-07-10", "sentinel-1-grd", None, -14.2, -22.1, -7.9, 80, None, "S1_2017", "ASCENDING"),
            SeriesRow("field-99", "2017-07-15", "sentinel-2-l2a", 0.51, None, None, None, 100, 3.0, "S2_2017", None),
        ]

        with tempfile.TemporaryDirectory() as tmp:
            fields_path = Path(tmp) / "fields_w1.geojson"
            fields_path.write_text(json.dumps(geojson), encoding="utf-8")
            out_dir = Path(tmp) / "out"

            with patch("eo_pipeline.cli.fetch_field_series", return_value=mock_rows):
                rc = cli_main(
                    [
                        "fetch",
                        "--fields",
                        str(fields_path),
                        "--field-id",
                        "field-99",
                        "--start",
                        "2017-01-01",
                        "--format",
                        "csv",
                        "--out-dir",
                        str(out_dir),
                    ]
                )
            self.assertEqual(rc, 0)
            self.assertTrue((out_dir / "field-99.csv").exists())


if __name__ == "__main__":
    unittest.main()
