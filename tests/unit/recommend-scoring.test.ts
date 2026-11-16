

import {
  overallFit,
  scoreSeason,
  scoreSoil,
  scoreTemperature,
  scoreWater,
  sowingWindows,
  WEIGHTS,
} from '../../src/modules/recommend/scoring';
import type { CropProfileRow } from '../../src/types/database.types';

/**
 * The ordering a farmer is shown.
 *
 * Nothing is removed from the list — the field is theirs and they may have a
 * reason to plant what the numbers rank poorly. What these pin is that the
 * order is right and that every mark against a crop is stated, so the advice
 * can be argued with rather than only obeyed.
 */

const base: CropProfileRow = {
  crop: 'test', sow_from_month: 6, sow_to_month: 7,
  sow_from_month_2: null, sow_to_month_2: null,
  season: 'kharif', duration_days: 100,
  n_min_band: 'low', p_min_band: 'low', k_min_band: 'low',
  ph_min: 6.0, ph_max: 7.5, water_mm_min: 400, water_mm_max: 600,
  temp_min_c: 20, temp_max_c: 35,
  n_kg_per_acre: 48, p_kg_per_acre: 24, k_kg_per_acre: 24,
  yield_q_per_acre: 20, input_cost_acre: 20000,
  mandi_commodity: 'test', category: 'cereal', notes: null,
};
const crop = (over: Partial<CropProfileRow> = {}): CropProfileRow => ({ ...base, ...over });

describe('sowing season', () => {
  it('scores full inside the window', () => {
    expect(scoreSeason(crop(), 6)).toEqual({ score: 1, note: null });
  });

  it('keeps an out-of-season crop on the list but far down it', () => {
    const out = scoreSeason(crop(), 11);
    // The mango case: ranks well on soil and price, plantable in a few weeks
    // of the year. It stays visible and says when to come back.
    expect(out.score).toBeLessThan(0.2);
    expect(out.note).toContain('June to July');
  });

  it('flags a window that opens next month rather than burying it', () => {
    const soon = scoreSeason(crop(), 5);
    expect(soon.score).toBeGreaterThan(0.3);
    expect(soon.note).toContain('next month');
  });

  it('handles a window that crosses the year end', () => {
    // November to February. Read as `from <= m <= to` this would exclude
    // December and January — the middle of its own season.
    const winter = crop({ sow_from_month: 11, sow_to_month: 2 });
    expect([11, 12, 1, 2].map((m) => scoreSeason(winter, m).score)).toEqual([1, 1, 1, 1]);
  });

  it('takes the nearer of two windows for a crop sown twice a year', () => {
    const maize = crop({ sow_from_month_2: 1, sow_to_month_2: 2 });
    expect(scoreSeason(maize, 1).score).toBe(1);
    expect(sowingWindows(maize)).toEqual(['June to July', 'January to February']);
  });
});

describe('soil', () => {
  const soil = { nitrogen: 'Medium', phosphorus: 'Medium', potassium: 'Medium', ph: 6.8 } as const;

  it('scores full when the district can feed it', () => {
    expect(scoreSoil(crop(), { ...soil })).toEqual({ score: 1, note: null });
  });

  it('treats the nutrient band as a floor, not a match', () => {
    expect(scoreSoil(crop({ k_min_band: 'medium' }), { ...soil, potassium: 'High' }).score).toBe(1);
  });

  it('marks down a shortfall and names the nutrient', () => {
    const r = scoreSoil(crop({ k_min_band: 'high' }), { ...soil, potassium: 'Low' });
    expect(r.score).toBeLessThan(1);
    // A fertiliser decision, not a reason the crop cannot be grown here.
    expect(r.note).toContain('potassium reads low');
  });

  it('scales the pH penalty with how far out the soil is', () => {
    const near = scoreSoil(crop(), { ...soil, ph: 7.8 }).score;
    const far = scoreSoil(crop(), { ...soil, ph: 9.0 }).score;
    expect(near).toBeGreaterThan(far);
  });

  it('does not punish a district with no reading on record', () => {
    expect(scoreSoil(crop(), null).score).toBeGreaterThan(0.5);
    expect(scoreSoil(crop(), { ...soil, nitrogen: 'N/A' }).score).toBe(1);
  });
});

describe('water and temperature', () => {
  it('scores full when the rain covers the crop', () => {
    expect(scoreWater(crop(), 500)).toEqual({ score: 1, note: null });
  });

  it('says how much watering a shortfall would need', () => {
    const r = scoreWater(crop(), 250);
    expect(r.score).toBeLessThan(1);
    expect(r.note).toContain('150 mm short');
  });

  it('marks down heat and cold by how far out they are', () => {
    expect(scoreTemperature(crop(), 12).note).toContain('colder');
    expect(scoreTemperature(crop(), 41).note).toContain('hotter');
    expect(scoreTemperature(crop(), 28)).toEqual({ score: 1, note: null });
  });

  it('does not punish a field the weather could not be read for', () => {
    expect(scoreWater(crop(), null).score).toBeGreaterThan(0.5);
    expect(scoreTemperature(crop(), null).score).toBeGreaterThan(0.5);
  });
});

describe('the final ordering', () => {
  const full = { score: 1, note: null };

  it('puts season above everything else', () => {
    // A crop that cannot be sown this month is not an option this month,
    // whatever else is true of it.
    expect(WEIGHTS.season).toBeGreaterThan(WEIGHTS.value);
    expect(WEIGHTS.season).toBeGreaterThan(WEIGHTS.soil);
  });

  it('ranks suitability above money', () => {
    const suitableCheap = overallFit({
      season: full, soil: full, water: full, temperature: full, value: 0,
    });
    const unsuitableRich = overallFit({
      season: { score: 0.1, note: null }, soil: { score: 0.4, note: null },
      water: full, temperature: full, value: 1,
    });
    // The most profitable crop on paper is a loss when the ground will not
    // carry it and the season has passed.
    expect(suitableCheap).toBeGreaterThan(unsuitableRich);
  });

  it('lets money decide between two equally suitable crops', () => {
    const rich = overallFit({ season: full, soil: full, water: full, temperature: full, value: 1 });
    const poor = overallFit({ season: full, soil: full, water: full, temperature: full, value: 0 });
    expect(rich).toBeGreaterThan(poor);
  });
});
