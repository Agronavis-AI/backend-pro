-- Immutable source files, plus one atomically replaced current edition per feed.
CREATE TABLE public.calendar_import_files (
  checksum text PRIMARY KEY CHECK (length(checksum)=64), original bytea NOT NULL
);
CREATE TABLE public.calendar_import_editions (
  feed text NOT NULL, checksum text REFERENCES public.calendar_import_files NOT NULL,
  issued date NOT NULL, checked_at timestamptz NOT NULL, PRIMARY KEY(feed,checksum)
);
CREATE TABLE public.calendar_import_heads (
  feed text PRIMARY KEY, checksum text NOT NULL, issued date NOT NULL, checked_at timestamptz NOT NULL,
  state_lgd int, district_lgd int, url text NOT NULL, expires date, rules jsonb NOT NULL,
  FOREIGN KEY(feed,checksum) REFERENCES public.calendar_import_editions
);
ALTER TABLE public.calendar_import_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_import_editions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_import_heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.calendar_import_files,public.calendar_import_editions,public.calendar_import_heads
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.calendar_import_heads TO service_role;

CREATE TABLE public.calendar_source_checks (
  feed text PRIMARY KEY, checked_at timestamptz NOT NULL, status text NOT NULL CHECK(status IN ('published','withdrawn','unsupported')),
  checksum text REFERENCES public.calendar_import_files
);
ALTER TABLE public.calendar_source_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.calendar_source_checks FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.calendar_source_checks TO service_role;

CREATE FUNCTION public.calendar_publish(p_feed text,p_url text,p_checked timestamptz,p_original text,p_data jsonb,
  p_state integer,p_district integer) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE raw bytea := decode(p_original,'base64'); hash text := encode(sha256(raw),'hex');
  edition date := (p_data->>'issued')::date; deadline date := (p_data->>'expires')::date;
  head public.calendar_import_heads; compiled jsonb := '[]'; doc record;
BEGIN
  IF edition IS NULL OR edition > (now() AT TIME ZONE 'Asia/Kolkata')::date OR
     jsonb_typeof(p_data->'rows') IS DISTINCT FROM 'array' OR substring(raw FROM 1 FOR 5) <> convert_to('%PDF-','UTF8') OR
     octet_length(raw)>16000000 OR p_checked > now()+interval '1 minute' THEN RAISE EXCEPTION 'Invalid calendar edition'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_feed,0));
  SELECT * INTO head FROM public.calendar_import_heads WHERE feed=p_feed;
  IF head.issued>edition OR EXISTS (SELECT FROM public.calendar_source_checks WHERE feed=p_feed AND checked_at>=p_checked)
    THEN RETURN 'older'; END IF;
  INSERT INTO public.calendar_import_files VALUES(hash,raw) ON CONFLICT DO NOTHING;
  INSERT INTO public.calendar_source_checks VALUES(p_feed,p_checked,'published',hash)
    ON CONFLICT(feed) DO UPDATE SET checked_at=excluded.checked_at,status=excluded.status,checksum=excluded.checksum;
  IF head.checksum=hash AND head.expires IS NOT DISTINCT FROM deadline THEN
    UPDATE public.calendar_import_heads SET checked_at=p_checked WHERE feed=p_feed;
    RETURN 'unchanged';
  END IF;
  IF p_feed='pmfby-2018' THEN
    IF p_url <> 'https://www.pmfby.gov.in/pdf/New_Crop_Calendar_20.09.18.pdf' OR edition <> '2018-09-20'
       OR p_state IS NOT NULL OR p_district IS NOT NULL OR deadline IS NOT NULL OR jsonb_array_length(p_data->'rows')=0
       THEN RAISE EXCEPTION 'Invalid historical source'; END IF;
    DELETE FROM public.calendar_reference_windows WHERE source_id LIKE 'pmfby-2018-%';
    DELETE FROM public.calendar_reference_sources WHERE source_id LIKE 'pmfby-2018-%';
    FOR doc IN SELECT (r->>'state')::int state,(r->>'district')::int district,r->>'name' district_name,
      min((r->>'page')::int) first_page, max((r->>'page')::int) last_page,jsonb_agg(r) entries
      FROM jsonb_array_elements(p_data->'rows') r GROUP BY 1,2,3 LOOP
      INSERT INTO public.calendar_reference_sources VALUES
        ('pmfby-2018-'||doc.district,doc.state,doc.district,doc.district_name,'PMFBY crop calendar',2018,
          p_url||'#page='||doc.first_page,'Sowing Period, PDF pp. '||doc.first_page||'–'||doc.last_page);
      INSERT INTO public.calendar_reference_windows (source_id,position,crop,season,operation,period)
        SELECT 'pmfby-2018-'||doc.district,(r->>'position')::int,r->>'crop',r->>'season','Sowing',r->>'period'
        FROM jsonb_array_elements(doc.entries) r;
    END LOOP;
  ELSE
    IF p_state IS NULL OR p_district IS NULL OR p_feed <> 'imd-'||p_state||'-'||p_district OR
      p_url NOT LIKE 'https://imdagrimet.gov.in/Services/DistrictBulletin.php?%' OR deadline IS DISTINCT FROM edition+5
      THEN RAISE EXCEPTION 'Invalid advisory'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(p_data->'rows') r WHERE
      r->>'crop' IS DISTINCT FROM 'Wheat' OR r->>'operation' IS DISTINCT FROM 'Direct sowing' OR
      r->>'season' IS DISTINCT FROM 'Rabi' OR r->>'irrigation' IS DISTINCT FROM 'Irrigated' OR
      coalesce(btrim(r->>'variety'),'')='' OR coalesce((r->>'page')::int,0)<1) THEN RAISE EXCEPTION 'Invalid action'; END IF;
    SELECT coalesce(jsonb_agg((r-'page') || jsonb_build_object(
      'id',md5(p_feed||hash||r::text)::uuid,'version',1,'districtCode',p_district,
      'windowStart',edition+1,'windowEnd',deadline-1,'source','IMD district agromet bulletin',
      'sourceLocator','PDF p. '||(r->>'page'),'sourceUrl',p_url||'#page='||(r->>'page'),
      'provenance','automated','sourceChecksum',hash,'reviewedBy','IMD district bulletin',
      'reviewedOn',edition,'reviewExpiresOn',deadline)), '[]') INTO compiled FROM jsonb_array_elements(p_data->'rows') r;
  END IF;
  INSERT INTO public.calendar_import_editions VALUES(p_feed,hash,edition,p_checked) ON CONFLICT DO NOTHING;
  INSERT INTO public.calendar_import_heads VALUES(p_feed,hash,edition,p_checked,p_state,p_district,p_url,deadline,compiled)
    ON CONFLICT(feed) DO UPDATE SET checksum=excluded.checksum,issued=excluded.issued,checked_at=excluded.checked_at,
    expires=excluded.expires,rules=excluded.rules,url=excluded.url;
  RETURN 'published';
