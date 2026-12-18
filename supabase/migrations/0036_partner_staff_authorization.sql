-- =============================================================================
-- 0036 — Partner staff identity, field assignments, and authorization
-- =============================================================================
-- Adds the minimal schema needed for partner field staff authorization:
--   - public.partners
--   - public.partner_staff (links auth.users to a partner and role)
--   - public.field_staff_assignments (assigns staff to specific farm_fields)
--   - partner_id & submitted_by_user_id audit/isolation columns on field_records
--   - Updates create_field_record_atomic to enforce partner staff assignment
--     and derive farmer_id strictly server-side from farm_fields -> farms.

CREATE TABLE IF NOT EXISTS public.partners (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  code       text NOT NULL UNIQUE,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.partner_staff (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'field_staff'
    CHECK (role IN ('field_staff', 'partner_admin')),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_staff_partner_active
  ON public.partner_staff(partner_id, active);

CREATE TABLE IF NOT EXISTS public.field_staff_assignments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  staff_id    uuid NOT NULL REFERENCES public.partner_staff(id) ON DELETE CASCADE,
  field_id    uuid NOT NULL REFERENCES public.farm_fields(id) ON DELETE CASCADE,
  active      boolean NOT NULL DEFAULT true,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_staff_assignments_unique UNIQUE (staff_id, field_id)
);

CREATE INDEX IF NOT EXISTS idx_field_staff_assignments_staff_active
  ON public.field_staff_assignments(staff_id, active);

CREATE INDEX IF NOT EXISTS idx_field_staff_assignments_field_active
  ON public.field_staff_assignments(field_id, active);

CREATE INDEX IF NOT EXISTS idx_field_staff_assignments_partner_field
  ON public.field_staff_assignments(partner_id, field_id);

DROP TRIGGER IF EXISTS trg_partners_updated_at ON public.partners;
CREATE TRIGGER trg_partners_updated_at
  BEFORE UPDATE ON public.partners
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

DROP TRIGGER IF EXISTS trg_partner_staff_updated_at ON public.partner_staff;
CREATE TRIGGER trg_partner_staff_updated_at
  BEFORE UPDATE ON public.partner_staff
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

DROP TRIGGER IF EXISTS trg_field_staff_assignments_updated_at ON public.field_staff_assignments;
CREATE TRIGGER trg_field_staff_assignments_updated_at
  BEFORE UPDATE ON public.field_staff_assignments
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

ALTER TABLE public.field_records
  ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES public.partners(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_field_records_partner_staff_created
  ON public.field_records(partner_id, submitted_by_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_field_records_field_created
  ON public.field_records(field_id, created_at DESC);

-- RLS for partner authorization tables
ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_staff_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partners_staff_select" ON public.partners;
CREATE POLICY "partners_staff_select" ON public.partners
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.partner_staff ps
      WHERE ps.partner_id = partners.id
        AND ps.user_id = auth.uid()
        AND ps.active = true
    )
  );

DROP POLICY IF EXISTS "partner_staff_self_select" ON public.partner_staff;
CREATE POLICY "partner_staff_self_select" ON public.partner_staff
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND active = true);

DROP POLICY IF EXISTS "field_staff_assignments_self_select" ON public.field_staff_assignments;
CREATE POLICY "field_staff_assignments_self_select" ON public.field_staff_assignments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.partner_staff ps
      WHERE ps.id = field_staff_assignments.staff_id
        AND ps.user_id = auth.uid()
        AND ps.active = true
    )
  );

-- Keep farmer access intact (field_records_own, etc. from 0033) and add
-- strict partner staff RLS policies as a second line of defense.
DROP POLICY IF EXISTS "field_records_partner_staff" ON public.field_records;
CREATE POLICY "field_records_partner_staff" ON public.field_records
  FOR ALL TO authenticated
  USING (
    submitted_by_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.partner_staff ps
      JOIN public.partners p ON p.id = ps.partner_id
      JOIN public.field_staff_assignments fsa ON fsa.staff_id = ps.id
      WHERE ps.user_id = auth.uid()
        AND ps.active = true
        AND p.active = true
        AND ps.partner_id = field_records.partner_id
        AND fsa.partner_id = ps.partner_id
        AND fsa.field_id = field_records.field_id
        AND fsa.active = true
        AND (fsa.expires_at IS NULL OR fsa.expires_at > now())
    )
  )
  WITH CHECK (
    submitted_by_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.partner_staff ps
      JOIN public.partners p ON p.id = ps.partner_id
      JOIN public.field_staff_assignments fsa ON fsa.staff_id = ps.id
      WHERE ps.user_id = auth.uid()
        AND ps.active = true
        AND p.active = true
        AND ps.partner_id = field_records.partner_id
        AND fsa.partner_id = ps.partner_id
        AND fsa.field_id = field_records.field_id
        AND fsa.active = true
        AND (fsa.expires_at IS NULL OR fsa.expires_at > now())
    )
  );

