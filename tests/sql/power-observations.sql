-- Standalone regression for migration 0036. The migration, fixtures, and test
-- all roll back so this can run in the same disposable CI database.
BEGIN;
CREATE TABLE public.farm_fields (center_latitude numeric, center_longitude numeric);
INSERT INTO public.farm_fields VALUES (25.1234, 85.4321);
\ir ../../supabase/migrations/0036_power_observations.sql

DO $$
DECLARE
  queued integer;
  history jsonb;
  sample_day date := current_date - 2;
BEGIN
  PERFORM public.power_schedule(sample_day);
  SELECT count(*) INTO queued FROM public.power_work;
  IF queued <> 7 THEN RAISE EXCEPTION 'expected seven durable days, got %', queued; END IF;

  IF (SELECT count(*) FROM public.power_next_work(100)) <> 7 THEN
    RAISE EXCEPTION 'due work was not leased to the worker';
  END IF;

  PERFORM public.power_record(25.1234,85.4321,sample_day,now(),
    '{"product":"NASA POWER daily point AG"}'::jsonb,
    '{"T2M_MAX":30}'::jsonb,
    '{"date":"2026-12-11","et0":3.2}'::jsonb);
  IF EXISTS (SELECT FROM public.power_work WHERE latitude=25.1234 AND longitude=85.4321 AND day=sample_day) THEN
    RAISE EXCEPTION 'successful work remained pending';
  END IF;

  history := public.power_history(25.1234,85.4321,sample_day,sample_day);
  IF jsonb_array_length(history) <> 1 OR history#>>'{0,observationId}' IS NULL OR
     history#>>'{0,sourceFetchedAt}' IS NULL OR history#>>'{0,et0}' <> '3.2' THEN
    RAISE EXCEPTION 'history omitted the audit envelope: %', history;
  END IF;

  IF has_table_privilege('anon','public.power_observations','SELECT') OR
     has_table_privilege('authenticated','public.power_work','INSERT') OR
     has_function_privilege('anon','public.power_history(numeric,numeric,date,date)','EXECUTE') THEN
    RAISE EXCEPTION 'weather archive has an unexpected public grant';
  END IF;
END;
$$;
ROLLBACK;
