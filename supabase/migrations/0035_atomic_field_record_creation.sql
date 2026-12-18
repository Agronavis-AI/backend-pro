-- =============================================================================
-- 0035 — Atomic field record creation (parent record + readings + photo metadata)
-- =============================================================================
-- Ensures that creating a field record, its water-tube readings, and its photo
-- metadata happens in a single PostgreSQL transaction. Any failure (validation,
-- ownership, foreign key, or duplicate key) rolls back all writes.

CREATE OR REPLACE FUNCTION public.create_field_record_atomic(
  p_farmer_id uuid,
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
  p_photos jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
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

  IF p_farmer_id IS NULL OR v_owner_id <> p_farmer_id THEN
    RAISE EXCEPTION 'Field ownership mismatch'
      USING ERRCODE = '42501';
  END IF;

  v_photo_count := jsonb_array_length(p_photos);
  v_sync_status := CASE WHEN v_photo_count = 0 THEN 'synced' ELSE 'pending' END;

  INSERT INTO public.field_records (
    farmer_id,
    field_id,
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
  uuid, uuid, text, timestamptz, boolean, timestamptz, text,
  numeric, numeric, numeric, timestamptz, text, text, jsonb, jsonb, jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_field_record_atomic(
  uuid, uuid, text, timestamptz, boolean, timestamptz, text,
  numeric, numeric, numeric, timestamptz, text, text, jsonb, jsonb, jsonb
) TO service_role;
