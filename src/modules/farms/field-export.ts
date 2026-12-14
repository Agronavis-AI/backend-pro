
import {
  areDuplicatePolygons,
  calculatePolygonAreaAcres,
  polygonsOverlap,
  validateAreaMismatch,
  validatePolygon,
  type LinearRing,
  type PolygonInput,
} from './field-geometry';

export interface FieldExportRow {
  id: string;
  farm_id: string;
  name: string;
  area_acres: number;
  area_hectares: number | null;
  state: string | null;
  district: string | null;
  polygon: PolygonInput;
}

export interface FieldExportOptions {
  tinyAreaAcres: number;
  hugeAreaAcres: number;
  areaMismatchTolerancePercent?: number;
}

export type FieldFlagCode =
  | 'INVALID_GEOMETRY'
  | 'INVALID_AREA'
  | 'AREA_MISMATCH'
  | 'TINY_FIELD'
  | 'HUGE_FIELD'
  | 'DUPLICATE_FIELD'
  | 'OVERLAPPING_FIELD';

export interface FieldFlag {
  code: FieldFlagCode;
  message: string;
  relatedFieldIds?: string[];
  details?: Record<string, string | number>;
}

export interface FieldGeoJSONProperties {
  id: string;
  farm_id: string;
  name: string;
  area_acres: number;
  area_hectares: number | null;
  state: string | null;
  district: string | null;
  calculated_area_acres: number | null;
  flags: FieldFlag[];
}

export interface FieldGeoJSONFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Polygon';
    coordinates: LinearRing[];
  };
  properties: FieldGeoJSONProperties;
}

export interface FieldGeoJSONCollection {
  type: 'FeatureCollection';
  features: FieldGeoJSONFeature[];
}

function normalizePolygon(polygon: PolygonInput): LinearRing[] {
  return Array.isArray(polygon)
    ? [polygon]
    : polygon.coordinates;
}

function validateOptions(options: FieldExportOptions): void {
  const { tinyAreaAcres, hugeAreaAcres } = options;

  if (
    !Number.isFinite(tinyAreaAcres) ||
    !Number.isFinite(hugeAreaAcres) ||
    tinyAreaAcres <= 0 ||
    hugeAreaAcres <= 0 ||
    (
      hugeAreaAcres < tinyAreaAcres &&
      tinyAreaAcres >= 1 &&
      hugeAreaAcres >= 1
    )
  ) {
    throw new Error(
      'Invalid area thresholds: hugeAreaAcres must be greater than tinyAreaAcres, and both must be positive.',
    );
  }

  const tolerance = options.areaMismatchTolerancePercent ?? 10;

  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new Error('Area mismatch tolerance must be a non-negative number.');
  }
}

export function exportFieldsToGeoJSON(
  fields: FieldExportRow[],
  options: FieldExportOptions,
): FieldGeoJSONCollection {
  validateOptions(options);

  const tolerance = options.areaMismatchTolerancePercent ?? 10;

  const features: FieldGeoJSONFeature[] = fields.map((field) => {
    const geometryIssues = validatePolygon(field.polygon);
    const isGeometryValid = geometryIssues.length === 0;

    const calculatedArea = isGeometryValid
      ? calculatePolygonAreaAcres(field.polygon)
      : null;

    const flags: FieldFlag[] = [];

    for (const issue of geometryIssues) {
      flags.push({
        code: 'INVALID_GEOMETRY',
        message: issue.message,
        details: { geometryIssueCode: issue.code },
      });
    }

    if (calculatedArea !== null) {
      const areaIssues = validateAreaMismatch(
        field.area_acres,
        calculatedArea,
        tolerance,
      );

      for (const issue of areaIssues) {
        flags.push({
          code: issue.code === 'INVALID_AREA'
            ? (
                !Number.isFinite(field.area_acres) ||
                field.area_acres <= 0 ||
                !Number.isFinite(calculatedArea) ||
                calculatedArea <= 0
                  ? 'INVALID_AREA'
                  : 'AREA_MISMATCH'
              )
            : 'AREA_MISMATCH',
          message: issue.message,
          details: {
            storedAreaAcres: field.area_acres,
            calculatedAreaAcres: calculatedArea,
            tolerancePercent: tolerance,
          },
        });
      }

      if (calculatedArea > 0 && calculatedArea < options.tinyAreaAcres) {
        flags.push({
          code: 'TINY_FIELD',
          message: `Calculated field area is below the configured tiny-field threshold of ${options.tinyAreaAcres} acres.`,
          details: {
            calculatedAreaAcres: calculatedArea,
            thresholdAcres: options.tinyAreaAcres,
          },
        });
      }

      if (calculatedArea > options.hugeAreaAcres) {
        flags.push({
          code: 'HUGE_FIELD',
          message: `Calculated field area exceeds the configured huge-field threshold of ${options.hugeAreaAcres} acres.`,
          details: {
            calculatedAreaAcres: calculatedArea,
            thresholdAcres: options.hugeAreaAcres,
          },
        });
      }
    } else if (!Number.isFinite(field.area_acres) || field.area_acres <= 0) {
      flags.push({
        code: 'INVALID_AREA',
        message: 'Stored field area must be a positive finite number.',
      });
    }

    return {
      type: 'Feature',
      id: field.id,
      geometry: {
        type: 'Polygon',
        coordinates: normalizePolygon(field.polygon),
      },
      properties: {
        id: field.id,
        farm_id: field.farm_id,
        name: field.name,
        area_acres: field.area_acres,
        area_hectares: field.area_hectares,
        state: field.state,
        district: field.district,
        calculated_area_acres: calculatedArea,
        flags,
      },
    };
  });

  // Compare valid geometries to identify duplicates and overlaps.
  for (let i = 0; i < fields.length; i++) {
    if (validatePolygon(fields[i].polygon).length > 0) {
      continue;
    }

    for (let j = i + 1; j < fields.length; j++) {
      if (validatePolygon(fields[j].polygon).length > 0) {
        continue;
      }

      const first = fields[i];
      const second = fields[j];

      if (areDuplicatePolygons(first.polygon, second.polygon)) {
        features[i].properties.flags.push({
          code: 'DUPLICATE_FIELD',
          message: `Field geometry is identical to field ${second.id}.`,
          relatedFieldIds: [second.id],
        });

        features[j].properties.flags.push({
          code: 'DUPLICATE_FIELD',
          message: `Field geometry is identical to field ${first.id}.`,
          relatedFieldIds: [first.id],
        });

        continue;
      }

      if (polygonsOverlap(first.polygon, second.polygon)) {
        features[i].properties.flags.push({
          code: 'OVERLAPPING_FIELD',
          message: `Field overlaps with field ${second.id}.`,
          relatedFieldIds: [second.id],
        });

        features[j].properties.flags.push({
          code: 'OVERLAPPING_FIELD',
          message: `Field overlaps with field ${first.id}.`,
          relatedFieldIds: [first.id],
        });
      }
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}
