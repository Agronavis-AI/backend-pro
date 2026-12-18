import type { NextFunction, Request, Response } from 'express';
import {
  fieldRecordCorePayload,
  generateSalt,
  hashFieldRecord,
  sha256BufferHex,
} from '../../src/modules/field-records/integrity';

const PARTNER_A = '11111111-1111-4111-8111-111111111111';
const STAFF_A1_ID = '33333333-3333-4333-8333-333333333331';
const STAFF_A1_USER = '44444444-4444-4444-8444-444444444441';
const FARMER_USER = '55555555-5555-4555-8555-555555555555';
const FARM_1 = '66666666-6666-4666-8666-666666666661';
const FIELD_1 = '77777777-7777-4777-8777-777777777771';
const RECORD_1 = '88888888-8888-4888-8888-888888888881';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const PNG_CHECKSUM = sha256BufferHex(PNG_BYTES);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const JPEG_CHECKSUM = sha256BufferHex(JPEG_BYTES);

interface MockEnvState {
  records: Map<string, Record<string, unknown>>;
  photos: Map<string, Record<string, unknown>[]>;
  readings: Map<string, Record<string, unknown>[]>;
  storage: Map<string, Buffer>;
  failRpcWith23505OnSecondCall: boolean;
  rpcCalls: number;
  failPhotoUpdate: boolean;
  failRecordSyncUpdate: boolean;
  failHealthDb: boolean;
  failHealthBucket: boolean;
}

const state: MockEnvState = {
  records: new Map(),
  photos: new Map(),
  readings: new Map(),
  storage: new Map(),
  failRpcWith23505OnSecondCall: false,
  rpcCalls: 0,
  failPhotoUpdate: false,
  failRecordSyncUpdate: false,
  failHealthDb: false,
  failHealthBucket: false,
};

jest.mock('../../src/config/env', () => ({
  env: {
    NODE_ENV: 'test',
    API_VERSION: 'v1',
    RATE_LIMIT_WINDOW_MS: 900_000,
    RATE_LIMIT_MAX: 10_000,
    ALLOWED_ORIGINS: 'http://localhost:8081',
    allowedOrigins: ['http://localhost:8081'],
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
    req.user = {
      id: STAFF_A1_USER,
      email: 'staff@example.org',
      role: 'authenticated',
      amr: [],
      sessionId: 'sess-1',
    };
    next();
  },
  optionalAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  farmerId: () => STAFF_A1_USER,
}));

const removeMock = jest.fn(async (paths: string[]) => {
  for (const p of paths) state.storage.delete(p);
  return { error: null };
});

