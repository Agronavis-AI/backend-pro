export {};

const FARMER_ID = '11111111-1111-4111-8111-111111111111';
const FIELD_ID = '22222222-2222-4222-8222-222222222222';

jest.mock('../../src/config/env', () => ({
  env: { NODE_ENV: 'test', RATE_LIMIT_WINDOW_MS: 900_000, RATE_LIMIT_MAX: 10_000 },
}));
jest.mock('../../src/config/supabase', () => ({ db: { from: jest.fn() } }));
jest.mock('../../src/config/logger', () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../src/shared/ownership', () => ({
  assertOwnsField: jest.fn().mockResolvedValue('farm-1'),
  assertOwnsFarm: jest.fn().mockResolvedValue({ id: 'farm-1', latitude: 23.2, longitude: 87.8 }),
}));
jest.mock('../../src/middleware/auth.middleware', () => ({
  requireAuth: (req: { farmer?: { id: string } }, _res: unknown, next: () => void) => {
    req.farmer = { id: FARMER_ID };
    next();
  },
  farmerId: () => FARMER_ID,
}));
jest.mock('../../src/middleware/two-factor.middleware', () => ({
  requireTwoFactor: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const s1Mock = {
  storedDrainageFor: jest.fn().mockResolvedValue({
    fieldId: FIELD_ID,
    available: true,
    latest: null,
    drainageEvents: [],
    history: [],
    attribution: 'Contains modified Copernicus Sentinel data',
  }),
  partnerMonitoringFeed: jest.fn().mockResolvedValue({
    generatedAt: '2026-12-13T00:00:00.000Z',
    available: true,
    fields: [],
    attribution: 'Contains modified Copernicus Sentinel data',
  }),
};
jest.mock('../../src/modules/satellite/sentinel1.service', () => ({ sentinel1Service: s1Mock }));

const recordMock = {
  listForField: jest.fn().mockResolvedValue([]),
  upsert: jest.fn().mockResolvedValue({
    id: 'rec-1',
    fieldId: FIELD_ID,
    season: '2024_kharif',
    crop: 'rice',
    variety: null,
    waterRegime: 'multiple_aeration',
    transplantingDate: '2024-07-05',
    harvestDate: '2024-11-05',
    drainageEvents: [],
    organicAmendmentType: 'none',
    organicAmendmentTPerHa: 0,
    yieldKg: 4200,
    recordedAt: '2026-12-13T00:00:00.000Z',
  }),
};
jest.mock('../../src/modules/satellite/fieldRecord.service', () => ({ fieldRecordService: recordMock }));

/* eslint-disable @typescript-eslint/no-require-imports */
const express = require('express');
const request = require('supertest');
const { satelliteRoutes } = require('../../src/modules/satellite/satellite.routes');
const { errorMiddleware } = require('../../src/middleware/error.middleware');
/* eslint-enable @typescript-eslint/no-require-imports */

const app = express();
app.use(express.json());
app.use('/satellite', satelliteRoutes);
app.use(errorMiddleware);

describe('Satellite drainage monitoring & W2 field-record routes', () => {
  beforeEach(() => jest.clearAllMocks());

  it('serves drainage monitoring JSON with attribution and rejects invalid field UUIDs', async () => {
    const res = await request(app).get(`/satellite/drainage/field/${FIELD_ID}`).expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.attribution).toBe('Contains modified Copernicus Sentinel data');
    expect(s1Mock.storedDrainageFor).toHaveBeenCalledWith(FIELD_ID, 24);

    await request(app).get('/satellite/drainage/field/not-a-uuid').expect(400);
  });

  it('serves partner monitoring feed JSON', async () => {
    const res = await request(app).get('/satellite/monitoring/partner').expect(200);
    expect(res.body.success).toBe(true);
    expect(s1Mock.partnerMonitoringFeed).toHaveBeenCalledWith(FARMER_ID);
  });

  it('validates and saves W2 field records', async () => {
    const res = await request(app)
      .post('/satellite/field-records')
      .send({
        fieldId: FIELD_ID,
        season: '2024_kharif',
        crop: 'rice',
        waterRegime: 'multiple_aeration',
        transplantingDate: '2024-07-05',
        harvestDate: '2024-11-05',
        yieldKg: 4200,
      })
      .expect(200);
    expect(res.body.data.waterRegime).toBe('multiple_aeration');
    expect(recordMock.upsert).toHaveBeenCalledTimes(1);

    await request(app)
      .post('/satellite/field-records')
      .send({
        fieldId: FIELD_ID,
        season: 'bad-season-format',
        crop: 'rice',
        waterRegime: 'continuous',
      })
      .expect(400);
  });
});
