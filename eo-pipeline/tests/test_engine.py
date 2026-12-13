import csv
import json
import tempfile
import unittest
from pathlib import Path

from engine import (
    calculate_field_season_credits,
    compute_salted_record_hash,
    load_factors,
    run_credit_suite,
)
from eo_pipeline import COPERNICUS_ATTRIBUTION
from eo_pipeline.cli import main as cli_main

FACTORS_PATH = Path(__file__).resolve().parents[1] / "config" / "factors.toml"


class CarbonEngineTests(unittest.TestCase):
    def test_load_factors_from_toml(self) -> None:
        factors = load_factors(FACTORS_PATH)
        self.assertEqual(factors.methodology_code, "BEE_BM_AG04_002")
        self.assertEqual(factors.water_regimes["continuous"], 1.0)
        self.assertEqual(factors.water_regimes["single_aeration"], 0.71)
        self.assertEqual(factors.water_regimes["multiple_aeration"], 0.55)

    def test_regime_calculations_and_organic_scaling(self) -> None:
        factors = load_factors(FACTORS_PATH)
        salt = "unit-test-salt-value"

        cont = calculate_field_season_credits(
            field_id="field-1",
            season="2024_kharif",
            area_ha=1.0,
            water_regime="continuous",
            factors=factors,
            salt=salt,
            cultivation_days=100,
        )
        # Baseline: 1.30 * 1.0 * 1.0 * 1.0 * 1.0 * 100 * 0.001 * 28 = 3.64 tCO2e
        self.assertAlmostEqual(cont.baseline_tco2e, 3.64, places=5)
        self.assertAlmostEqual(cont.project_tco2e, 3.64, places=5)
        self.assertEqual(cont.net_credits_tco2e, 0.0)

        single = calculate_field_season_credits(
            field_id="field-1",
            season="2024_kharif",
            area_ha=1.0,
            water_regime="single_aeration",
            factors=factors,
            salt=salt,
            cultivation_days=100,
        )
        # Gross reduction = 3.64 * (1 - 0.71) = 1.0556; net after 15% deductions = 0.89726
        self.assertAlmostEqual(single.gross_reduction_tco2e, 1.0556, places=4)
        self.assertAlmostEqual(single.net_credits_tco2e, 0.89726, places=4)

        multi = calculate_field_season_credits(
            field_id="field-1",
            season="2024_kharif",
            area_ha=1.0,
            water_regime="multiple_aeration",
            factors=factors,
            salt=salt,
            cultivation_days=100,
        )
        self.assertGreater(multi.net_credits_tco2e, single.net_credits_tco2e)

        # Organic amendment increases SFo > 1
        amended = calculate_field_season_credits(
            field_id="field-1",
            season="2024_kharif",
            area_ha=1.0,
            water_regime="multiple_aeration",
            factors=factors,
            salt=salt,
            cultivation_days=100,
            organic_amendment_type="straw_short",
            organic_amendment_t_per_ha=2.0,
        )
        self.assertGreater(amended.sf_o, 1.0)
        self.assertGreater(amended.baseline_tco2e, multi.baseline_tco2e)

    def test_salted_record_hash_properties(self) -> None:
        h1 = compute_salted_record_hash({"a": 1, "b": 2}, "salt-one")
        h2 = compute_salted_record_hash({"b": 2, "a": 1}, "salt-one")
        h3 = compute_salted_record_hash({"a": 1, "b": 2}, "salt-two")
        self.assertEqual(h1, h2)
        self.assertNotEqual(h1, h3)
        self.assertEqual(len(h1), 64)
        with self.assertRaises(ValueError):
            compute_salted_record_hash({"a": 1}, " ")

    def test_engine_run_cli_generates_all_regime_and_sensitivity_tables(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            seasons_csv = tmp_path / "seasons_v1.csv"
            seasons_csv.write_text(
                "\n".join(
                    [
                        "field_id,season,area_acres,area_hectares,district,state,transplanting_date,harvest_date",
                        "field-001,2024_kharif,2.471,1.0,Bardhaman,West Bengal,2024-07-05,2024-11-02",
                        "field-002,2024_kharif,4.942,2.0,Ludhiana,Punjab,,",
                    ]
                )
                + "\n",
                encoding="utf-8",
            )
            out_dir = tmp_path / "credits"
            rc = cli_main(
                [
                    "engine-run",
                    "--seasons",
                    str(seasons_csv),
                    "--factors",
                    str(FACTORS_PATH),
                    "--salt",
                    "test-salt-123",
                    "--out-dir",
                    str(out_dir),
                ]
            )
            self.assertEqual(rc, 0)

            credits_csv = out_dir / "credits_by_regime.csv"
            summary_csv = out_dir / "credits_summary_by_regime.csv"
            sens_csv = out_dir / "factor_sensitivity.csv"
            manifest_json = out_dir / "RUN_MANIFEST.json"

            for f in (credits_csv, summary_csv, sens_csv, manifest_json):
                self.assertTrue(f.exists())

            with credits_csv.open(encoding="utf-8") as fh:
                credit_rows = list(csv.DictReader(fh))
            # 2 field-seasons x 3 regimes = 6 rows
            self.assertEqual(len(credit_rows), 6)
            self.assertTrue(all(r["attribution"] == COPERNICUS_ATTRIBUTION for r in credit_rows))
            self.assertTrue(all(len(r["record_hash"]) == 64 for r in credit_rows))

            with summary_csv.open(encoding="utf-8") as fh:
                summary_rows = list(csv.DictReader(fh))
            self.assertEqual(
                [r["water_regime"] for r in summary_rows],
                ["continuous", "single_aeration", "multiple_aeration"],
            )

            with sens_csv.open(encoding="utf-8") as fh:
                sens_rows = list(csv.DictReader(fh))
            self.assertGreater(len(sens_rows), 10)
            params = {r["parameter"] for r in sens_rows}
            self.assertEqual(params, {"ef_c", "sf_w", "gwp_ch4", "cultivation_days_delta"})

            manifest = json.loads(manifest_json.read_text(encoding="utf-8"))
            self.assertEqual(manifest["attribution"], COPERNICUS_ATTRIBUTION)

            # Reproducibility check
            out_dir2 = tmp_path / "credits2"
            manifest2 = run_credit_suite(seasons_csv, FACTORS_PATH, out_dir2, salt="test-salt-123")
            self.assertEqual(manifest["files"], manifest2["files"])


if __name__ == "__main__":
    unittest.main()
