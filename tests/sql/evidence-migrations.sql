-- A disposable PostgreSQL regression for 0041-0044. Supabase owns the real
-- storage schema; these are only the bucket columns the migration touches.
BEGIN;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL,
  file_size_limit bigint, allowed_mime_types text[]
);
\ir ../../supabase/migrations/0041_crop_economic_evidence.sql
\ir ../../supabase/migrations/0042_advisory_source_monitor.sql
\ir ../../supabase/migrations/0043_national_source_checks.sql
\ir ../../supabase/migrations/0044_source_evidence_archive.sql

DO $$
DECLARE hash text := repeat('a', 64);
BEGIN
  INSERT INTO public.crop_economic_evidence
    (state_lgd,district_lgd,crop,season,metric,value,unit,cost_basis,year,
     source_url,source_locator,source_checksum,valid_until,source_path)
  VALUES (19,303,'rice','kharif','yield',4000,'kg/ha',NULL,2026,
    'https://example.org/yield.pdf','Table 2',hash,current_date+365,'aa/source.pdf');
  INSERT INTO public.crop_economic_evidence
    (state_lgd,district_lgd,crop,season,metric,value,unit,cost_basis,year,
     source_url,source_locator,source_checksum,valid_until)
  VALUES (19,NULL,'rice','kharif','cost',90000,'INR/ha','C2',2026,
    'https://example.org/cost.pdf','Table 4',hash,current_date+365);

  BEGIN
    INSERT INTO public.crop_economic_evidence
      (state_lgd,crop,season,metric,value,unit,cost_basis,year,
       source_url,source_locator,source_checksum,valid_until)
    VALUES (19,'rice','kharif','yield',4000,'INR/ha',NULL,2026,
      'https://example.org/yield.pdf','Table 2',hash,current_date+365);
    RAISE EXCEPTION 'Invalid yield unit was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  INSERT INTO public.advisory_source_checks
    (source_id,state_lgd,url,checked_at,status)
  VALUES ('desagri-cost-studies',NULL,'https://example.org/cost',now(),'available');

  IF (SELECT count(*) FROM public.crop_economic_evidence) <> 2
    OR (SELECT count(*) FROM public.advisory_source_checks WHERE state_lgd IS NULL) <> 1
    OR NOT EXISTS (SELECT FROM storage.buckets WHERE id='source-evidence' AND NOT public)
    OR has_table_privilege('authenticated','public.crop_economic_evidence','select')
    OR NOT has_table_privilege('service_role','public.crop_economic_evidence','select')
    OR NOT has_table_privilege('service_role','public.crop_economic_evidence','insert')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.crop_economic_evidence'::regclass)
    THEN RAISE EXCEPTION 'Evidence migration regression';
  END IF;
END $$;
ROLLBACK;
