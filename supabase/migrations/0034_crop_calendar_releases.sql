-- An absent state setting allows district pilots. An explicit state pause
-- suppresses all of them. District LGD codes are positive; 0 means statewide.
CREATE TABLE IF NOT EXISTS public.crop_calendar_releases (
  state_lgd integer NOT NULL CHECK (state_lgd BETWEEN 1 AND 99),
  district_lgd integer NOT NULL DEFAULT 0 CHECK (district_lgd >= 0),
  enabled boolean NOT NULL,
  PRIMARY KEY (state_lgd, district_lgd)
);

ALTER TABLE public.crop_calendar_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crop_calendar_releases FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.crop_calendar_releases TO service_role;

CREATE INDEX IF NOT EXISTS crop_calendar_rules_state_rule_idx
  ON public.crop_calendar_rules (state_lgd, rule_id);

CREATE OR REPLACE FUNCTION public.crop_calendar_coverage(p_state integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH settings AS (
    SELECT district_lgd, enabled FROM public.crop_calendar_releases WHERE state_lgd = p_state
  ), statewide AS (
    SELECT (SELECT enabled FROM settings WHERE district_lgd = 0) AS enabled
  ), policy AS (
    SELECT COALESCE(s.enabled, false) AS default_enabled,
      COALESCE((SELECT jsonb_object_agg(district_lgd, enabled)
        FROM settings d WHERE d.district_lgd > 0 AND s.enabled IS DISTINCT FROM false
          AND d.enabled <> COALESCE(s.enabled, false)), '{}'::jsonb) AS overrides
    FROM statewide s
  )
  SELECT jsonb_build_object(
    'stateCode', p_state, 'fetchedAt', now(),
    'release', jsonb_build_object('defaultEnabled', default_enabled, 'districts', overrides),
    'rules', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.rule_id, 'version', r.version, 'districtCode', r.district_lgd,
        'crop', r.crop, 'season', r.season, 'operation', r.operation,
        'windowStart', r.window_start, 'windowEnd', r.window_end,
        'irrigation', r.irrigation, 'variety', r.variety, 'source', r.source_title,
        'sourceUrl', r.source_url, 'sourceLocator', r.source_locator,
        'reviewedBy', r.reviewed_by, 'reviewedOn', r.reviewed_on, 'reviewExpiresOn', r.review_expires_on
      ) ORDER BY r.district_lgd, r.crop, r.season, r.rule_id)
      FROM public.crop_calendar_rules r
      WHERE (default_enabled OR overrides <> '{}'::jsonb)
        AND r.state_lgd = p_state AND NOT r.withdrawn
        AND COALESCE((overrides->>r.district_lgd::text)::boolean, default_enabled)
        AND r.reviewed_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date
        AND r.review_expires_on > (now() AT TIME ZONE 'Asia/Kolkata')::date
        -- A newer effective edition can move to another state or be withdrawn.
        AND NOT EXISTS (SELECT FROM public.crop_calendar_rules newer WHERE newer.rule_id = r.rule_id
          AND newer.version > r.version AND newer.reviewed_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date)
    ), '[]'::jsonb)
  ) FROM policy;
$$;
