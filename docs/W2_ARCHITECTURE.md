# W2 — Mobile Field Data Capture & Offline Sync Architecture

## Overview
Workstream W2 adds mobile field data capture and offline synchronization for Agronavis partner field staff. It preserves all existing W1 farmer modules and GeoJSON export/validation logic without modification.

## Authorization & Data Isolation Model (Migration `0036`)
Normal farmer accounts do not gain partner staff access.

1. **`public.partners`**: Partner organizations (`id`, `name`, `code`, `active`).
2. **`public.partner_staff`**: Maps `auth.users(id)` (`user_id`, unique) to a `partner_id` and `role` (`field_staff | partner_admin`), with `active` flag.
3. **`public.field_staff_assignments`**: Maps `staff_id` + `partner_id` to `farm_fields(id)` with `active` and optional `expires_at`.
4. **`public.field_records` extensions**: Stores `partner_id` and `submitted_by_user_id`. `farmer_id` is always derived server-side from `farm_fields -> farms.farmer_id` (client-supplied farmer IDs are never accepted or trusted).
5. **Defense-in-depth**:
   - Express middleware (`requireAuth` -> `requireTwoFactor` -> `requirePartnerStaff`) rejects non-staff and inactive partners with `403`.
   - Service methods verify active field assignment on `create`, `list` (when filtered by field), `get`, `syncStatus`, and `uploadPhoto`, and reject cross-partner or cross-staff access (IDOR).
   - PostgreSQL RPC `create_field_record_atomic` re-verifies partner staff membership, assignment validity, and field owner inside the database transaction.
   - Row Level Security policies on `partners`, `partner_staff`, `field_staff_assignments`, `field_records`, `field_record_readings`, and `field_record_photos` act as a second line of defense.

## Atomic Persistence & Idempotency (Migrations `0034`–`0037`)
- `create_field_record_atomic` inserts `field_records`, `field_record_readings`, and `field_record_photos` in a single transaction; any failure rolls back all writes.
- Unique constraint on `(farmer_id, client_record_id)` (verified against pre-existing duplicates in `0034` without deleting data).
- On retry or concurrent `23505` unique violation:
  - If the existing row belongs to the same `(partner_id, submitted_by_user_id)` and the canonical **core** payloads match, returns the existing record safely. The random salt and hash are deliberately excluded so a replay after a client crash remains idempotent.
  - Otherwise returns `409 Conflict` without leaking data across partners or staff.
- `0037` revises direct table write grants for `anon`/`authenticated`; only `service_role` can write through the authorized RPC/workflow. RLS remains enabled on all three tables.

## Integrity & Cryptography
- The format is isolated behind the versioned `fieldRecordIntegrityV1` interface in `src/modules/field-records/integrity.ts` and its browser mirror in `web/src/crypto.ts`:
  - `FIELD_RECORD_CANONICAL_FORMAT = agronavis.canonical-json.v1`
  - `FIELD_RECORD_INTEGRITY_VERSION = agronavis.field-record.salted-sha256.v1`
  - See `docs/W2_CANONICAL_FORMAT.md` for the full internal contract and fixed test vector.
- Canonical JSON rules:
  - Lexicographically sorted object keys (UTF-16 code units).
  - `undefined` object properties omitted; `undefined` array elements rejected.
  - Non-finite numbers (`NaN`, `Infinity`, `-Infinity`), `BigInt`, functions, symbols, and non-plain objects rejected; `-0` normalized to `0`.
  - UTF-8 encoding via Node `crypto` (backend) and `TextEncoder` + `crypto.subtle` (browser).
- Version 1 digest: `SHA-256(utf8(salt + canonicalFieldRecordV1(corePayload)))`, where `corePayload` contains only `clientRecordId`, `fieldId`, `consent`, `readings`, `photos`, `capturedAt`, and `location`. It is verified server-side with `crypto.timingSafeEqual`.
- `salt` is stored in PostgreSQL and **never** returned in API responses (`integrity: { algorithm, hash, verified }`).
- **External compatibility blocker**: Official Agronavis canonical JSON vectors and official water-tube agronomy standards were not present in the repository. The v1 contract is an internal deterministic format, not a claim of official compatibility. Reading units (`cm`, `mm`, `m`, `inch`) remain provisional pending maintainer confirmation; domain thresholds are intentionally not implemented.

## Evidence Storage Reliability
- Photos upload to private bucket `field-record-evidence` (`10 MB` max, `image/jpeg | image/png | image/webp`).
- Magic-byte signature + SHA-256 checksum verified before storage write.
- Duplicate upload retries verify the existing storage object's SHA-256 checksum via download before marking `uploaded`.
- Failed DB updates after a fresh upload remove the orphaned storage object best-effort.
- `0037` replaces the direct client `FOR ALL` storage policy with read-only `SELECT` on `field-record-evidence`; only the service-role backend writes, verifies and deletes objects, so clients cannot bypass MIME/checksum checks or delete evidence directly.
- `field_records.sync_status` transitions to `synced` only when all photo rows are `uploaded` with non-null `object_path`, and every DB update checks and surfaces errors. Oversized binaries receive `413` consistently at both the multipart boundary and the service layer.

## Offline-First Mobile Web Application (`/field-app`)
- Built from TypeScript (`web/src/` -> `public/field-app/js/`) with zero extra runtime dependencies.
- **IndexedDB (`agronavis_field_capture_v1`)**: Persists queued records, photo `Blob` binaries, cached assigned fields, and session metadata across browser restarts.
- **Service Worker (`public/field-app/sw.js`)**: Network-first with cache fallback for offline launches (so deployed builds are not pinned to stale JavaScript) while never caching `/api/*`, `/health`, or `/field-app/config.json`.
- **Sync Engine (`web/src/sync.ts`)**:
  - Verifies real server reachability via `GET /health` instead of trusting `navigator.onLine` alone.
  - Single-flight mutex prevents concurrent sync races.
  - Resumes partially synced records (e.g., if offline mid-photo-upload, preserves `serverRecordId` and uploads only remaining photos).
  - Exponential backoff with jitter on network/`429`/`5xx` errors; pauses cleanly on `401` without losing local data; flags `409` conflicts.
   - The `online` event retries immediately with `ignoreBackoff` (while still honouring the auth pause and non-retryable states), so recovery does not wait for the next 15-second timer tick.
   - Draft client id, salt and record timestamp are fixed when capture starts, so the review hash is the exact hash submitted with the queued record.
