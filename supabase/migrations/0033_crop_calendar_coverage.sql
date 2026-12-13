-- Published district calendar editions. Each correction or withdrawal appends
-- a version. Drafts and imported documents never belong in this table.
CREATE TABLE public.crop_calendar_rules (
  rule_id uuid NOT NULL DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  state_lgd integer NOT NULL CHECK (state_lgd > 0),
  district_lgd integer NOT NULL CHECK (district_lgd > 0),
  crop text NOT NULL CHECK (btrim(crop) <> ''),
  season text NOT NULL CHECK (btrim(season) <> ''),
  operation text NOT NULL CHECK (operation IN ('Direct sowing', 'Raise nursery', 'Transplant', 'Plant')),
  window_start date NOT NULL,
  window_end date NOT NULL CHECK (window_end >= window_start),
  irrigation text CHECK (irrigation IN ('Irrigated', 'Rainfed')),
  variety text CHECK (btrim(variety) <> ''),
  source_title text NOT NULL CHECK (btrim(source_title) <> ''),
  source_url text NOT NULL CHECK (source_url ~ '^https://[^[:space:]]+$'),
  source_locator text NOT NULL CHECK (btrim(source_locator) <> ''),
  reviewed_by text NOT NULL CHECK (btrim(reviewed_by) <> ''),
  reviewed_on date NOT NULL,
  review_expires_on date NOT NULL CHECK (review_expires_on > reviewed_on),
  withdrawn boolean NOT NULL DEFAULT false,
  PRIMARY KEY (rule_id, version)
);

ALTER TABLE public.crop_calendar_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crop_calendar_rules FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.crop_calendar_rules TO service_role;

-- Choose the latest edition before filtering place or review state. Moving,
-- withdrawing or expiring a rule must never resurrect an earlier edition.
CREATE FUNCTION public.crop_calendar_coverage(p_state integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH latest AS (
    SELECT DISTINCT ON (rule_id) *
    FROM public.crop_calendar_rules
    WHERE reviewed_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date
    ORDER BY rule_id, version DESC
  )
  SELECT jsonb_build_object(
    'stateCode', p_state,
    'fetchedAt', now(),
    'rules', COALESCE(jsonb_agg(jsonb_build_object(
      'id', rule_id, 'version', version, 'districtCode', district_lgd,
      'crop', crop, 'season', season, 'operation', operation,
      'windowStart', window_start, 'windowEnd', window_end,
      'irrigation', irrigation, 'variety', variety, 'source', source_title,
      'sourceUrl', source_url, 'sourceLocator', source_locator,
      'reviewedBy', reviewed_by, 'reviewedOn', reviewed_on, 'reviewExpiresOn', review_expires_on
    ) ORDER BY district_lgd, crop, season, rule_id), '[]'::jsonb)
  ) FROM latest
  WHERE state_lgd = p_state AND NOT withdrawn
    AND review_expires_on > (now() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

REVOKE ALL ON FUNCTION public.crop_calendar_coverage(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crop_calendar_coverage(integer) TO service_role;
