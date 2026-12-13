import { db } from '../../config/supabase';
import { logger } from '../../config/logger';
import { ringOf, type Ring } from './polygon';

/**
 * Clean GeoJSON export of mapped fields for the EO pipeline and Web3 handoff (W1).
 *
 * Strictly excludes farmer PII (names, phone numbers, Aadhaar numbers, farmer IDs,
 * and even field labels that might hold a person's name). Emits field IDs,
 * location metadata, area, normalised GeoJSON Polygon geometry, and quality flags.
 */

export interface FieldExportRecord {
  id: string;
  area_acres: number;
  area_hectares: number | null;
  state: string | null;
  district: string | null;
  irrigated: boolean | null;
  center_latitude: number | null;
  center_longitude: number | null;
  polygon: unknown;
}

export interface FieldQualityFlags {
  has_valid_polygon: boolean;
  is_closed_ring: boolean;
  vertex_count: number;
  missing_location: boolean;
  missing_center: boolean;
  invalid_area: boolean;
}

export interface FieldExportFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Polygon';
    coordinates: [Ring];
  } | null;
  properties: {
    field_id: string;
    area_acres: number;
    area_hectares: number | null;
    state: string | null;
    district: string | null;
    irrigated: boolean | null;
    center_latitude: number | null;
    center_longitude: number | null;
    quality_flags: FieldQualityFlags;
  };
}

export interface FieldExportCollection {
  type: 'FeatureCollection';
  schema_version: 'w1.v1';
  generated_at: string;
  attribution: string;
  features: FieldExportFeature[];
}

function normalizePolygon(polygon: unknown): { ring: Ring | null; closed: boolean } {
  let candidate = polygon;
  if (Array.isArray(polygon)) {
    candidate = { type: 'Polygon', coordinates: [polygon] };
  }
  const ring = ringOf(candidate);
  if (!ring || ring.length < 3) {
    return { ring: null, closed: false };
  }

  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  const isClosed = first[0] === last[0] && first[1] === last[1];
  const normalized: Ring = isClosed ? ring : [...ring, [first[0], first[1]]];
  return { ring: normalized, closed: isClosed };
}

/** Build a PII-free W1 GeoJSON FeatureCollection from field rows. */
export function buildFieldExportCollection(
  rows: FieldExportRecord[],
  generatedAt = new Date().toISOString(),
): FieldExportCollection {
  const features: FieldExportFeature[] = rows.map((row) => {
    const { ring, closed } = normalizePolygon(row.polygon);
    const areaAcres = Number(row.area_acres);
    const areaHectares =
      row.area_hectares == null
        ? Number.isFinite(areaAcres) && areaAcres > 0
          ? Number((areaAcres * 0.404686).toFixed(4))
          : null
        : Number(row.area_hectares);

    const centerLat = row.center_latitude == null ? null : Number(row.center_latitude);
    const centerLon = row.center_longitude == null ? null : Number(row.center_longitude);

    const flags: FieldQualityFlags = {
      has_valid_polygon: ring !== null,
      is_closed_ring: closed,
      // `ring` is always closed by normalizePolygon, so unique corner count is length - 1.
      vertex_count: ring ? ring.length - 1 : 0,
      missing_location: !row.state?.trim() || !row.district?.trim(),
      missing_center:
        centerLat == null ||
        centerLon == null ||
        !Number.isFinite(centerLat) ||
        !Number.isFinite(centerLon),
      invalid_area: !Number.isFinite(areaAcres) || areaAcres <= 0,
    };

    return {
      type: 'Feature',
      id: row.id,
      geometry: ring ? { type: 'Polygon', coordinates: [ring] } : null,
      properties: {
        field_id: row.id,
        area_acres: Number.isFinite(areaAcres) ? areaAcres : 0,
        area_hectares: areaHectares,
        state: row.state?.trim() || null,
        district: row.district?.trim() || null,
        irrigated: row.irrigated ?? null,
        center_latitude: centerLat,
        center_longitude: centerLon,
        quality_flags: flags,
      },
    };
  });

  return {
    type: 'FeatureCollection',
    schema_version: 'w1.v1',
    generated_at: generatedAt,
    attribution: 'Contains modified Copernicus Sentinel data',
    features,
  };
}

/** Query farm_fields from Supabase without any farmer PII and build the W1 GeoJSON. */
export async function exportFieldsGeoJson(): Promise<FieldExportCollection> {
  const { data, error } = await db
    .from('farm_fields')
    .select(
      'id, area_acres, area_hectares, state, district, irrigated, center_latitude, center_longitude, polygon',
    )
    .order('created_at', { ascending: true });

  if (error) {
    logger.warn('Field export failed', { error: error.message });
    throw new Error(`Could not load farm_fields: ${error.message}`);
  }

  return buildFieldExportCollection((data ?? []) as FieldExportRecord[]);
}
