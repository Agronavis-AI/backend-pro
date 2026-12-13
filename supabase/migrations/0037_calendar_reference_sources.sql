-- Source documents are edited independently of reviewed field decisions.
CREATE TABLE public.calendar_reference_sources (
  source_id text PRIMARY KEY CHECK (btrim(source_id) <> ''),
  state_lgd int NOT NULL CHECK (state_lgd BETWEEN 1 AND 99),
  district_lgd int NOT NULL CHECK (district_lgd > 0),
  district_name text NOT NULL CHECK (btrim(district_name) <> ''),
  title text NOT NULL CHECK (btrim(title) <> ''),
  publication_year int NOT NULL CHECK (publication_year BETWEEN 1900 AND 2200),
  source_url text NOT NULL CHECK (source_url ~ '^https://[^[:space:]]+$'),
  locator text NOT NULL CHECK (btrim(locator) <> ''),
  UNIQUE (state_lgd, district_lgd, source_url, locator)
);
CREATE TABLE public.calendar_reference_windows (
  source_id text REFERENCES public.calendar_reference_sources NOT NULL,
  position int NOT NULL CHECK (position > 0),
  crop text NOT NULL CHECK (btrim(crop) <> ''),
  season text NOT NULL DEFAULT 'Season unspecified' CHECK (btrim(season) <> ''),
  operation text,
  irrigation text CHECK (irrigation IN ('Irrigated', 'Rainfed')),
  period text NOT NULL CHECK (btrim(period) <> ''),
  PRIMARY KEY (source_id, position)
);
ALTER TABLE public.calendar_reference_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_reference_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.calendar_reference_sources, public.calendar_reference_windows FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.calendar_reference_sources, public.calendar_reference_windows TO service_role;

