# Merge-Ready Handover Note for `backend-pro` (B5)

This note documents everything added on the `eo-pipeline` branch so Karan can review, merge, configure secrets, and run without assistance.

## 1. What Goes Where in `backend-pro`

### Database Migration
- `supabase/migrations/0036_sentinel1_drainage.sql`
  - Adds `farm_fields.is_partner` (`boolean`, default `false`) + partial index `idx_farm_fields_partner`.
  - Creates `public.sentinel1_readings` with RLS (`s1_select_own`) storing daily VV/VH backscatter (dB), `water_flag`, `drainage_event`, `pixels`, `scene_id`, and `orbit_direction`.
  - Creates `public.field_records` with RLS (`field_records_own`) implementing the agreed W2 field-records contract.

### TypeScript API & Background Jobs (`src/`)
- `src/modules/satellite/fieldExport.ts` + `src/jobs/export-fields.cli.ts` (`npm run export:fields`): W1 PII-free GeoJSON export of `farm_fields`.
- `src/modules/satellite/sentinel1.service.ts`: CDSE Sentinel-1 client, water-state classifier, drainage transition detector, `storedDrainageFor`, and `partnerMonitoringFeed`.
- `src/modules/satellite/fieldRecord.service.ts` + `src/modules/satellite/satellite.schema.ts`: W2 field-records persistence + Zod validation.
- `src/modules/satellite/satellite.controller.ts` & `src/modules/satellite/satellite.routes.ts`:
  - `GET /api/v1/satellite/drainage/field/:fieldId`
  - `GET /api/v1/satellite/monitoring/partner`
  - `GET /api/v1/satellite/field-records/:fieldId`
  - `POST /api/v1/satellite/field-records`
- `src/jobs/sentinel1.job.ts`, `src/jobs/sentinel1.cli.ts` (`npm run sync:s1`), `src/jobs/index.ts`: Scheduled every 12h (`S1_SYNC_CRON`, default `0 */12 * * *`).
- `src/types/database.types.ts` & `src/types/api.types.ts`: Contract types (also mirrored in `Agronavis-App/packages/shared-types`).

### Python EO Pipeline & Carbon Engine (`eo-pipeline/`)
- `eo-pipeline/eo_pipeline/`: `geometry.py`, `sentinel2.py`, `sentinel1.py`, `series.py`, `dataset.py`, `cli.py`.
- `eo-pipeline/engine/`: `factors.py`, `bm_ag04_002.py`, `runner.py` (BEE BM AG04.002).
- `eo-pipeline/config/`: `thresholds.toml` (radar/phenology thresholds) and `factors.toml` (emission factors).
- `eo-pipeline/schemas/`: `field_record_w2.schema.json` and `credit_record.schema.json`.
- `eo-pipeline/tests/`: `test_geometry.py`, `test_sentinel1.py`, `test_sentinel2.py`, `test_series_and_cli.py`, `test_dataset_v1.py`, `test_engine.py`.

## 2. Environment Variables & Secrets Required

| Variable | Where Needed | Purpose |
|---|---|---|
| `CDSE_CLIENT_ID` | Render / GitHub Actions / EO runner | Copernicus Data Space OAuth2 client ID |
| `CDSE_CLIENT_SECRET` | Render / GitHub Actions / EO runner | Copernicus Data Space OAuth2 client secret |
| `CDSE_USERNAME` / `CDSE_PASSWORD` | Optional fallback | Used only if OAuth client credentials are omitted |
| `CARBON_HASH_SALT` | EO runner / GitHub Secrets | Secret salt for HMAC-SHA256 credit record hashes |
| `S1_SYNC_CRON` | `backend-pro` (optional) | Cron expression (default `0 */12 * * *`) |
| `S1_FLOODED_VV_MAX_DB`, `S1_FLOODED_VH_MAX_DB`, `S1_DRAINED_VV_MIN_DB`, `S1_DRAINED_VH_MIN_DB`, `S1_MIN_PIXELS` | `backend-pro` (optional) | Override radar drainage thresholds without editing code |

Already declared in `.env.example`, `src/config/env.ts`, and `render.yaml` (`CDSE_CLIENT_ID`, `CDSE_CLIENT_SECRET`).

## 3. Merge & Verification Checklist

1. Apply database migration: `npm run db:push` (or run `supabase/migrations/0036_sentinel1_drainage.sql`).
2. Mark partner fields in `farm_fields` (`UPDATE public.farm_fields SET is_partner = true WHERE id IN (...);`).
3. Verify Node/TS checks: `npm run verify && npm run build`.
4. Verify Python EO & engine suite: `PYTHONPATH=eo-pipeline python3 -m unittest discover -s eo-pipeline/tests -v`.
5. Confirm all outputs retain `"Contains modified Copernicus Sentinel data"` and contain zero farmer PII.
