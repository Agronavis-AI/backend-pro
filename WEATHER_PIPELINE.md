# Weather archive and staged activation

This pipeline separates recoverable cache data from work that must survive a
restart. NASA POWER is a delayed historical product, so it is fetched by a
background worker rather than during a field screen.

## Steps 6–8: archive, queue, and cache

1. Apply `supabase/migrations/0036_power_observations.sql` to the production
   Supabase project. It creates the durable work ledger, immutable fetch
   observations, and least-privilege RPCs. Verify the four RPCs exist:
   `power_record`, `power_schedule`, `power_history`, and `power_next_work`.
2. Provision two separate Redis instances. Set the queue instance policy to
   `noeviction`; set the weather cache policy to `allkeys-lru`. Do not reuse
   one instance for both.
3. Create the Render Background Worker from `render-power-worker.yaml`. Give it
   the same Supabase project as the API and set both Redis URLs. Startup checks
   distinct Redis `run_id` values and the required eviction policies.
4. Keep `POWER_ARCHIVE_ENABLED=false` on the API until the worker has filled the
   first observation window. Then set it to `true`. Archived reads check Redis
   first, fall back to Postgres, and enqueue gaps in the durable work ledger.
5. The worker batches pending days for one field coordinate into one POWER
   range request. Valid days are written with request geometry, source
   metadata, raw values, fetch timestamp, and the derived reading. Missing
   days remain in Postgres for retry. Recent days are checked daily; older
   days are refreshed monthly to catch source revisions without repeatedly
   downloading unchanged history.

## Steps 9–10: freshness, alerting, and rollout

- Worker logs report reconciliation failures, queue batch sizes, failed
  attempts, and startup policy mismatches. Alert on repeated
  `Weather reconciliation failed` or `Weather ingestion failed` messages and
  on a growing `power_work` backlog.
- The app payload contains `observationId` and `sourceFetchedAt`. Keep that
  timestamp visible in any evidence/report surface; do not present an expired
  cached result as newly fetched.
- Crop-calendar rules keep their own `review_expires_on` guard. No source
  crawler automatically changes a crop recommendation: source changes create
  review work, and expired rules stop authorizing “Sow now”.
- Roll out by first enabling a small internal cohort, then one pilot district.
  Compare the API output against the legacy direct POWER response for missing
  dates and units; verify offline cache timestamps, retry behavior after a
  worker restart, and audit metadata before widening the rollout.
- Keep state margin rankings separate from validated district crop
  recommendations. They use current state mandi modal prices and generic crop
  reference yields/costs, and only include profiles whose reference sowing
  months include the current month. They are estimates, not guaranteed
  profits or district-specific agronomic advice.

## Checks during a pilot

```sql
-- Queue backlog and oldest wait
select count(*) as pending, min(created_at) as oldest_created,
       min(retry_after) as next_retry
from public.power_work;

-- Observation coverage by fetch date
select day, count(*) as field_points, max(fetched_at) as latest_fetch
from public.power_observations
where day >= current_date - 7
group by day
order by day;

-- Confirm field evidence retains source metadata and model output
select id, latitude, longitude, day, fetched_at,
       metadata->>'product' as product,
       metadata->>'method' as derivation,
       metadata->'geometry' as source_geometry
from public.power_observations
order by fetched_at desc
limit 20;
```

Do not set `POWER_ARCHIVE_ENABLED=true` until migration 0036 and both Redis
instances are ready. With the flag off, the API retains its existing direct
NASA POWER fallback.
