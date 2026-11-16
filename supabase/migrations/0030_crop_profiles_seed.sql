-- ═════════════════════════════════════════════════════════════════════════════
--  The forty-four crops a price can be found for.
--
--  Agmarknet quotes 110 commodities and the catalogue names 153 crops; only 27
--  of them spell a crop the same way. The rest are matched here by hand, which
--  is what turns "suitable" into "worth ₹x an acre".
--
--  Figures are reference ranges from the ICAR package of practices and state
--  agriculture handbooks. Yields are ordinary management rather than trial
--  plots, and input costs are round numbers — they decide the order of the
--  options, not anybody's accounts.
--
--  Idempotent: re-running updates the row rather than failing.
-- ═════════════════════════════════════════════════════════════════════════════

INSERT INTO public.crop_profiles (
  crop, sow_from_month, sow_to_month, sow_from_month_2, sow_to_month_2,
  season, duration_days, n_min_band, p_min_band, k_min_band, ph_min, ph_max,
  water_mm_min, water_mm_max, temp_min_c, temp_max_c,
  n_kg_per_acre, p_kg_per_acre, k_kg_per_acre,
  yield_q_per_acre, input_cost_acre, mandi_commodity, category, notes
) VALUES
-- ── Cereals ─────────────────────────────────────────────────────────────────
('rice',          6,  7, 11, 12, 'kharif',    135, 'medium','low',   'low',    5.0, 7.5, 1000, 1500, 20, 37,  48, 24, 24, 22.00, 24000, 'paddy(dhan)',                   'cereal',   'Kharif in most states; a boro crop follows in the east from November.'),
('wheat',        11, 12, NULL, NULL, 'rabi',   130, 'medium','medium','low',    6.0, 7.5,  400,  650,  5, 30,  48, 24, 16, 18.00, 20000, 'wheat',                         'cereal',   'Needs a cool spell to fill the grain, so a late sowing costs yield.'),
('maize',         6,  7,  1,  2, 'kharif',    100, 'medium','medium','medium', 5.5, 7.5,  500,  800, 18, 35,  60, 30, 24, 24.00, 18000, 'maize',                         'cereal',   'Sown twice a year where irrigation allows.'),
('pearl millet',  6,  7, NULL, NULL, 'kharif',  85, 'low',   'low',   'low',    6.5, 8.5,  300,  500, 25, 42,  32, 16, 8, 10.00,  9000, 'bajra(pearl millet/cumbu)',     'cereal',   'Holds up where rainfall is unreliable and the soil is poor.'),
('sorghum',       6,  7, NULL, NULL, 'kharif', 110, 'low',   'low',   'low',    6.0, 8.5,  350,  550, 22, 40,  32, 16, 8, 11.00,  9500, 'jowar(sorghum)',                'cereal',   'Drought-hardy; the stover is worth as much as the grain to a livestock farm.'),
('finger millet', 6,  7, NULL, NULL, 'kharif', 115, 'low',   'low',   'low',    5.0, 8.0,  400,  600, 20, 32,   24, 12, 10, 9.00,  8500, 'ragi(finger millet)',           'cereal',   'Suits the southern uplands and keeps for years after harvest.'),