DROP POLICY IF EXISTS "field_record_readings_partner_staff" ON public.field_record_readings;
CREATE POLICY "field_record_readings_partner_staff" ON public.field_record_readings
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.field_records fr
      JOIN public.partner_staff ps ON ps.user_id = auth.uid()
      JOIN public.partners p ON p.id = ps.partner_id
      JOIN public.field_staff_assignments fsa ON fsa.staff_id = ps.id
      WHERE fr.id = field_record_readings.field_record_id
        AND fr.submitted_by_user_id = auth.uid()
        AND fr.partner_id = ps.partner_id
        AND ps.active = true
        AND p.active = true
        AND fsa.partner_id = ps.partner_id
        AND fsa.field_id = fr.field_id
        AND fsa.active = true
        AND (fsa.expires_at IS NULL OR fsa.expires_at > now())
    )
  );

DROP POLICY IF EXISTS "field_record_photos_partner_staff" ON public.field_record_photos;
CREATE POLICY "field_record_photos_partner_staff" ON public.field_record_photos
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.field_records fr
      JOIN public.partner_staff ps ON ps.user_id = auth.uid()
      JOIN public.partners p ON p.id = ps.partner_id
      JOIN public.field_staff_assignments fsa ON fsa.staff_id = ps.id
      WHERE fr.id = field_record_photos.field_record_id
        AND fr.submitted_by_user_id = auth.uid()
        AND fr.partner_id = ps.partner_id
        AND ps.active = true
        AND p.active = true
        AND fsa.partner_id = ps.partner_id
        AND fsa.field_id = fr.field_id
        AND fsa.active = true
        AND (fsa.expires_at IS NULL OR fsa.expires_at > now())
    )
  );

-- Replace atomic RPC so partner staff assignment and server-side farmer
-- resolution are enforced inside the database transaction.
DROP FUNCTION IF EXISTS public.create_field_record_atomic(
  uuid, uuid, text, timestamptz, boolean, timestamptz, text,
  numeric, numeric, numeric, timestamptz, text, text, jsonb, jsonb, jsonb
);

