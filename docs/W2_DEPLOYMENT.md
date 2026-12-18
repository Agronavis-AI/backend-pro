# W2 — Deployment, Migration & Operations Runbook

## 1. Environment Variables
Validate and configure these variables in `.env` (local) or Render/hosting dashboard (staging/production). Never commit `.env` or service-role secrets.

Required:
- `NODE_ENV=production`
- `APP_ENV=staging` (or `production` when authorized)
- `SUPABASE_URL=https://<project-ref>.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY=<service-role-key>`
- `ALLOWED_ORIGINS=https://<your-frontend-origin>`

Recommended for W2 Mobile Web App (`/field-app`):
- `SUPABASE_ANON_KEY=<public-anon-key>` — allows partner staff email/password login via Supabase Auth in `/field-app`.
- `SUPABASE_JWT_SECRET=<jwt-secret>` — only if project still issues legacy HS256 JWTs.

## 2. Production Build Verification
```bash
npm ci --include=dev
npm run verify   # typecheck (backend + web), biome lint, jest test suite
npm run build    # compiles dist/ (backend) and public/field-app/js/ (frontend)
npm prune --omit=dev
npm start        # runs node dist/server.js
```

## 3. Database Migration Sequence (Manual Operator Action)
Do **not** run destructive resets (`db reset`) against shared/production databases. Apply W2 migrations in order (`0033` -> `0034` -> `0035` -> `0036` -> `0037`) after backing up:

1. `supabase/migrations/0033_field_records.sql` — creates `field_records`, `field_record_readings`, `field_record_photos`, RLS policies, and `field-record-evidence` private bucket.
2. `supabase/migrations/0034_field_record_idempotency.sql` — checks for pre-existing `(farmer_id, client_record_id)` duplicates (aborts without deleting if found) and creates `field_records_farmer_client_record_uidx`.
3. `supabase/migrations/0035_atomic_field_record_creation.sql` — creates `create_field_record_atomic` RPC.
4. `supabase/migrations/0036_partner_staff_authorization.sql` — creates `partners`, `partner_staff`, `field_staff_assignments`, adds `partner_id`/`submitted_by_user_id` to `field_records`, updates RLS, and replaces `create_field_record_atomic` with staff/assignment enforcement.
5. `supabase/migrations/0037_field_record_write_permissions.sql` — revokes direct client writes on all field-record tables, keeps RLS-protected `SELECT` for `authenticated`, grants backend table write access only to `service_role`, and makes the evidence-bucket storage policy read-only for clients.

After applying migrations, regenerate types if linked (`npm run db:types`) or verify against `src/types/database.types.ts`. The internal canonical JSON/salted-hash contract and its fixed vector are documented in `docs/W2_CANONICAL_FORMAT.md`.

## 4. Storage Bucket Setup Verification
Verify in Supabase Dashboard -> Storage:
- Bucket `field-record-evidence` exists and is **Private** (`public = false`).
- `file_size_limit` = `10485760` (10 MB).
- `allowed_mime_types` = `['image/jpeg', 'image/png', 'image/webp']`.
- Storage RLS policy `field_record_evidence_own` restricts direct object access to `(storage.foldername(name))[1] = auth.uid()::text`.

## 5. Provisioning Partner Staff & Assignments (Staging / Test)
To authorize a partner field staff user:
1. Create a Supabase Auth user (`auth.users`).
2. Insert partner org into `public.partners` (`name`, `code`, `active = true`).
3. Insert staff link into `public.partner_staff` (`partner_id`, `user_id`, `role = 'field_staff'`, `active = true`).
4. Assign target fields in `public.field_staff_assignments` (`partner_id`, `staff_id`, `field_id`, `active = true`).

## 6. Health Checks & Monitoring
- **Liveness**: `GET /health` (configured in `render.yaml` `healthCheckPath: /health`).
- **Readiness**: `GET /health/ready` — verifies Postgres `partners` table access and `field-record-evidence` bucket reachability (`200 ready` or `503 degraded`).
- **Logging**: Winston JSON logs include `requestId` (`x-request-id` header), `staffId`, `partnerId`, `recordId`, `fieldId` — salts, tokens, and raw photo buffers are never logged.
- **Recommended alerts**:
  - Alert on `GET /health/ready` returning `503`.
  - Alert on elevated `5xx` rate or `409 Conflict` spikes on `/api/v1/field-records`.
  - Monitor `field_records` rows stuck in `sync_status IN ('pending', 'uploading')` older than 24h.

## 7. Rollback Procedure
1. **Application rollback**: Redeploy previous known-good release/commit in Render (`dist/` + `public/field-app/`). Because `0033`–`0036` are additive, W1 endpoints remain unaffected.
2. **Disable W2 writes safely (if needed)**: Set `active = false` on affected rows in `public.partners` or `public.partner_staff` to immediately block W2 ingestion without dropping data.
3. **Database rollback**: Avoid `DROP TABLE` on live data; only drop `create_field_record_atomic` or revoke execute if emergency mitigation is required.
