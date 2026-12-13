\ir ../../supabase/migrations/0037_calendar_reference_sources.sql
SET LOCAL ROLE service_role;
DO $$
DECLARE report jsonb := public.crop_calendar_coverage(19);
BEGIN
  IF (SELECT count(*) FROM jsonb_object_keys(report->'references')) <> 17
    OR report#>>'{references,303,sourceYear}' IS DISTINCT FROM '2021'
    OR jsonb_array_length(report#>'{references,303,windows}') <> 6
    OR jsonb_array_length(report#>'{earlierReferences,303,0,windows}') <> 7
    OR NOT ((report#>'{references,303,windows}') @> '[{"crop":"Lentil","period":"16 Nov–13 Dec","operation":"Sowing","irrigation":null}]')
    OR jsonb_array_length(report#>'{references,306,windows}') <> 8
    OR report->'rules' <> '[]'::jsonb OR public.crop_calendar_scoped(19,303) ? 'references'
    OR public.crop_calendar_coverage(10)->'references' <> '{}'::jsonb
    THEN RAISE EXCEPTION 'Incorrect district, source edition or rule isolation'; END IF;
  IF has_table_privilege('authenticated','public.calendar_reference_windows','INSERT')
    OR has_table_privilege('service_role','public.calendar_reference_sources','UPDATE')
    THEN RAISE EXCEPTION 'Unexpected calendar editing permission'; END IF;
END; $$;
RESET ROLE;
UPDATE public.calendar_reference_windows SET period='fixture correction'
WHERE source_id='wb-303-2021' AND position=1;
DO $$ BEGIN
  IF public.crop_calendar_coverage(19)#>>'{references,303,windows,0,period}' IS DISTINCT FROM 'fixture correction'
    THEN RAISE EXCEPTION 'Edited source missing on next read'; END IF;
END; $$;
