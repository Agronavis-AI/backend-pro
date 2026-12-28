CREATE TABLE public.advisory_source_checks (
  source_id text PRIMARY KEY,
  state_lgd integer NOT NULL,
  url text NOT NULL CHECK (url LIKE 'https://%'),
  checked_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('available','changed','unavailable')),
  checksum text,
  detail text,
  CHECK (checksum IS NULL OR checksum ~ '^[a-f0-9]{64}$')
);
ALTER TABLE public.advisory_source_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.advisory_source_checks FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.advisory_source_checks TO service_role;
