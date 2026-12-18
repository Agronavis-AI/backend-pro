import {
  FIELD_RECORD_CANONICAL_FORMAT,
  FIELD_RECORD_INTEGRITY_VERSION,
  canonicalFieldRecordV1,
  canonicalJson,
  fieldRecordCorePayload,
  fieldRecordIntegrityV1,
  generateSalt,
  hashFieldRecord,
  hashFieldRecordV1,
  verifyFieldRecordHash,
  verifyFieldRecordV1,
} from '../../src/modules/field-records/integrity';
import { createFieldRecordSchema } from '../../src/modules/field-records/field-records.schema';
import {
  buildSignedFieldRecordPayload as webBuildSignedFieldRecordPayload,
  canonicalFieldRecordV1 as webCanonicalFieldRecordV1,
  canonicalJson as webCanonicalJson,
  fieldRecordIntegrityV1 as webFieldRecordIntegrityV1,
  hashFieldRecordPayload as webHashFieldRecordPayload,
  hashFieldRecordV1 as webHashFieldRecordV1,
} from '../../web/src/crypto';

describe('field record integrity', () => {
  it('canonicalizes object keys independently of insertion order', () => {
    expect(canonicalJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
  });

  it('generates a salt and verifies the canonical salted hash', () => {
    const salt = generateSalt();
    const payload = { fieldId: 'field-1', readings: [{ value: 12, unit: 'm' }], photos: [] };
    const hash = hashFieldRecord(payload, salt);

    expect(salt.length).toBeGreaterThanOrEqual(32);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashFieldRecord({ readings: payload.readings, photos: [], fieldId: 'field-1' }, salt)).toBe(hash);
    expect(verifyFieldRecordHash(payload, salt, hash)).toBe(true);
  });

  it('rejects consent that is not affirmative', () => {
    const result = createFieldRecordSchema.safeParse({
      clientRecordId: 'record-1',
      fieldId: '00000000-0000-4000-8000-000000000001',
      consent: { obtained: false, capturedAt: '2026-12-15T09:49:55Z', method: 'voice' },
      readings: [],
      photos: [],
      capturedAt: '2026-12-15T09:49:55Z',
      location: {
        latitude: 22.72,
        longitude: 88.48,
        accuracyMeters: 10,
        capturedAt: '2026-12-15T09:49:55Z',
      },
      integrity: {
        algorithm: 'SHA-256',
        salt: 'abcdefghijklmnopabcdefghijklmnop',
        hash: 'a'.repeat(64),
      },
    });

    expect(result.success).toBe(false);
  });

  it('rejects NaN, Infinity, functions, symbols, BigInt, and non-plain objects in canonical JSON', () => {
    expect(() => canonicalJson(NaN)).toThrow();
    expect(() => canonicalJson(Infinity)).toThrow();
    expect(() => canonicalJson(-Infinity)).toThrow();
    expect(() => canonicalJson(() => 1)).toThrow();
    expect(() => canonicalJson(Symbol('s'))).toThrow();
    expect(() => canonicalJson(BigInt(10))).toThrow();
    expect(() => canonicalJson(new Date())).toThrow();
    expect(() => canonicalJson([1, undefined, 2])).toThrow();
  });

  it('normalizes -0 to 0 and preserves UTF-8 characters consistently', () => {
    expect(canonicalJson({ n: -0, label: 'ধান ক্ষেত 🌾' })).toBe('{"label":"ধান ক্ষেত 🌾","n":0}');
  });

  it('omits undefined object properties', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('preserves array ordering', () => {
    expect(canonicalJson([3, 1, 2])).toBe('[3,1,2]');
  });

  it('handles nested objects with sorted keys', () => {
    expect(
      canonicalJson({
        readings: {
          waterLevel: 12,
          temperature: 25,
        },
      }),
    ).toBe('{"readings":{"temperature":25,"waterLevel":12}}');
  });

  it('generates different hashes for different salts', () => {
    const payload = { fieldId: 'field-1' };

    expect(hashFieldRecord(payload, 'salt-1')).not.toBe(hashFieldRecord(payload, 'salt-2'));
  });

  it('generates different hashes for different payloads', () => {
    expect(hashFieldRecord({ fieldId: 'field-1' }, 'same-salt')).not.toBe(
      hashFieldRecord({ fieldId: 'field-2' }, 'same-salt'),
    );
  });

  it('verifies hashes using timing-safe comparison and rejects mismatches', () => {
    const salt = generateSalt();
    const payload = { fieldId: 'field-1', value: 42 };
    const hash = hashFieldRecord(payload, salt);

    expect(verifyFieldRecordHash(payload, salt, hash)).toBe(true);
    expect(verifyFieldRecordHash(payload, salt, '0'.repeat(64))).toBe(false);
    expect(verifyFieldRecordHash(payload, 'wrong-salt', hash)).toBe(false);
    expect(verifyFieldRecordHash(payload, salt, 'not-hex')).toBe(false);
  });

  it('generates a valid Base64URL salt', () => {
    const salt = generateSalt();

    expect(salt).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(salt, 'base64url').length).toBe(32);
  });

  it('produces identical canonical JSON and salted SHA-256 hashes between frontend and backend', async () => {
    const salt = generateSalt();
    const payload = {
      clientRecordId: 'client-123',
      fieldId: '00000000-0000-4000-8000-000000000001',
      consent: { obtained: true, capturedAt: '2026-12-15T10:00:00.000Z', method: 'verbal_in_person' },
      readings: [{ readingType: 'water_tube_depth', value: -4.5, unit: 'cm', metadata: { tube: 'N1' } }],
      photos: [],
      capturedAt: '2026-12-15T10:01:00.000Z',
      location: { latitude: 22.72, longitude: 88.48, accuracyMeters: 5.2, capturedAt: '2026-12-15T10:00:30.000Z' },
    };

    expect(webCanonicalJson(payload)).toBe(canonicalJson(payload));
    const frontendHash = await webHashFieldRecordPayload(payload, salt);
    const backendHash = hashFieldRecord(payload, salt);
    expect(frontendHash).toBe(backendHash);
    expect(verifyFieldRecordHash(payload, salt, frontendHash)).toBe(true);
  });

  it('accepts a field record when farmer consent is affirmative', () => {
    const result = createFieldRecordSchema.safeParse({
      clientRecordId: 'record-2',
      fieldId: '00000000-0000-4000-8000-000000000001',
      consent: {
        obtained: true,
        capturedAt: '2026-12-15T09:49:55Z',
        method: 'voice',
      },
      readings: [],
      photos: [],
      capturedAt: '2026-12-15T09:49:55Z',
      location: {
        latitude: 22.72,
        longitude: 88.48,
        accuracyMeters: 10,
        capturedAt: '2026-12-15T09:49:55Z',
      },
      integrity: {
        algorithm: 'SHA-256',
        salt: 'abcdefghijklmnopabcdefghijklmnop',
        hash: 'a'.repeat(64),
      },
    });

    expect(result.success).toBe(true);
  });

  it('rejects duplicate localPhotoId values within a single record', () => {
    const result = createFieldRecordSchema.safeParse({
      clientRecordId: 'record-dup-photo',
      fieldId: '00000000-0000-4000-8000-000000000001',
      consent: { obtained: true, capturedAt: '2026-12-15T09:49:55Z', method: 'voice' },
      readings: [],
      photos: [
        {
          localPhotoId: 'p1',
          capturedAt: '2026-12-15T09:49:55Z',
          latitude: 22.72,
          longitude: 88.48,
          accuracyMeters: 5,
          contentType: 'image/jpeg',
          checksum: 'b'.repeat(64),
        },
        {
          localPhotoId: 'p1',
          capturedAt: '2026-12-15T09:50:00Z',
          latitude: 22.72,
          longitude: 88.48,
          accuracyMeters: 5,
          contentType: 'image/jpeg',
          checksum: 'c'.repeat(64),
        },
      ],
      capturedAt: '2026-12-15T09:49:55Z',
      location: { latitude: 22.72, longitude: 88.48, accuracyMeters: 10, capturedAt: '2026-12-15T09:49:55Z' },
      integrity: { algorithm: 'SHA-256', salt: 'abcdefghijklmnopabcdefghijklmnop', hash: 'a'.repeat(64) },
    });

    expect(result.success).toBe(false);
  });

  it('exposes a versioned v1 integrity interface and keeps integrity out of the core', () => {
    const payload = {
      clientRecordId: 'record-v1',
      fieldId: 'field-1',
      consent: { obtained: true, capturedAt: '2026-12-15T10:00:00Z', method: 'voice' },
      readings: [],
      photos: [],
      capturedAt: '2026-12-15T10:00:00Z',
      location: { latitude: 1, longitude: 2, accuracyMeters: null, capturedAt: '2026-12-15T10:00:00Z' },
      integrity: { algorithm: 'SHA-256', salt: 'salt', hash: 'hash' },
      transportOnlyField: 'ignored',
    };

    expect(fieldRecordIntegrityV1.version).toBe(FIELD_RECORD_INTEGRITY_VERSION);
    expect(fieldRecordIntegrityV1.canonicalFormat).toBe(FIELD_RECORD_CANONICAL_FORMAT);
    expect(fieldRecordCorePayload(payload)).not.toHaveProperty('integrity');
    expect(fieldRecordCorePayload(payload)).not.toHaveProperty('transportOnlyField');
    expect(canonicalFieldRecordV1(payload)).toBe(canonicalJson(fieldRecordCorePayload(payload)));
  });

  it('matches the fixed internal canonical JSON and salted SHA-256 test vector', () => {
    const core = {
      clientRecordId: 'vector-1',
      fieldId: '00000000-0000-4000-8000-000000000001',
      consent: {
        obtained: true,
        capturedAt: '2026-12-15T10:00:00.000Z',
        method: 'verbal_in_person',
      },
      readings: [{ readingType: 'water_tube_depth', value: -4.5, unit: 'cm' }],
      photos: [],
      capturedAt: '2026-12-15T10:01:00.000Z',
      location: {
        latitude: 22.72,
        longitude: 88.48,
        accuracyMeters: 5.2,
        capturedAt: '2026-12-15T10:00:30.000Z',
      },
    };
    const salt = 'abcdefghijklmnopabcdefghijklmnop';

    expect(canonicalFieldRecordV1(core)).toBe(
      '{"capturedAt":"2026-12-15T10:01:00.000Z","clientRecordId":"vector-1","consent":{"capturedAt":"2026-12-15T10:00:00.000Z","method":"verbal_in_person","obtained":true},"fieldId":"00000000-0000-4000-8000-000000000001","location":{"accuracyMeters":5.2,"capturedAt":"2026-12-15T10:00:30.000Z","latitude":22.72,"longitude":88.48},"photos":[],"readings":[{"readingType":"water_tube_depth","unit":"cm","value":-4.5}]}',
    );
    expect(hashFieldRecordV1(core, salt)).toBe(
      'e2d6d7ba596ebfd3ae3004589fd34aed617c1c30937dfac0896289f67b2f8725',
    );
    expect(verifyFieldRecordV1(core, salt, hashFieldRecordV1(core, salt))).toBe(true);
    expect(verifyFieldRecordV1(core, salt, '0'.repeat(64))).toBe(false);
  });

  it('keeps browser and backend v1 canonicalization and hashing identical', async () => {
    const core = {
      clientRecordId: 'client-123',
      fieldId: '00000000-0000-4000-8000-000000000001',
      consent: { obtained: true, capturedAt: '2026-12-15T10:00:00.000Z', method: 'verbal_in_person' },
      readings: [{ readingType: 'water_tube_depth', value: -4.5, unit: 'cm' }],
      photos: [],
      capturedAt: '2026-12-15T10:01:00.000Z',
      location: { latitude: 22.72, longitude: 88.48, accuracyMeters: 5.2, capturedAt: '2026-12-15T10:00:30.000Z' },
    };
    const salt = generateSalt();
    const signed = { ...core, integrity: { algorithm: 'SHA-256' as const, salt, hash: 'stale' } };

    expect(webFieldRecordIntegrityV1.canonicalFormat).toBe(FIELD_RECORD_CANONICAL_FORMAT);
    expect(webFieldRecordIntegrityV1.version).toBe(FIELD_RECORD_INTEGRITY_VERSION);
    expect(webCanonicalFieldRecordV1(signed)).toBe(canonicalFieldRecordV1(signed));
    expect(await webHashFieldRecordV1(signed, salt)).toBe(hashFieldRecordV1(core, salt));
    expect(await webFieldRecordIntegrityV1.verify(signed, salt, hashFieldRecordV1(core, salt))).toBe(
      true,
    );
  });

  it('reuses a supplied draft salt and client id so the review hash matches submission', async () => {
    const draft = {
      clientRecordId: 'draft-stable-1',
      integritySalt: 'abcdefghijklmnopabcdefghijklmnop',
      fieldId: '00000000-0000-4000-8000-000000000001',
      consent: {
        obtained: true as const,
        capturedAt: '2026-12-15T10:00:00.000Z',
        method: 'verbal_in_person',
      },
      readings: [{ readingType: 'water_tube_depth', value: -4.5, unit: 'cm', capturedAt: '2026-12-15T10:00:10.000Z' }],
      photos: [],
      capturedAt: '2026-12-15T10:01:00.000Z',
      location: {
        latitude: 22.72,
        longitude: 88.48,
        accuracyMeters: 5.2,
        capturedAt: '2026-12-15T10:00:30.000Z',
      },
    };

    const first = await webBuildSignedFieldRecordPayload(draft);
    const second = await webBuildSignedFieldRecordPayload(draft);

    expect(first.clientRecordId).toBe('draft-stable-1');
    expect(first.integrity.salt).toBe(draft.integritySalt);
    expect(first.integrity.hash).toBe(second.integrity.hash);
    expect(hashFieldRecordV1(first, draft.integritySalt)).toBe(first.integrity.hash);
  });
});
