import { activeStateCrops } from '../../src/modules/recommend/stateMargins';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import type { CalendarCoverage, DistrictCalendarRule as Rule, FieldCalendar } from '../../src/types/api.types';
import { districtFor, resolveCalendar } from '../../src/modules/recommend/fieldCalendar';
import { signCalendar } from '../../src/modules/recommend/calendar.service';
import directory from '../../src/modules/recommend/districtDirectory.json';

const scope = { accountId: 'a', fieldId: 'f', fieldRevision: 'v1', irrigated: null, district: 'Supaul', state: 'Bihar', choice: {} };
const base: Rule = { id: 'fixture', version: 2, districtCode: 223, crop: 'Rice', season: 'Boro', operation: 'Raise nursery',
  windowStart: '2026-12-01', windowEnd: '2027-01-15', reviewExpiresOn: '2027-04-01', reviewedOn: '2026-09-01',
  irrigation: null, variety: null, source: 'Fixture only', sourceUrl: 'https://example.org', sourceLocator: 'Table 2', reviewedBy: 'Test' };
const report: CalendarCoverage = { stateCode: 10, fetchedAt: '2026-12-13T09:00:00Z', rules: [base], release: { defaultEnabled: true, districts: {} } };
const resolve = (rules: Rule[], inputs: Partial<FieldCalendar> = {}, changes: Partial<CalendarCoverage> = {}) =>
  resolveCalendar({ ...scope, ...inputs }, { ...report, rules, ...changes });

it('resolves the bundled district codes within their own state', () => {
  for (const [state, area] of Object.entries(directory)) {
    for (const [district, code] of Object.entries(area.districts)) {
      expect(districtFor(state, district)).toEqual({ stateCode: area.code, districtCode: code });
    }
  }
  expect(districtFor('Punjab', 'Supaul')).toBeNull();
});
it.each([['2026-11-30T18:29:59Z', 'closed'], ['2026-11-30T18:30:00Z', 'open'],
  ['2027-01-15T18:29:59Z', 'open'], ['2027-01-15T18:30:00Z', 'closed']])('honours IST boundaries at %s', (fetchedAt, status) => {
  expect(resolve([base], {}, { fetchedAt }).decisions[0].status).toBe(status);
});
it('keeps December Kharif rice closed in Muzaffarpur and explains its dates', () => {
  const result = resolve([{ ...base, season: 'Kharif', districtCode: 208, windowStart: '2026-06-01', windowEnd: '2026-07-31' }],
    { district: 'Muzaffarpur' }).decisions[0];
  expect(result.status).toBe('closed');
  expect(result.reason).toContain('2026-07-31');
  expect(result.rules[0].sourceLocator).toBe('Table 2');
});
it('asks once only when the irrigation answer changes the available action', () => {
  const r = { ...base, irrigation: 'Irrigated' as const };
  expect(resolve([r]).decisions[0].status).toBe('irrigation');
  expect(resolve([r], { irrigated: true }).decisions[0].status).toBe('open');
  expect(resolve([r], { irrigated: false }).decisions[0].status).toBe('unverified');
  expect(resolve([{ ...r, windowEnd: '2026-12-12' }]).decisions[0].status).toBe('closed');
  expect(resolve([r, { ...r, id: 'rain', irrigation: 'Rainfed' }]).decisions[0].status).toBe('open');
});
it('checks all twelve months against a synthetic single-season district window', () => {
  const rice = { ...base, reviewedOn: '2026-01-01', windowStart: '2026-06-01', windowEnd: '2026-07-31' };
  for (let month = 1; month <= 12; month++) {
    const fetchedAt = new Date(Date.UTC(2026, month - 1, 15)).toISOString();
    expect(resolve([rice], {}, { fetchedAt }).decisions[0].status).toBe([6, 7].includes(month) ? 'open' : 'closed');
  }
});
it('requires a variety when a narrower reviewed window overrides the general window', () => {
  const rules = [base, { ...base, id: 'short', variety: 'Short', windowStart: '2027-01-01' }];
  expect(resolve(rules).decisions[0].status).toBe('variety');
  expect(resolve(rules, { choice: { crop: 'rice', variety: 'short' } }).decisions[0].status).toBe('closed');
  expect(resolve(rules, { choice: { crop: 'maize', variety: 'short' } }).decisions).toEqual([]);
});
it('suppresses conflicting editions and preserves equally eligible operations and crops', () => {
  expect(resolve([base, { ...base, id: 'other', windowEnd: '2026-12-20' }]).decisions[0].status).toBe('conflict');
  expect(resolve([{ ...base, irrigation: 'Irrigated' }, { ...base, id: 'short', variety: 'short', windowStart: '2027-01-01' }],
    { irrigated: true, choice: { crop: 'Rice', variety: 'short' } }).decisions[0].status).toBe('conflict');
  const rules = [base, { ...base, id: 'two', operation: 'Transplant' as const }, { ...base, id: 'three', crop: 'Wheat', operation: 'Direct sowing' as const }];
  expect(resolve(rules).decisions.map(d => d.status)).toEqual(['open', 'open', 'open']);
});
it('fails closed for unknown districts, paused releases and expired or future reviews', () => {
  expect(resolve([base], { district: null }).decisions).toEqual([]);
  expect(resolve([base], {}, { stateCode: 3 }).decisions).toEqual([]);
  expect(resolve([base], {}, { release: undefined }).decisions).toEqual([]);
  expect(resolve([base], {}, { release: { defaultEnabled: true, districts: { 223: false } } }).decisions).toEqual([]);
  expect(resolve([{ ...base, reviewExpiresOn: '2026-12-13' }, { ...base, reviewedOn: '2026-12-14' }]).decisions).toEqual([]);
});
it('signs the exact bytes with a configured Ed25519 key and bounds validity to midnight', () => {
  const result = resolve([{ ...base, reviewExpiresOn: '2026-12-14' }]);
  expect(result.reviewDueSoon).toBe(true);
  expect(result.expiresAt).toBe('2026-12-13T18:30:00.000Z');
  const { privateKey } = generateKeyPairSync('ed25519');
  const signed = signCalendar(result, privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), 'test');
  expect(verify(null, Buffer.from(signed.payload), createPublicKey(privateKey), Buffer.from(signed.signature, 'base64'))).toBe(true);
  expect(() => signCalendar(result, '', 'test')).toThrow('unavailable');
});

it('state comparisons require active released local evidence', () => {
  const now = new Date('2026-12-13T09:00:00Z');
  expect([...activeStateCrops('Bihar', report, now)]).toEqual(['rice']);
  expect(activeStateCrops('Bihar', { ...report, rules: [] }, now).size).toBe(0);
  expect(activeStateCrops('Bihar', { ...report, release: { defaultEnabled: false, districts: {} } }, now).size).toBe(0);
  expect(activeStateCrops('Bihar', report, new Date('2027-04-02')).size).toBe(0);
});
