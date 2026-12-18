import http from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { sha256BufferHex, verifyFieldRecordHash } from '../../src/modules/field-records/integrity';
import { FieldApiClient } from '../../web/src/api';
import { sha256Hex } from '../../web/src/crypto';
import { computeBackoffMs, SyncEngine } from '../../web/src/sync';
import type {
  AssignedFieldItem,
  AuthSession,
  LocalQueuedRecord,
  PartnerStaffProfile,
  RecordStorage,
  StoredPhotoBlob,
} from '../../web/src/types';

const PARTNER_A = '11111111-1111-4111-8111-111111111111';
const STAFF_A1_ID = '33333333-3333-4333-8333-333333333331';
const STAFF_A1_USER = '44444444-4444-4444-8444-444444444441';
const FARMER_USER = '55555555-5555-4555-8555-555555555555';
const FARM_1 = '66666666-6666-4666-8666-666666666661';
const FIELD_1 = '77777777-7777-4777-8777-777777777771';

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

const serverState = {
  records: new Map<string, Record<string, unknown>>(),
  photos: new Map<string, Record<string, unknown>[]>(),
  readings: new Map<string, Record<string, unknown>[]>(),
  storage: new Map<string, Buffer>(),
  networkOnline: true,
  requireReauth: false,
  failNextPhotoUpload: false,
  seq: 0,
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
    if (serverState.requireReauth || req.headers.authorization !== 'Bearer valid-staff-token') {
      const { unauthorized } = require('../../src/shared/errors');
      return next(unauthorized('Authentication expired'));
    }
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
}));

