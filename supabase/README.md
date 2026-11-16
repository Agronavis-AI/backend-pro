# Database

The 30 files in `migrations/` are the only definition of the schema, for the
app and the website both — this repo owns them, and nothing else should carry
a copy. `0001`–`0022` are the app's tables, `0023`–`0028` the website's,
`0029`–`0030` the crop profiles behind the recommendations.

## Applying

```bash
npm run db:link     # once per machine; reads the ref out of SUPABASE_URL
npm run db:push     # applies anything the remote has not seen
npm run db:list     # what is applied where
```

`db:push` compares filenames against the remote history, so **never rename an
applied migration** — it would be pushed a second time. Add a new one instead.

## A new migration

```bash
npm run db:new add_something     # writes the next file
npm run db:push
npm run db:types                 # regenerate src/types/database.generated.ts
```

Write them idempotent — `if not exists`, `drop policy if exists` — so
re-running one is safe.

## Running it locally

Needs Docker Desktop running first — `supabase start` is a container stack,
and every failure to start begins there.

```bash
npm run db:start    # the stack on :54321, Studio on :54323
npm run db:reset    # replay 0001→0030 from empty, then seed.sql
npm run db:stop
```

`db:reset` is the real test of a migration: it catches one that only works
because of the state already in your remote.

### What the seed gives you

`seed.sql` runs on `db:reset` only, never against a hosted project. It creates
one confirmed user — `dev@agronavis.local` / `password` — with a farm and two
fields:

| Field | State | Why |
| --- | --- | --- |
| Lucknow Plot | Uttar Pradesh | `0009` seeds soil for this state, so the ranking scores against a real band |
| Delta Plot | West Bengal | no soil survey, which is the fallback every other state takes |

Two states on one farmer is deliberate: the crop list, the task list and the
browse map are all per field, and a single-state seed hides every bug in that
split.

### Reference data the migrations do not carry

A fresh local database has the schema and the 43 crop profiles, but these
tables start empty — fill the ones you need:

| Table | Command |
| --- | --- |
| `fertiliser_crops` | `npm run sync:fertiliser` |
| `market_prices` | `npm run sync:mandi` |
| `crop_diseases` | `npm run seed:diseases` |

Without them the ranking still answers, but every crop scores on season and
soil alone and shows no price.

## RLS

| Table | Who can read it |
| --- | --- |
| `applications`, `deletion_requests` | RLS on, no policies — service role only |
| `openings` | anyone, where `is_active` |
| app tables | per-farmer policies, see `0001` and `0006` |

The API holds the service-role key and bypasses all of it, which is why no
route outside `modules/web` may be mounted without `requireAuth`.
