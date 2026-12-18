REVOKE INSERT, UPDATE, DELETE
  ON TABLE public.field_records,
            public.field_record_readings,
            public.field_record_photos
  FROM PUBLIC, anon, authenticated;

-- Allow authenticated users to read records (RLS still applies).
GRANT SELECT ON TABLE
  public.field_records,
  public.field_record_readings,
  public.field_record_photos
TO authenticated;

-- Allow the backend service-role client to manage records.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.field_records,
  public.field_record_readings,
  public.field_record_photos
TO service_role;

-- Evidence objects are written, verified and deleted only by the service-role
-- backend. Authenticated clients get read-only access (RLS still restricts the
-- path to their own user id), so they cannot bypass MIME/checksum validation or
-- delete evidence directly through Supabase Storage.
DROP POLICY IF EXISTS "field_record_evidence_own" ON storage.objects;
CREATE POLICY "field_record_evidence_own"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'field-record-evidence'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );