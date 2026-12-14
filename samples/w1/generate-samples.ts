import { writeFileSync } from 'node:fs';
import {
  exportFieldsToGeoJSON,
  type FieldExportRow,
} from '../../src/modules/farms/field-export';

const METERS_PER_DEGREE_LAT = 111_320;
const SQUARE_SIDE_METERS = 40;

function createSquare(
  longitude: number,
  latitude: number,
): [number, number][] {
  const latOffset = SQUARE_SIDE_METERS / 2 / METERS_PER_DEGREE_LAT;
  const lonOffset =
    SQUARE_SIDE_METERS /
    2 /
    (METERS_PER_DEGREE_LAT * Math.cos((latitude * Math.PI) / 180));

  return [
    [longitude - lonOffset, latitude - latOffset],
    [longitude + lonOffset, latitude - latOffset],
    [longitude + lonOffset, latitude + latOffset],
    [longitude - lonOffset, latitude + latOffset],
    [longitude - lonOffset, latitude - latOffset],
  ];
}

const fields: FieldExportRow[] = [
  {
    id: 'w1-n24p-001',
    farm_id: 'demo-farm-n24p',
    name: 'Synthetic Rice Field 1',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'North 24 Parganas',
    polygon: createSquare(88.48, 22.72),
  },
  {
    id: 'w1-n24p-002',
    farm_id: 'demo-farm-n24p',
    name: 'Synthetic Rice Field 2',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'North 24 Parganas',
    polygon: createSquare(88.483, 22.72),
  },
  {
    id: 'w1-nadia-001',
    farm_id: 'demo-farm-nadia',
    name: 'Synthetic Rice Field 3',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'Nadia',
    polygon: createSquare(88.50, 23.40),
  },
  {
    id: 'w1-nadia-002',
    farm_id: 'demo-farm-nadia',
    name: 'Synthetic Rice Field 4',
    area_acres: 0.4,
    area_hectares: 0.161874,
    state: 'West Bengal',
    district: 'Nadia',
    polygon: createSquare(88.503, 23.40),
  },
];

const result = exportFieldsToGeoJSON(fields, {
  tinyAreaAcres: 0.1,
  hugeAreaAcres: 1,
  areaMismatchTolerancePercent: 10,
});

const cleanFeatures = result.features.filter(
  (feature) => feature.properties.flags.length === 0,
);

const cleanCollection = {
  type: 'FeatureCollection' as const,
  features: cleanFeatures,
};

writeFileSync(
  'samples/w1/boro-rice-fields.geojson',
  JSON.stringify(cleanCollection, null, 2),
);

console.log(`Generated ${cleanFeatures.length} clean sample fields.`);
console.log(`Flagged sample fields: ${result.features.length - cleanFeatures.length}`);
