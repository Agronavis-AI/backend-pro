# Agronavis API

One service, two callers:

| Caller | Paths |
| --- | --- |
| **The app** (Play Store) | `/api/v1/farmers`, `/farms`, `/soil`, `/weather`, `/fires`, `/satellite`, `/market`, `/community`, `/notifications`, … |
| **The website** (agronavis.in) | `/api/contact`, `/demo`, `/newsletter`, `/careers`, `/account-deletion`, `/openings` |

Website routes are also mounted at `/api/v1/web/*`. The bare `/api/*` paths are
what the site calls today and keep working.

## Run it

```bash
cp .env.example .env     # fill in Supabase at minimum
npm install
npm run dev              # :3001
npm run verify           # typecheck + lint + 280 tests
```

## Two things to know

**App routes require auth.** Every router mounts `requireAuth` and
`requireTwoFactor`. The website router deliberately does not — nobody signs in
to send a contact form — so those are the only unauthenticated writes here,
rate limited to 5 per 10 minutes per address with the CV upload capped at
12 MB before it reaches memory.

**Website mail is optional.** Without `RESEND_API_KEY`, `CONTACT_TO` and
`CONTACT_FROM`, the form routes answer 503 with an address to write to. The
farm API boots and serves normally — a phone in a field must not depend on a
careers form having a mail provider.

## Types

`src/types/` is the shared contract, reached through a tsconfig path. Import
types from it, never values: it is TypeScript source the compiler resolves and
Node does not, so a runtime import builds fine and fails to boot. A test
enforces this.

## Database

28 migrations in `supabase/migrations`, `0001`–`0022` for the app and
`0023`–`0028` for the website. Apply with `npm run db:push`.

`applications` and `deletion_requests` have RLS on with no policies — reachable
by the service role only. `openings` is public read where `is_active`.

## Rice Carbon MRV & EO Pipeline (`eo-pipeline/`)

Sentinel-1 radar monitoring, Dataset v1 generation, and the BEE BM AG04.002 carbon engine live in `eo-pipeline/` alongside `backend-pro` jobs and endpoints:

- `npm run export:fields` — W1 PII-free GeoJSON field boundary export
- `npm run sync:s1` — B4 Sentinel-1 partner-field drainage monitoring job
- `PYTHONPATH=eo-pipeline python3 -m eo_pipeline --help` — B1/B2/B3 pipeline CLI
- See [eo-pipeline/README.md](eo-pipeline/README.md), [eo-pipeline/RUNBOOK.md](eo-pipeline/RUNBOOK.md), and [eo-pipeline/MERGE_NOTE.md](eo-pipeline/MERGE_NOTE.md).

All satellite outputs credit: `Contains modified Copernicus Sentinel data`.
