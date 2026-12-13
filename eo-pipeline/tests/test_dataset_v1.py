import csv
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from eo_pipeline import COPERNICUS_ATTRIBUTION
from eo_pipeline.cli import main as cli_main
from eo_pipeline.dataset import (
    assign_season,
    build_dataset_v1,
    classify_radar_pass,
    detect_phenology,
    load_thresholds,
)
from eo_pipeline.sentinel1 import Sentinel1Observation
from eo_pipeline.sentinel2 import Sentinel2Observation
from eo_pipeline.series import build_series_rows, write_series

DEFAULT_THRESHOLDS_PATH = Path(__file__).resolve().parents[1] / "config" / "thresholds.toml"


class DatasetV1Tests(unittest.TestCase):
    def test_load_thresholds_from_config(self) -> None:
        cfg = load_thresholds(DEFAULT_THRESHOLDS_PATH)
        self.assertEqual(cfg.radar.flooded_vv_max_db, -14.0)
        self.assertEqual(cfg.radar.drained_vh_min_db, -18.5)
        self.assertEqual(cfg.quality.min_radar_passes_per_season, 6)

    def test_assign_season_kharif_and_rabi(self) -> None:
        cfg = load_thresholds(DEFAULT_THRESHOLDS_PATH)
        self.assertEqual(assign_season("2024-07-15", cfg), "2024_kharif")
        self.assertEqual(assign_season("2024-12-10", cfg), "2024_25_rabi")
        self.assertEqual(assign_season("2025-03-02", cfg), "2024_25_rabi")

    def test_classify_radar_pass_uses_config_thresholds(self) -> None:
        cfg = load_thresholds(DEFAULT_THRESHOLDS_PATH)
        self.assertEqual(classify_radar_pass(-15.2, -22.5, 40, cfg), "flooded")
        self.assertEqual(classify_radar_pass(-10.5, -17.0, 40, cfg), "drained")
        self.assertEqual(classify_radar_pass(-13.0, -19.5, 40, cfg), "transitional")
        self.assertEqual(classify_radar_pass(-15.2, -22.5, 2, cfg), "low_pixel_count")

    def test_detect_phenology_finds_transplanting_and_harvest(self) -> None:
        cfg = load_thresholds(DEFAULT_THRESHOLDS_PATH)
        curve = [
            ("2024-06-25", 0.16),
            ("2024-07-05", 0.22),  # flooded transplanting basin
            ("2024-08-01", 0.52),
            ("2024-09-10", 0.74),  # canopy peak
            ("2024-10-15", 0.58),
            ("2024-11-05", 0.31),  # post-peak harvest drop
        ]
        phen = detect_phenology(curve, cfg)
        self.assertEqual(phen.transplanting_date, "2024-07-05")
        self.assertEqual(phen.harvest_date, "2024-11-05")
        self.assertEqual(phen.peak_ndvi, 0.74)

    def test_build_and_freeze_dataset_v1_reproducible_sha256_and_datacard(self) -> None:
        geojson = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": "field-001",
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
                        "field_id": "field-001",
                        "area_acres": 2.47,
                        "area_hectares": 1.0,
                        "state": "West Bengal",
                        "district": "Bardhaman",
                    },
                }
            ],
        }
        s1 = [
            Sentinel1Observation("field-001", "2024-07-06", -15.5, -23.0, -7.5, 64, "S1_A"),
            Sentinel1Observation("field-001", "2024-08-11", -10.8, -17.5, -6.7, 64, "S1_B"),
            Sentinel1Observation("field-001", "2024-09-04", -14.8, -22.2, -7.4, 64, "S1_C"),
        ]
        s2 = [
            Sentinel2Observation("field-001", "2024-07-05", 0.21, 90, 5.0, "S2_A"),
            Sentinel2Observation("field-001", "2024-09-10", 0.76, 95, 2.0, "S2_B"),
            Sentinel2Observation("field-001", "2024-11-08", 0.30, 88, 6.0, "S2_C"),
        ]

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fields_path = tmp_path / "fields_w1.geojson"
            fields_path.write_text(json.dumps(geojson), encoding="utf-8")

            series_dir = tmp_path / "series"
            write_series(build_series_rows(s2, s1), series_dir / "field-001.csv", fmt="csv")

            out_dir = tmp_path / "v1"
            rc = cli_main(
                [
                    "dataset-v1",
                    "--fields",
                    str(fields_path),
                    "--series-dir",
                    str(series_dir),
                    "--config",
                    str(DEFAULT_THRESHOLDS_PATH),
                    "--out-dir",
                    str(out_dir),
                ]
            )
            self.assertEqual(rc, 0)

            passes_csv = out_dir / "passes_v1.csv"
            seasons_csv = out_dir / "seasons_v1.csv"
            data_card = out_dir / "DATA_CARD.md"
            sums_file = out_dir / "SHA256SUMS.txt"
            manifest_file = out_dir / "MANIFEST_v1.json"

            for f in (passes_csv, seasons_csv, data_card, sums_file, manifest_file):
                self.assertTrue(f.exists(), f"Missing frozen output {f.name}")

            with seasons_csv.open(encoding="utf-8") as fh:
                seasons = list(csv.DictReader(fh))
            self.assertEqual(len(seasons), 1)
            self.assertEqual(seasons[0]["district"], "Bardhaman")
            self.assertEqual(seasons[0]["area_acres"], "2.47")
            self.assertEqual(seasons[0]["transplanting_date"], "2024-07-05")
            self.assertEqual(seasons[0]["harvest_date"], "2024-11-08")
            self.assertEqual(seasons[0]["flooded_passes"], "2")
            self.assertEqual(seasons[0]["drained_passes"], "1")
            self.assertEqual(seasons[0]["radar_gap_flag"], "True")  # 3 < 6 passes
            self.assertEqual(seasons[0]["attribution"], COPERNICUS_ATTRIBUTION)

            # Verify SHA-256 sums match actual file bytes
            manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
            for fname, expected_hash in manifest["files"].items():
                actual_hash = hashlib.sha256((out_dir / fname).read_bytes()).hexdigest()
                self.assertEqual(actual_hash, expected_hash)

            # Verify Data Card documents columns, attribution, and radar gap
            card_text = data_card.read_text(encoding="utf-8")
            self.assertIn(COPERNICUS_ATTRIBUTION, card_text)
            self.assertIn("radar_gap_flag", card_text)
            self.assertIn("1 of 1 field-seasons flagged", card_text)

            # Determinism: re-running produces identical SHA-256 hashes
            out_dir2 = tmp_path / "v1_repeat"
            manifest2 = build_dataset_v1(fields_path, series_dir, DEFAULT_THRESHOLDS_PATH, out_dir2)
            self.assertEqual(manifest["files"], manifest2["files"])


if __name__ == "__main__":
    unittest.main()
