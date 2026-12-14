
import {
  exportFieldsToGeoJSON,
  type FieldExportRow,
} from '../../src/modules/farms/field-export';

describe('Field GeoJSON exporter', () => {
  const square = [
    [88, 22],
    [88.001, 22],
    [88.001, 22.001],
    [88, 22.001],
    [88, 22],
  ] as [number, number][];

  const baseField: FieldExportRow = {
    id: 'field-001',
    farm_id: 'farm-001',
    name: 'Rice Field',
    area_acres: 3,
    area_hectares: 1.214,
    state: 'West Bengal',
    district: 'North 24 Parganas',
    polygon: square,
  };

  const options = {
    tinyAreaAcres: 0.1,
    hugeAreaAcres: 100,
    areaMismatchTolerancePercent: 10,
  };

  it('exports fields as a valid GeoJSON FeatureCollection', () => {
    const result = exportFieldsToGeoJSON([baseField], options);

    expect(result.type).toBe('FeatureCollection');
    expect(result.features).toHaveLength(1);
    expect(result.features[0].type).toBe('Feature');
    expect(result.features[0].id).toBe(baseField.id);
  });

  it('preserves original field properties and geometry', () => {
    const result = exportFieldsToGeoJSON([baseField], options);
    const feature = result.features[0];

    expect(feature.properties.id).toBe(baseField.id);
    expect(feature.properties.farm_id).toBe(baseField.farm_id);
    expect(feature.properties.name).toBe(baseField.name);
    expect(feature.properties.district).toBe(baseField.district);
    expect(feature.geometry.coordinates).toEqual([square]);
  });

  it('includes calculated area for valid geometry', () => {
    const result = exportFieldsToGeoJSON([baseField], options);

    expect(
      result.features[0].properties.calculated_area_acres,
    ).toBeGreaterThan(0);
  });

  it('flags stored and calculated area mismatch', () => {
    const field = {
      ...baseField,
      area_acres: 100,
    };

    const result = exportFieldsToGeoJSON([field], options);

    expect(result.features[0].properties.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'AREA_MISMATCH' }),
      ]),
    );
  });

  it('flags invalid polygon geometry', () => {
    const invalidField: FieldExportRow = {
      ...baseField,
      polygon: [
        [88, 22],
        [88.001, 22],
        [88, 22.001],
      ] as [number, number][],
    };

    const result = exportFieldsToGeoJSON([invalidField], options);

    expect(result.features[0].properties.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INVALID_GEOMETRY' }),
      ]),
    );

    expect(result.features[0].properties.calculated_area_acres).toBeNull();
  });

  it('flags tiny fields using configured thresholds', () => {
    const result = exportFieldsToGeoJSON(
      [baseField],
      {
        ...options,
        tinyAreaAcres: 100,
      },
    );

    expect(result.features[0].properties.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'TINY_FIELD' }),
      ]),
    );
  });

  it('flags huge fields using configured thresholds', () => {
    const result = exportFieldsToGeoJSON(
      [baseField],
      {
        ...options,
        hugeAreaAcres: 0.001,
      },
    );

    expect(result.features[0].properties.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'HUGE_FIELD' }),
      ]),
    );
  });

  it('detects duplicate field geometries', () => {
    const secondField = {
      ...baseField,
      id: 'field-002',
      name: 'Duplicate Rice Field',
    };

    const result = exportFieldsToGeoJSON(
      [baseField, secondField],
      options,
    );

    for (const feature of result.features) {
      expect(feature.properties.flags).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'DUPLICATE_FIELD' }),
        ]),
      );
    }
  });

  it('detects overlapping field geometries', () => {
    const secondField: FieldExportRow = {
      ...baseField,
      id: 'field-002',
      polygon: [
        [88.0005, 22],
        [88.0015, 22],
        [88.0015, 22.001],
        [88.0005, 22.001],
        [88.0005, 22],
      ],
    };

    const result = exportFieldsToGeoJSON(
      [baseField, secondField],
      options,
    );

    expect(result.features[0].properties.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'OVERLAPPING_FIELD' }),
      ]),
    );
  });

  it('does not flag separate field geometries as overlapping', () => {
    const secondField: FieldExportRow = {
      ...baseField,
      id: 'field-002',
      polygon: [
        [88.01, 22],
        [88.011, 22],
        [88.011, 22.001],
        [88.01, 22.001],
        [88.01, 22],
      ],
    };

    const result = exportFieldsToGeoJSON(
      [baseField, secondField],
      options,
    );

    expect(result.features.every(
      (feature) => feature.properties.flags.length === 0,
    )).toBe(true);
  });

  it('rejects invalid threshold configuration', () => {
    expect(() =>
      exportFieldsToGeoJSON([baseField], {
        tinyAreaAcres: 100,
        hugeAreaAcres: 10,
      }),
    ).toThrow('Invalid area thresholds');
  });

  it('exports an empty FeatureCollection for empty input', () => {
    expect(exportFieldsToGeoJSON([], options)).toEqual({
      type: 'FeatureCollection',
      features: [],
    });
  });
});
