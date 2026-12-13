import { compareMargins } from '../../src/modules/recommend/stateMargins';

const profile = (crop: string, from: number, to: number, marginCost: number) => ({ crop,
  yield_q_per_acre: 10, input_cost_acre: marginCost, duration_days: 90, mandi_commodity: crop,
  sow_from_month: from, sow_to_month: to, sow_from_month_2: null, sow_to_month_2: null });

describe('state reference margin ranking', () => {
  it('ranks only reference profiles in their sowing window and reports coverage', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    const result = compareMargins('Test State', [profile('wheat', 11, 12, 20_000), profile('rice', 6, 7, 24_000)], [
      { commodity: 'wheat', modal_price: 3_000, arrival_date: '2026-12-12' },
      { commodity: 'rice', modal_price: 4_000, arrival_date: '2026-12-12' },
    ], now);

    expect(result).toMatchObject({ profiles: 2, eligibleProfiles: 1 });
    expect(result.crops).toEqual([{ crop: 'wheat', margin: 10_000, price: 3_000, date: '2026-12-12',
      yieldPerAcre: 10, costPerAcre: 20_000, days: 90 }]);
  });

  it('supports sowing windows crossing the year boundary and ties', () => {
    const now = new Date('2026-01-15T12:00:00Z');
    const rows = ['mustard', 'potato'].map(commodity => ({ commodity, modal_price: 2_000, arrival_date: '2026-01-14' }));
    const result = compareMargins('Test State', [profile('mustard', 10, 2, 1_000), profile('potato', 10, 2, 1_000)], rows, now);
    expect(result.crops.map(c => c.crop)).toEqual(['mustard', 'potato']);
    expect(result.crops[0]?.margin).toBe(result.crops[1]?.margin);
  });

  it('uses the Indian calendar date at month boundaries', () => {
    const now = new Date('2026-11-30T19:00:00Z'); // 1 December in India
    const result = compareMargins('Test State', [profile('wheat', 11, 11, 1_000), profile('mustard', 12, 12, 1_000)], [
      { commodity: 'wheat', modal_price: 2_000, arrival_date: '2026-11-30' },
      { commodity: 'mustard', modal_price: 2_000, arrival_date: '2026-12-01' },
    ], now);
    expect(result.crops.map(c => c.crop)).toEqual(['mustard']);
  });

  it('returns no monetary claim when a quote is missing or stale', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    const result = compareMargins('Test State', [profile('wheat', 11, 12, 1_000)], [
      { commodity: 'wheat', modal_price: 3_000, arrival_date: '2026-11-01' },
    ], now);
    expect(result.eligibleProfiles).toBe(1);
    expect(result.crops).toEqual([]);
  });
});
