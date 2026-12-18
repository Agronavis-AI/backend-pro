import { z } from 'zod';

const isoDateTime = z.string().datetime({ offset: true });
const sha256 = z.string().regex(/^[a-f0-9]{64}$/, 'Expected a lowercase 64-character SHA-256 hex digest');
const safePhotoId = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9._-]+$/, 'Photo identifier contains unsupported characters');

function isFiniteJsonValue(value: unknown, depth = 0): boolean {
  if (depth > 5) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.length <= 50 && value.every((item) => isFiniteJsonValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return (
      entries.length <= 32 &&
      entries.every(([, v]) => v === undefined || isFiniteJsonValue(v, depth + 1))
    );
  }
  return false;
}

export const readingSchema = z.object({
  readingType: z.string().trim().min(1).max(60),
  value: z.number().finite(),
  unit: z.string().trim().min(1).max(20),
  capturedAt: isoDateTime.optional(),
  metadata: z
    .record(z.unknown())
    .refine((val) => isFiniteJsonValue(val), 'Reading metadata must be bounded JSON with finite values')
    .optional(),
});

export const photoSchema = z.object({
  localPhotoId: safePhotoId,
  capturedAt: isoDateTime,
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  accuracyMeters: z.number().finite().min(0).max(1_000_000).nullable(),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  checksum: sha256,
});

export const createFieldRecordSchema = z
  .object({
    clientRecordId: z.string().trim().min(1).max(128),
    fieldId: z.string().uuid(),
    consent: z.object({
      obtained: z.literal(true),
      capturedAt: isoDateTime,
      method: z.string().trim().min(1).max(100),
    }),
    readings: z.array(readingSchema).max(100),
    photos: z.array(photoSchema).max(20),
    capturedAt: isoDateTime,
    location: z.object({
      latitude: z.number().finite().min(-90).max(90),
      longitude: z.number().finite().min(-180).max(180),
      accuracyMeters: z.number().finite().min(0).max(1_000_000).nullable(),
      capturedAt: isoDateTime,
    }),
    integrity: z.object({
      algorithm: z.literal('SHA-256'),
      salt: z.string().min(32).max(128),
      hash: sha256,
    }),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < data.photos.length; i += 1) {
      const id = data.photos[i]!.localPhotoId;
      if (seen.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['photos', i, 'localPhotoId'],
          message: `Duplicate localPhotoId: ${id}`,
        });
      }
      seen.add(id);
    }
  });

export const listAssignmentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const listFieldRecordsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  fieldId: z.string().uuid().optional(),
  syncStatus: z.enum(['pending', 'uploading', 'synced', 'validation_failed']).optional(),
});

export const idParamSchema = z.object({
  id: z.string().uuid(),
});

export const photoParamSchema = z.object({
  id: z.string().uuid(),
  localPhotoId: safePhotoId,
});
