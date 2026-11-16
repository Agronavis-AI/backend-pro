-- Local development data. Never runs against a hosted project: the Supabase
-- CLI applies this only on `supabase db reset` against the Docker stack.
--
-- Gives a machine enough to open the app against: one signed-in farmer with
-- land in two states, so the crop ranking and the browse map both have
-- something real to answer for. Reference data (soil estimates, the crop
-- catalogue, crop profiles) already ships inside the migrations.

-- A confirmed user. The password is 'password' and only exists here.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data
) values (
  '00000000-0000-0000-0000-000000000000',
  '11111111-1111-1111-1111-111111111111',
  'authenticated', 'authenticated', 'dev@agronavis.local',
  crypt('password', gen_salt('bf')),
  now(), now(), now(),
  '{"provider":"email","providers":["email"]}', '{}'
) on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, created_at, updated_at)
values (
  gen_random_uuid(),
  '11111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-111111111111',
  '{"sub":"11111111-1111-1111-1111-111111111111","email":"dev@agronavis.local"}',
  'email', now(), now()
) on conflict do nothing;

insert into public.farmers (id, email, full_name, phone, language, state, district)
values (
  '11111111-1111-1111-1111-111111111111',
  'dev@agronavis.local', 'Dev Farmer', '9000000000', 'en', 'Uttar Pradesh', 'Lucknow'
) on conflict (id) do nothing;

insert into public.farms (id, farmer_id, name, area_acres, soil_type, irrigation, latitude, longitude)
values (
  '22222222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'Dev Farm', 4.5, 'loamy', 'flood', 26.8500000, 80.9500000
) on conflict (id) do nothing;

-- Two fields in two states, because the ranking, the task list and the map
-- are all per field — a single-state seed hides every bug in that split.
--
-- Lucknow because the soil seed in 0009 covers Uttar Pradesh, so the ranking
-- has a real soil band to score against; North 24 Parganas because it does
-- not, which is the fallback every other state takes.
insert into public.farm_fields
  (id, farm_id, name, area_acres, area_hectares, polygon, center_latitude, center_longitude, state, district)
values
  (
    '33333333-3333-3333-3333-333333333333',
    '22222222-2222-2222-2222-222222222222',
    'Lucknow Plot', 2.5, 1.01,
    '{"type":"Polygon","coordinates":[[[80.94,26.84],[80.96,26.84],[80.96,26.86],[80.94,26.86],[80.94,26.84]]]}',
    26.8500000, 80.9500000, 'Uttar Pradesh', 'Lucknow'
  ),
  (
    '44444444-4444-4444-4444-444444444444',
    '22222222-2222-2222-2222-222222222222',
    'Delta Plot', 2.0, 0.81,
    '{"type":"Polygon","coordinates":[[[88.42,22.61],[88.44,22.61],[88.44,22.63],[88.42,22.63],[88.42,22.61]]]}',
    22.6200000, 88.4300000, 'West Bengal', 'North 24 Parganas'
  )
on conflict (id) do nothing;
