CREATE TABLE public.market_prices (state text,district text,modal_price numeric,arrival_date date,unit text);
\ir ../../supabase/migrations/0038_automatic_calendars.sql
SET LOCAL ROLE service_role;
DO $$
DECLARE d date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  input jsonb := jsonb_build_object('issued',d,'expires',d+5,'rows',
    '[{"crop":"Wheat","season":"Rabi","irrigation":"Irrigated","operation":"Direct sowing","variety":"Test","page":2}]'::jsonb);
  t timestamptz := now()-interval '1 minute'; u text := 'https://imdagrimet.gov.in/Services/DistrictBulletin.php?test';
BEGIN
  IF public.calendar_publish('imd-19-303',u,t,'JVBERi0=',input,19,303) <> 'published'
    OR public.calendar_publish('imd-19-303',u,t+interval '1 second','JVBERi0=',input,19,303) <> 'unchanged'
    THEN RAISE EXCEPTION 'idempotence failure'; END IF;
  IF public.crop_calendar_coverage(19)#>>'{rules,0,provenance}' IS DISTINCT FROM 'automated'
    OR public.crop_calendar_scoped(19,303)#>>'{release,districts,303}' IS DISTINCT FROM 'true'
    OR public.crop_calendar_scoped(19,304)->'rules' <> '[]' THEN RAISE EXCEPTION 'publication isolation failure'; END IF;
  PERFORM public.calendar_suspend('imd-19-303',now());
  IF public.crop_calendar_scoped(19,303)->'rules' <> '[]' OR
     public.calendar_publish('imd-19-303',u,t,'JVBERi0=',input,19,303) <> 'older'
     OR has_function_privilege('authenticated','public.calendar_publish(text,text,timestamptz,text,jsonb,int,int)','execute')
     THEN RAISE EXCEPTION 'withdrawal or permission failure'; END IF;
END; $$;
RESET ROLE;
