import type { NextFunction, Request, Response } from 'express';
import { generateSalt, hashFieldRecord, sha256BufferHex } from '../../src/modules/field-records/integrity';

const PARTNER_A = '11111111-1111-4111-8111-111111111111';
const PARTNER_B = '22222222-2222-4222-8222-222222222222';
const STAFF_A1_ID = '33333333-3333-4333-8333-333333333331';
const STAFF_A1_USER = '44444444-4444-4444-8444-444444444441';
const STAFF_A2_ID = '33333333-3333-4333-8333-333333333332';
const STAFF_A2_USER = '44444444-4444-4444-8444-444444444442';
const STAFF_B1_ID = '33333333-3333-4333-8333-333333333333';
const STAFF_B1_USER = '44444444-4444-4444-8444-444444444443';
const FARMER_USER = '55555555-5555-4555-8555-555555555555';
const FARM_1 = '66666666-6666-4666-8666-666666666661';
const FIELD_1 = '77777777-7777-4777-8777-777777777771';
const FIELD_UNASSIGNED = '77777777-7777-4777-8777-777777777772';
const RECORD_A1 = '88888888-8888-4888-8888-888888888881';

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const JPEG_CHECKSUM = sha256BufferHex(JPEG_BYTES);

interface MockState {
  currentUserId: string | null;
  expiredAssignment: boolean;
  inactivePartner: boolean;
  records: Map<string, Record<string, unknown>>;
  photos: Map<string, Record<string, unknown>[]>;
  readings: Map<string, Record<string, unknown>[]>;
  storageObjects: Map<string, Buffer>;
}

const mockState: MockState = {
  currentUserId: STAFF_A1_USER,
  expiredAssignment: false,
  inactivePartner: false,
  records: new Map(),
  photos: new Map(),
  readings: new Map(),
  storageObjects: new Map(),
};

jest.mock('../../src/config/env', () => ({
  env: {
    NODE_ENV: 'test',
    RATE_LIMIT_WINDOW_MS: 900_000,
    RATE_LIMIT_MAX: 10_000,
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test_service_role_key_placeholder',
  },
  REPO_ROOT: process.cwd(),
}));
jest.mock('../../src/config/logger', () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn(), http: jest.fn() },
}));
jest.mock('../../src/middleware/two-factor.middleware', () => ({
  requireTwoFactor: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
jest.mock('../../src/middleware/auth.middleware', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    if (!mockState.currentUserId) {
      const { unauthorized } = require('../../src/shared/errors');
      return next(unauthorized('No authorization token provided'));
    }
    req.user = {
      id: mockState.currentUserId,
      email: 'staff@example.org',
      role: 'authenticated',
      amr: [],
      sessionId: 'sess-1',
    };
    next();
  },
}));

