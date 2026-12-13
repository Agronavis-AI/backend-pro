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

## Tests

```bash
PYTHONPATH=eo-pipeline python3 -m unittest discover -s eo-pipeline/tests -v
```
