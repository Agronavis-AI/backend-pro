export {};

jest.mock('../../src/config/env', () => ({ env: { LOG_LEVEL: 'error', isTest: true } }));

const chain = {
  select: jest.fn().mockReturnThis(),
  order: jest.fn(),
};
jest.mock('../../src/config/supabase', () => ({ db: { from: jest.fn(() => chain) } }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildFieldExportCollection, exportFieldsGeoJson } = require('../../src/modules/satellite/fieldExport');

describe('W1 field GeoJSON export', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    chain.select.mockReturnThis();
  });

  it('normalizes GeoJSON Polygons, computes quality flags, and strips all PII', () => {
    const collection = buildFieldExportCollection(
      [
        {
          id: 'field-1',
          area_acres: 2.5,
          area_hectares: null,
          state: 'West Bengal',
          district: 'Bardhaman',
          irrigated: true,
          center_latitude: 23.23,
          center_longitude: 87.86,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [87.859, 23.229],
                [87.861, 23.229],
                [87.861, 23.231],
                [87.859, 23.231],
                [87.859, 23.229],
              ],
            ],
          },
          // Simulate extra accidental columns that must never leak into the export
          name: 'Ramesh Farm',
          farmer_id: 'farmer-secret-id',
          phone: '+919999999999',
        },
      ],
      '2026-12-13T00:00:00.000Z',
    );

    expect(collection.type).toBe('FeatureCollection');
    expect(collection.attribution).toBe('Contains modified Copernicus Sentinel data');
    expect(collection.features).toHaveLength(1);

    const feat = collection.features[0];
    expect(feat.id).toBe('field-1');
    expect(feat.geometry.type).toBe('Polygon');
    expect(feat.properties).toEqual({
      field_id: 'field-1',
      area_acres: 2.5,
      area_hectares: 1.0117,
      state: 'West Bengal',
      district: 'Bardhaman',
      irrigated: true,
      center_latitude: 23.23,
      center_longitude: 87.86,
      quality_flags: {
        has_valid_polygon: true,
        is_closed_ring: true,
        vertex_count: 4,
        missing_location: false,
        missing_center: false,
        invalid_area: false,
      },
    });
    expect(JSON.stringify(feat)).not.toContain('Ramesh');
    expect(JSON.stringify(feat)).not.toContain('farmer-secret-id');
    expect(JSON.stringify(feat)).not.toContain('9999999999');
  });

  it('flags missing location, unclosed rings, and invalid polygons cleanly', () => {
    const collection = buildFieldExportCollection([
      {
        id: 'field-bad',
        area_acres: 0,
        area_hectares: null,
        state: null,
        district: '  ',
        irrigated: null,
        center_latitude: null,
        center_longitude: null,
        polygon: { type: 'Point', coordinates: [88.0, 22.0] },
      },
      {
        id: 'field-bare-ring',
        area_acres: 1.0,
        area_hectares: 0.4047,
        state: 'Punjab',
        district: 'Ludhiana',
        irrigated: true,
        center_latitude: 30.9,
        center_longitude: 75.85,
        polygon: [
          [75.849, 30.899],
          [75.851, 30.899],
          [75.851, 30.901],
          [75.849, 30.901],
        ],
      },
    ]);

    expect(collection.features[0].geometry).toBeNull();
    expect(collection.features[0].properties.quality_flags).toEqual({
      has_valid_polygon: false,
      is_closed_ring: false,
      vertex_count: 0,
      missing_location: true,
      missing_center: true,
      invalid_area: true,
    });

    // Bare ring normalized to closed GeoJSON Polygon
    expect(collection.features[1].geometry.type).toBe('Polygon');
    expect(collection.features[1].geometry.coordinates[0]).toHaveLength(5);
    expect(collection.features[1].properties.quality_flags.has_valid_polygon).toBe(true);
    expect(collection.features[1].properties.quality_flags.is_closed_ring).toBe(false);
    expect(collection.features[1].properties.quality_flags.vertex_count).toBe(4);
  });

  it('queries farm_fields without selecting PII columns', async () => {
    chain.order.mockResolvedValue({ data: [], error: null });
    const res = await exportFieldsGeoJson();
    expect(res.features).toEqual([]);
    expect(chain.select).toHaveBeenCalledWith(
      'id, area_acres, area_hectares, state, district, irrigated, center_latitude, center_longitude, polygon',
    );
  });
});
