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

## Updating a district calendar

Supabase Table Editor users with database write access can update historical calendar information.

1. In `calendar_reference_sources`, find the district and document. For a new edition, add a source with its own ID, LGD state and district codes, publication year, URL and exact page or table.
2. In `calendar_reference_windows`, add the crops and periods under that source ID, one row per source entry. Use the source's precision and leave unspecified operations or irrigation conditions empty. For a multi-row import, save the source and windows in one SQL transaction.
3. Open the district on the calendar map. The next online coverage refresh reads Supabase. The newest edition appears first and earlier editions retain their citations. The List view shows the most recent matching source for the selected field.

Current field advice has its own publication process. An authorised publisher records a reviewed edition in `crop_calendar_rules` and enables the district in `crop_calendar_releases`. Changing a historical reference cannot issue a “Sow now” decision.
