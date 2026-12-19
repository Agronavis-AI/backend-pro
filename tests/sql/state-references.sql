\ir ../../supabase/migrations/0039_state_calendar_references.sql
SET LOCAL ROLE service_role;
DO $$ BEGIN
  IF jsonb_array_length(public.crop_calendar_coverage(19)->'stateReferences') <> 3 OR
     jsonb_array_length(public.crop_calendar_coverage(10)->'stateReferences') <> 21 OR
     public.crop_calendar_coverage(3)->'stateReferences' IS DISTINCT FROM '[]'::jsonb OR
     public.crop_calendar_scoped(19,303) ? 'stateReferences' OR
     NOT (public.crop_calendar_coverage(19)->'stateReferences' @>
       '[{"cycle":"Boro","operation":"Cultivation","period":"Feb–Mar"}]'::jsonb)
    THEN RAISE EXCEPTION 'State reference scope or edition mismatch'; END IF;
END $$;
RESET ROLE;