INSERT INTO public.calendar_reference_sources (source_id,state_lgd,district_lgd,district_name,title,publication_year,source_url,locator) VALUES
  ('wb-305-2011', 19, 305, 'Bankura', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%201-Bankura-31.12.2011.pdf#page=5', 'Section 1.12, p. 5'),
  ('wb-307-2011', 19, 307, 'Birbhum', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%203-Birbhum-31.12.2011.pdf#page=5', 'Section 1.12, p. 5'),
  ('wb-308-2011', 19, 308, 'Cooch Behar', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/UBKVV,%20Cooch%20Behar/WestBengal%204-Coochbehar-31.12.2011.pdf#page=5', 'Section 1.12, pp. 5–6'),
  ('wb-310-2011', 19, 310, 'Dakshin Dinajpur', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/UBKVV,%20Cooch%20Behar/WestBengal%205-Dakshin%20Dinajpur-31.12.2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-312-2011', 19, 312, 'Hooghly', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%207-Hooghly-31.12.2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-313-2011', 19, 313, 'Howrah', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%208-Howrah-31.12.2011.pdf#page=5', 'Section 1.12, p. 5'),
  ('wb-316-2011', 19, 316, 'Malda', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/UBKVV,%20Cooch%20Behar/WestBengal-10-Malda-31.12.2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-319-2011', 19, 319, 'Murshidabad', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%2011-Murshidabad-31.12.2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-320-2011', 19, 320, 'Nadia', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%2012-Nadia-31.12.2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-303-2011', 19, 303, 'North 24 Parganas', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%2013-North%2024%20Parganas-31-12-2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-317-2011', 19, 317, 'Purba Medinipur', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%2015-Purba%20Medinipur-31.12.2011.pdf#page=5', 'Section 1.12, p. 5'),
  ('wb-321-2011', 19, 321, 'Purulia', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%2016-Purulia-31.12.2011.pdf#page=5', 'Section 1.12, p. 5'),
  ('wb-304-2011', 19, 304, 'South 24 Parganas', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/BCKVV,%20Kalyani/WestBengal%2017-South%2024%20parganas-31.12.2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-311-2011', 19, 311, 'Uttar Dinajpur', 'ICAR district contingency plan', 2011, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/UBKVV,%20Cooch%20Behar/WestBengal%2018-Uttar%20Dinajpur-31.12.2011.pdf#page=6', 'Section 1.12, p. 6'),
  ('wb-664-2016', 19, 664, 'Alipurduar', 'ICAR district contingency plan', 2016, 'https://www.icar-crida.res.in/CP-2012/statewiseplans/West%20Bengal%20%28Pdf%29/Alipurduar-01.04.2016.pdf#page=5', 'Section 1.12, pp. 5–6'),
  ('wb-314-2021', 19, 314, 'Jalpaiguri', 'GKMS annual report 2020–21', 2021, 'https://www.atarikolkata.org/wp-content/uploads/2022/03/GKMS-Annual-Report-2020-21-compressed.pdf#page=56', 'Jalpaiguri district, table 2.11, PDF p. 56'),
  ('wb-303-2021', 19, 303, 'North 24 Parganas', 'GKMS annual report 2020–21', 2021, 'https://www.atarikolkata.org/wp-content/uploads/2022/03/GKMS-Annual-Report-2020-21-compressed.pdf#page=43', 'North 24 Parganas, section 2.11, PDF p. 43'),
  ('wb-306-2021', 19, 306, 'Purba Bardhaman', 'GKMS annual report 2020–21', 2021, 'https://www.atarikolkata.org/wp-content/uploads/2022/03/GKMS-Annual-Report-2020-21-compressed.pdf#page=123', 'Purba Bardhaman, section 2.11, PDF p. 123');

INSERT INTO public.calendar_reference_windows (source_id,position,crop,season,operation,irrigation,period) VALUES
  ('wb-305-2011', 1, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jul week 1–week 3'),
  ('wb-305-2011', 2, 'Rice', 'Kharif', NULL, 'Irrigated', 'Jul week 1–week 3'),
  ('wb-305-2011', 3, 'Rice', 'Rabi', NULL, 'Irrigated', 'Jan week 3–week 4'),
  ('wb-305-2011', 4, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 2–week 4'),
  ('wb-305-2011', 5, 'Wheat', 'Rabi', NULL, 'Irrigated', 'Nov week 1–week 2'),
  ('wb-307-2011', 1, 'Rice', 'Kharif', 'Transplant', 'Irrigated', 'Jul week 1–week 4'),
  ('wb-307-2011', 2, 'Rice', 'Rabi', 'Transplant', 'Irrigated', 'Jan week 3–week 4'),
  ('wb-307-2011', 3, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 2–week 4'),
  ('wb-307-2011', 4, 'Wheat', 'Rabi', NULL, 'Irrigated', 'Nov week 1–week 2'),
  ('wb-308-2011', 1, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jun week 3–Aug week 3'),
  ('wb-308-2011', 2, 'Rice', 'Kharif', NULL, 'Irrigated', 'Jun week 3–Aug week 3'),
  ('wb-308-2011', 3, 'Jute', 'Kharif', NULL, 'Rainfed', 'Mar week 3–Apr week 4'),
  ('wb-308-2011', 4, 'Mustard', 'Rabi', NULL, 'Irrigated', 'Oct week 3–Nov week 2'),
  ('wb-310-2011', 1, 'Rice', 'Kharif', 'Transplant', 'Rainfed', 'Jul week 1–Aug week 2'),
  ('wb-310-2011', 2, 'Wheat', 'Rabi', NULL, 'Irrigated', 'Nov week 2–Dec week 3'),
  ('wb-310-2011', 3, 'Mustard', 'Rabi', NULL, 'Irrigated', 'Oct week 4–Nov week 2'),
  ('wb-310-2011', 4, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 1–Dec week 4'),
  ('wb-310-2011', 5, 'Rice', 'Boro', NULL, NULL, 'Jan week 3–Feb week 2'),
  ('wb-310-2011', 6, 'Jute', 'Summer / pre-kharif', NULL, NULL, 'Mar week 4–Apr week 3'),
  ('wb-312-2011', 1, 'Jute', 'Kharif', NULL, 'Irrigated', 'Mar week 4–Apr week 2'),
  ('wb-312-2011', 2, 'Rice', 'Kharif', NULL, 'Irrigated', 'Jul week 1–week 3'),
  ('wb-312-2011', 3, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 2–week 4'),
  ('wb-313-2011', 1, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jul week 1–week 4'),
  ('wb-313-2011', 2, 'Rice', 'Kharif', NULL, 'Irrigated', 'Jul week 1–week 4'),
  ('wb-313-2011', 3, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 2–week 4'),
  ('wb-313-2011', 4, 'Rice', 'Rabi', NULL, 'Irrigated', 'Jan week 3–week 4'),
  ('wb-316-2011', 1, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jul week 1–Aug week 2'),
  ('wb-316-2011', 2, 'Black gram', 'Kharif', NULL, 'Rainfed', 'Aug week 2–week 4'),
  ('wb-316-2011', 3, 'Wheat', 'Rabi', NULL, 'Rainfed', 'Nov week 1–Dec week 2'),
  ('wb-316-2011', 4, 'Mustard', 'Rabi', NULL, 'Irrigated', 'Oct week 4–Nov week 2'),
  ('wb-316-2011', 5, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 1–Dec week 4'),
  ('wb-316-2011', 6, 'Rice', 'Boro', NULL, NULL, 'Jan week 3–Feb week 2'),
  ('wb-316-2011', 7, 'Jute', 'Summer / pre-kharif', NULL, NULL, 'Mar week 4–Apr week 3'),
  ('wb-319-2011', 1, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jul week 1–week 4'),
  ('wb-319-2011', 2, 'Rice', 'Kharif', NULL, 'Irrigated', 'Jul week 1–week 4'),
  ('wb-319-2011', 3, 'Jute', 'Kharif', NULL, 'Rainfed', 'Mid-Mar–mid-Apr'),
  ('wb-319-2011', 4, 'Jute', 'Kharif', NULL, 'Irrigated', 'Mid-Mar–mid-Apr'),
  ('wb-319-2011', 5, 'Wheat', 'Rabi', NULL, 'Rainfed', 'Nov week 2–week 4'),
  ('wb-320-2011', 1, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jun week 2–Aug week 1'),
  ('wb-320-2011', 2, 'Green gram', 'Kharif', NULL, 'Rainfed', 'Aug week 3–Sep week 2'),
  ('wb-320-2011', 3, 'Black gram', 'Kharif', NULL, 'Rainfed', 'Aug week 3–Sep week 2'),
  ('wb-320-2011', 4, 'Jute', 'Kharif', NULL, 'Irrigated', 'Mar week 4–Apr week 2'),
  ('wb-320-2011', 5, 'Lentil', 'Rabi', NULL, 'Rainfed', 'Nov week 1–week 3'),
  ('wb-320-2011', 6, 'Chickpea', 'Rabi', NULL, 'Rainfed', 'Nov week 1–week 3'),
  ('wb-320-2011', 7, 'Wheat', 'Rabi', NULL, 'Irrigated', 'Nov week 2–week 3'),
  ('wb-320-2011', 8, 'Rice', 'Boro', NULL, 'Irrigated', 'Jan week 3–Feb week 1'),
  ('wb-320-2011', 9, 'Sesame', 'Summer', NULL, 'Irrigated', 'Feb week 1–week 3'),
  ('wb-303-2011', 1, 'Rice', 'Kharif', 'Sowing', 'Rainfed', 'Jul week 1–week 4'),
  ('wb-303-2011', 2, 'Rice', 'Kharif', 'Sowing', 'Irrigated', 'Jul week 1–week 4'),
  ('wb-303-2011', 3, 'Jute', 'Kharif', 'Sowing', 'Rainfed', 'Mar week 2–week 3'),
  ('wb-303-2011', 4, 'Jute', 'Kharif', 'Sowing', 'Irrigated', 'Apr week 3–week 4'),
  ('wb-303-2011', 5, 'Wheat', 'Rabi', 'Sowing', 'Rainfed', 'Nov week 2–week 4'),
  ('wb-303-2011', 6, 'Wheat', 'Rabi', 'Sowing', 'Irrigated', 'Nov week 2–week 4'),
  ('wb-303-2011', 7, 'Rice', 'Rabi', 'Sowing', 'Irrigated', 'Jan week 3–week 4'),
  ('wb-317-2011', 1, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jul week 1–week 4'),
  ('wb-317-2011', 2, 'Jute', 'Kharif', NULL, 'Rainfed', 'Mar week 4–Apr week 3'),
  ('wb-317-2011', 3, 'Jute', 'Kharif', NULL, 'Irrigated', 'Mar week 4–Apr week 3'),
  ('wb-317-2011', 4, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 1–week 4'),
  ('wb-317-2011', 5, 'Rice', 'Rabi', NULL, 'Irrigated', 'Jan week 1–week 4'),
  ('wb-321-2011', 1, 'Maize', 'Kharif', NULL, 'Rainfed', 'Jul week 1–week 3'),
  ('wb-321-2011', 2, 'Rice', 'Kharif', NULL, 'Rainfed', 'Jul week 2–Aug week 1'),
  ('wb-321-2011', 3, 'Wheat', 'Rabi', NULL, 'Rainfed', 'Nov week 2–week 4'),
  ('wb-304-2011', 1, 'Rice', 'Aman', 'Transplant', 'Rainfed', 'Jul week 4–Aug week 4'),
  ('wb-311-2011', 1, 'Rice', 'Kharif', 'Transplant', 'Rainfed', 'Jul week 1–Aug week 2'),
  ('wb-311-2011', 2, 'Wheat', 'Rabi', NULL, 'Irrigated', 'Nov week 1–Dec week 2'),
  ('wb-311-2011', 3, 'Mustard', 'Rabi', NULL, 'Irrigated', 'Oct week 4–Nov week 2'),
  ('wb-311-2011', 4, 'Potato', 'Rabi', NULL, 'Irrigated', 'Nov week 1–Dec week 4'),
  ('wb-311-2011', 5, 'Rice', 'Boro', NULL, NULL, 'Jan week 3–Feb week 2'),
  ('wb-311-2011', 6, 'Jute', 'Summer / pre-kharif', NULL, NULL, 'Mar week 4–Apr week 3'),
  ('wb-664-2016', 1, 'Rice', 'Kharif', 'Transplant', 'Rainfed', 'Jun week 3–Aug week 3'),
  ('wb-664-2016', 2, 'Jute', 'Kharif', NULL, 'Rainfed', 'Mar week 3–Apr week 4'),
  ('wb-664-2016', 3, 'Mustard', 'Rabi', NULL, 'Irrigated', 'Oct week 3–Nov week 2'),
  ('wb-664-2016', 4, 'Wheat', 'Rabi', NULL, 'Irrigated', 'Nov week 2–Dec week 4'),
  ('wb-314-2021', 1, 'Rice', 'Aman', 'Sowing', NULL, '15 Jul–15 Aug'),
  ('wb-314-2021', 2, 'Jute', 'Season unspecified', 'Sowing', NULL, '15 Mar–15 May'),
  ('wb-314-2021', 3, 'Potato', 'Early', 'Sowing', NULL, '15 Oct–15 Nov'),
  ('wb-314-2021', 4, 'Potato', 'Late', 'Sowing', NULL, '15 Dec–15 Jan'),
  ('wb-314-2021', 5, 'Maize', 'Rabi', 'Sowing', NULL, 'Nov–Dec'),
  ('wb-314-2021', 6, 'Maize', 'Pre-kharif', 'Sowing', NULL, 'Feb–Mar'),
  ('wb-303-2021', 1, 'Rice', 'Season unspecified', 'Sowing', NULL, '15 Jun–20 Aug'),
  ('wb-303-2021', 2, 'Potato', 'Season unspecified', 'Sowing', NULL, '10 Nov–30 Nov'),
  ('wb-303-2021', 3, 'Mustard', 'Season unspecified', 'Sowing', NULL, '24 Nov–16 Dec'),
  ('wb-303-2021', 4, 'Lentil', 'Season unspecified', 'Sowing', NULL, '16 Nov–13 Dec'),
  ('wb-303-2021', 5, 'Black gram', 'Season unspecified', 'Sowing', NULL, '10 Feb–25 Feb'),
  ('wb-303-2021', 6, 'Green gram', 'Season unspecified', 'Sowing', NULL, '15 Feb–25 Feb'),
  ('wb-306-2021', 1, 'Rice', 'Season unspecified', 'Sowing', NULL, '1 Jul–30 Jul'),
  ('wb-306-2021', 2, 'Jute', 'Season unspecified', 'Sowing', NULL, '15 Mar–15 Apr'),
  ('wb-306-2021', 3, 'Potato', 'Season unspecified', 'Sowing', NULL, '15 Oct–30 Nov'),
  ('wb-306-2021', 4, 'Mustard', 'Season unspecified', 'Sowing', NULL, '1 Nov–30 Nov'),
  ('wb-306-2021', 5, 'Lentil', 'Season unspecified', 'Sowing', NULL, '15 Nov–15 Dec'),
  ('wb-306-2021', 6, 'Sesame', 'Season unspecified', 'Sowing', NULL, '15 Feb–30 Mar'),
  ('wb-306-2021', 7, 'Groundnut', 'Pre-kharif', 'Sowing', NULL, 'March'),
  ('wb-306-2021', 8, 'Groundnut', 'Kharif', 'Sowing', NULL, 'August');

-- The state map and the field's source browser may read these dates. The signed
-- field resolver calls crop_calendar_scoped directly and never sees references.
CREATE OR REPLACE FUNCTION public.crop_calendar_coverage(p_state integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH documents AS (
    SELECT s.district_lgd, s.publication_year, s.source_id, jsonb_build_object(
      'sourceDistrict', s.district_name, 'sourceTitle', s.title, 'sourceYear', s.publication_year,
      'sourceUrl', s.source_url, 'sourceLocator', s.locator,
      'windows', jsonb_agg(jsonb_build_object('crop',w.crop,'season',w.season,'operation',w.operation,
        'irrigation',w.irrigation,'period',w.period) ORDER BY w.position)
    ) AS document
    FROM public.calendar_reference_sources s JOIN public.calendar_reference_windows w USING (source_id)
    WHERE s.state_lgd = p_state GROUP BY s.source_id
  ), districts AS (
    SELECT district_lgd, jsonb_agg(document ORDER BY publication_year DESC, source_id) AS editions
    FROM documents GROUP BY district_lgd
  )
  SELECT public.crop_calendar_scoped(p_state, NULL) || jsonb_build_object(
    'references', coalesce(jsonb_object_agg(district_lgd, editions->0), '{}'::jsonb),
    'earlierReferences', coalesce(jsonb_object_agg(district_lgd, editions - 0)
      FILTER (WHERE jsonb_array_length(editions) > 1), '{}'::jsonb)
  ) FROM districts;
$$;