const dbMock = {
  from: jest.fn((table: string) => {
    const filters: Record<string, unknown> = {};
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
      then: (resolve: (res: { data: unknown[]; error: null }) => void) => void;
    } = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn((col: string, val: unknown) => {
        filters[col] = val;
        return chain;
      }),
      in: jest.fn().mockReturnThis(),
      or: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      range: jest.fn(async () => ({ data: [], error: null, count: 0 })),
      update: jest.fn((patch: Record<string, unknown>) => ({
        eq: jest.fn((_col: string, val: unknown) => ({
          eq: jest.fn(async (_col2: string, val2: unknown) => {
            if (table === 'field_record_photos') {
              const list = serverState.photos.get(String(val2)) ?? [];
              for (const p of list) {
                if (p.id === val) Object.assign(p, patch);
              }
            }
            if (table === 'field_records') {
              const rec = serverState.records.get(String(val));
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
          if (filters.id) return { data: serverState.records.get(String(filters.id)) ?? null, error: null };
          if (filters.client_record_id) {
            for (const rec of serverState.records.values()) {
              if (rec.client_record_id === filters.client_record_id && rec.farmer_id === filters.farmer_id) {
                return { data: rec, error: null };
              }
            }
          }
          return { data: null, error: null };
        }
        return { data: null, error: null };
      }),
      then: (resolve: (res: { data: unknown[]; error: null }) => void) => {
        if (table === 'field_record_readings') {
          return resolve({ data: serverState.readings.get(String(filters.field_record_id)) ?? [], error: null });
        }
        if (table === 'field_record_photos') {
          return resolve({ data: serverState.photos.get(String(filters.field_record_id)) ?? [], error: null });
        }
        return resolve({ data: [], error: null });
      },
    };
    return chain;
  }),
  rpc: jest.fn(async (_name: string, args: Record<string, unknown>) => {
    serverState.seq += 1;
    const id = `99999999-9999-4999-8999-${String(serverState.seq).padStart(12, '0')}`;
    serverState.records.set(id, {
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
    serverState.readings.set(
      id,
      ((args.p_readings as Array<Record<string, unknown>>) ?? []).map((r, i) => ({
        id: `reading-${i}`,
        field_record_id: id,
        reading_type: r.readingType,
        value: r.value,
        unit: r.unit,
        captured_at: r.capturedAt ?? null,
        metadata: r.metadata ?? {},
        created_at: '2026-12-15T10:00:00Z',
      })),
    );
    serverState.photos.set(
      id,
      ((args.p_photos as Array<Record<string, unknown>>) ?? []).map((p, i) => ({
        id: `photo-${i}`,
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
  }),
  storage: {
    getBucket: jest.fn(async () => ({ data: { id: 'field-record-evidence' }, error: null })),
    from: jest.fn(() => ({
      upload: jest.fn(async (path: string, buf: Buffer) => {
        if (serverState.failNextPhotoUpload) {
          serverState.failNextPhotoUpload = false;
          return { error: { message: 'Temporary storage outage' } };
        }
        serverState.storage.set(path, buf);
        return { error: null };
      }),
      download: jest.fn(),
      remove: jest.fn(),
    })),
  },
};

jest.mock('../../src/config/supabase', () => ({ db: dbMock }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createApp } = require('../../src/app');

class PersistentMemoryStorage implements RecordStorage {
  records = new Map<string, LocalQueuedRecord>();
  photos = new Map<string, StoredPhotoBlob>();
  fields: AssignedFieldItem[] = [];
  session: AuthSession | null = null;
  staff: PartnerStaffProfile | null = null;

  async saveRecord(record: LocalQueuedRecord): Promise<void> {
    this.records.set(record.clientRecordId, structuredClone(record));
  }
  async getRecord(clientRecordId: string): Promise<LocalQueuedRecord | null> {
    const rec = this.records.get(clientRecordId);
    return rec ? structuredClone(rec) : null;
  }
  async listRecords(): Promise<LocalQueuedRecord[]> {
    return Array.from(this.records.values()).map((r) => structuredClone(r));
  }
  async deleteRecord(clientRecordId: string): Promise<void> {
    this.records.delete(clientRecordId);
  }
  async savePhoto(photo: StoredPhotoBlob): Promise<void> {
    this.photos.set(photo.id, photo);
  }
  async getPhoto(clientRecordId: string, localPhotoId: string): Promise<StoredPhotoBlob | null> {
    return this.photos.get(`${clientRecordId}::${localPhotoId}`) ?? null;
  }
  async listPhotosForRecord(clientRecordId: string): Promise<StoredPhotoBlob[]> {
    return Array.from(this.photos.values()).filter((p) => p.clientRecordId === clientRecordId);
  }
  async deletePhotosForRecord(clientRecordId: string): Promise<void> {
    for (const [k, v] of this.photos.entries()) {
      if (v.clientRecordId === clientRecordId) this.photos.delete(k);
    }
  }
  async saveAssignedFields(fields: AssignedFieldItem[]): Promise<void> {
    this.fields = structuredClone(fields);
  }
  async listAssignedFields(): Promise<AssignedFieldItem[]> {
    return structuredClone(this.fields);
  }
  async saveSession(session: AuthSession | null, staff: PartnerStaffProfile | null): Promise<void> {
    this.session = session ? structuredClone(session) : null;
    this.staff = staff ? structuredClone(staff) : null;
  }
  async loadSession() {
    return { session: this.session, staff: this.staff };
  }
}

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  serverState.records.clear();
  serverState.photos.clear();
  serverState.readings.clear();
  serverState.storage.clear();
  serverState.networkOnline = true;
  serverState.requireReauth = false;
  serverState.failNextPhotoUpload = false;
  serverState.seq = 0;
});

function createTestFetch(): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (!serverState.networkOnline) {
      throw new TypeError('Failed to fetch: offline');
    }
    const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : String(input);
    return globalThis.fetch(url, init);
  }) as typeof fetch;
}

describe('Offline-first field capture & Express integration', () => {
  it('blocks record creation when affirmative consent is missing', async () => {
    const store = new PersistentMemoryStorage();
    const api = new FieldApiClient(createTestFetch(), '/api/v1');
    const engine = new SyncEngine(store, api);

    await expect(
      engine.enqueueRecord(
        {
          fieldId: FIELD_1,
          consent: { obtained: false, capturedAt: null, method: 'verbal_in_person' },
          readings: [],
          photos: [],
          capturedAt: '2026-12-15T10:00:00Z',
          location: { latitude: 23.4, longitude: 88.5, accuracyMeters: 5, capturedAt: '2026-12-15T10:00:00Z' },
        },
        'Plot North',
        [],
      ),
    ).rejects.toThrow(/consent/i);
  });

  it('persists offline records across simulated browser restart and syncs automatically on recovery', async () => {
    const store = new PersistentMemoryStorage();
    let nowMs = 1_700_000_000_000;
    const checksum = await sha256Hex(JPEG_BYTES);
    expect(checksum).toBe(sha256BufferHex(JPEG_BYTES));

    // Step 1: Device is offline during capture
    serverState.networkOnline = false;
    const api1 = new FieldApiClient(createTestFetch(), '/api/v1');
    api1.setAccessToken('valid-staff-token');
    const engineBeforeRestart = new SyncEngine(store, api1, () => nowMs, () => 0);

    const queued = await engineBeforeRestart.enqueueRecord(
      {
        fieldId: FIELD_1,
        consent: { obtained: true, capturedAt: '2026-12-15T10:00:00Z', method: 'verbal_in_person' },
        readings: [{ readingType: 'water_tube_depth', value: -3.5, unit: 'cm', capturedAt: '2026-12-15T10:01:00Z' }],
        photos: [
          {
            localPhotoId: 'photo-1',
            capturedAt: '2026-12-15T10:01:30Z',
            latitude: 23.4,
            longitude: 88.5,
            accuracyMeters: 6,
            contentType: 'image/jpeg',
            checksum,
          },
        ],
        capturedAt: '2026-12-15T10:02:00Z',
        location: { latitude: 23.4, longitude: 88.5, accuracyMeters: 6, capturedAt: '2026-12-15T10:00:30Z' },
      },
      'Plot North',
      [
        {
          localPhotoId: 'photo-1',
          contentType: 'image/jpeg',
          checksum,
          blob: new Blob([JPEG_BYTES], { type: 'image/jpeg' }),
        },
      ],
    );

    await engineBeforeRestart.syncPending();
    expect((await store.getRecord(queued.clientRecordId))?.status).toBe('pending');
    expect(serverState.records.size).toBe(0);

    // Step 2: Simulate browser restart (new API client + new SyncEngine reading same persistent store)
    const api2 = new FieldApiClient(createTestFetch(), '/api/v1');
    api2.setAccessToken('valid-staff-token');
    const engineAfterRestart = new SyncEngine(store, api2, () => nowMs, () => 0);

    // Network recovers, but first photo upload hits transient outage -> tests partial recovery + backoff
    serverState.networkOnline = true;
    serverState.failNextPhotoUpload = true;

    await engineAfterRestart.syncPending();
    const midState = await store.getRecord(queued.clientRecordId);
    expect(midState?.status).toBe('pending');
    expect(midState?.serverRecordId).toBeTruthy();
    expect(midState?.retryCount).toBe(1);
    expect(midState?.nextRetryAt).toBe(nowMs + 2000);

    // Before backoff expires, automatic sync skips it
    await engineAfterRestart.syncPending();
    expect((await store.getRecord(queued.clientRecordId))?.status).toBe('pending');

    // Advance time past exponential backoff -> automatic sync resumes photo upload ONLY and completes!
    nowMs += 2500;
    await engineAfterRestart.syncPending();
    const finalLocal = await store.getRecord(queued.clientRecordId);
    expect(finalLocal?.status).toBe('synced');
    expect(finalLocal?.photoProgress[0]?.uploaded).toBe(true);

    // Verify record persisted in backend and integrity matches
    expect(serverState.records.size).toBe(1);
    const savedRow = Array.from(serverState.records.values())[0]!;
    expect(savedRow.sync_status).toBe('synced');
    expect(
      verifyFieldRecordHash(
        {
          clientRecordId: queued.payload.clientRecordId,
          fieldId: queued.payload.fieldId,
          consent: queued.payload.consent,
          readings: queued.payload.readings,
          photos: queued.payload.photos,
          capturedAt: queued.payload.capturedAt,
          location: queued.payload.location,
        },
        String(savedRow.salt),
        String(savedRow.hash),
      ),
    ).toBe(true);

    // Subsequent syncPending does not create duplicates
    await engineAfterRestart.syncPending();
    expect(serverState.records.size).toBe(1);
  });

  it('retries pending records immediately on reconnect without waiting out backoff', async () => {
    const store = new PersistentMemoryStorage();
    const api = new FieldApiClient(createTestFetch(), '/api/v1');
    api.setAccessToken('valid-staff-token');
    const nowMs = 1_700_000_100_000;
    const engine = new SyncEngine(store, api, () => nowMs, () => 0);
    const checksum = await sha256Hex(JPEG_BYTES);

    const queued = await engine.enqueueRecord(
      {
        fieldId: FIELD_1,
        consent: { obtained: true, capturedAt: '2026-12-15T10:00:00Z', method: 'verbal_in_person' },
        readings: [
          {
            readingType: 'water_tube_depth',
            value: -3.5,
            unit: 'cm',
            capturedAt: '2026-12-15T10:01:00Z',
          },
        ],
        photos: [
          {
            localPhotoId: 'photo-reconnect',
            capturedAt: '2026-12-15T10:01:30Z',
            latitude: 23.4,
            longitude: 88.5,
            accuracyMeters: 6,
            contentType: 'image/jpeg',
            checksum,
          },
        ],
        capturedAt: '2026-12-15T10:02:00Z',
        location: { latitude: 23.4, longitude: 88.5, accuracyMeters: 6, capturedAt: '2026-12-15T10:00:30Z' },
      },
      'Plot North',
      [
        {
          localPhotoId: 'photo-reconnect',
          contentType: 'image/jpeg',
          checksum,
          blob: new Blob([JPEG_BYTES], { type: 'image/jpeg' }),
        },
      ],
    );

    serverState.failNextPhotoUpload = true;
    await engine.syncPending();
    const backedOff = await store.getRecord(queued.clientRecordId);
    expect(backedOff?.status).toBe('pending');
    expect(backedOff?.nextRetryAt).toBe(nowMs + 2_000);

    // Simulates the window 'online' handler: connectivity is back, so retry
    // now instead of waiting for the next timer tick.
    await engine.syncPending({ ignoreBackoff: true });
    expect((await store.getRecord(queued.clientRecordId))?.status).toBe('synced');
  });

  it('pauses queue on 401 without dropping local records and computes exponential backoff', async () => {
    expect(computeBackoffMs(1, 2000, 300_000, 0, () => 0)).toBe(2000);
    expect(computeBackoffMs(2, 2000, 300_000, 0, () => 0)).toBe(4000);
    expect(computeBackoffMs(3, 2000, 300_000, 0, () => 0)).toBe(8000);
    expect(computeBackoffMs(20, 2000, 300_000, 0.2, () => 1)).toBe(300_000);

    const store = new PersistentMemoryStorage();
    const api = new FieldApiClient(createTestFetch(), '/api/v1');
    api.setAccessToken('valid-staff-token');
    const engine = new SyncEngine(store, api);

    const queued = await engine.enqueueRecord(
      {
        fieldId: FIELD_1,
        consent: { obtained: true, capturedAt: '2026-12-15T10:00:00Z', method: 'written_form' },
        readings: [],
        photos: [],
        capturedAt: '2026-12-15T10:00:00Z',
        location: { latitude: 23.4, longitude: 88.5, accuracyMeters: 4, capturedAt: '2026-12-15T10:00:00Z' },
      },
      'Plot North',
      [],
    );

    serverState.requireReauth = true;
    await engine.syncPending();
    let snap = await engine.getSnapshot();
    expect(snap.authRequired).toBe(true);
    expect((await store.getRecord(queued.clientRecordId))?.status).toBe('pending');

    // Re-authenticate and resume
    serverState.requireReauth = false;
    engine.clearAuthPause();
    await engine.syncPending({ force: true });
    snap = await engine.getSnapshot();
    expect(snap.authRequired).toBe(false);
    expect((await store.getRecord(queued.clientRecordId))?.status).toBe('synced');
  });
});
