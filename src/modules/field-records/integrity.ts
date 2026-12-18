import crypto from 'node:crypto';
import { generateSalt as generateRandomSalt, sha256Hex } from './crypto-primitives';

export type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | CanonicalValue[]
  | { [key: string]: CanonicalValue };

/**
 * Official Agronavis canonical-JSON vectors were not present in the repository.
 * This is the isolated, versioned internal contract used by both the API and
 * the offline field app. Changing either constant requires a new version and
 * a migration path for stored records.
 */
export const FIELD_RECORD_CANONICAL_FORMAT = 'agronavis.canonical-json.v1';
export const FIELD_RECORD_INTEGRITY_VERSION = 'agronavis.field-record.salted-sha256.v1';

export interface CoreFieldRecordPayload {
  clientRecordId: unknown;
  fieldId: unknown;
  consent: unknown;
  readings: unknown;
  photos: unknown;
  capturedAt: unknown;
  location: unknown;
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Serializes a JSON-compatible value into deterministic internal canonical JSON:
 * - Object keys sorted lexicographically (UTF-16 code units)
 * - Undefined object properties omitted
 * - Array ordering preserved (undefined elements rejected)
 * - Non-finite numbers, BigInt, functions, symbols, and non-plain objects rejected
 */
export function canonicalJson(value: unknown): string {
  if (
    value === undefined ||
    typeof value === 'function' ||
    typeof value === 'symbol' ||
    typeof value === 'bigint'
  ) {
    throw new Error('Canonical JSON cannot contain unsupported values');
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Canonical JSON cannot contain non-finite numbers');
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    if (!isPlainObject(value)) {
      throw new Error('Canonical JSON only supports plain objects');
    }
    const record = value;
    const entries = Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  throw new Error('Canonical JSON cannot contain unsupported values');
}

/**
 * The integrity digest covers only the canonical core payload. `integrity`
 * itself (and any future transport-only fields) must never be hashed, or a
 * duplicate retry with a freshly generated salt would look like a new record.
 */
export function fieldRecordCorePayload(payload: unknown): CoreFieldRecordPayload {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Field record payload must be an object');
  }
  const record = payload as Record<string, unknown>;
  return {
    clientRecordId: record.clientRecordId,
    fieldId: record.fieldId,
    consent: record.consent,
    readings: record.readings,
    photos: record.photos,
    capturedAt: record.capturedAt,
    location: record.location,
  };
}

export function canonicalFieldRecordV1(payload: unknown): string {
  return canonicalJson(fieldRecordCorePayload(payload));
}

function assertSalt(salt: string): void {
  if (typeof salt !== 'string' || salt.length === 0) {
    throw new Error('Salt must be a non-empty string');
  }
}

/** Version 1: SHA-256(utf8(salt + canonicalFieldRecordV1(payload))). */
export function hashFieldRecordV1(payload: unknown, salt: string): string {
  assertSalt(salt);
  return sha256Hex(
    Buffer.concat([Buffer.from(salt, 'utf8'), Buffer.from(canonicalFieldRecordV1(payload), 'utf8')]),
  );
}

function timingSafeHexEqual(computed: string, expected: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expected)) return false;
  const expectedBuffer = Buffer.from(expected.toLowerCase(), 'hex');
  const computedBuffer = Buffer.from(computed, 'hex');
  if (expectedBuffer.length !== computedBuffer.length) return false;
  return crypto.timingSafeEqual(computedBuffer, expectedBuffer);
}

export function verifyFieldRecordV1(payload: unknown, salt: string, expectedHash: string): boolean {
  return timingSafeHexEqual(hashFieldRecordV1(payload, salt), expectedHash);
}

export const fieldRecordIntegrityV1 = {
  version: FIELD_RECORD_INTEGRITY_VERSION,
  canonicalFormat: FIELD_RECORD_CANONICAL_FORMAT,
  canonicalize: canonicalFieldRecordV1,
  hash: hashFieldRecordV1,
  verify: verifyFieldRecordV1,
} as const;

/** Generic helper retained for crypto primitives and test vectors. */
export function hashFieldRecord(payload: unknown, salt: string): string {
  assertSalt(salt);
  return sha256Hex(
    Buffer.concat([Buffer.from(salt, 'utf8'), Buffer.from(canonicalJson(payload), 'utf8')]),
  );
}

export function verifyFieldRecordHash(payload: unknown, salt: string, expectedHash: string): boolean {
  return timingSafeHexEqual(hashFieldRecord(payload, salt), expectedHash);
}

export function sha256BufferHex(buffer: Uint8Array): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/** CSPRNG salt, 32 random bytes encoded as unpadded Base64URL. */
export function generateSalt(): string {
  return generateRandomSalt(32).toString('base64url');
}
