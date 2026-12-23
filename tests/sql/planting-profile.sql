-- Standalone CI database with the pre-0035 columns used by the migration.
BEGIN;
CREATE TABLE public.farm_fields (id integer PRIMARY KEY, state text);
CREATE TABLE public.crop_profiles (crop text PRIMARY KEY);
CREATE TABLE public.fertiliser_crops (shc_id text PRIMARY KEY, state text, name text);
CREATE TABLE public.crops (id integer PRIMARY KEY, field_id integer, shc_crop_id text, name text);
INSERT INTO public.farm_fields VALUES (1, 'Bihar'), (2, 'Punjab');
INSERT INTO public.crop_profiles VALUES ('rice'), ('wheat');
INSERT INTO public.fertiliser_crops VALUES ('b-rice', 'Bihar', 'Rice');
INSERT INTO public.crops VALUES (1,1,'b-rice','Local name'), (2,2,'b-rice','rice'), (3,1,NULL,'Wheat'), (4,1,NULL,'Unknown');
\ir ../../supabase/migrations/0035_field_calendar_inputs.sql
INSERT INTO public.crop_calendar_rules
  (state_lgd,district_lgd,crop,season,operation,window_start,window_end,source_title,source_url,source_locator,reviewed_by,reviewed_on,review_expires_on)
SELECT 10,code,'Fixture','Season','Direct sowing',current_date,current_date+1,'Fixture','https://example.org','p1','Tester',current_date-1,current_date+3
FROM (VALUES (223),(224)) AS d(code);
INSERT INTO public.crop_calendar_releases VALUES (10,0,true);
DO $$
BEGIN
  IF jsonb_array_length(public.crop_calendar_coverage(10)->'rules') <> 2 OR
    jsonb_array_length(public.crop_calendar_scoped(10,223)->'rules') <> 1 OR
    public.crop_calendar_scoped(10,223)#>>'{rules,0,districtCode}' <> '223' THEN RAISE EXCEPTION 'incorrect scoped coverage'; END IF;
  UPDATE public.crop_calendar_releases SET enabled=false WHERE state_lgd=10 AND district_lgd=0;
  IF public.crop_calendar_scoped(10,223)->'rules' <> '[]'::jsonb THEN RAISE EXCEPTION 'scoped release ignored pause'; END IF;
  IF (SELECT array_agg(fertiliser_profile_crop ORDER BY id) FROM public.crops)
    IS DISTINCT FROM ARRAY['rice',NULL,'wheat',NULL] THEN RAISE EXCEPTION 'incorrect legacy profile links'; END IF;
  UPDATE public.crops SET shc_crop_id = 'b-rice' WHERE id = 4;
  INSERT INTO public.crops VALUES (5,1,'b-rice','Local name');
  DELETE FROM public.fertiliser_crops;
  UPDATE public.crops SET name = 'Renamed' WHERE id IN (1,4,5);
  IF (SELECT count(*) FROM public.crops WHERE fertiliser_profile_crop = 'rice') <> 3
    THEN RAISE EXCEPTION 'lost scheme link on rename or catalogue deletion'; END IF;
  IF EXISTS (SELECT FROM public.farm_fields WHERE irrigated IS NOT NULL) THEN RAISE EXCEPTION 'assumed irrigation'; END IF;
END; $$;
\ir calendar-reference-sources.sql
\ir automatic-calendars.sql
\ir state-references.sql
\ir field-availability.sql
ROLLBACK;
