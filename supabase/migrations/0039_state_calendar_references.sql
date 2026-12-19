-- State planning data is read only by the coverage browser. Field eligibility
-- continues to use crop_calendar_scoped, which has no state-reference input.
CREATE TABLE public.state_calendar_references (
  state_lgd integer NOT NULL CHECK (state_lgd > 0),
  edition text NOT NULL,
  edition_end_year integer NOT NULL,
  source_title text NOT NULL,
  source_url text NOT NULL CHECK (source_url LIKE 'https://%'),
  pdf_page integer NOT NULL CHECK (pdf_page > 0),
  crop text NOT NULL, cycle text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('Cultivation','Sowing')),
  period text NOT NULL, harvest text NOT NULL,
  PRIMARY KEY (state_lgd,source_url,pdf_page,crop,cycle)
);
ALTER TABLE public.state_calendar_references ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.state_calendar_references FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.state_calendar_references TO service_role;

INSERT INTO public.state_calendar_references
SELECT 19,'2025–26',2026,'West Bengal Food & Supplies · Purchase Officers Handbook',
  'https://food.wb.gov.in/food/UserAdministration/uploads_Notice/9710_20251119_191106_3496.pdf',5,
  'Rice',cycle,'Cultivation',period,harvest FROM (VALUES
  ('Aus','May–Jun','Aug–Sep'), ('Aman','Jul–Aug','Nov–Dec'), ('Boro','Feb–Mar','May–Jun')
) r(cycle,period,harvest);

-- Appendix V. Preserve month-part precision. Omit blank cells, combined-state
-- entries and ambiguous rows (including conflicting chickpea/gram harvest dates).
INSERT INTO public.state_calendar_references
SELECT 10,'2024–25',2025,'Agricultural Statistics at a Glance · Appendix V',
  'https://nccd.gov.in/uploads/Agricultural_Statisitcs_at_a_Glance_2024_25_11da3cd37d.pdf',
  page,crop,cycle,'Sowing',period,harvest FROM (VALUES
  (443,'Rice','Kharif','Jun–Jul','Sep–Oct'),
  (443,'Rice','Rabi','Oct–Nov','Apr–May'),
  (443,'Rice','Summer','Feb–Mar','Jul–Aug'),
  (443,'Wheat','Rabi','Early Nov–late Dec','Late Mar–late Apr'),
  (446,'Arhar / Tur','Early duration','Early Jun–mid Jun','Early Nov–mid Nov'),
  (446,'Arhar / Tur','Long duration','Early Jul–mid Jul','Mid Apr–late Apr'),
  (448,'Mungbean / Urdbean','Kharif','Early Jul–late Aug','Mid Sep–late Oct'),
  (448,'Mungbean / Urdbean','Spring / Summer','Late Feb–early Apr','Early May–mid Jun'),
  (448,'Horsegram','Kharif','Mid Aug–late Aug','Late Oct–early Nov'),
  (451,'Lentil','Rabi','Mid Oct–mid Nov','Mid Mar–mid Apr'),
  (451,'Pea','Rabi','Mid Oct–mid Nov','Mid Mar–mid Apr'),
  (453,'Groundnut','Rabi','Mid Oct–mid Nov','Early Mar–late Mar'),
  (455,'Linseed','Rabi','Early Nov–late Nov','Mid Mar–late Apr'),
  (460,'Toria','Rapeseed–mustard','Mid Sep–late Oct','Jan–Feb'),
  (462,'Cotton','Kharif','Early Jul','Mid Oct–mid Nov'),
  (462,'Maize','Kharif','Mid Jun–early Jul','Mid Oct–mid Nov'),
  (462,'Maize','Rabi','Early Nov–late Dec','Early Feb–early Mar'),
  (462,'Maize','Spring','Early Feb–late Feb','Early May–late May'),
  (464,'Sugarcane','Kharif','Early Oct–late Nov','Early Oct–late Dec'),
  (464,'Sugarcane','Rabi','Early Feb–early Mar','Early Nov–late Feb'),
  (464,'Jute','Kharif','Mid Mar–early May','Mid Aug–early Oct')
) r(page,crop,cycle,period,harvest);

ALTER FUNCTION public.crop_calendar_coverage(integer) RENAME TO crop_calendar_district_coverage;
CREATE FUNCTION public.crop_calendar_coverage(p_state integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT public.crop_calendar_district_coverage(p_state) || jsonb_build_object('stateReferences',
    COALESCE((SELECT jsonb_agg(jsonb_build_object('crop',crop,'cycle',cycle,'operation',operation,
      'period',period,'harvest',harvest,'edition',edition,'source',source_title,'page',pdf_page,
      'url',source_url||'#page='||pdf_page) ORDER BY edition_end_year DESC,crop,cycle)
      FROM public.state_calendar_references WHERE state_lgd=p_state),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.crop_calendar_coverage(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crop_calendar_coverage(integer) TO service_role;
