import unittest
from unittest.mock import MagicMock

from eo_pipeline.sentinel1 import CDSEClient, Sentinel1Scene, linear_to_db, parse_statistical_entry


class Sentinel1Tests(unittest.TestCase):
    def test_linear_to_db(self) -> None:
        self.assertAlmostEqual(linear_to_db(0.1), -10.0, places=3)
        self.assertAlmostEqual(linear_to_db(0.01), -20.0, places=3)
        with self.assertRaises(ValueError):
            linear_to_db(0.0)

    def test_missing_cdse_credentials_raises(self) -> None:
        client = CDSEClient(client_id="", client_secret="", username="", password="")
        with self.assertRaises(RuntimeError):
            client.authenticate()

    def test_parse_statistical_entry(self) -> None:
        scenes = {
            "2022-07-14": Sentinel1Scene(
                scene_id="S1A_IW_GRDH_1SDV_20220714",
                date="2022-07-14",
                orbit_direction="DESCENDING",
            )
        }
        entry = {
            "interval": {"from": "2022-07-14T00:00:00Z", "to": "2022-07-15T00:00:00Z"},
            "outputs": {
                "vv": {"bands": {"B0": {"stats": {"mean": 0.1, "sampleCount": 120, "noDataCount": 10}}}},
                "vh": {"bands": {"B0": {"stats": {"mean": 0.01, "sampleCount": 120, "noDataCount": 10}}}},
            },
        }
        obs = parse_statistical_entry("field-1", entry, scenes)
        self.assertIsNotNone(obs)
        assert obs is not None
        self.assertEqual(obs.date, "2022-07-14")
        self.assertAlmostEqual(obs.vv_db, -10.0, places=3)
        self.assertAlmostEqual(obs.vh_db, -20.0, places=3)
        self.assertAlmostEqual(obs.vh_vv_db, -10.0, places=3)
        self.assertEqual(obs.pixel_count, 110)
        self.assertEqual(obs.scene_id, "S1A_IW_GRDH_1SDV_20220714")
        self.assertEqual(obs.orbit_direction, "DESCENDING")

    def test_cdse_fetch_polygon_backscatter_mocked(self) -> None:
        session = MagicMock()
        token_resp = MagicMock()
        token_resp.json.return_value = {"access_token": "fake-token"}

        stac_resp = MagicMock()
        stac_resp.json.return_value = {
            "features": [
                {
                    "id": "S1A_IW_GRDH_20170801",
                    "properties": {"datetime": "2017-08-01T00:10:00Z", "sat:orbit_state": "ASCENDING"},
                }
            ],
            "links": [],
        }

        stats_resp = MagicMock()
        stats_resp.json.return_value = {
            "data": [
                {
                    "interval": {"from": "2017-08-01T00:00:00Z", "to": "2017-08-02T00:00:00Z"},
                    "outputs": {
                        "vv": {"bands": {"B0": {"stats": {"mean": 0.03162277, "sampleCount": 64, "noDataCount": 0}}}},
                        "vh": {"bands": {"B0": {"stats": {"mean": 0.00316228, "sampleCount": 64, "noDataCount": 0}}}},
                    },
                }
            ]
        }

        def fake_post(url: str, **kwargs):
            if "openid-connect/token" in url:
                return token_resp
            if "stac/search" in url:
                return stac_resp
            return stats_resp

        session.post.side_effect = fake_post

        client = CDSEClient(client_id="cid", client_secret="csec", session=session)
        ring = [(87.859, 23.229), (87.861, 23.229), (87.861, 23.231), (87.859, 23.231), (87.859, 23.229)]
        polygon = {"type": "Polygon", "coordinates": [list(map(list, ring))]}

        obs = client.fetch_polygon_backscatter(
            field_id="field-1",
            polygon=polygon,
            ring=ring,
            start_date="2017-01-01",
            end_date="2017-12-31",
        )
        self.assertEqual(len(obs), 1)
        self.assertEqual(obs[0].scene_id, "S1A_IW_GRDH_20170801")
        self.assertAlmostEqual(obs[0].vv_db, -15.0, places=2)
        self.assertAlmostEqual(obs[0].vh_db, -25.0, places=2)


if __name__ == "__main__":
    unittest.main()