-- ── Pulses ──────────────────────────────────────────────────────────────────
('chickpea',     10, 11, NULL, NULL, 'rabi',   110, 'low',   'medium','low',    6.0, 8.0,  300,  450, 15, 30,   8, 20, 8, 7.00, 12000, 'bengal gram(gram)',             'pulse',    'Fixes its own nitrogen, so it follows a cereal well.'),
('lentil',       10, 11, NULL, NULL, 'rabi',   115, 'low',   'medium','low',    6.0, 8.0,  280,  420, 15, 28,   8, 18, 8, 5.50, 11000, 'lentil(masur)(whole)',          'pulse',    'Sown on the moisture left behind by the monsoon.'),
('pigeon pea',    6,  7, NULL, NULL, 'kharif', 165, 'low',   'medium','low',    5.5, 8.0,  450,  700, 20, 35,   10, 20, 8, 6.50, 13000, 'pegeon pea(arhar fali)',        'pulse',    'Long duration; it holds the field through to the rabi sowing.'),
('mungbean',      6,  7,  3,  4, 'kharif',     65, 'low',   'medium','low',    6.0, 7.5,  250,  400, 25, 38,   8, 16, 8, 4.50,  9000, NULL,                            'pulse',    'Short enough to fit between two main crops. Agmarknet does not quote it, so no price is shown.'),
('urdbean',       6,  7, NULL, NULL, 'kharif',  80, 'low',   'medium','low',    6.0, 7.5,  280,  420, 25, 35,   8, 16, 8, 4.50,  9000, NULL,                            'pulse',    'Tolerates heavier soil than mungbean. Agmarknet does not quote it, so no price is shown.'),
('pea',          10, 11, NULL, NULL, 'rabi',    95, 'low',   'medium','medium', 6.0, 7.5,  300,  450, 10, 25,  10, 24, 16, 18.00, 16000, 'green peas',                    'pulse',    'Picked green it earns more than it does as a dry pulse.'),
('cowpea',        6,  7, NULL, NULL, 'kharif',   80, 'low',   'low',   'low',    5.5, 8.0,  300,  450, 22, 38,   8, 16, 8, 8.00, 10000, 'cowpea(veg)',                   'pulse',    'Doubles as fodder when the pods are left to dry.'),
('cluster bean',  6,  7, NULL, NULL, 'kharif',   95, 'low',   'low',   'low',    7.0, 8.5,  250,  400, 25, 42,   8, 16, 8, 7.00,  9500, 'cluster beans',                 'pulse',    'Among the few that crop properly on saline, sandy ground.'),

-- ── Oilseeds ────────────────────────────────────────────────────────────────
('groundnut',     6,  7,  1,  2, 'kharif',    115, 'low',   'medium','medium', 6.0, 7.5,  500,  700, 22, 35,  10, 20, 16, 10.00, 22000, 'groundnut',                     'oilseed',  'Wants a loose soil; it sets its pods underground.'),
('indian mustard',10, 11, NULL, NULL, 'rabi',  115, 'medium','medium','low',    6.0, 7.5,  250,  400, 10, 27,   32, 16, 16, 7.00, 11000, 'mustard',                       'oilseed',  'Cheap to grow and the first rabi crop off the field.'),
('sesame',        6,  7,  2,  3, 'kharif',     90, 'low',   'low',   'low',    5.5, 8.0,  300,  450, 25, 35,   16, 10, 8, 3.00,  8000, 'sesamum(sesame,gingelly,til)',  'oilseed',  'Drought-hardy but will not stand a waterlogged field.'),
('soybean',       6,  7, NULL, NULL, 'kharif', 100, 'low',   'medium','medium', 6.0, 7.5,  450,  700, 20, 32,  12, 26, 16, 11.00, 15000, 'soyabean',                      'oilseed',  'Needs the monsoon to arrive on time; late sowing loses pods.'),

