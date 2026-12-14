import { writeFileSync } from 'node:fs';
import {
  exportFieldsToGeoJSON,
  type FieldExportRow,
} from '../../src/modules/farms/field-export';

const METERS_PER_DEGREE = 111_320;

function square(
  longitude: number,
  latitude: number,
  sideMeters: number,
): [number, number][] {
  const latOffset = sideMeters / 2 / METERS_PER_DEGREE;
  const lonOffset =
    sideMeters /
    2 /
    (METERS_PER_DEGREE * Math.cos((latitude * Math.PI) / 180));

  return [
    [longitude - lonOffset, latitude - latOffset],
    [longitude + lonOffset, latitude - latOffset],
    [longitude + lonOffset, latitude + latOffset],
    [longitude - lonOffset, latitude + latOffset],
    [longitude - lonOffset, latitude - latOffset],
  ];
}

const base = square(88.48, 22.72, 40);

const fixtures: FieldExportRow[] = [
  {
    id: 'fixture-tiny',
    farm_id: 'demo-validation',
    name: 'Tiny Field Fixture',
    area_acres: 0.006,
    area_hectares: 0.002428,
    state: 'West Bengal',
    district: 'North 24 Parganas',
    polygon: square(88.50, 22.72, 5),
  },
  {
    id: 'fixture-huge',
    farm_id: 'demo-validation',
    name: 'Huge Field Fixture',
    area_acres: 2.47,
    area_hectares: 1.0,
    state: 'West Bengal',
    district: 'Nadia',
    polygon: square(88.52, 22.72, 100),
  },
  {
    id: 'fixture-mismatch',
    farm_id: 'demo-validation',
    name: 'Area Mismatch Fixture',
    area_acres: 0.8,
    area_hectares: 0.323749,
    state: 'West Bengal',
    district: 'Nadia',
    polygon: square(88.53, 22.72, 40),
  },
  {
    id: 'fixture-duplicate-a',
    farm_id: 'demo-validation',
    name: 'Duplicate Fixture A',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'North 24 Parganas',
    polygon: base,
  },
  {
    id: 'fixture-duplicate-b',
    farm_id: 'demo-validation',
    name: 'Duplicate Fixture B',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'North 24 Parganas',
    polygon: base,
  },
  {
    id: 'fixture-overlap-a',
    farm_id: 'demo-validation',
    name: 'Overlap Fixture A',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'Nadia',
    polygon: square(88.55, 23.40, 40),
  },
  {
    id: 'fixture-overlap-b',
    farm_id: 'demo-validation',
    name: 'Overlap Fixture B',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'Nadia',
    polygon: square(88.5502, 23.40, 40),
  },
  {
  id: 'fixture-crossed-edges',
  farm_id: 'demo-validation',
  name: 'Self-Intersecting Polygon Fixture',
  area_acres: 0.4,
  area_hectares: 0.161874,
  state: 'West Bengal',
  district: 'Nadia',
  polygon: [
    [88.56, 23.40],
    [88.561, 23.401],
    [88.56, 23.401],
    [88.561, 23.40],
    [88.56, 23.40],
  ],
},
];

const result = exportFieldsToGeoJSON(fixtures, {
  tinyAreaAcres: 0.1,
  hugeAreaAcres: 1,
  areaMismatchTolerancePercent: 10,
});

const explanations: Record<string, string> = {
  TINY_FIELD: 'Calculated polygon area is below 0.1 acre.',
  HUGE_FIELD: 'Calculated polygon area exceeds 1 acre.',
  AREA_MISMATCH: 'Stored area differs from calculated polygon area by more than 10%.',
  INVALID_AREA: 'Stored or calculated area is not a positive finite number.',
  INVALID_GEOMETRY: 'Polygon geometry failed validation.',
  DUPLICATE_FIELD: 'Two fields have identical polygon geometry.',
  OVERLAPPING_FIELD: 'Two valid field polygons overlap.',
};

const report = {
  generatedFor: 'W1 synthetic validation only',
  warning: 'All records are synthetic fixtures. Not real farms or production data.',
  thresholds: {
    tinyAreaAcres: 0.1,
    hugeAreaAcres: 1,
    areaMismatchTolerancePercent: 10,
  },
  flagExplanations: explanations,
  summary: {
    totalFixtures: result.features.length,
    flaggedFixtures: result.features.filter(
      (feature) => feature.properties.flags.length > 0,
    ).length,
    flagCounts: Object.fromEntries(
      Object.keys(explanations).map((code) => [
        code,
        result.features.reduce(
          (count, feature) =>
            count + feature.properties.flags.filter(
              (flag) => flag.code === code,
            ).length,
          0,
        ),
      ]),
    ),
  },
  fields: result.features.map((feature) => ({
    id: feature.id,
    name: feature.properties.name,
    storedAreaAcres: feature.properties.area_acres,
    calculatedAreaAcres: feature.properties.calculated_area_acres,
    flags: feature.properties.flags,
  })),
};

writeFileSync(
  'samples/w1/validation-report.json',
  JSON.stringify(report, null, 2),
);

console.log(JSON.stringify(report.summary, null, 2));