function buildDbMock() {
  const from = jest.fn((table: string) => {
    const filters: Record<string, unknown> = {};
    const chain: {
      select: jest.Mock;
      eq: jest.Mock;
      in: jest.Mock;
      or: jest.Mock;
      order: jest.Mock;
      range: jest.Mock;
      update: jest.Mock;
      maybeSingle: jest.Mock;
      then: (resolve: (val: { data: unknown[]; error: null }) => void) => void;
    } = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn((col: string, val: unknown) => {
        filters[col] = val;
        return chain;
      }),
      in: jest.fn().mockReturnThis(),
      or: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      range: jest.fn(async () => {
        if (table === 'field_staff_assignments' && filters.staff_id === STAFF_A1_ID) {
          return {
            data: [
              {
                id: 'assign-1',
                partner_id: PARTNER_A,
                field_id: FIELD_1,
                assigned_at: '2026-12-01T00:00:00Z',
                expires_at: null,
                farm_fields: {
                  id: FIELD_1,
                  farm_id: FARM_1,
                  name: 'Plot North',
                  area_acres: 1.5,
                  area_hectares: 0.61,
                  state: 'West Bengal',
                  district: 'Nadia',
                  center_latitude: 23.4,
                  center_longitude: 88.5,
                },
              },
            ],
            error: null,
            count: 1,
          };
        }
        return { data: [], error: null, count: 0 };
      }),
      update: jest.fn((patch: Record<string, unknown>) => ({
        eq: jest.fn((col: string, val: unknown) => ({
          eq: jest.fn(async () => {
            if (table === 'field_record_photos') {
              const list = mockState.photos.get(RECORD_A1) ?? [];
              for (const p of list) {
                if (p.id === val || p[col] === val) Object.assign(p, patch);
              }
            }
            if (table === 'field_records') {
              const rec = mockState.records.get(String(val));
              if (rec) Object.assign(rec, patch);
            }
            return { error: null };
          }),
        })),
      })),
      maybeSingle: jest.fn(async () => {
        if (table === 'partner_staff') {
          if (filters.user_id === STAFF_A1_USER) {
            return {
              data: {
                id: STAFF_A1_ID,
                partner_id: PARTNER_A,
                user_id: STAFF_A1_USER,
                role: 'field_staff',
                active: true,
                partners: {
                  id: PARTNER_A,
                  name: 'Partner Alpha',
                  code: 'ALPHA',
                  active: !mockState.inactivePartner,
                },
              },
              error: null,
            };
          }
          if (filters.user_id === STAFF_A2_USER) {
            return {
              data: {
                id: STAFF_A2_ID,
                partner_id: PARTNER_A,
                user_id: STAFF_A2_USER,
                role: 'field_staff',
                active: true,
                partners: { id: PARTNER_A, name: 'Partner Alpha', code: 'ALPHA', active: true },
              },
              error: null,
            };
          }
          if (filters.user_id === STAFF_B1_USER) {
            return {
              data: {
                id: STAFF_B1_ID,
                partner_id: PARTNER_B,
                user_id: STAFF_B1_USER,
                role: 'field_staff',
                active: true,
                partners: { id: PARTNER_B, name: 'Partner Beta', code: 'BETA', active: true },
              },
              error: null,
            };
          }
          return { data: null, error: null };
        }

        if (table === 'farm_fields') {
          if (filters.id === FIELD_1 || filters.id === FIELD_UNASSIGNED) {
            return {
              data: { id: filters.id, farm_id: FARM_1, farms: { farmer_id: FARMER_USER } },
              error: null,
            };
          }
          return { data: null, error: null };
        }

        if (table === 'field_staff_assignments') {
          if (filters.staff_id === STAFF_A1_ID && filters.field_id === FIELD_1) {
            return {
              data: {
                id: 'assign-1',
                expires_at: mockState.expiredAssignment ? '2020-01-01T00:00:00Z' : null,
              },
              error: null,
            };
          }
          return { data: null, error: null };
        }

        if (table === 'field_records') {
          if (filters.id) {
            return { data: mockState.records.get(String(filters.id)) ?? null, error: null };
          }
          if (filters.client_record_id) {
            for (const rec of mockState.records.values()) {
              if (rec.client_record_id === filters.client_record_id && rec.farmer_id === filters.farmer_id) {
                return { data: rec, error: null };
              }
            }
          }
          return { data: null, error: null };
        }

        return { data: null, error: null };
      }),
      then: (resolve: (val: { data: unknown[]; error: null }) => void) => {
        if (table === 'field_record_readings') {
          return resolve({ data: mockState.readings.get(String(filters.field_record_id)) ?? [], error: null });
        }
        if (table === 'field_record_photos') {
          return resolve({ data: mockState.photos.get(String(filters.field_record_id)) ?? [], error: null });
        }
        return resolve({ data: [], error: null });
      },
    };
    return chain;
  });

  const rpc = jest.fn(async (_name: string, args: Record<string, unknown>) => {
    const id = RECORD_A1;
    mockState.records.set(id, {
      id,
      farmer_id: args.p_farmer_id,
      field_id: args.p_field_id,
      partner_id: args.p_partner_id,
      submitted_by_user_id: args.p_submitted_by_user_id,
      client_record_id: args.p_client_record_id,
      captured_at: args.p_captured_at,
      consent_obtained: args.p_consent_obtained,
      consent_captured_at: args.p_consent_captured_at,
      consent_method: args.p_consent_method,
      latitude: args.p_latitude,
      longitude: args.p_longitude,
      location_accuracy_m: args.p_location_accuracy_m,
      location_captured_at: args.p_location_captured_at,
      salt: args.p_salt,
      hash: args.p_hash,
      payload: args.p_payload,
      sync_status: (args.p_photos as unknown[]).length === 0 ? 'synced' : 'pending',
      created_at: '2026-12-15T10:00:00Z',
      updated_at: '2026-12-15T10:00:00Z',
    });
    mockState.readings.set(id, []);
    mockState.photos.set(
      id,
      ((args.p_photos as Array<Record<string, unknown>>) ?? []).map((p, idx) => ({
        id: `photo-row-${idx}`,
        field_record_id: id,
        local_photo_id: p.localPhotoId,
        captured_at: p.capturedAt,
        latitude: p.latitude,
        longitude: p.longitude,
        accuracy_m: p.accuracyMeters,
        content_type: p.contentType,
        checksum: p.checksum,
        object_path: null,
        upload_status: 'pending',
        created_at: '2026-12-15T10:00:00Z',
        updated_at: '2026-12-15T10:00:00Z',
      })),
    );
    return { data: id, error: null };
  });

  const storage = {
    from: jest.fn(() => ({
      upload: jest.fn(async (path: string, buf: Buffer) => {
        mockState.storageObjects.set(path, buf);
        return { error: null };
      }),
      download: jest.fn(),
      remove: jest.fn(),
    })),
  };

  return { from, rpc, storage };
}