-- ── Vegetables ──────────────────────────────────────────────────────────────
('potato',       10, 11, NULL, NULL, 'rabi',    95, 'high',  'high',  'high',   5.0, 6.5,  450,  650, 12, 25, 72, 48, 60, 100.00, 55000, 'potato',                        'vegetable','Heavy feeder and heavy earner; the seed alone is a third of the cost.'),
('tomato',        6,  7, 10, 11, 'year-round', 110, 'medium','high',  'high',   6.0, 7.0,  500,  700, 18, 30,  48, 32, 32, 90.00, 48000, 'tomato',                        'vegetable','Prices swing hard — worth watching the mandi before planting a lot.'),
('onion',        10, 11,  5,  6, 'rabi',       140, 'medium','high',  'high',   6.0, 7.5,  450,  650, 13, 32,  40, 24, 24, 90.00, 42000, 'onion',                         'vegetable','Stores for months, so it need not be sold into a low market.'),
('brinjal',       6,  7, 10, 11, 'year-round', 130, 'medium','medium','high',   5.5, 7.0,  500,  750, 20, 32,  48, 24, 24, 90.00, 40000, 'brinjal',                       'vegetable','Picks over several months rather than all at once.'),
('cabbage',       9, 11, NULL, NULL, 'rabi',    95, 'high',  'medium','high',   6.0, 7.0,  400,  550, 12, 25,  60, 32, 32, 85.00, 35000, 'cabbage',                       'vegetable','Wants the cool months; it bolts in heat.'),
('cauliflower',   8, 10, NULL, NULL, 'rabi',   100, 'high',  'medium','high',   6.0, 7.0,  400,  550, 12, 25,  60, 32, 32, 70.00, 36000, 'cauliflower',                   'vegetable','Early varieties fetch the best price before the glut.'),
('okra',          6,  7,  2,  3, 'kharif',      75, 'medium','medium','medium', 6.0, 7.5,  400,  600, 22, 35,  40, 20, 20, 45.00, 26000, 'bhindi(ladies finger)',         'vegetable','Picked every other day once it starts.'),
('bitter gourd',  6,  7,  1,  2, 'kharif',      95, 'medium','medium','medium', 6.0, 7.0,  450,  650, 20, 35,  40, 20, 20, 40.00, 28000, 'bitter gourd',                  'vegetable','Needs a trellis to crop properly.'),
('bottle gourd',  6,  7,  1,  2, 'kharif',      85, 'medium','medium','medium', 6.0, 7.5,  450,  650, 20, 35,  40, 20, 20, 60.00, 24000, 'bottle gourd',                  'vegetable','Cheap to grow and quick to the first picking.'),
('ridge gourd',   6,  7,  1,  2, 'kharif',      90, 'medium','medium','medium', 6.0, 7.5,  450,  650, 20, 35,  40, 20, 20, 45.00, 24000, 'ridgeguard(tori)',              'vegetable','Same ground and trellis as bitter gourd.'),
('pumpkin',       6,  7,  1,  2, 'kharif',     105, 'low',   'medium','medium', 6.0, 7.5,  400,  600, 20, 35,  32, 20, 20, 70.00, 20000, 'pumpkin',                       'vegetable','Keeps for weeks after cutting, which spreads the selling.'),
('cucumber',      6,  7,  2,  3, 'zaid',        65, 'medium','medium','medium', 6.0, 7.0,  350,  550, 20, 32,  32, 20, 20, 60.00, 22000, 'cucumbar(kheera)',              'vegetable','Short season; fits before the main kharif crop.'),
('ash gourd',     6,  7, NULL, NULL, 'kharif',  120, 'low',   'medium','medium', 6.0, 7.5,  400,  600, 22, 35,  32, 20, 20, 80.00, 20000, 'ashgourd',                      'vegetable','Stores longer than any other gourd.'),
('carrot',        9, 11, NULL, NULL, 'rabi',    95, 'medium','medium','high',   6.0, 7.0,  350,  500, 12, 25,  32, 24, 24, 70.00, 32000, 'carrot',                        'vegetable','Needs deep loose soil or the roots fork.'),
('radish',        9, 11,  2,  3, 'rabi',        45, 'medium','medium','medium', 6.0, 7.5,  250,  400, 12, 28,  24, 16, 16, 60.00, 15000, 'raddish',                       'vegetable','Six weeks from sowing to sale.'),
('beetroot',      9, 11, NULL, NULL, 'rabi',    85, 'medium','medium','high',   6.0, 7.5,  300,  450, 12, 25,  32, 24, 24, 60.00, 26000, 'beetroot',                      'vegetable','Tolerates a mildly saline soil that would stop carrots.'),
('spinach',       9, 11,  2,  3, 'rabi',        40, 'high',  'medium','medium', 6.0, 7.5,  200,  350, 10, 28,  32, 16, 16, 40.00, 14000, 'spinach',                       'vegetable','Cut several times from one sowing.'),
('capsicum',      6,  7, 10, 11, 'year-round', 120, 'medium','high',  'high',   6.0, 7.0,  450,  650, 18, 30,  48, 32, 32, 70.00, 45000, 'capsicum',                      'vegetable','Worth far more under a polyhouse than in the open.'),
('chilli',        6,  7, 10, 11, 'kharif',     150, 'medium','medium','high',   6.0, 7.5,  450,  650, 20, 35,  48, 24, 24, 25.00, 38000, 'green chilli',                  'spice',    'Sold green or dried, and the dry price holds better.'),
('garlic',       10, 11, NULL, NULL, 'rabi',    150, 'medium','high',  'high',   6.0, 7.5,  350,  500, 12, 25,  40, 24, 24, 50.00, 50000, 'garlic',                        'spice',    'Expensive to plant; the cloves are the seed.'),
('ginger',        4,  5, NULL, NULL, 'kharif',  240, 'high',  'medium','high',   5.5, 6.5,  800, 1200, 20, 32,  30, 20, 30, 60.00, 85000, 'ginger(green)',                 'spice',    'Nearly a year in the ground and the costliest seed of the lot.'),
('turmeric',      4,  6, NULL, NULL, 'kharif',  255, 'medium','medium','high',   5.5, 7.5,  700, 1000, 20, 32,  24, 20, 40, 60.00, 55000, 'turmeric',                      'spice',    'Cures and stores well, so it need not be sold at harvest.'),

