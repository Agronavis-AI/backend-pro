# Agronavis EO Pipeline (`eo-pipeline`)

Satellite data pipeline and rice carbon MRV engine for Agronavis.

All outputs include the required attribution:
`Contains modified Copernicus Sentinel data`

## Setup

```bash
cd eo-pipeline
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[geo,dev]"
```

Configure Copernicus Data Space Ecosystem (CDSE) credentials via environment variables (never commit keys or passwords):

```bash
export CDSE_CLIENT_ID=...
export CDSE_CLIENT_SECRET=...
# or:
export CDSE_USERNAME=...
export CDSE_PASSWORD=...
```

## B1: Fetch Radar (Sentinel-1) & Greenness (Sentinel-2) per Field

1. Export a clean PII-free W1 GeoJSON from `agronavis-backend-pro`:

```bash
npm run export:fields -- --out eo-pipeline/data/fields_w1.geojson
```

2. Fetch any field's (or all fields') radar & greenness series back to 2017 with one command:

```bash
PYTHONPATH=eo-pipeline python3 -m eo_pipeline fetch \
  --fields eo-pipeline/data/fields_w1.geojson \
  --field-id <FIELD_UUID> \
  --start 2017-01-01 \
  --format csv \
  --out-dir eo-pipeline/data/series
```

Use `--all` to run all valid fields in the GeoJSON, or `--format parquet` when `pyarrow` is installed.

## B2: Build Frozen Dataset v1 + SHA-256 Hashes (W3)

Radar and phenology thresholds live in `eo-pipeline/config/thresholds.toml` (never hardcoded).

```bash
PYTHONPATH=eo-pipeline python3 -m eo_pipeline dataset-v1 \
  --fields eo-pipeline/data/fields_w1.geojson \
  --series-dir eo-pipeline/data/series \
  --config eo-pipeline/config/thresholds.toml \
  --out-dir eo-pipeline/dist/v1
```

Outputs in `eo-pipeline/dist/v1/`:
- `passes_v1.csv` — pass-level NDVI + VV/VH + config-driven `water_flag` + area & district
- `seasons_v1.csv` — per field-season summary (transplanting/harvest dates, flooded/drained counts, `radar_gap_flag`)
- `DATA_CARD.md` — column dictionary, threshold snapshot, attribution, and known gaps
- `SHA256SUMS.txt` & `MANIFEST_v1.json` — deterministic SHA-256 hashes for Web3 publishing (W3)

The agreed PII-free W2 field-record JSON schema lives at `eo-pipeline/schemas/field_record_w2.schema.json`.

## B3: BM AG04.002 Carbon Credit Runs & Sensitivity Checks

Every emission factor is configured in `eo-pipeline/config/factors.toml`. Set `CARBON_HASH_SALT` in your environment before running:

```bash
export CARBON_HASH_SALT="replace-with-secret-salt"
PYTHONPATH=eo-pipeline python3 -m eo_pipeline engine-run \
  --seasons eo-pipeline/dist/v1/seasons_v1.csv \
  --factors eo-pipeline/config/factors.toml \
  --out-dir eo-pipeline/dist/credits
```

Outputs in `eo-pipeline/dist/credits/`:
- `credits_by_regime.csv` — credits per `(field_id, season)` across `continuous`, `single_aeration`, and `multiple_aeration` with salted SHA-256 `record_hash`
- `credits_summary_by_regime.csv` — aggregate totals per water regime
- `factor_sensitivity.csv` — one-at-a-time sensitivity tables for `ef_c`, `sf_w`, `gwp_ch4`, and `cultivation_days`
- `RUN_MANIFEST.json` — attribution and SHA-256 checksums for every output table

## Tests

```bash
PYTHONPATH=eo-pipeline python3 -m unittest discover -s eo-pipeline/tests -v
```
