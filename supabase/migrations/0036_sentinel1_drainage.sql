-- ═════════════════════════════════════════════════════════════════════════════
--  0036 — Sentinel-1 radar backscatter monitoring, drainage events & W2 records
--
--  Supports B4 (24-hour Sentinel-1 monitoring over partner fields with drainage
--  event flagging) and W2 (PII-free field-record logs for rice carbon MRV).
--  Idempotent: safe to re-run.
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.farm_fields
  ADD COLUMN IF NOT EXISTS is_partner boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_farm_fields_partner
  ON public.farm_fields (is_partner)
  WHERE is_partner = true;

CREATE TABLE IF NOT EXISTS public.sentinel1_readings (
  id              uuid          NOT NULL DEFAULT gen_random_uuid(),
  field_id        uuid          NOT NULL REFERENCES public.farm_fields(id) ON DELETE CASCADE,
  captured_on     date          NOT NULL,
  vv_db           numeric(6, 3) NOT NULL,
  vh_db           numeric(6, 3) NOT NULL,
  vh_vv_db        numeric(6, 3) NOT NULL,
  water_flag      text          NOT NULL CHECK (water_flag IN ('flooded', 'drained', 'transitional', 'low_pixel_count')),
  drainage_event  boolean       NOT NULL DEFAULT false,
  pixels          integer       NOT NULL DEFAULT 0,
  scene_id        text          NOT NULL,
  orbit_direction text,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT sentinel1_readings_pkey PRIMARY KEY (id),
  CONSTRAINT sentinel1_readings_unique UNIQUE (field_id, captured_on)
);

CREATE INDEX IF NOT EXISTS idx_s1_field_date
  ON public.sentinel1_readings (field_id, captured_on DESC);

ALTER TABLE public.sentinel1_readings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "s1_select_own" ON public.sentinel1_readings;
CREATE POLICY "s1_select_own"
  ON public.sentinel1_readings FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.farm_fields f
        JOIN public.farms fa ON fa.id = f.farm_id
       WHERE f.id = sentinel1_readings.field_id
         AND fa.farmer_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS public.field_records (
  id                         uuid        NOT NULL DEFAULT gen_random_uuid(),
  field_id                   uuid        NOT NULL REFERENCES public.farm_fields(id) ON DELETE CASCADE,
  season                     text        NOT NULL,
  crop                       text        NOT NULL DEFAULT 'rice',
  variety                    text,
  water_regime               text        NOT NULL CHECK (water_regime IN ('continuous', 'single_aeration', 'multiple_aeration')),
  transplanting_date         date,
  harvest_date               date,
  drainage_events            jsonb       NOT NULL DEFAULT '[]'::jsonb,
  organic_amendment_type     text        CHECK (organic_amendment_type IN ('none', 'straw_short', 'straw_long', 'compost', 'farmyard_manure', 'green_manure')),
  organic_amendment_t_per_ha numeric(8, 3) CHECK (organic_amendment_t_per_ha >= 0),
  yield_kg                   numeric(10, 2) CHECK (yield_kg >= 0),
  recorded_at                timestamptz NOT NULL DEFAULT now(),
  created_at                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_records_pkey PRIMARY KEY (id),
  CONSTRAINT field_records_field_season_unique UNIQUE (field_id, season)
);

CREATE INDEX IF NOT EXISTS idx_field_records_field
  ON public.field_records (field_id, season DESC);

ALTER TABLE public.field_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "field_records_own" ON public.field_records;
CREATE POLICY "field_records_own"
  ON public.field_records FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.farm_fields f
        JOIN public.farms fa ON fa.id = f.farm_id
       WHERE f.id = field_records.field_id
         AND fa.farmer_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
        FROM public.farm_fields f
        JOIN public.farms fa ON fa.id = f.farm_id
       WHERE f.id = field_records.field_id
         AND fa.farmer_id = auth.uid()
    )
  );
