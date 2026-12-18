# Agronavis API

One service, two callers:

| Caller | Paths |
| --- | --- |
| **The app** (Play Store) | `/api/v1/farmers`, `/farms`, `/soil`, `/weather`, `/fires`, `/satellite`, `/market`, `/community`, `/notifications`, … |
| **Field staff PWA** (W2) | `/field-app`, `/api/v1/field-records/*` |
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

Migrations live in `supabase/migrations` (`0001`–`0037`, including W2 field-records & partner-staff migrations `0033`–`0037`). Apply with `npm run db:push` after reviewing; never reset or push to a shared production database.

`applications` and `deletion_requests` have RLS on with no policies — reachable
by the service role only. `openings` is public read where `is_active`.

## W2 Documentation

- [W2 API Reference](docs/W2_API.md)
- [W2 Architecture](docs/W2_ARCHITECTURE.md)
- [W2 Internal Canonical JSON & Hash Contract](docs/W2_CANONICAL_FORMAT.md)
- [W2 Deployment & Migrations Runbook](docs/W2_DEPLOYMENT.md)
- [W2 Implementation Summary](docs/W2_IMPLEMENTATION_SUMMARY.md)
