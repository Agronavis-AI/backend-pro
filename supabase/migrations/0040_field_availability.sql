ALTER TABLE public.farm_fields ADD COLUMN available_to_plant boolean, ADD COLUMN availability_day date,
  ADD CONSTRAINT availability_has_date CHECK ((available_to_plant IS NULL) = (availability_day IS NULL));

-- Boundary changes and changes in field occupancy invalidate the farmer's
-- dated answer. Updating the field also advances its existing offline revision.
CREATE FUNCTION public.clear_boundary_availability() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  NEW.available_to_plant := NULL;
  NEW.availability_day := NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER clear_boundary_availability BEFORE UPDATE OF polygon ON public.farm_fields
FOR EACH ROW WHEN (OLD.polygon::text IS DISTINCT FROM NEW.polygon::text) EXECUTE FUNCTION public.clear_boundary_availability();

CREATE FUNCTION public.clear_planting_availability() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.status='active' THEN
    UPDATE public.farm_fields SET available_to_plant=NULL,availability_day=NULL WHERE id=OLD.field_id AND farm_id=OLD.farm_id;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.status='active' THEN
    UPDATE public.farm_fields SET available_to_plant=NULL,availability_day=NULL WHERE id=NEW.field_id AND farm_id=NEW.farm_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER clear_planting_availability AFTER INSERT OR DELETE OR UPDATE OF status, field_id ON public.crops
FOR EACH ROW EXECUTE FUNCTION public.clear_planting_availability();
REVOKE ALL ON FUNCTION public.clear_boundary_availability(), public.clear_planting_availability() FROM PUBLIC,anon,authenticated;
