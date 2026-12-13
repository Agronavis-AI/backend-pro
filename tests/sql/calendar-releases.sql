-- Disposable database, after 0033 and 0034. All fixture data is rolled back.
BEGIN;
SET LOCAL TIME ZONE 'Asia/Kolkata';

INSERT INTO public.crop_calendar_rules
  (rule_id, state_lgd, district_lgd, crop, season, operation, window_start, window_end,
   source_title, source_url, source_locator, reviewed_by, reviewed_on, review_expires_on)
SELECT gen_random_uuid(), 10, code, 'Fixture', 'Test season', 'Direct sowing', current_date, current_date + 20,
       'Fixture plan', 'https://example.org/plan', 'Table 1', 'Fixture', current_date, current_date + 40
FROM (VALUES (223), (224)) district(code);

DO $$
DECLARE
  sample record;
  report jsonb;
  districts integer[];
  edition public.crop_calendar_rules;
BEGIN
  FOR sample IN SELECT * FROM (VALUES
    (NULL::boolean, NULL::boolean, false, '{}'::jsonb, ARRAY[]::int[]),
    (NULL, true, false, '{"223":true}', ARRAY[223]),
    (false, true, false, '{}', ARRAY[]::int[]),
    (true, NULL, true, '{}', ARRAY[223,224]),
    (true, true, true, '{}', ARRAY[223,224]),
    (true, false, true, '{"223":false}', ARRAY[224])
  ) cases(state_flag, district_flag, default_enabled, overrides, visible)
  LOOP
    DELETE FROM public.crop_calendar_releases WHERE state_lgd = 10;
    INSERT INTO public.crop_calendar_releases
      SELECT 10, code, flag FROM (VALUES (0, sample.state_flag), (223, sample.district_flag)) flags(code, flag)
      WHERE flag IS NOT NULL;
    report := public.crop_calendar_coverage(10);
    districts := ARRAY(SELECT (r->>'districtCode')::int FROM jsonb_array_elements(report->'rules') r ORDER BY 1);
    IF districts IS DISTINCT FROM sample.visible OR report->'release' IS DISTINCT FROM
        jsonb_build_object('defaultEnabled', sample.default_enabled, 'districts', sample.overrides) THEN
      RAISE EXCEPTION 'Unexpected coverage: state %, district %, report %', sample.state_flag, sample.district_flag, report;
    END IF;
  END LOOP;

  -- Move an active edition to another state. It must disappear from the old
  -- state only when the new edition takes effect, even with district indexes.
  SELECT * INTO STRICT edition FROM public.crop_calendar_rules WHERE district_lgd = 224;
  edition.version := 2;
  edition.state_lgd := 3;
  edition.district_lgd := 35;
  edition.reviewed_on := current_date + 1;
  INSERT INTO public.crop_calendar_rules SELECT edition.*;
  IF jsonb_array_length(public.crop_calendar_coverage(10)->'rules') <> 1 THEN
    RAISE EXCEPTION 'Future edition displaced the current one early';
  END IF;
  edition.version := 3;
  edition.reviewed_on := current_date;
  INSERT INTO public.crop_calendar_rules SELECT edition.*;
  IF public.crop_calendar_coverage(10)->'rules' <> '[]' OR public.crop_calendar_coverage(3)->'rules' <> '[]' THEN
    RAISE EXCEPTION 'Moved edition appeared under the wrong district or in a closed state';
  END IF;
  INSERT INTO public.crop_calendar_releases VALUES (3, 35, true);
  IF NOT (public.crop_calendar_coverage(3)->'rules' @> '[{"version":3,"districtCode":35}]') THEN
    RAISE EXCEPTION 'Moved rule missing in its new pilot district';
  END IF;

  IF has_table_privilege('authenticated','public.crop_calendar_releases','INSERT')
     OR has_table_privilege('service_role','public.crop_calendar_releases','UPDATE')
     OR has_function_privilege('anon','public.crop_calendar_coverage(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected calendar privileges';
  END IF;
END;
$$;

SET LOCAL ROLE service_role;
SELECT public.crop_calendar_coverage(10);
ROLLBACK;
