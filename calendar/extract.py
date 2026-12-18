"""Read one official PDF; emit source rows and their page, never inferred dates."""
import hashlib
import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path

import pdfplumber

DIRECTORY = json.loads((Path(__file__).resolve().parents[1] /
    "src/modules/recommend/districtDirectory.json").read_text())
HEADER = ["Sl. No.", "State", "Name of the district (All districts)", "District code",
          "Crop", "Season", "Sowing Period", "Harvesting period"]
ALIASES = {"orissa": "odisha", "up": "uttar pradesh", "chattisgarh": "chhattisgarh"}


def clean(value):
    return " ".join((value or "").split())


def history(pdf):
    places = {(s.lower(), d.lower()): (state["code"], code, d)
              for s, state in DIRECTORY.items() for d, code in state["districts"].items()}
    rows, skipped = [], 0
    for page in pdf.pages:
        table = page.extract_table()
        if not table or list(map(clean, table[0])) != HEADER:
            raise ValueError(f"Unrecognised PMFBY table on page {page.page_number}")
        for row in table[2:]:
            if len(row) != 8:
                raise ValueError("Changed PMFBY column count")
            serial, state, district, _, crop, season, period, _ = map(clean, row)
            state = state.lower()
            place = places.get((ALIASES.get(state, state), district.lower()))
            if not (serial.isdigit() and place and crop and season and re.search(r"[A-Za-z]", period)):
                skipped += 1
                continue
            rows.append(dict(state=place[0], district=place[1], name=place[2], crop=crop,
                             season=season, period=period, page=page.page_number, position=int(serial)))
        page.close()
    if not rows:
        raise ValueError("No exact state/district matches")
    return dict(issued="2018-09-20", rows=rows, skipped=skipped)


def bulletin(pdf, state, district):
    text = clean(pdf.pages[0].extract_text())
    header = re.search(r"Weather Forecast of District (.+?) \(([^)]+)\) Issued On\s*:\s*(\d{4}-\d\d-\d\d) "
                       r"\(Valid Till 08:30 IST of the next 5 days\)", text, re.I)
    if not header or (header[1].casefold(), header[2].casefold()) != (district.casefold(), state.casefold()):
        raise ValueError("IMD district, state or bulletin format mismatch")
    issued = date.fromisoformat(header[3])
    forecasts = [row for table in pdf.pages[0].extract_tables() for row in table
                 if row and clean(row[0]).casefold() == "warning"]
    clear_forecast = len(forecasts) == 1 and [clean(c).casefold() for c in forecasts[0][1:]] == ["no warning"] * 5
    rules = []
    for page in pdf.pages:
        for table in page.extract_tables():
            if [clean(c) for c in table[0]] != ["Crop (Stage)", "Crop Specific Advisory"]:
                continue
            for stage, advice in table[1:]:
                if not clear_forecast or clean(stage) != "WHEAT (Sowing)":
                    continue
                # This adapter recognises the whole instruction, including water
                # requirements. A changed qualifier must never be discarded.
                full = clean(advice)
                match = re.fullmatch(r"Farmers are advised to prioritize the sowing of late-sown wheat varieties "
                                     r"during the current period\. Recommended varieties include ([^.;:]+)\. (.+)", full)
                if not match or issued.month not in (11, 12, 1) or hashlib.sha256(match[2].encode()).hexdigest() != WHEAT_INSTRUCTION:
                    continue
                varieties = match[1]
                if not all(re.fullmatch(r"(?:Rajendra Genhu(?:-3)?|[A-Z]{2,5}[ -]?\d{2,4})", name.strip())
                           for name in re.split(r",\s*| and ", varieties)):
                    continue
                for variety in re.split(r",\s*| and ", varieties):
                    rules.append(dict(crop="Wheat", season="Rabi", operation="Direct sowing",
                                      irrigation="Irrigated", variety=variety.strip(), page=page.page_number))
    # The bulletin ends at 08:30. The existing field resolver uses whole local
    # days, so omit the final partial day from the actionable interval.
    return dict(issued=str(issued), expires=str(issued + timedelta(days=5)), rows=rules)


WHEAT_INSTRUCTION = "5740e74a6bf47bd554c90949dd4fca4325c3617bebdb60d2c0fce11c6875209a"

if __name__ == "__main__":
    try:
        with pdfplumber.open(sys.argv[2]) as document:
            result = history(document) if sys.argv[1] == "history" else bulletin(document, *sys.argv[3:5])
    except ValueError as error:
        print(error, file=sys.stderr)
        sys.exit(65)
    json.dump(result, sys.stdout)
