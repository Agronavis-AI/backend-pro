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

## District calendar releases

Migration 0034 starts with coverage closed in every location. The database owner manages release settings. The API service reads them. A release makes current reviewed editions visible on the coverage map. Field planting decisions have their own resolver.

Use a state and district LGD code for a pilot. For example, this enables Supaul (223) in Bihar (10) when Bihar has no statewide pause.

```sql
INSERT INTO public.crop_calendar_releases (state_lgd, district_lgd, enabled)
VALUES (10, 223, true)
ON CONFLICT (state_lgd, district_lgd) DO UPDATE SET enabled = EXCLUDED.enabled;
```

District code 0 sets the statewide default. A statewide `false` immediately suppresses all district releases on the next server read. A statewide `true` opens all districts except explicitly paused ones. Deleting the statewide setting restores district pilots. Deleting a district setting restores inheritance. These operations preserve calendar editions and their review history.

## Signed field calendars

Apply migrations 0034 and 0035 before deploying the updated API. The field calendar and fertiliser routes read the new schema. Migration 0035 also backfills the reference profile of existing plantings. An unknown scheme, a state mismatch or an ambiguous profile leaves the planting unlinked.

Provision an Ed25519 pair in your deployment secret store. Give the API the private key as base64 PKCS#8 DER in `CALENDAR_SIGNING_KEY` and its identifier in `CALENDAR_KEY_ID`. Set `EXPO_PUBLIC_CALENDAR_KEYS` in the app build to a JSON object mapping identifiers to base64 raw 32-byte public keys. Rebuild the native app for the SQLite module. For planned rotation, distribute the new public key alongside the old one before switching the API signer. Retire the previous public key after its issued results expire and clients have updated.

Field results expire at the next midnight in Asia/Kolkata. Online field screens refresh on foreground, reconnect and once per minute while active. The mobile cache replaces the signed snapshot for each account, field and crop/variety selection. The signed field revision, rule versions and concrete season and operation travel with it.

### West Bengal district references

The state coverage response for LGD 19 includes historical windows by district in `references`. Each district entry records the source PDF, page, edition year, crop, season, water regime and period at the precision given in the source. Transplanting is explicit only where the source identifies it. A missing irrigation value means the table did not establish the water regime. Fifteen district entries use named crops from section 1.12 of their ICAR plans. Jalpaiguri uses its later district table in the [GKMS 2020–21 report](https://www.atarikolkata.org/wp-content/uploads/2022/03/GKMS-Annual-Report-2020-21-compressed.pdf#page=56). [ICAR district plan index](https://www.icar-crida.res.in/Crop_Contingency_Plan.html)

The 2011 plans for undivided Bardhaman, Darjeeling, Jalpaiguri and Paschim Medinipur need a current boundary cross-check before use for their successors. Alipurduar has its own 2016 edition. Kolkata has no matched plan in this index. For Kalimpong and Paschim Bardhaman the district agriculture pages identify crops that a reviewer can investigate. [Kalimpong agriculture](https://kalimpong.gov.in/agriculture/) · [Paschim Bardhaman agriculture](https://paschimbardhaman.gov.in/agriculture/)

For publication, the agronomic reviewer confirms current district applicability, season, variety and irrigation constraints, operation, and exact opening and closing dates. Record the signed-off edition in `crop_calendar_rules` with the local source, reviewer and review deadline, then enable the district through its release setting. Historical references are available solely in the browse response. Field decisions and the signed offline cache consume the reviewed rules.
