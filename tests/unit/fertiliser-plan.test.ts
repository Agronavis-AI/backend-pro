

import { fertiliserPlan } from '../../src/modules/recommend/fertiliser';
import type { CropProfileRow } from '../../src/types/database.types';

/**
 * How much fertiliser to buy.
 *
 * Nothing here is predicted — the scheme publishes the dose, the soil card
 * says what the district holds and the bags carry a fixed nutrient content.
 * What these pin is the arithmetic, because the mistakes it prevents are
 * expensive: buying urea without counting the nitrogen the DAP already
 * carries over-applies the most costly nutrient on the list.
 */

const rice: CropProfileRow = {
  crop: 'rice', sow_from_month: 6, sow_to_month: 7,
  sow_from_month_2: null, sow_to_month_2: null,
  season: 'kharif', duration_days: 135,
  n_min_band: 'medium', p_min_band: 'low', k_min_band: 'low',
  ph_min: 5.0, ph_max: 7.5, water_mm_min: 1000, water_mm_max: 1500,
  temp_min_c: 20, temp_max_c: 37,
  n_kg_per_acre: 48, p_kg_per_acre: 24, k_kg_per_acre: 24,
  yield_q_per_acre: 22, input_cost_acre: 24000,
  mandi_commodity: 'paddy(dhan)', category: 'cereal', notes: null,
};

const medium = { nitrogen: 'Medium', phosphorus: 'Medium', potassium: 'Medium' } as const;
const product = (plan: ReturnType<typeof fertiliserPlan>, name: string) =>
  plan.products.find((p) => p.name === name);

describe('working out the bags', () => {
  it('meets phosphorus with DAP at its published strength', () => {
    const plan = fertiliserPlan(rice, 1, { ...medium });
    // 24 kg P2O5 at 46% = 52.2 kg of DAP.
    expect(product(plan, 'DAP')?.kg).toBeCloseTo(52.2, 1);
  });

  it('counts the nitrogen the DAP already carries before adding urea', () => {
    const plan = fertiliserPlan(rice, 1, { ...medium });
    // 52.2 kg DAP carries 9.4 kg N, leaving 38.6 of the 48 for urea: 83.9 kg.
    expect(product(plan, 'Urea')?.kg).toBeCloseTo(83.9, 0);
    expect(plan.workings.join(' ')).toContain('DAP already supplies');
  });

  it('meets potassium with MOP', () => {
    const plan = fertiliserPlan(rice, 1, { ...medium });
    // 24 kg K2O at 60% = 40 kg.
    expect(product(plan, 'MOP')?.kg).toBeCloseTo(40, 1);
  });

  it('scales with the field, not with a notional hectare', () => {
    const one = fertiliserPlan(rice, 1, { ...medium });
    const three = fertiliserPlan(rice, 3, { ...medium });
    expect(three.needed.n).toBeCloseTo(one.needed.n * 3, 1);
    expect(product(three, 'Urea')!.kg).toBeCloseTo(product(one, 'Urea')!.kg * 3, 0);
  });

  it('gives bag counts a farmer can buy in', () => {
    const plan = fertiliserPlan(rice, 1, { ...medium });
    expect(product(plan, 'DAP')?.bags).toBeCloseTo(1.0, 1);
  });
});

describe('what the ground already holds', () => {
  it('adds a quarter where the district tests low', () => {
    const plan = fertiliserPlan(rice, 1, { ...medium, nitrogen: 'Low' });
    expect(plan.needed.n).toBeCloseTo(48 * 1.25, 1);
    expect(plan.workings.join(' ')).toContain('nitrogen reads low');
  });

  it('takes a quarter off where it tests high', () => {
    const plan = fertiliserPlan(rice, 1, { ...medium, potassium: 'High' });
    expect(plan.needed.k).toBeCloseTo(24 * 0.75, 1);
  });

  it('uses the standard dose for a district with no reading', () => {
    // An unmeasured district should get the book figure, not a guess either way.
    expect(fertiliserPlan(rice, 1, { ...medium, phosphorus: 'N/A' }).needed.p).toBeCloseTo(24, 1);
    const none = fertiliserPlan(rice, 1, null);
    expect(none.needed.n).toBeCloseTo(48, 1);
    expect(none.workings.join(' ')).toContain('no soil reading');
  });
});

describe('crops that need little', () => {
  it('skips urea entirely when the DAP covers the nitrogen', () => {
    // A pulse fixes its own nitrogen: 8 kg N against 20 kg P2O5, and the DAP
    // for that phosphorus already carries more nitrogen than the crop wants.
    const chickpea = { ...rice, crop: 'chickpea', n_kg_per_acre: 8, p_kg_per_acre: 20, k_kg_per_acre: 8 };
    const plan = fertiliserPlan(chickpea, 1, { ...medium });
    expect(product(plan, 'Urea')).toBeUndefined();
    expect(plan.workings.join(' ')).toContain('no urea is needed');
  });
});
