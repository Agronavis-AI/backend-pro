export {};

jest.mock('axios');
jest.mock('../../src/config/env', () => ({
  env: {
    LOG_LEVEL: 'error',
    isTest: true,
    S1_FLOODED_VV_MAX_DB: -14.0,
    S1_FLOODED_VH_MAX_DB: -21.0,
    S1_DRAINED_VV_MIN_DB: -11.5,
    S1_DRAINED_VH_MIN_DB: -18.5,
    S1_MIN_PIXELS: 4,
    CDSE_CLIENT_ID: 'cid',
    CDSE_CLIENT_SECRET: 'csec',
  },
}));

const chain = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  order: jest.fn().mockReturnThis(),
  limit: jest.fn(),
  upsert: jest.fn(),
};
jest.mock('../../src/config/supabase', () => ({ db: { from: jest.fn(() => chain) } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const {
  classifyWaterPass,
  COPERNICUS_ATTRIBUTION,
  isDrainageEvent,
  linearToDb,
  sentinel1Service,
} = require('../../src/modules/satellite/sentinel1.service');
const { runSentinel1Sync } = require('../../src/jobs/sentinel1.job');
/* eslint-enable @typescript-eslint/no-require-imports */

describe('Sentinel-1 radar classification and drainage job', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    chain.select.mockReturnThis();
    chain.eq.mockReturnThis();
    chain.order.mockReturnThis();
  });

  it('converts linear backscatter to dB and classifies flooded/drained/transitional', () => {
    expect(linearToDb(0.1)).toBeCloseTo(-10.0, 3);
    expect(classifyWaterPass(-15.5, -22.5, 40)).toBe('flooded');
    expect(classifyWaterPass(-10.2, -17.1, 40)).toBe('drained');
    expect(classifyWaterPass(-13.0, -19.5, 40)).toBe('transitional');
    expect(classifyWaterPass(-15.5, -22.5, 2)).toBe('low_pixel_count');
  });

  it('flags drainage events on transitions to drained', () => {
    expect(isDrainageEvent('drained', 'flooded')).toBe(true);
    expect(isDrainageEvent('drained', 'transitional')).toBe(true);
    expect(isDrainageEvent('drained', 'drained')).toBe(false);
    expect(isDrainageEvent('flooded', 'drained')).toBe(false);
  });

  it('returns stored drainage report with Copernicus attribution', async () => {
    chain.limit.mockResolvedValue({
      data: [
        {
          captured_on: '2026-12-10',
          vv_db: -10.8,
          vh_db: -17.4,
          vh_vv_db: -6.6,
          water_flag: 'drained',
          drainage_event: true,
          pixels: 64,
          scene_id: 'S1_10',
          orbit_direction: 'DESCENDING',
        },
        {
          captured_on: '2026-12-04',
          vv_db: -15.2,
          vh_db: -22.4,
          vh_vv_db: -7.2,
          water_flag: 'flooded',
          drainage_event: false,
          pixels: 64,
          scene_id: 'S1_04',
          orbit_direction: 'DESCENDING',
        },
      ],
      error: null,
    });

    const report = await sentinel1Service.storedDrainageFor('field-1');
    expect(report.available).toBe(true);
    expect(report.attribution).toBe(COPERNICUS_ATTRIBUTION);
    expect(report.latest.waterFlag).toBe('drained');
    expect(report.drainageEvents).toHaveLength(1);
    expect(report.drainageEvents[0].date).toBe('2026-12-10');
  });

  it('syncs partner fields and flags new drainage transitions', async () => {
    // 1. partner fields query
    chain.eq.mockImplementationOnce(() => ({
      data: [
        {
          id: 'field-partner-1',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [87.859, 23.229],
                [87.861, 23.229],
                [87.861, 23.231],
                [87.859, 23.231],
                [87.859, 23.229],
              ],
            ],
          },
        },
      ],
      error: null,
    }));
    // 2. prior readings query
    chain.limit.mockResolvedValueOnce({
      data: [{ captured_on: '2026-12-01', water_flag: 'flooded' }],
      error: null,
    });
    // 3. upsert reading
    chain.upsert.mockResolvedValueOnce({ error: null });

    jest.spyOn(sentinel1Service, 'fetchRecentS1Passes').mockResolvedValueOnce([
      {
        date: '2026-12-12',
        vvDb: -10.5,
        vhDb: -17.0,
        vhVvDb: -6.5,
        pixels: 50,
        sceneId: 'S1_20261212',
        orbitDirection: 'ASCENDING',
      },
    ]);

    const res = await runSentinel1Sync();
    expect(res).toEqual({ fields: 1, measured: 1, drainageEvents: 1, skipped: 0 });
    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        field_id: 'field-partner-1',
        captured_on: '2026-12-12',
        water_flag: 'drained',
        drainage_event: true,
      }),
      expect.any(Object),
    );
  });
});
