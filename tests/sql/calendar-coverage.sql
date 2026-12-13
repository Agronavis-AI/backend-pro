-- Run after migration 0034, in a disposable database with Supabase roles.
BEGIN;
INSERT INTO public.crop_calendar_releases VALUES (10, 0, true);
DO $$
DECLARE
  test_id uuid := gen_random_uuid();
  edition public.crop_calendar_rules;
  result jsonb;
BEGIN
  INSERT INTO public.crop_calendar_rules
    (rule_id, state_lgd, district_lgd, crop, season, operation, window_start, window_end,
     irrigation, source_title, source_url, source_locator, reviewed_by, reviewed_on, review_expires_on)
    VALUES (test_id, 10, 123, 'Test crop', 'Test season', 'Raise nursery', CURRENT_DATE, CURRENT_DATE + 30,
            'Irrigated', 'Fixture', 'https://example.org', 'Table 1', 'Test reviewer', CURRENT_DATE - 3, CURRENT_DATE + 10)
    RETURNING * INTO edition;

  result := public.crop_calendar_coverage(10);
  IF NOT (result->'rules' @> jsonb_build_array(jsonb_build_object(
    'id', test_id, 'districtCode', 123, 'irrigation', 'Irrigated', 'sourceLocator', 'Table 1'))) THEN
    RAISE EXCEPTION 'Expected source and conditions on the reviewed edition';
  END IF;
  IF public.crop_calendar_coverage(3)->'rules' @> jsonb_build_array(jsonb_build_object('id', test_id)) THEN
    RAISE EXCEPTION 'District rule escaped its state';
  END IF;

  edition.version := 2;
  edition.review_expires_on := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  INSERT INTO public.crop_calendar_rules SELECT edition.*;
  IF public.crop_calendar_coverage(10)->'rules' @> jsonb_build_array(jsonb_build_object('id', test_id)) THEN
    RAISE EXCEPTION 'Expired edition exposed an earlier version';
  END IF;

  edition.version := 3;
  edition.review_expires_on := CURRENT_DATE + 20;
  edition.withdrawn := true;
  INSERT INTO public.crop_calendar_rules SELECT edition.*;
  IF public.crop_calendar_coverage(10)->'rules' @> jsonb_build_array(jsonb_build_object('id', test_id)) THEN
    RAISE EXCEPTION 'Withdrawn edition appeared on the map';
  END IF;
END;
$$;
ROLLBACK;
