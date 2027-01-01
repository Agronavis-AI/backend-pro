# Official source scheduler

The web API currently runs source checks in its own process. A free web
instance can sleep, so those checks have no dependable execution time.
`render-sources-cron.yaml` defines one independent, short-lived Render cron
service. It runs daily at 00:40 UTC (06:10 IST). The weekly historical PDF
check runs during Sunday's daily run. Other API jobs are unaffected.

## Cutover

1. Create a Render Blueprint from `render-sources-cron.yaml`. It is separate
   from the web-service Blueprint because a cron service has a recurring
   charge. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on that service,
   preferably through a shared Render environment group. Never put them in
   this file or an app bundle.
2. Deploy and trigger one run from Render's Runs page. Confirm it exits zero
   and inspect `calendar_source_checks` and `advisory_source_checks` for new
   `checked_at` values. A source failure makes the run fail, while the other
   sources are still attempted.
3. Set `SOURCE_JOBS_IN_WEB=false` on `agronavis-api` and redeploy it. This
   removes only the duplicate calendar and publication checks from the web
   process. Leave `ENABLE_JOBS=true` for its other existing polls.
4. Check the following day's cron run. If the cron service is unavailable,
   set `SOURCE_JOBS_IN_WEB=true` to restore the previous schedule.

This scheduler only monitors the currently configured sources and imports the
three supported district bulletins. It does not manufacture district yield,
cost, or planting rules from an unparsed publication. Those need separate
source adapters and coverage tests.
