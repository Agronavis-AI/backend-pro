import { recommendService } from '../../src/modules/recommend/recommend.service';
import { db } from '../../src/config/supabase';
import { soilService } from '../../src/modules/soil/soil.service';
import { weatherService } from '../../src/modules/weather/weather.service';

jest.mock('../../src/config/supabase', () => ({ db: { from: jest.fn() } }));
jest.mock('../../src/modules/soil/soil.service', () => ({ soilService: { getForField: jest.fn() } }));
jest.mock('../../src/modules/weather/weather.service', () => ({ weatherService: { getCurrent: jest.fn(), getBundle: jest.fn() } }));

it('does not publish a national rice window for a Bihar field in December', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-11T18:45:00Z'));
  const field = {
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { name: 'Field', state: 'Bihar', area_acres: 1, center_latitude: 26, center_longitude: 85 } }),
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