-- ── Fruit and fibre ─────────────────────────────────────────────────────────
('banana',        6,  8,  2,  3, 'perennial',  330, 'high',  'medium','high',   6.0, 7.5, 1200, 1800, 20, 35, 80, 40, 120, 200.00, 90000, 'banana',                        'fruit',    'A year to the first bunch, then a ratoon crop follows.'),
('papaya',        6,  8,  2,  3, 'perennial',  300, 'medium','medium','high',   6.0, 7.0,  700, 1000, 22, 35, 60, 60, 60, 150.00, 60000, 'papaya',                        'fruit',    'Bears within the year, unlike most orchard fruit.'),
('jute',          3,  5, NULL, NULL, 'kharif',  120, 'medium','low',   'low',    6.0, 7.5,  600,  900, 24, 38,  24, 12, 12, 10.00, 16000, 'ambady/mesta/patson',           'fibre',    'Needs standing water to ret the stems after cutting.')
ON CONFLICT (crop) DO UPDATE SET
  sow_from_month   = EXCLUDED.sow_from_month,
  sow_to_month     = EXCLUDED.sow_to_month,
  sow_from_month_2 = EXCLUDED.sow_from_month_2,
  sow_to_month_2   = EXCLUDED.sow_to_month_2,
  season           = EXCLUDED.season,
  duration_days    = EXCLUDED.duration_days,
  n_min_band       = EXCLUDED.n_min_band,
  p_min_band       = EXCLUDED.p_min_band,
  k_min_band       = EXCLUDED.k_min_band,
  ph_min           = EXCLUDED.ph_min,
  ph_max           = EXCLUDED.ph_max,
  water_mm_min     = EXCLUDED.water_mm_min,
  water_mm_max     = EXCLUDED.water_mm_max,
  temp_min_c       = EXCLUDED.temp_min_c,
  temp_max_c       = EXCLUDED.temp_max_c,
  n_kg_per_acre    = EXCLUDED.n_kg_per_acre,
  p_kg_per_acre    = EXCLUDED.p_kg_per_acre,
  k_kg_per_acre    = EXCLUDED.k_kg_per_acre,
  yield_q_per_acre = EXCLUDED.yield_q_per_acre,
  input_cost_acre  = EXCLUDED.input_cost_acre,
  mandi_commodity  = EXCLUDED.mandi_commodity,
  category         = EXCLUDED.category,
  notes            = EXCLUDED.notes;