END; $$;
REVOKE ALL ON FUNCTION public.calendar_publish(text,text,timestamptz,text,jsonb,int,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_publish(text,text,timestamptz,text,jsonb,int,int) TO service_role;

ALTER FUNCTION public.crop_calendar_scoped(integer,integer) RENAME TO crop_calendar_manual;
CREATE FUNCTION public.crop_calendar_scoped(p_state integer,p_district integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH base AS (SELECT public.crop_calendar_manual(p_state,p_district) report), eligible AS (
   SELECT h.* FROM public.calendar_import_heads h WHERE h.state_lgd=p_state
   AND (p_district IS NULL OR h.district_lgd=p_district)
   AND (now() AT TIME ZONE 'Asia/Kolkata')::date >= h.issued AND (now() AT TIME ZONE 'Asia/Kolkata')::date < h.expires
   AND NOT EXISTS (SELECT FROM public.crop_calendar_releases s WHERE s.state_lgd=p_state AND
     s.district_lgd IN (0,h.district_lgd) AND NOT s.enabled)
 )
 SELECT jsonb_set(jsonb_set(report,'{rules}',report->'rules' || coalesce((
    SELECT jsonb_agg(r) FROM eligible e CROSS JOIN LATERAL jsonb_array_elements(e.rules) r),'[]')),
   '{release,districts}', report#>'{release,districts}' || coalesce((SELECT jsonb_object_agg(district_lgd,true)
     FROM eligible WHERE jsonb_array_length(rules)>0),'{}'))
   ||jsonb_build_object('bulletins',coalesce((SELECT jsonb_object_agg(district_lgd,jsonb_build_object(
    'issued',issued,'expires',expires,'url',url,'checksum',checksum)) FROM eligible),'{}'))
 FROM base;
$$;
REVOKE ALL ON FUNCTION public.crop_calendar_scoped(int,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crop_calendar_scoped(int,int) TO service_role;

CREATE FUNCTION public.calendar_price_inventory(p_state text,p_days int) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(jsonb_object_agg(name,latest),'{}') FROM (
    SELECT lower(btrim(district)) name,max(arrival_date) latest FROM public.market_prices
    WHERE lower(state)=lower(p_state) AND arrival_date BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date-p_days
      AND (now() AT TIME ZONE 'Asia/Kolkata')::date AND modal_price>0 AND lower(unit)='quintal'
    GROUP BY 1) places;
$$;
REVOKE ALL ON FUNCTION public.calendar_price_inventory(text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_price_inventory(text,int) TO service_role;

CREATE FUNCTION public.calendar_suspend(p_feed text,p_checked timestamptz,p_original text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE raw bytea := decode(p_original,'base64'); hash text := encode(sha256(raw),'hex');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_feed,0));
  IF EXISTS (SELECT FROM public.calendar_source_checks WHERE feed=p_feed AND checked_at>=p_checked) THEN RETURN; END IF;
  IF raw IS NOT NULL THEN INSERT INTO public.calendar_import_files VALUES(hash,raw) ON CONFLICT DO NOTHING; END IF;
  INSERT INTO public.calendar_source_checks VALUES(p_feed,p_checked,CASE WHEN raw IS NULL THEN 'withdrawn' ELSE 'unsupported' END,hash)
    ON CONFLICT(feed) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,checksum=excluded.checksum;
  IF p_feed='pmfby-2018' THEN
    DELETE FROM public.calendar_reference_windows WHERE source_id LIKE 'pmfby-2018-%';
    DELETE FROM public.calendar_reference_sources WHERE source_id LIKE 'pmfby-2018-%';
    DELETE FROM public.calendar_import_heads WHERE feed=p_feed;
  ELSE
    UPDATE public.calendar_import_heads SET expires=issued, checked_at=p_checked WHERE feed=p_feed;
  END IF;
END; $$;
REVOKE ALL ON FUNCTION public.calendar_suspend(text,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_suspend(text,timestamptz,text) TO service_role;
