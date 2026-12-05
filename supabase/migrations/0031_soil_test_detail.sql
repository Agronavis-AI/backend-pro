-- The rest of what a Soil Health Card prints.
--
-- The table held the six measures the dashboard estimate needed. A farmer
-- entering their own card has more than that in front of them: salinity and
-- the micronutrients are on every printed card, and zinc and boron deficiency
-- is widespread enough in Indian soils to be worth acting on.
--
-- All nullable: a card that lists only N, P and K is still a real test.

ALTER TABLE public.soil_health_history
  ADD COLUMN IF NOT EXISTS electrical_conductivity numeric,  -- dS/m
  ADD COLUMN IF NOT EXISTS sulphur                 numeric,  -- ppm
  ADD COLUMN IF NOT EXISTS zinc                    numeric,  -- ppm
  ADD COLUMN IF NOT EXISTS boron                   numeric,  -- ppm
  ADD COLUMN IF NOT EXISTS iron                    numeric,  -- ppm
  ADD COLUMN IF NOT EXISTS manganese               numeric,  -- ppm
  ADD COLUMN IF NOT EXISTS copper                  numeric,  -- ppm
  ADD COLUMN IF NOT EXISTS lab_name                text,
  -- How the reading arrived, so the screen can say "Card read" or "Typed in"
  -- and a later card scan can be told apart from a hand-entered figure.
  ADD COLUMN IF NOT EXISTS source                  text
    CHECK (source IN ('typed', 'scanned', 'sensor'));

COMMENT ON COLUMN public.soil_health_history.electrical_conductivity
  IS 'Salinity in dS/m. Above about 1 starts to hurt most crops.';
COMMENT ON COLUMN public.soil_health_history.source
  IS 'typed | scanned | sensor — how the farmer supplied the reading.';
