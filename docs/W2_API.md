# W2 — Field Records API Documentation

Base URL: `/api/v1/field-records`

All routes require:
1. `requireAuth` — valid Supabase Auth Bearer JWT.
2. `standardLimiter` — 240 req/min for GET, 60 req/min for POST (plus `uploadLimiter`: 15 req/min on photo uploads).
3. `requireTwoFactor` — enforced if the user account has 2FA enabled.
4. `requirePartnerStaff` — user must have an active row in `public.partner_staff` linked to an active `public.partners` row. Normal farmers receive `403 FORBIDDEN`.

All responses use the standard Agronavis envelope:
- Success: `{ "success": true, "data": ..., "meta"?: { "count", "page", "pageSize" } }`
- Error: `{ "success": false, "error": "...", "code": "...", "details"?: ... }`

---

## Endpoints

### `GET /api/v1/field-records/me`
Returns the authenticated partner staff member's context (`staffId`, `userId`, `partnerId`, `partnerName`, `partnerCode`, `role`).

### `GET /api/v1/field-records/assignments`
Lists fields currently assigned to the authenticated staff member (active, non-expired `field_staff_assignments` rows). Does not expose farmer personal data (email, phone, 2FA, etc.).

Query params:
- `page` (integer, 1–1000, default `1`)
- `pageSize` (integer, 1–200, default `50`)

### `GET /api/v1/field-records`
Lists field records accessible to the authenticated partner staff member, paginated. `field_staff` only see records they submitted (`submitted_by_user_id`); `partner_admin` see records within their `partner_id`.

Query params:
- `page` (integer, 1–1000, default `1`)
- `pageSize` (integer, 1–100, default `20`)
- `fieldId` (UUID, optional — for `field_staff`, verifies active assignment to that field)
- `syncStatus` (`pending | uploading | synced | validation_failed`, optional)

### `POST /api/v1/field-records`
Atomically creates a field record, its water-tube readings, and its photo metadata via PostgreSQL RPC `create_field_record_atomic`.

Request body (`2mb` JSON limit):
- `clientRecordId` (string, 1–128 chars)
- `fieldId` (UUID — must be actively assigned to the calling staff member)
- `consent`: `{ obtained: true, capturedAt: ISO-8601, method: string (1–100) }` — mandatory affirmative consent
- `readings` (array, max 100): `[{ readingType, value (finite number), unit, capturedAt?, metadata? }]`
- `photos` (array, max 20, unique `localPhotoId`): `[{ localPhotoId, capturedAt, latitude, longitude, accuracyMeters, contentType ('image/jpeg' | 'image/png' | 'image/webp'), checksum (64-char SHA-256 hex) }]`
- `capturedAt` (ISO-8601)
- `location`: `{ latitude, longitude, accuracyMeters, capturedAt }`
- `integrity`: `{ algorithm: 'SHA-256', salt (32–128 chars), hash (64-char SHA-256 hex) }`. Salt and hash follow the versioned internal contract in `docs/W2_CANONICAL_FORMAT.md`; the digest covers the canonical core record only, never `integrity` itself.

Behavior & status codes:
- `201 Created`: Record created atomically (or identical idempotent retry returned). `integrity.salt` is **never** returned in any API response.
- `400 Bad Request`: Validation failure, non-affirmative consent, or salted SHA-256 hash mismatch.
- `401 Unauthorized`: Missing/invalid bearer token.
- `403 Forbidden`: Not active partner staff, unassigned/expired field, or 2FA required.
- `409 Conflict`: `clientRecordId` already used with different payload data or reserved by another staff/partner.

### `GET /api/v1/field-records/:id`
Retrieves a single field record by UUID. Enforces `partner_id`, `submitted_by_user_id` (for `field_staff`), and active field assignment.

### `GET /api/v1/field-records/:id/sync-status`
Returns `{ id, syncStatus, photos }` for tracking evidence upload state. Same authorization rules as `GET /:id`.

### `POST /api/v1/field-records/:id/photos/:localPhotoId`
Uploads a photo binary (`multipart/form-data`, field name `file`, max `10 MB`) to private bucket `field-record-evidence` at path `${staffUserId}/${recordId}/${localPhotoId}.${ext}`.

Validations:
- Matches declared `contentType` and checks image file magic bytes (JPEG, PNG, WebP).
- Computes SHA-256 checksum of uploaded bytes and verifies exact match with submitted metadata `checksum`.
- On duplicate upload retry (storage already exists), downloads the existing object and verifies its SHA-256 checksum matches `photo.checksum` before marking `uploaded` (`409 Conflict` on mismatch).
- Updates `field_records.sync_status` to `'synced'` only when **all** photo rows for the record have `upload_status = 'uploaded'` and a non-null `object_path`.
- Returns `413 Payload Too Large` when file exceeds 10 MB, and `502 Upstream Failure` on transient storage upload/verification failures so offline clients safely retry.

---

## Health & Web App Support Endpoints

- `GET /health`: Fast liveness probe (`200 OK`) for load balancers and keepalive.
- `GET /health/ready`: Readiness probe checking database (`partners` table) and private `field-record-evidence` storage bucket (`200 OK` or `503 Service Unavailable`).
- `GET /field-app/config.json`: Public client config (`supabaseUrl`, `supabaseAnonKey`, `apiBase`) with `Cache-Control: no-store`. Never exposes `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_JWT_SECRET`.
- `GET /field-app/*`: Serves the offline-first mobile web PWA (`public/field-app/`).
