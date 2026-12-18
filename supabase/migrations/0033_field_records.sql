CREATE TABLE IF NOT EXISTS public.field_records (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id             uuid NOT NULL REFERENCES public.farmers(id) ON DELETE CASCADE,
  field_id              uuid NOT NULL REFERENCES public.farm_fields(id) ON DELETE CASCADE,
  client_record_id      text NOT NULL,
  captured_at           timestamptz NOT NULL,
  consent_obtained      boolean NOT NULL DEFAULT false,
  consent_captured_at   timestamptz,
  consent_method        text,
  latitude              numeric(10, 7),
  longitude             numeric(10, 7),
  location_accuracy_m   numeric(10, 3),
  location_captured_at  timestamptz,
  salt                  text NOT NULL,
  hash                  text NOT NULL,
  payload               jsonb NOT NULL,
  sync_status           text NOT NULL DEFAULT 'pending'
    CHECK (sync_status IN ('pending', 'uploading', 'synced', 'validation_failed')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_records_consent_check CHECK (
    consent_obtained AND consent_captured_at IS NOT NULL AND consent_method IS NOT NULL
  ),
  CONSTRAINT field_records_client_id_key UNIQUE (farmer_id, client_record_id)
);

CREATE TABLE IF NOT EXISTS public.field_record_readings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  field_record_id uuid NOT NULL REFERENCES public.field_records(id) ON DELETE CASCADE,
  reading_type    text NOT NULL,
  value           numeric NOT NULL,
  unit            text NOT NULL,
  captured_at     timestamptz,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_field_record_readings_record
  ON public.field_record_readings(field_record_id);

CREATE TABLE IF NOT EXISTS public.field_record_photos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  field_record_id uuid NOT NULL REFERENCES public.field_records(id) ON DELETE CASCADE,
  local_photo_id  text NOT NULL,
  captured_at     timestamptz NOT NULL,
  latitude        numeric(10, 7) NOT NULL,
  longitude       numeric(10, 7) NOT NULL,
  accuracy_m      numeric(10, 3),
  content_type    text NOT NULL,
  checksum        text NOT NULL,
  object_path     text,
  upload_status   text NOT NULL DEFAULT 'pending'
    CHECK (upload_status IN ('pending', 'uploaded', 'failed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_record_photos_client_id_key UNIQUE (field_record_id, local_photo_id)
);

CREATE INDEX IF NOT EXISTS idx_field_record_photos_record
  ON public.field_record_photos(field_record_id);

ALTER TABLE public.field_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_record_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_record_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "field_records_own" ON public.field_records;
CREATE POLICY "field_records_own" ON public.field_records
  FOR ALL USING (farmer_id = auth.uid()) WITH CHECK (farmer_id = auth.uid());

DROP POLICY IF EXISTS "field_record_readings_own" ON public.field_record_readings;
CREATE POLICY "field_record_readings_own" ON public.field_record_readings
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.field_records
      WHERE field_records.id = field_record_readings.field_record_id
        AND field_records.farmer_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "field_record_photos_own" ON public.field_record_photos;
CREATE POLICY "field_record_photos_own" ON public.field_record_photos
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.field_records
      WHERE field_records.id = field_record_photos.field_record_id
        AND field_records.farmer_id = auth.uid()
    )
  );

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'field-record-evidence',
  'field-record-evidence',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

DROP POLICY IF EXISTS "field_record_evidence_own" ON storage.objects;
CREATE POLICY "field_record_evidence_own"
  ON storage.objects FOR ALL TO authenticated
  USING (
    bucket_id = 'field-record-evidence'
    AND auth.uid()::text = (storage.foldername(name))[1]
  )
  WITH CHECK (
    bucket_id = 'field-record-evidence'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
