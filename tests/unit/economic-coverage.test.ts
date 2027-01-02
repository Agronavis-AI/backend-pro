import { summarizeEconomicCoverage } from '../../src/modules/recommend/economicCoverage';

const row = (overrides: Record<string, unknown>) => ({
  id: 'id',
  district_lgd: 303,
  crop: 'Rice',
  season: 'Kharif',
  metric: 'yield',
  unit: 'kg/ha',
  cost_basis: null,
  year: 2026,
  ...overrides,
});

it('counts only matching district yield and C2 cost pairs', () => {
  const report = summarizeEconomicCoverage([
    row({}),
    row({ metric: 'cost', unit: 'INR/ha', cost_basis: 'A2' }),
    row({ district_lgd: null, metric: 'cost', unit: 'INR/ha', cost_basis: 'C2' }),
    row({ district_lgd: 304, crop: 'Wheat', metric: 'cost', unit: 'INR/ha', cost_basis: 'C2' }),
  ]);
  expect(report.yieldStatus).toBe('ingested');
  expect(report.costStatus).toBe('ingested');
  expect(report.district(303)).toEqual({
    yieldCrops: 1,
    districtCostCrops: 0,
    pairedCrops: 1,
    pairedWithStateCost: 1,
  });
  expect(report.district(304).pairedCrops).toBe(0);
});
