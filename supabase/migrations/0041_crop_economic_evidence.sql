-- Published values retain their geography, units, edition and exact source.
CREATE TABLE public.crop_economic_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_lgd integer NOT NULL CHECK (state_lgd > 0),
  district_lgd integer CHECK (district_lgd > 0),
  crop text NOT NULL CHECK (btrim(crop) <> ''),
  season text NOT NULL CHECK (btrim(season) <> ''),
  metric text NOT NULL CHECK (metric IN ('yield','cost')),
  value numeric NOT NULL CHECK (value > 0 AND value < 1000000000),
  unit text NOT NULL,
  cost_basis text,
  year integer NOT NULL CHECK (year BETWEEN 1990 AND 2100),
  source_url text NOT NULL CHECK (source_url LIKE 'https://%'),
  source_locator text NOT NULL CHECK (btrim(source_locator) <> ''),
  source_checksum text NOT NULL CHECK (source_checksum ~ '^[a-f0-9]{64}$'),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  valid_until date NOT NULL,
  CHECK ((metric='yield' AND unit='kg/ha' AND cost_basis IS NULL) OR
         (metric='cost' AND unit='INR/ha' AND cost_basis IN ('A2','A2+FL','C2'))),
  UNIQUE NULLS NOT DISTINCT (state_lgd,district_lgd,crop,season,metric,cost_basis,year,source_checksum,source_locator)
);
CREATE INDEX crop_economics_lookup ON public.crop_economic_evidence(state_lgd,district_lgd,crop,season,year DESC);
ALTER TABLE public.crop_economic_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crop_economic_evidence FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.crop_economic_evidence TO service_role;
