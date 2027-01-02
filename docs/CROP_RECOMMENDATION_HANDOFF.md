# Crop recommendation initial release

## Release boundary

The initial release provides source browsing, signed field calendars, explicit coverage gaps, reference-margin comparisons and pilot field eligibility for Bihar and West Bengal. Nationwide agronomic accuracy and complete district profit ranking remain pending. The API must retain unverified results wherever active local evidence is absent.

## Data and responsibilities

| Table | Purpose | Maintenance |
|---|---|---|
| calendar_reference_sources / calendar_reference_windows | Source documents and recorded periods | Preserve geography, edition and page when extracting |
| state_calendar_references | State planning calendars | Retain source wording and distinguish cultivation from sowing |
| calendar_import_heads / calendar_import_editions | Latest imported bulletin and edition history | Existing calendar importer |
| crop_calendar_rules / crop_calendar_releases | Local actionable rules and release controls | Verify crop, district, operation, irrigation, variety and date boundaries |
| crop_economic_evidence | Yield/cost observations with units and provenance | Import normalized, traceable evidence |
| market_prices | Market price observations | Existing market jobs; field lookup requires district and quintal units |
| advisory_source_checks | Latest publication-page check | Daily source-monitor job |

State and district numbers are LGD identifiers. Match against src/modules/recommend/districtDirectory.json. Source datasets may use another numbering scheme; map explicitly before import.

## Official source monitoring

Fixed publication pages are listed in src/jobs/advisory-sources.job.ts.

- RPCAU agromet advisories for Bihar
- Bihar Agricultural University, Sabour advisory service
- BCKV crop-variety publication page for West Bengal

The job records successful checks, changed publication-link sets and failures. It runs at 06:40 Asia/Kolkata while `ENABLE_JOBS=true`, `SOURCE_JOBS_IN_WEB=true`, and the backend process is running. Manual run is `npm run sync:advisory-sources`.

The monitor fingerprints PDF, Excel and CSV link sets. BCKV's variety register instead uses its crop-variety HTML tables. A replacement file at an unchanged URL is not detected by the link monitor. Redirects, TLS failures and pages without recognizable publication content report unavailable. Changed links or variety tables do not generate planting rules. A source-specific extraction adapter must preserve and validate the document conditions.

Calendar bulletin imports run daily at 06:10 IST. Historical calendar checks run Sundays at 03:20 IST. Run manually with `npm run sync:calendar -- bulletin` or `npm run sync:calendar -- historical`.

These schedules are process-local. A sleeping or stopped Render service misses ticks. A separate cron runner and Blueprint are now available in `src/jobs/source-schedule.cli.ts` and `render-sources-cron.yaml`; they are **not active until the cron service is provisioned**. Follow `docs/SOURCE_SCHEDULING.md` for the tested cutover sequence. Until then, keep the web-process schedule enabled.

## Economic evidence import

Run `npm run import:economics -- /path/to/evidence.json` with a JSON array. Each row requires these fields.

- state_lgd, district_lgd (null for statewide evidence)
- crop, season
- metric (`yield` or `cost`), value, unit
- cost_basis (null for yield; A2, A2+FL or C2 for cost)
- year, source_url, source_locator, source_checksum, valid_until
- optional source_file, the local PDF, spreadsheet or CSV used to extract that row

Yield units are kg/ha. Cost units are INR/ha. Generate source_checksum from the original downloaded document with SHA-256. When source_file is supplied, the importer verifies the bytes against the checksum and archives the document in the private `source-evidence` bucket. Without source_file, the checksum remains an unverified assertion and source_path is null. Choose validity from a documented source-refresh policy and retain the publication year.

The import validates the full batch, then writes one database statement. Maximum batch size is 10,000. Replayed identical records are ignored. The backend selects matching district yield and C2 costs, preferring district costs over state costs. Same-year conflicting values suppress local economics. Values convert to acres using 0.40468564224 hectares per acre. Without usable local economics, reference profiles remain labelled as reference assumptions.

Official export adapters and scheduled yield/cost figure imports are not implemented. The daily job monitors source publications; it does not parse their figures. Do not mark evidence coverage complete merely because the table exists.

## Advice flow and checks

1. Authenticate and verify field ownership.
2. In the pilot states, check active crop records, boundary land cover and today's availability answer.
3. Resolve local calendar rules, including irrigation and variety conditions.
4. Sign the response. The app verifies it against its public-key registry and preserves expiry for offline reads.
5. Calculate reference economics from comparable district prices and available yield/cost evidence.

The catalogue, signed action card and reference economics are separate surfaces. Full eligibility-filtered plot ranking remains unfinished. Avoid interpreting a catalogue row as a planting instruction.

## Engineer acceptance checklist

- Confirm production calendar signing matches the public key bundled in the app.
- Test an authenticated field end to end, including offline expiry and irrigation/availability updates.
- Confirm calendar coverage returns active rules before expecting planting actions.
- Inspect source checks after every importer run and investigate failures.
- Test date boundaries, crop aliases, irrigation restrictions and district identity for each new adapter.
- Compare imported economic records against their original units and source pages.
- Run backend build and tests; run app typecheck and recommendation tests for contract changes.
- Verify CI jobs individually. API reachability is non-blocking in app CI and can fail while the overall run is green.

## Remaining work owned by backend engineering

Official export adapters; real local yield/cost ingestion; expanded actionable calendar coverage; publication-content checks at unchanged URLs; provisioning and verifying the durable scheduler; complete plot ranking. App work still includes district-boundary map rendering and real-device release acceptance.

## Live monitor verification

On 28 December 2026, RPCAU and BAU checks returned available. BCKV returned unavailable because its register is HTML rather than a PDF link set. On 2 January 2027, the new BCKV table fingerprint was checked against the live official page (HTTP 200); it recognized the variety tables. A future source check still needs to run to update the stored monitor status.
