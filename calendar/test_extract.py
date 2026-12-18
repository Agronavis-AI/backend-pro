import unittest
from types import SimpleNamespace

from extract import HEADER, bulletin, history


class CalendarExtraction(unittest.TestCase):
    def document(self, header, rows):
        page = SimpleNamespace(page_number=1, extract_text=lambda: header,
                               extract_tables=lambda: [rows], extract_table=lambda: rows,
                               close=lambda: None)
        return SimpleNamespace(pages=[page])

    def test_match_district_by_name_and_keep_reference_precision(self):
        data = [HEADER, [], ["1", "Bihar", "Supaul", "999", "Rice", "Kharif", "June to July", ""],
                ["2", "Bihar", "Former district", "223", "Rice", "Kharif", "June to July", ""]]
        edition = history(self.document("", data))
        self.assertEqual(edition["skipped"], 1)
        self.assertEqual(edition["rows"][0]["district"], 223)
        self.assertEqual(edition["rows"][0]["period"], "June to July")
        self.assertNotIn("expires", edition)

    def test_imd_location_and_operation(self):
        header = ("Weather Forecast of District 24-PARAGANAS-NORTH (West Bengal) Issued On : "
                  "2026-12-29 (Valid Till 08:30 IST of the next 5 days)")
        rows = [["Crop (Stage)", "Crop Specific Advisory"], ["RICE (Harvesting)", "Harvest"],
                ["WHEAT (Sowing)", "Delay sowing until water becomes available."]]
        pdf = self.document(header, rows)
        parsed = bulletin(pdf, "West Bengal", "24-PARAGANAS-NORTH")
        self.assertEqual(parsed, dict(issued="2026-12-29", expires="2027-01-03", rows=[]))
        with self.assertRaises(ValueError):
            bulletin(pdf, "West Bengal", "Jalpaiguri")
