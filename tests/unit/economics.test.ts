import { localEconomics, type EconomicEvidence } from '../../src/modules/recommend/economics';
const base = { state_lgd: 10, district_lgd: 223, crop: 'wheat', season: 'rabi', year: 2024,
  source_url: 'https://example.org/fixture', source_locator: 'Table 1', source_checksum: 'a'.repeat(64), source_path: null, valid_until: '2027-01-01' };
const rows: EconomicEvidence[] = [
  { ...base, metric: 'yield', value: 4000, unit: 'kg/ha', cost_basis: null },
  { ...base, district_lgd: null, metric: 'cost', value: 60000, unit: 'INR/ha', cost_basis: 'C2' },
];
it('converts units and retains state cost provenance with district yield', () => {
  const value = localEconomics(rows, 10, 223, 'Wheat', 'Rabi', '2026-12-25');
  expect(value?.yieldQuintalsPerAcre).toBeCloseTo(16.1874);
  expect(value?.costPerAcre).toBeCloseTo(24281.1385);
  expect(value?.costSource.district_lgd).toBeNull();
});
it('withholds economics for another district, expired evidence or conflicting values', () => {
  expect(localEconomics(rows, 10, 224, 'wheat', 'rabi', '2026-12-25')).toBeNull();
  expect(localEconomics(rows, 10, 223, 'wheat', 'rabi', '2027-02-01')).toBeNull();
  expect(localEconomics([...rows, { ...rows[0], value: 5000 }], 10, 223, 'wheat', 'rabi', '2026-12-25')).toBeNull();
});
