import { districtFor, resolveCalendar } from '../../src/modules/recommend/fieldCalendar';
import { recommendService } from '../../src/modules/recommend/recommend.service';
import { db } from '../../src/config/supabase';
import { soilService } from '../../src/modules/soil/soil.service';
import { weatherService } from '../../src/modules/weather/weather.service';

jest.mock('../../src/modules/recommend/landCover', () => ({fieldCover:jest.fn().mockResolvedValue('cropland')}));
jest.mock('../../src/config/supabase', () => ({ db: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock('../../src/modules/soil/soil.service', () => ({ soilService: { getForField: jest.fn() } }));
jest.mock('../../src/modules/weather/weather.service', () => ({ weatherService: { getCurrent: jest.fn(), getBundle: jest.fn() } }));

it('does not publish a national rice window for a Bihar field in December', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-11T18:45:00Z'));
  const field = {
    limit:jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { name: 'Field', crops:[], available_to_plant:true, availability_day:'2026-12-12', state: 'Bihar', district: 'Supaul', area_acres: 1, center_latitude: 26, center_longitude: 85 } }),
  };
  const prices = {
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: [] }),
  };
  const profiles = { select: () => ({ data: [{
    crop: 'rice', season: 'kharif', sow_from_month: 6, sow_to_month: 7, sow_from_month_2: 11, sow_to_month_2: 12,
    duration_days: 110, category: 'cereal', mandi_commodity: 'paddy', input_cost_acre: 1000, yield_q_per_acre: 20,
    n_kg_per_acre: 40, p_kg_per_acre: 20, k_kg_per_acre: 20, temp_min_c: 15, temp_max_c: 35,
  }] }) };
  (db.from as jest.Mock).mockImplementation((table: string) => {
    if (table === 'crop_economic_evidence') return { select: () => ({ eq: () => ({ gte: () => Promise.resolve({ data: [] }) }) }) };
    if (table === 'farm_fields') return field;
    if (table === 'market_prices') return prices;
    if (table === 'crop_profiles') return profiles;
    throw new Error(table);
  });
  (soilService.getForField as jest.Mock).mockResolvedValue(null);
  (weatherService.getCurrent as jest.Mock).mockResolvedValue({ temp: 24 });

  try {
    const result = await recommendService.forField('farmer', 'field');
    expect(result).toMatchObject({
      calendarStatus: 'unverified', month: 'December', sowableNow: 0,
      suggestions: [{ crop: 'rice', sowableNow: false, sowingWindows: [], pricePerQuintal: null, estimatedProfit: null }],
    });
    expect(field.eq).toHaveBeenCalledWith('farms.farmer_id', 'farmer');
    expect(prices.eq).toHaveBeenCalledWith('state', 'Bihar');
    expect(prices.eq).toHaveBeenCalledWith('district', 'Supaul');
    expect(prices.eq).toHaveBeenCalledWith('unit', 'quintal');
    prices.limit.mockResolvedValue({ data: [{ commodity: 'paddy', arrival_date: '2026-12-11', modal_price: 1400 }] });
    const quoted = await recommendService.forField('farmer', 'field');
    expect(quoted.suggestions[0]).toMatchObject({
      crop: 'rice', priceAsOf: '2026-12-11', pricePerQuintal: 1400, expectedYieldQuintals: 20,
      estimatedRevenue: 28000, estimatedInputCost: 1000, estimatedProfit: 27000, sowableNow: false,
    });
    expect(weatherService.getBundle).not.toHaveBeenCalled();
    for (const state of ['Bihar', 'Punjab', 'Tamil Nadu', 'Lakshadweep']) {
      expect((await recommendService.forState(state)).suggestions).toEqual([]);
    }
  } finally {
    jest.useRealTimers();
  }
});

it('serves local historical calendars only in West Bengal and keeps every reference outside the planting resolver', async () => {
  const fetchedAt = '2026-12-13T03:00:00Z';
  const data = { stateCode: 19, fetchedAt, release: { defaultEnabled: true, districts: {} }, rules: [] };
  (db.rpc as jest.Mock).mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: { ...data, stateCode: 10 } });
  const report = await recommendService.coverage(19);
  const sources = Object.entries(report.references ?? {});
  expect(sources).toHaveLength(16);
  for (const [code, reference] of sources) {
    const district = reference.sourceDistrict;
    expect(districtFor('West Bengal', district)).toEqual({ stateCode: 19, districtCode: Number(code) });
    expect(reference.sourceUrl).toMatch(/^https:\/\/www\.(icar-crida\.res\.in|atarikolkata\.org)\/.+#page=\d+$/);
    expect(reference.windows.length).toBeGreaterThan(0);
    for (const irrigated of [true, false, null]) {
      const result = resolveCalendar({ accountId: 'a', fieldId: 'f', fieldRevision: 'r', state: 'West Bengal',
        district, irrigated, choice: {} }, report);
      expect(result.decisions).toEqual([]);
    }
  }
  for (const district of ['Darjeeling', 'Jhargram', 'Kalimpong', 'Kolkata', 'Paschim Bardhaman', 'Purba Bardhaman', 'Paschim Medinipur']) {
    expect(report.references?.[districtFor('West Bengal', district)!.districtCode]).toBeUndefined();
  }
  expect(report.references?.[314].windows).toContainEqual(expect.objectContaining({ crop: 'Potato', season: 'Late', period: '15 Dec–15 Jan', irrigation: null }));
  expect(report.references?.[316].windows).toContainEqual(expect.objectContaining({ crop: 'Wheat', irrigation: 'Rainfed' }));
  expect(report.references?.[310].windows).toContainEqual(expect.objectContaining({ crop: 'Wheat', irrigation: 'Irrigated' }));
  expect(report.references?.[320].windows).toContainEqual(expect.objectContaining({ crop: 'Rice', season: 'Boro', operation: null }));
  expect((await recommendService.coverage(10)).references).toBeUndefined();
});

it('honours database edits and withdrawals even where a bundled reference existed', async () => {
  const data = { stateCode: 19, references: {}, earlierReferences: {}, rules: [] };
  (db.rpc as jest.Mock).mockResolvedValueOnce({ data });
  expect(await recommendService.coverage(19)).toEqual(data);
});
