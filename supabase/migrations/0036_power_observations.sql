-- The requested point and the source geometry are separate. POWER products
-- have different native grids even when returned by the same point request.
CREATE TABLE public.power_work (
  latitude numeric(7,4) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(7,4) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  day date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(latitude,longitude,day)
);
CREATE TABLE public.power_observations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  latitude numeric(7,4) NOT NULL, longitude numeric(7,4) NOT NULL, day date NOT NULL,
  fetched_at timestamptz NOT NULL,
  metadata jsonb NOT NULL, raw_values jsonb NOT NULL, reading jsonb NOT NULL,
  UNIQUE(latitude,longitude,day,fetched_at)
);
CREATE INDEX power_work_oldest ON public.power_work(created_at);
ALTER TABLE public.power_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.power_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.power_work,public.power_observations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.power_work TO service_role;
GRANT SELECT ON public.power_observations TO service_role;

CREATE FUNCTION public.power_record(p_lat numeric,p_lon numeric,p_day date,p_fetched timestamptz,p_metadata jsonb,p_raw jsonb,p_reading jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('/',round(p_lat,4),round(p_lon,4),p_day),0));
  INSERT INTO public.power_observations(latitude,longitude,day,fetched_at,metadata,raw_values,reading)
    VALUES(p_lat,p_lon,p_day,p_fetched,p_metadata,p_raw,p_reading)
    ON CONFLICT(latitude,longitude,day,fetched_at) DO NOTHING;
  DELETE FROM public.power_work WHERE latitude=p_lat AND longitude=p_lon AND day=p_day;
END; $$;

CREATE FUNCTION public.power_schedule(p_end date) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO public.power_work(latitude,longitude,day)
  SELECT p.lat,p.lon,p_end - n FROM
    (SELECT DISTINCT round(center_latitude::numeric,4) lat,round(center_longitude::numeric,4) lon
      FROM public.farm_fields WHERE center_latitude IS NOT NULL AND center_longitude IS NOT NULL) p
    CROSS JOIN generate_series(0,6) n
  WHERE NOT EXISTS (SELECT FROM public.power_observations o WHERE o.latitude=p.lat AND o.longitude=p.lon
    AND o.day=p_end-n AND NOT (
      (n <= 2 AND o.fetched_at >= date_trunc('day',now())) OR
      (n > 2 AND o.fetched_at >= now() - interval '30 days')
    ))
  ON CONFLICT DO NOTHING;
$$;

CREATE FUNCTION public.power_history(p_lat numeric,p_lon numeric,p_start date,p_end date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(reading || jsonb_build_object('observationId',id::text,'sourceFetchedAt',fetched_at) ORDER BY day),'[]'::jsonb)
  FROM (SELECT DISTINCT ON(day) id, day, reading, fetched_at FROM public.power_observations
    WHERE latitude=p_lat AND longitude=p_lon AND day BETWEEN p_start AND p_end ORDER BY day,fetched_at DESC) latest;
$$;
REVOKE ALL ON FUNCTION public.power_record(numeric,numeric,date,timestamptz,jsonb,jsonb,jsonb), public.power_schedule(date), public.power_history(numeric,numeric,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.power_record(numeric,numeric,date,timestamptz,jsonb,jsonb,jsonb), public.power_schedule(date), public.power_history(numeric,numeric,date,date) TO service_role;

-- The database retains pending work if Redis rejects a batch or loses a job.
ALTER TABLE public.power_work ADD COLUMN retry_after timestamptz NOT NULL DEFAULT now();
CREATE INDEX power_work_retry ON public.power_work(retry_after,created_at);
CREATE FUNCTION public.power_next_work(p_limit integer)
RETURNS TABLE(latitude numeric,longitude numeric,day date) LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH due AS (SELECT w.latitude,w.longitude,w.day FROM public.power_work w WHERE retry_after<=now()
    ORDER BY retry_after,created_at LIMIT least(greatest(p_limit,1),500) FOR UPDATE SKIP LOCKED)
  UPDATE public.power_work w SET retry_after=now()+interval '15 minutes' FROM due d
  WHERE (w.latitude,w.longitude,w.day)=(d.latitude,d.longitude,d.day) RETURNING w.latitude,w.longitude,w.day;
$$;
REVOKE ALL ON FUNCTION public.power_next_work(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.power_next_work(integer) TO service_role;