const dbMock = buildDbMock();
jest.mock('../../src/config/supabase', () => ({ db: dbMock }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const express = require('express');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const request = require('supertest');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fieldRecordRoutes } = require('../../src/modules/field-records/field-records.routes');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { errorMiddleware } = require('../../src/middleware/error.middleware');

const app = express();
app.use(express.json());
app.use('/api/v1/field-records', fieldRecordRoutes);
app.use(errorMiddleware);

function buildValidPayload(fieldId = FIELD_1, clientRecordId = 'rec-auth-1') {
  const salt = generateSalt();
  const core = {
    clientRecordId,
    fieldId,
    consent: { obtained: true as const, capturedAt: '2026-12-15T10:00:00Z', method: 'verbal_in_person' },
    readings: [{ readingType: 'water_tube_depth', value: -5, unit: 'cm' }],
    photos: [
      {
        localPhotoId: 'p-1',
        capturedAt: '2026-12-15T10:00:00Z',
        latitude: 23.4,
        longitude: 88.5,
        accuracyMeters: 5,
        contentType: 'image/jpeg' as const,
        checksum: JPEG_CHECKSUM,
      },
    ],
    capturedAt: '2026-12-15T10:00:00Z',
    location: { latitude: 23.4, longitude: 88.5, accuracyMeters: 5, capturedAt: '2026-12-15T10:00:00Z' },
  };
  return { ...core, integrity: { algorithm: 'SHA-256' as const, salt, hash: hashFieldRecord(core, salt) } };
}

beforeEach(() => {
  mockState.currentUserId = STAFF_A1_USER;
  mockState.expiredAssignment = false;
  mockState.inactivePartner = false;
  mockState.records.clear();
  mockState.photos.clear();
  mockState.readings.clear();
  mockState.storageObjects.clear();
});

describe('Partner staff authentication and field authorization', () => {
  it('rejects unauthenticated requests with 401', async () => {
    mockState.currentUserId = null;
    await request(app).get('/api/v1/field-records/assignments').expect(401);
    await request(app).post('/api/v1/field-records').send(buildValidPayload()).expect(401);
    await request(app).get(`/api/v1/field-records/${RECORD_A1}`).expect(401);
  });

  it('rejects normal authenticated farmers who are not partner staff with 403', async () => {
    mockState.currentUserId = FARMER_USER;
    const res = await request(app).get('/api/v1/field-records/assignments').expect(403);
    expect(res.body.code).toBe('FORBIDDEN');

    await request(app).post('/api/v1/field-records').send(buildValidPayload()).expect(403);
  });

  it('rejects inactive partner organization membership with 403', async () => {
    mockState.inactivePartner = true;
    await request(app).get('/api/v1/field-records/me').expect(403);
  });

  it('rejects submission to an unassigned field with 403', async () => {
    mockState.currentUserId = STAFF_A1_USER;
    const res = await request(app)
      .post('/api/v1/field-records')
      .send(buildValidPayload(FIELD_UNASSIGNED))
      .expect(403);
    expect(res.body.error).toMatch(/not assigned/i);
  });

  it('rejects submission when field assignment has expired with 403', async () => {
    mockState.currentUserId = STAFF_A1_USER;
    mockState.expiredAssignment = true;
    const res = await request(app)
      .post('/api/v1/field-records')
      .send(buildValidPayload(FIELD_1))
      .expect(403);
    expect(res.body.error).toMatch(/expired/i);
  });

  it('allows valid assigned staff access and keeps salt private', async () => {
    mockState.currentUserId = STAFF_A1_USER;
    const me = await request(app).get('/api/v1/field-records/me').expect(200);
    expect(me.body.data.partnerId).toBe(PARTNER_A);

    const assignments = await request(app).get('/api/v1/field-records/assignments').expect(200);
    expect(assignments.body.data).toHaveLength(1);
    expect(assignments.body.data[0].id).toBe(FIELD_1);
    expect(assignments.body.data[0].farmerId).toBeUndefined();

    const created = await request(app).post('/api/v1/field-records').send(buildValidPayload()).expect(201);
    expect(created.body.data.id).toBe(RECORD_A1);
    expect(created.body.data.integrity.salt).toBeUndefined();
    expect(created.body.data.integrity.verified).toBe(true);

    const uploadRes = await request(app)
      .post(`/api/v1/field-records/${RECORD_A1}/photos/p-1`)
      .attach('file', JPEG_BYTES, { filename: 'p-1.jpg', contentType: 'image/jpeg' })
      .expect(200);
    expect(uploadRes.body.data.syncStatus).toBe('synced');
    expect(uploadRes.body.data.integrity.salt).toBeUndefined();
  });

  it('blocks cross-user record read, sync-status, and photo upload within the same partner (IDOR)', async () => {
    mockState.currentUserId = STAFF_A1_USER;
    await request(app).post('/api/v1/field-records').send(buildValidPayload()).expect(201);

    mockState.currentUserId = STAFF_A2_USER;
    await request(app).get(`/api/v1/field-records/${RECORD_A1}`).expect(403);
    await request(app).get(`/api/v1/field-records/${RECORD_A1}/sync-status`).expect(403);
    await request(app)
      .post(`/api/v1/field-records/${RECORD_A1}/photos/p-1`)
      .attach('file', JPEG_BYTES, { filename: 'p-1.jpg', contentType: 'image/jpeg' })
      .expect(403);
  });

  it('blocks cross-partner record access and photo upload with 403', async () => {
    mockState.currentUserId = STAFF_A1_USER;
    await request(app).post('/api/v1/field-records').send(buildValidPayload()).expect(201);

    mockState.currentUserId = STAFF_B1_USER;
    await request(app).get(`/api/v1/field-records/${RECORD_A1}`).expect(403);
    await request(app).get(`/api/v1/field-records/${RECORD_A1}/sync-status`).expect(403);
    await request(app)
      .post(`/api/v1/field-records/${RECORD_A1}/photos/p-1`)
      .attach('file', JPEG_BYTES, { filename: 'p-1.jpg', contentType: 'image/jpeg' })
      .expect(403);
  });

  it('rejects invalid field IDs and absent consent at the API boundary', async () => {
    const invalidField = buildValidPayload();
    invalidField.fieldId = 'not-a-uuid';
    await request(app).post('/api/v1/field-records').send(invalidField).expect(400);

    const valid = buildValidPayload();
    const noConsent = { ...valid, consent: { ...valid.consent, obtained: false as const } };
    await request(app).post('/api/v1/field-records').send(noConsent).expect(400);
  });

  it('ignores client-supplied farmer IDs and derives ownership server-side', async () => {
    const payload = buildValidPayload() as ReturnType<typeof buildValidPayload> & {
      farmerId: string;
    };
    payload.farmerId = '99999999-9999-4999-8999-999999999999';

    await request(app).post('/api/v1/field-records').send(payload).expect(201);
    expect(dbMock.rpc).toHaveBeenCalledWith(
      'create_field_record_atomic',
      expect.objectContaining({ p_farmer_id: FARMER_USER }),
    );
  });
});