CREATE OR REPLACE FUNCTION public.create_field_record_atomic(
  p_field_id uuid,
  p_client_record_id text,
  p_captured_at timestamptz,
  p_consent_obtained boolean,
  p_consent_captured_at timestamptz,
  p_consent_method text,
  p_latitude numeric,
  p_longitude numeric,
  p_location_accuracy_m numeric,
  p_location_captured_at timestamptz,
  p_salt text,
  p_hash text,
  p_payload jsonb,
  p_readings jsonb DEFAULT '[]'::jsonb,
  p_photos jsonb DEFAULT '[]'::jsonb,
  p_partner_id uuid DEFAULT NULL,
  p_submitted_by_user_id uuid DEFAULT NULL,
  p_farmer_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
  v_staff_id uuid;
  v_record_id uuid;
  v_sync_status text;
  v_photo_count integer;
BEGIN
  IF p_consent_obtained IS NOT TRUE
     OR p_consent_captured_at IS NULL
     OR NULLIF(BTRIM(COALESCE(p_consent_method, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Affirmative farmer consent with timestamp and method is required'
      USING ERRCODE = '23514';
  END IF;

  IF NULLIF(BTRIM(COALESCE(p_client_record_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'client_record_id is required'
      USING ERRCODE = '23514';
  END IF;

  IF NULLIF(BTRIM(COALESCE(p_salt, '')), '') IS NULL
     OR NULLIF(BTRIM(COALESCE(p_hash, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Integrity salt and hash are required'
      USING ERRCODE = '23514';
  END IF;

  IF p_readings IS NULL OR jsonb_typeof(p_readings) <> 'array' THEN
    RAISE EXCEPTION 'p_readings must be a JSON array'
      USING ERRCODE = '22023';
  END IF;

  IF p_photos IS NULL OR jsonb_typeof(p_photos) <> 'array' THEN
    RAISE EXCEPTION 'p_photos must be a JSON array'
      USING ERRCODE = '22023';
  END IF;

  SELECT f.farmer_id
  INTO v_owner_id
  FROM public.farm_fields ff
  JOIN public.farms f ON f.id = ff.farm_id
  WHERE ff.id = p_field_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Field not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_submitted_by_user_id IS NOT NULL THEN
    IF p_partner_id IS NULL THEN
      RAISE EXCEPTION 'partner_id is required for partner staff submission'
        USING ERRCODE = '42501';
    END IF;

    SELECT ps.id
    INTO v_staff_id
    FROM public.partner_staff ps
    JOIN public.partners p ON p.id = ps.partner_id
    WHERE ps.user_id = p_submitted_by_user_id
      AND ps.partner_id = p_partner_id
      AND ps.active = true
      AND p.active = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active partner staff membership required'
        USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.field_staff_assignments fsa
      WHERE fsa.staff_id = v_staff_id
        AND fsa.partner_id = p_partner_id
        AND fsa.field_id = p_field_id
        AND fsa.active = true
        AND (fsa.expires_at IS NULL OR fsa.expires_at > now())
    ) THEN
      RAISE EXCEPTION 'Staff is not assigned to this field'
        USING ERRCODE = '42501';
    END IF;

    IF p_farmer_id IS NOT NULL AND v_owner_id <> p_farmer_id THEN
      RAISE EXCEPTION 'Field ownership mismatch'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF p_farmer_id IS NULL OR v_owner_id <> p_farmer_id THEN
      RAISE EXCEPTION 'Field ownership mismatch'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  v_photo_count := jsonb_array_length(p_photos);
  v_sync_status := CASE WHEN v_photo_count = 0 THEN 'synced' ELSE 'pending' END;

  INSERT INTO public.field_records (
    farmer_id,
    field_id,
    partner_id,
    submitted_by_user_id,
    client_record_id,
    captured_at,
    consent_obtained,
    consent_captured_at,
    consent_method,
    latitude,
    longitude,
    location_accuracy_m,
    location_captured_at,
    salt,
    hash,
    payload,
    sync_status
  )
  VALUES (
    v_owner_id,
    p_field_id,
    p_partner_id,
    p_submitted_by_user_id,
    BTRIM(p_client_record_id),
    p_captured_at,
    true,
    p_consent_captured_at,
    BTRIM(p_consent_method),
    p_latitude,
    p_longitude,
    p_location_accuracy_m,
    p_location_captured_at,
    p_salt,
    p_hash,
    p_payload,
    v_sync_status
  )
  RETURNING id INTO v_record_id;

  IF jsonb_array_length(p_readings) > 0 THEN
    INSERT INTO public.field_record_readings (
      field_record_id,
      reading_type,
      value,
      unit,
      captured_at,
      metadata
    )
    SELECT
      v_record_id,
      BTRIM(r.item->>'readingType'),
      (r.item->>'value')::numeric,
      BTRIM(r.item->>'unit'),
      NULLIF(r.item->>'capturedAt', '')::timestamptz,
      COALESCE(r.item->'metadata', '{}'::jsonb)
    FROM jsonb_array_elements(p_readings) AS r(item);
  END IF;

  IF v_photo_count > 0 THEN
    INSERT INTO public.field_record_photos (
      field_record_id,
      local_photo_id,
      captured_at,
      latitude,
      longitude,
      accuracy_m,
      content_type,
      checksum,
      upload_status
    )
    SELECT
      v_record_id,
      BTRIM(p.item->>'localPhotoId'),
      (p.item->>'capturedAt')::timestamptz,
      (p.item->>'latitude')::numeric(10, 7),
      (p.item->>'longitude')::numeric(10, 7),
      CASE
        WHEN p.item->'accuracyMeters' IS NULL OR p.item->'accuracyMeters' = 'null'::jsonb
        THEN NULL
        ELSE (p.item->>'accuracyMeters')::numeric(10, 3)
      END,
      p.item->>'contentType',
      p.item->>'checksum',
      'pending'
    FROM jsonb_array_elements(p_photos) AS p(item);
  END IF;

  RETURN v_record_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_field_record_atomic(
  uuid, text, timestamptz, boolean, timestamptz, text,
  numeric, numeric, numeric, timestamptz, text, text, jsonb, jsonb, jsonb, uuid, uuid, uuid
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_field_record_atomic(
  uuid, text, timestamptz, boolean, timestamptz, text,
  numeric, numeric, numeric, timestamptz, text, text, jsonb, jsonb, jsonb, uuid, uuid, uuid
) TO service_role;
