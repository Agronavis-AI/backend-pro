ALTER TABLE public.farm_fields ADD COLUMN polygon jsonb, ADD COLUMN farm_id int DEFAULT 1;
ALTER TABLE public.crops ADD COLUMN status text DEFAULT 'active', ADD COLUMN farm_id int DEFAULT 1;
\ir ../../supabase/migrations/0040_field_availability.sql
DO $$ BEGIN
  UPDATE public.farm_fields SET available_to_plant=true,availability_day=current_date WHERE id=1;
  UPDATE public.crops SET status='harvested' WHERE id=1;
  IF EXISTS(SELECT FROM public.farm_fields WHERE id=1 AND availability_day IS NOT NULL)
    THEN RAISE EXCEPTION 'Crop change retained availability'; END IF;
  UPDATE public.farm_fields SET available_to_plant=true,availability_day=current_date WHERE id=1;
  UPDATE public.farm_fields SET polygon='[]' WHERE id=1;
  IF EXISTS(SELECT FROM public.farm_fields WHERE id=1 AND available_to_plant IS NOT NULL)
    THEN RAISE EXCEPTION 'Boundary change retained availability'; END IF;
END $$;
