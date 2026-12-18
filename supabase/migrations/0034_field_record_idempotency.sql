-- Check for pre-existing duplicate offline sync records before enforcing uniqueness.
-- Never delete existing records automatically; abort so operators can inspect them.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.field_records
    GROUP BY farmer_id, client_record_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate (farmer_id, client_record_id) rows exist in public.field_records; resolve manually before creating unique index';
  END IF;
END $$;

-- Prevent duplicate offline sync records for the same farmer.
CREATE UNIQUE INDEX IF NOT EXISTS
  field_records_farmer_client_record_uidx
ON public.field_records (farmer_id, client_record_id);
