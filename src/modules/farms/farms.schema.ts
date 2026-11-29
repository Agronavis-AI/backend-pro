import { z } from 'zod';
import { boundedArray } from '../../shared/boundedArray';

const coordinate = z.tuple([
  z.number().min(-180).max(180), // longitude
  z.number().min(-90).max(90), // latitude
]);

/**
 * Ceilings on a field boundary. Neither level had one, so a request could
 * store a ring with as many vertices as fitted in the 2 MB body limit.
 *
 * That is not only a validation cost. The stored polygon is read back on every
 * dashboard load, and the NDVI job runs a point-in-ring test per pixel — at
 * 10 m pixels over the largest grid that is around 25,000 pixels, so the work
 * is vertices × pixels. A few hundred vertices is nothing; fifty thousand
 * would stall the satellite pass for every field behind it in the rotation.
 *
 * A boundary traced on a phone has tens of vertices. These are abuse ceilings,
 * not product limits.
 */
const MAX_RING_VERTICES = 1_000;
const MAX_RINGS = 20;

const ring = boundedArray(coordinate, MAX_RING_VERTICES, 3);

/** GeoJSON Polygon, or the bare ring the map drawer produces. */
export const polygonSchema = z.union([
  z.object({
    type: z.literal('Polygon'),
    coordinates: boundedArray(ring, MAX_RINGS, 1),
  }),
  ring,
]);

export const createFieldSchema = z.object({
  farmId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  areaAcres: z.number().positive().max(100_000),
  areaHectares: z.number().positive().optional(),
  polygon: polygonSchema,
  centerLatitude: z.number().min(-90).max(90).optional(),
  centerLongitude: z.number().min(-180).max(180).optional(),
  state: z.string().trim().max(60).optional(),
  district: z.string().trim().max(60).optional(),
});

export const renameFieldSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

export const updateFarmSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    areaAcres: z.number().positive().nullable(),
    soilType: z.string().trim().max(50).nullable(),
    irrigation: z.string().trim().max(50).nullable(),
    latitude: z.number().min(-90).max(90).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
    state: z.string().trim().max(100).nullable(),
    district: z.string().trim().max(100).nullable(),
    village: z.string().trim().max(100).nullable(),
    waterSource: z.string().trim().max(100).nullable(),
  })
  .partial();

export const idParamSchema = z.object({ id: z.string().uuid('Expected a UUID') });