const dbMock = {
  from: jest.fn((table: string) => {
    const filters: Record<string, unknown> = {};
    let inValues: string[] | null = null;
    const chain: {
      select: jest.Mock;
      eq: jest.Mock;
      in: jest.Mock;
      or: jest.Mock;
      order: jest.Mock;
      limit: jest.Mock;
      range: jest.Mock;
      update: jest.Mock;
      maybeSingle: jest.Mock;
      then: (resolve: (res: { data: unknown; error: unknown }) => void) => void;
    } = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn((col: string, val: unknown) => {
        filters[col] = val;
        return chain;
      }),
      in: jest.fn((_col: string, vals: string[]) => {
        inValues = vals;
        return chain;
      }),
      or: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      range: jest.fn(async () => {
        if (table === 'field_records') {
          const all = Array.from(state.records.values());
          return { data: all, error: null, count: all.length };
        }
        return { data: [], error: null, count: 0 };
      }),
      update: jest.fn((patch: Record<string, unknown>) => ({
        eq: jest.fn((_col: string, val: unknown) => ({
          eq: jest.fn(async () => {
            if (table === 'field_record_photos') {
              if (state.failPhotoUpdate) {
                return { error: { message: 'photo row update failed', code: '40001' } };
              }
              const list = state.photos.get(RECORD_1) ?? [];
              for (const p of list) {
                if (p.id === val) Object.assign(p, patch);
              }
            }
            if (table === 'field_records') {
              if (state.failRecordSyncUpdate) {
                return { error: { message: 'sync status update failed', code: '40001' } };
              }
              const rec = state.records.get(String(val));
              if (rec) Object.assign(rec, patch);
            }
            return { error: null };
          }),
        })),
      })),
      maybeSingle: jest.fn(async () => {
        if (table === 'partner_staff') {
          return {
            data: {
              id: STAFF_A1_ID,
              partner_id: PARTNER_A,
              user_id: STAFF_A1_USER,
              role: 'field_staff',
              active: true,
              partners: { id: PARTNER_A, name: 'Partner Alpha', code: 'ALPHA', active: true },
            },
            error: null,
          };
        }
        if (table === 'farm_fields') {
          return { data: { id: FIELD_1, farm_id: FARM_1, farms: { farmer_id: FARMER_USER } }, error: null };
        }
        if (table === 'field_staff_assignments') {
          return { data: { id: 'assign-1', expires_at: null }, error: null };
        }
        if (table === 'field_records') {
          if (filters.id) return { data: state.records.get(String(filters.id)) ?? null, error: null };
          if (filters.client_record_id) {
            for (const rec of state.records.values()) {
              if (rec.client_record_id === filters.client_record_id && rec.farmer_id === filters.farmer_id) {
                return { data: rec, error: null };
              }
            }
          }
          return { data: null, error: null };
        }
        return { data: null, error: null };
      }),
      then: (resolve: (res: { data: unknown; error: unknown }) => void) => {
        if (table === 'partners') {
          return resolve(
            state.failHealthDb
              ? { data: null, error: { message: 'db down' } }
              : { data: [], error: null },
          );
        }
        if (table === 'field_record_readings') {
          if (inValues) {
            const items = inValues.flatMap((id) => state.readings.get(id) ?? []);
            return resolve({ data: items, error: null });
          }
          return resolve({ data: state.readings.get(String(filters.field_record_id)) ?? [], error: null });
        }
        if (table === 'field_record_photos') {
          if (inValues) {
            const items = inValues.flatMap((id) => state.photos.get(id) ?? []);
            return resolve({ data: items, error: null });
          }
          return resolve({ data: state.photos.get(String(filters.field_record_id)) ?? [], error: null });
        }
        return resolve({ data: [], error: null });
      },
    };
    return chain;
  }),
  rpc: jest.fn(async (_name: string, args: Record<string, unknown>) => {
    state.rpcCalls += 1;
    if (state.failRpcWith23505OnSecondCall && state.rpcCalls >= 2) {
      return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
    }
    state.records.set(RECORD_1, {
      id: RECORD_1,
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
    state.readings.set(
      RECORD_1,
      ((args.p_readings as Array<Record<string, unknown>>) ?? []).map((r, i) => ({
        id: `reading-${i}`,
        field_record_id: RECORD_1,
        reading_type: r.readingType,
        value: r.value,
        unit: r.unit,
        captured_at: r.capturedAt ?? null,
        metadata: r.metadata ?? {},
        created_at: '2026-12-15T10:00:00Z',
      })),
    );
    state.photos.set(
      RECORD_1,
      ((args.p_photos as Array<Record<string, unknown>>) ?? []).map((p, i) => ({
        id: `photo-${i}`,
        field_record_id: RECORD_1,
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
    return { data: RECORD_1, error: null };
  }),
  storage: {
    getBucket: jest.fn(async () =>
      state.failHealthBucket
        ? { data: null, error: { message: 'missing bucket' } }
        : { data: { id: 'field-record-evidence', public: false }, error: null },
    ),
    from: jest.fn(() => ({
      upload: jest.fn(async (path: string, buf: Buffer) => {
        if (state.storage.has(path)) {
          return { error: { message: 'The resource already exists', statusCode: '409' } };
        }
        state.storage.set(path, buf);
        return { error: null };
      }),
      download: jest.fn(async (path: string) => {
        const buf = state.storage.get(path);
        if (!buf) return { data: null, error: { message: 'Not found' } };
        return {
          data: { arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) },
          error: null,
        };
      }),
      remove: removeMock,
    })),
  },
};

jest.mock('../../src/config/supabase', () => ({ db: dbMock }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const request = require('supertest');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createApp } = require('../../src/app');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fieldRecordsService } = require('../../src/modules/field-records/field-records.service');

const app = createApp();

function makePayload(clientRecordId: string, photos: Array<{ localPhotoId: string; contentType: 'image/png' | 'image/jpeg'; checksum: string }>) {
  const salt = generateSalt();
  const core = {
    clientRecordId,
    fieldId: FIELD_1,
    consent: { obtained: true as const, capturedAt: '2026-12-15T10:00:00Z', method: 'verbal_in_person' },
    readings: [{ readingType: 'water_tube_depth', value: 6.5, unit: 'cm' }],
    photos: photos.map((p) => ({
      localPhotoId: p.localPhotoId,
      capturedAt: '2026-12-15T10:00:00Z',
      latitude: 23.4,
      longitude: 88.5,
      accuracyMeters: 4,
      contentType: p.contentType,
      checksum: p.checksum,
    })),
    capturedAt: '2026-12-15T10:00:00Z',
    location: { latitude: 23.4, longitude: 88.5, accuracyMeters: 4, capturedAt: '2026-12-15T10:00:00Z' },
  };
  return { ...core, integrity: { algorithm: 'SHA-256' as const, salt, hash: hashFieldRecord(core, salt) } };
}

beforeEach(() => {
  jest.clearAllMocks();
  state.records.clear();
  state.photos.clear();
  state.readings.clear();
  state.storage.clear();
  state.failRpcWith23505OnSecondCall = false;
  state.rpcCalls = 0;
  state.failPhotoUpdate = false;
  state.failRecordSyncUpdate = false;
  state.failHealthDb = false;
  state.failHealthBucket = false;
});

describe('Field records backend reliability', () => {
  it('creates records atomically via PostgreSQL RPC and supports paginated listing', async () => {
    const payload = makePayload('rec-atomic-1', []);
    const res = await request(app).post('/api/v1/field-records').send(payload).expect(201);

    expect(dbMock.rpc).toHaveBeenCalledWith(
      'create_field_record_atomic',
      expect.objectContaining({
        p_field_id: FIELD_1,
        p_partner_id: PARTNER_A,
        p_submitted_by_user_id: STAFF_A1_USER,
        p_farmer_id: FARMER_USER,
      }),
    );
    expect(res.body.data.syncStatus).toBe('synced');
    expect(res.body.data.readings).toHaveLength(1);

    const listRes = await request(app).get('/api/v1/field-records?page=1&pageSize=10').expect(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.meta).toEqual({ count: 1, page: 1, pageSize: 10 });
  });

  it('handles idempotency for identical retries and returns 409 for conflicting payloads', async () => {
    const payload = makePayload('rec-idem-1', []);
    const first = await request(app).post('/api/v1/field-records').send(payload).expect(201);
    const second = await request(app).post('/api/v1/field-records').send(payload).expect(201);

    expect(second.body.data.id).toBe(first.body.data.id);
    expect(state.rpcCalls).toBe(1);

    const modified = makePayload('rec-idem-1', []);
    modified.readings[0]!.value = 99;
    modified.integrity.hash = hashFieldRecord(
      {
        clientRecordId: modified.clientRecordId,
        fieldId: modified.fieldId,
        consent: modified.consent,
        readings: modified.readings,
        photos: modified.photos,
        capturedAt: modified.capturedAt,
        location: modified.location,
      },
      modified.integrity.salt,
    );

    await request(app).post('/api/v1/field-records').send(modified).expect(409);
  });

  it('treats a replay with a new salt as the same idempotent record', async () => {
    const payload = makePayload('rec-idem-resalt-1', []);
    const first = await request(app).post('/api/v1/field-records').send(payload).expect(201);

    const freshSalt = generateSalt();
    const replay = {
      ...payload,
      integrity: {
        algorithm: 'SHA-256' as const,
        salt: freshSalt,
        hash: hashFieldRecord(fieldRecordCorePayload(payload), freshSalt),
      },
    };
    const second = await request(app).post('/api/v1/field-records').send(replay).expect(201);

    expect(second.body.data.id).toBe(first.body.data.id);
    expect(state.rpcCalls).toBe(1);
  });

  it('rejects tampered and invalid-hash submissions before any database write', async () => {
    const payload = makePayload('rec-tampered-1', []);
    const tampered = { ...payload, readings: [{ ...payload.readings[0], value: 999 }] };
    await request(app).post('/api/v1/field-records').send(tampered).expect(400);

    const invalidHash = {
      ...payload,
      integrity: { ...payload.integrity, hash: '0'.repeat(64) },
    };
    await request(app).post('/api/v1/field-records').send(invalidHash).expect(400);
    expect(state.rpcCalls).toBe(0);
  });

  it('resolves concurrent 23505 unique violations safely without duplicating records', async () => {
    const payload = makePayload('rec-race-1', []);
    const staffCtx = {
      staffId: STAFF_A1_ID,
      userId: STAFF_A1_USER,
      partnerId: PARTNER_A,
      partnerName: 'Partner Alpha',
      partnerCode: 'ALPHA',
      role: 'field_staff' as const,
    };

    // Simulate two concurrent requests that both pass pre-check before insert:
    // mock first RPC creating the row and second RPC throwing 23505.
    state.failRpcWith23505OnSecondCall = true;
    const origRpc = dbMock.rpc.getMockImplementation()!;
    let precheckCount = 0;
    const origFrom = dbMock.from.getMockImplementation()!;
    dbMock.from.mockImplementation((table: string) => {
      const chain = origFrom(table);
      if (table === 'field_records') {
        const origMaybe = chain.maybeSingle;
        chain.maybeSingle = jest.fn(async () => {
          precheckCount += 1;
          // Force both initial pre-checks to see no existing record before RPC runs
          if (precheckCount <= 2) return { data: null, error: null };
          return origMaybe();
        });
      }
      return chain;
    });
    dbMock.rpc.mockImplementation(origRpc);

    const [a, b] = await Promise.all([
      fieldRecordsService.create(staffCtx, payload),
      fieldRecordsService.create(staffCtx, payload),
    ]);

    expect(a.id).toBe(RECORD_1);
    expect(b.id).toBe(RECORD_1);
    expect(state.rpcCalls).toBe(2);
    dbMock.from.mockImplementation(origFrom);
  });

  it('returns 413 when an oversized photo reaches the service layer', async () => {
    const payload = makePayload('rec-oversize-1', [
      { localPhotoId: 'p1', contentType: 'image/png', checksum: PNG_CHECKSUM },
    ]);
    await request(app).post('/api/v1/field-records').send(payload).expect(201);

    const staffCtx = {
      staffId: STAFF_A1_ID,
      userId: STAFF_A1_USER,
      partnerId: PARTNER_A,
      partnerName: 'Partner Alpha',
      partnerCode: 'ALPHA',
      role: 'field_staff' as const,
    };
    await expect(
      fieldRecordsService.uploadPhoto(staffCtx, RECORD_1, 'p1', {
        buffer: PNG_BYTES,
        mimetype: 'image/png',
        size: 10 * 1024 * 1024 + 1,
      }),
    ).rejects.toMatchObject({ statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('verifies image magic bytes, checksums, duplicate storage retries, and multi-photo sync status', async () => {
    const payload = makePayload('rec-photos-1', [
      { localPhotoId: 'p1', contentType: 'image/png', checksum: PNG_CHECKSUM },
      { localPhotoId: 'p2', contentType: 'image/jpeg', checksum: JPEG_CHECKSUM },
    ]);
    await request(app).post('/api/v1/field-records').send(payload).expect(201);

    // Reject spoofed MIME/magic bytes
    const fakeBytes = Buffer.from('<html>not an image</html>');
    await request(app)
      .post(`/api/v1/field-records/${RECORD_1}/photos/p1`)
      .attach('file', fakeBytes, { filename: 'p1.png', contentType: 'image/png' })
      .expect(400);

    // Upload p1 -> record should stay 'uploading' (not 'synced' yet!)
    const afterP1 = await request(app)
      .post(`/api/v1/field-records/${RECORD_1}/photos/p1`)
      .attach('file', PNG_BYTES, { filename: 'p1.png', contentType: 'image/png' })
      .expect(200);
    expect(afterP1.body.data.syncStatus).toBe('uploading');

    // Duplicate retry of p1 verifies existing storage object checksum and succeeds idempotently
    const retryP1 = await request(app)
      .post(`/api/v1/field-records/${RECORD_1}/photos/p1`)
      .attach('file', PNG_BYTES, { filename: 'p1.png', contentType: 'image/png' })
      .expect(200);
    expect(retryP1.body.data.syncStatus).toBe('uploading');

    // Tampered object already in storage at p2 path must be rejected with 409
    state.storage.set(`${STAFF_A1_USER}/${RECORD_1}/p2.jpg`, Buffer.from('corrupted-object'));
    await request(app)
      .post(`/api/v1/field-records/${RECORD_1}/photos/p2`)
      .attach('file', JPEG_BYTES, { filename: 'p2.jpg', contentType: 'image/jpeg' })
      .expect(409);

    // Clean storage object and upload p2 -> all verified -> transitions to 'synced'
    state.storage.delete(`${STAFF_A1_USER}/${RECORD_1}/p2.jpg`);
    const afterP2 = await request(app)
      .post(`/api/v1/field-records/${RECORD_1}/photos/p2`)
      .attach('file', JPEG_BYTES, { filename: 'p2.jpg', contentType: 'image/jpeg' })
      .expect(200);
    expect(afterP2.body.data.syncStatus).toBe('synced');
  });

  it('cleans up orphaned storage objects on DB error and surfaces sync-status update errors', async () => {
    const payload = makePayload('rec-orphan-1', [
      { localPhotoId: 'p1', contentType: 'image/png', checksum: PNG_CHECKSUM },
    ]);
    await request(app).post('/api/v1/field-records').send(payload).expect(201);

    state.failPhotoUpdate = true;
    await request(app)
      .post(`/api/v1/field-records/${RECORD_1}/photos/p1`)
      .attach('file', PNG_BYTES, { filename: 'p1.png', contentType: 'image/png' })
      .expect(500);

    expect(removeMock).toHaveBeenCalledWith([`${STAFF_A1_USER}/${RECORD_1}/p1.png`]);
    expect(state.storage.has(`${STAFF_A1_USER}/${RECORD_1}/p1.png`)).toBe(false);

    state.failPhotoUpdate = false;
    state.failRecordSyncUpdate = true;
    await request(app)
      .post(`/api/v1/field-records/${RECORD_1}/photos/p1`)
      .attach('file', PNG_BYTES, { filename: 'p1.png', contentType: 'image/png' })
      .expect(500);
  });

  it('exposes /health and /health/ready readiness checks', async () => {
    await request(app).get('/health').expect(200);
    const ready = await request(app).get('/health/ready').expect(200);
    expect(ready.body.status).toBe('ready');

    state.failHealthBucket = true;
    const degraded = await request(app).get('/health/ready').expect(503);
    expect(degraded.body.status).toBe('degraded');
  });
});
