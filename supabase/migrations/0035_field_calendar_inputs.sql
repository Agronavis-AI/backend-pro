ALTER TABLE public.farm_fields ADD COLUMN irrigated boolean;
ALTER TABLE public.crops ADD COLUMN fertiliser_profile_crop text REFERENCES public.crop_profiles(crop);
/
-- Freeze the planting's reference profile while the scheme catalogue exists.
-- A scheme belonging to another state or an unknown scheme gets no estimate.
CREATE FUNCTION public.link_planting_profile() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE crop_name text;
BEGIN
  IF NEW.shc_crop_id IS NULL THEN
    crop_name := NEW.name;
  ELSE
    SELECT s.name INTO crop_name FROM public.fertiliser_crops s
    JOIN public.farm_fields f ON f.id = NEW.field_id AND lower(f.state) = lower(s.state)
    WHERE s.shc_id = NEW.shc_crop_id;
  END IF;
  SELECT min(p.crop) INTO NEW.fertiliser_profile_crop FROM public.crop_profiles p
  WHERE lower(btrim(p.crop)) = lower(btrim(crop_name)) HAVING count(*) = 1;
  RETURN NEW;
END;
$$;

CREATE TRIGGER link_planting_profile BEFORE INSERT OR UPDATE OF field_id, shc_crop_id
ON public.crops FOR EACH ROW EXECUTE FUNCTION public.link_planting_profile();

UPDATE public.crops SET shc_crop_id = shc_crop_id;

-- The map and field use the same release and revision policy. Limit field reads
-- before JSON aggregation so a field never downloads its entire state's rules.
CREATE INDEX crop_calendar_rules_district_idx ON public.crop_calendar_rules (state_lgd, district_lgd);
CREATE FUNCTION public.crop_calendar_scoped(p_state integer, p_district integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH settings AS (
    SELECT district_lgd, enabled FROM public.crop_calendar_releases WHERE state_lgd = p_state
      AND (p_district IS NULL OR district_lgd IN (0, p_district))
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
        AND r.state_lgd = p_state AND (p_district IS NULL OR r.district_lgd = p_district) AND NOT r.withdrawn
        AND COALESCE((overrides->>r.district_lgd::text)::boolean, default_enabled)
        AND r.reviewed_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date
        AND r.review_expires_on > (now() AT TIME ZONE 'Asia/Kolkata')::date
        -- A newer effective edition can move to another state or be withdrawn.
        AND NOT EXISTS (SELECT FROM public.crop_calendar_rules newer WHERE newer.rule_id = r.rule_id
          AND newer.version > r.version AND newer.reviewed_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date)
    ), '[]'::jsonb)
  ) FROM policy;
$$;

REVOKE ALL ON FUNCTION public.crop_calendar_scoped(integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crop_calendar_scoped(integer,integer) TO service_role;

CREATE OR REPLACE FUNCTION public.crop_calendar_coverage(p_state integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT public.crop_calendar_scoped(p_state, NULL);
$$;
