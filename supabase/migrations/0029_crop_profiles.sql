-- ═════════════════════════════════════════════════════════════════════════════
--  What each crop needs, so a recommendation can be narrowed rather than scored.
--
--  A farmer in West Bengal is offered 63 crops and a farmer in Karnataka 117.
--  That is a catalogue, not advice. These rows let the list be cut down by
--  elimination — not sown this month, soil cannot support it, not enough water
--  — leaving a handful that can be ranked on what they are worth.
--
--  Every range is a reference figure from the ICAR package of practices and
--  state agriculture handbooks, not a measurement of anyone's field. They are
--  wide on purpose: a crop refused for being half a point outside a pH band is
--  worse advice than one offered with its risk stated.
-- ═════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.crop_profiles (
  -- The catalogue name, lower case, as `fertiliser_crops.name` spells it.
  crop              text        NOT NULL,

  -- Sowing window as month numbers, inclusive. A window that wraps the year
  -- end (November to February) has sow_from > sow_to, which the reader has to
  -- handle; storing it as two rows would duplicate everything else.
  sow_from_month    smallint    NOT NULL CHECK (sow_from_month BETWEEN 1 AND 12),
  sow_to_month      smallint    NOT NULL CHECK (sow_to_month BETWEEN 1 AND 12),
  -- A second window for crops genuinely sown twice a year, such as maize.
  sow_from_month_2  smallint    CHECK (sow_from_month_2 BETWEEN 1 AND 12),
  sow_to_month_2    smallint    CHECK (sow_to_month_2 BETWEEN 1 AND 12),

  season            text        NOT NULL
                    CHECK (season IN ('kharif', 'rabi', 'zaid', 'perennial', 'year-round')),
  duration_days     smallint    NOT NULL CHECK (duration_days BETWEEN 30 AND 2000),

  -- Soil tolerance. Nutrients are the Soil Health Card's own three bands, so
  -- they compare directly against regional_soil_data without a conversion.
  n_min_band        text        NOT NULL DEFAULT 'low'  CHECK (n_min_band IN ('low','medium','high')),
  p_min_band        text        NOT NULL DEFAULT 'low'  CHECK (p_min_band IN ('low','medium','high')),
  k_min_band        text        NOT NULL DEFAULT 'low'  CHECK (k_min_band IN ('low','medium','high')),
  ph_min            numeric(3,1) NOT NULL CHECK (ph_min BETWEEN 3 AND 10),
  ph_max            numeric(3,1) NOT NULL CHECK (ph_max BETWEEN 3 AND 10),

  -- Water need over the whole season, millimetres. Compared against rainfall
  -- plus whatever irrigation the farm has.
  water_mm_min      smallint    NOT NULL CHECK (water_mm_min BETWEEN 50 AND 3000),
  water_mm_max      smallint    NOT NULL CHECK (water_mm_max BETWEEN 50 AND 4000),

  temp_min_c        smallint    NOT NULL CHECK (temp_min_c BETWEEN -5 AND 50),
  temp_max_c        smallint    NOT NULL CHECK (temp_max_c BETWEEN -5 AND 55),

  -- What the crop takes out of the ground over a season, kilograms per acre
  -- of N, P2O5 and K2O. These are the scheme's own recommended doses, which
  -- is what makes a fertiliser quantity arithmetic rather than a guess: the
  -- soil card says what the district holds, this says what the crop wants,
  -- and the difference is what has to be bought.
  n_kg_per_acre     numeric(5,1) NOT NULL DEFAULT 0 CHECK (n_kg_per_acre >= 0),
  p_kg_per_acre     numeric(5,1) NOT NULL DEFAULT 0 CHECK (p_kg_per_acre >= 0),
  k_kg_per_acre     numeric(5,1) NOT NULL DEFAULT 0 CHECK (k_kg_per_acre >= 0),

  -- Quintals per acre under ordinary management, for the money estimate.
  yield_q_per_acre  numeric(6,2) NOT NULL CHECK (yield_q_per_acre > 0),
  -- Seed, fertiliser, labour and spray for one acre, rupees. A round figure:
  -- it decides the ordering of options, not anybody's accounts.
  input_cost_acre   integer     NOT NULL CHECK (input_cost_acre > 0),

  -- How Agmarknet spells this crop. The catalogue and the price feed disagree
  -- often enough — ladyfinger against bhindi, sesame against sesamum — that
  -- only 27 of 153 crops matched by name alone.
  mandi_commodity   text,

  category          text        NOT NULL
                    CHECK (category IN ('cereal','pulse','oilseed','vegetable','fruit','spice','fibre','other')),
  notes             text,
  CONSTRAINT crop_profiles_pkey PRIMARY KEY (crop),
  CONSTRAINT crop_profiles_ph_order CHECK (ph_max >= ph_min),
  CONSTRAINT crop_profiles_water_order CHECK (water_mm_max >= water_mm_min),
  CONSTRAINT crop_profiles_temp_order CHECK (temp_max_c >= temp_min_c),
  -- Either both halves of the second window or neither.
  CONSTRAINT crop_profiles_second_window CHECK (
    (sow_from_month_2 IS NULL) = (sow_to_month_2 IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_crop_profiles_season ON public.crop_profiles (season);
CREATE INDEX IF NOT EXISTS idx_crop_profiles_mandi  ON public.crop_profiles (mandi_commodity);

ALTER TABLE public.crop_profiles ENABLE ROW LEVEL SECURITY;

-- Reference data. Everyone signed in reads it; only the service role writes.
DROP POLICY IF EXISTS "crop_profiles_readable" ON public.crop_profiles;
CREATE POLICY "crop_profiles_readable"
  ON public.crop_profiles FOR SELECT TO authenticated
  USING (true);
