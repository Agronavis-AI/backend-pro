import type { FieldRecordSubmissionPayload, RecordDraftInput } from './types.js';

/**
 * Official Agronavis canonical-JSON vectors were not present in the repository.
 * These constants identify the internal, versioned contract shared by the
 * browser and src/modules/field-records/integrity.ts. Do not change v1 in
 * place: publish a new version and migrate previously stored records.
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

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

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
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  throw new Error('Canonical JSON cannot contain unsupported values');
}

/** Mirrors fieldRecordCorePayload() in the backend integrity module. */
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

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generateSalt(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

/** Generic helper retained for tests and low-level digest checks. */
export async function hashFieldRecordPayload(payload: unknown, salt: string): Promise<string> {
  if (!salt) {
    throw new Error('Salt must be a non-empty string');
  }
  const encoder = new TextEncoder();
  const combined = encoder.encode(salt + canonicalJson(payload));
  return sha256Hex(combined);
}

export async function hashFieldRecordV1(payload: unknown, salt: string): Promise<string> {
  if (!salt) {
    throw new Error('Salt must be a non-empty string');
  }
  const encoder = new TextEncoder();
  return sha256Hex(encoder.encode(salt + canonicalFieldRecordV1(payload)));
}

export async function verifyFieldRecordV1(
  payload: unknown,
  salt: string,
  expectedHash: string,
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/i.test(expectedHash)) return false;
  return (await hashFieldRecordV1(payload, salt)) === expectedHash.toLowerCase();
}

export const fieldRecordIntegrityV1 = {
  version: FIELD_RECORD_INTEGRITY_VERSION,
  canonicalFormat: FIELD_RECORD_CANONICAL_FORMAT,
  canonicalize: canonicalFieldRecordV1,
  hash: hashFieldRecordV1,
  verify: verifyFieldRecordV1,
} as const;

export async function buildSignedFieldRecordPayload(
  draft: RecordDraftInput,
): Promise<FieldRecordSubmissionPayload> {
  if (draft.consent.obtained !== true || !draft.consent.capturedAt || !draft.consent.method.trim()) {
    throw new Error('Affirmative farmer consent with timestamp and method is required');
  }
  if (!draft.location) {
    throw new Error('Field location coordinates are required');
  }

  const clientRecordId = draft.clientRecordId ?? globalThis.crypto.randomUUID();
  const corePayload = {
    clientRecordId,
    fieldId: draft.fieldId,
    consent: {
      obtained: true as const,
      capturedAt: draft.consent.capturedAt,
      method: draft.consent.method.trim(),
    },
    readings: draft.readings.map((reading) => ({
      readingType: reading.readingType.trim(),
      value: reading.value,
      unit: reading.unit.trim(),
      ...(reading.capturedAt ? { capturedAt: reading.capturedAt } : {}),
      ...(reading.metadata && Object.keys(reading.metadata).length > 0
        ? { metadata: reading.metadata }
        : {}),
    })),
    photos: draft.photos,
    capturedAt: draft.capturedAt,
    location: draft.location,
  };

  const salt = draft.integritySalt ?? generateSalt(32);
  const hash = await fieldRecordIntegrityV1.hash(corePayload, salt);

  return {
    ...corePayload,
    integrity: {
      algorithm: 'SHA-256',
      salt,
      hash,
    },
  };
}
