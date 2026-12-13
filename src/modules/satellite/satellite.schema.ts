import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date');

export const fieldIdParamSchema = z.object({
  fieldId: z.string().uuid('Expected a field UUID'),
});

export const upsertFieldRecordSchema = z.object({
  fieldId: z.string().uuid('Expected a field UUID'),
  season: z
    .string()
    .regex(/^[0-9]{4}(_[0-9]{2})?_(kharif|rabi)$/, 'Expected season like 2024_kharif or 2024_25_rabi'),
  crop: z.string().trim().min(1).max(60).default('rice'),
  variety: z.string().trim().max(80).nullable().optional(),
  waterRegime: z.enum(['continuous', 'single_aeration', 'multiple_aeration']),
  transplantingDate: isoDate.nullable().optional(),
  harvestDate: isoDate.nullable().optional(),
  drainageEvents: z
    .array(
      z.object({
        startDate: isoDate,
        endDate: isoDate,
        source: z.enum(['farmer_log', 'field_agent', 'sensor']).optional(),
      }),
    )
    .max(20)
    .optional(),
  organicAmendmentType: z
    .enum(['none', 'straw_short', 'straw_long', 'compost', 'farmyard_manure', 'green_manure'])
    .nullable()
    .optional(),
  organicAmendmentTPerHa: z.number().min(0).max(100).nullable().optional(),
  yieldKg: z.number().min(0).max(500_000).nullable().optional(),
});
