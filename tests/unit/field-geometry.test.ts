
import {
  areDuplicatePolygons,
  calculatePolygonAreaAcres,
  polygonsOverlap,
  validateAreaMismatch,
  validatePolygon,
  type PolygonInput,
  validateRing,
  type LinearRing,
} from '../../src/modules/farms/field-geometry';

describe('Field geometry validation', () => {
  const validSquare: LinearRing = [
    [88.0, 22.0],
    [88.001, 22.0],
    [88.001, 22.001],
    [88.0, 22.001],
    [88.0, 22.0],
  ];

  it('accepts a valid closed polygon ring', () => {
    expect(validateRing(validSquare)).toEqual([]);
  });

  it('rejects a ring with fewer than four positions', () => {
    const invalid: LinearRing = [
      [88, 22],
      [88.001, 22],
      [88, 22],
    ];

    expect(validateRing(invalid)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INVALID_RING' }),
      ]),
    );
  });

  it('rejects a ring that is not closed', () => {
    const unclosed: LinearRing = [
      [88, 22],
      [88.001, 22],
      [88.001, 22.001],
      [88, 22.001],
    ];

    expect(validateRing(unclosed)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'RING_NOT_CLOSED' }),
      ]),
    );
  });

  it('rejects invalid longitude and latitude', () => {
    const invalid: LinearRing = [
      [200, 22],
      [88, 22],
      [88, 23],
      [200, 22],
    ];

    expect(validateRing(invalid)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INVALID_COORDINATE' }),
      ]),
    );
  });

  it('detects self-intersecting polygon edges', () => {
    const crossed: LinearRing = [
      [88, 22],
      [88.002, 22.002],
      [88, 22.002],
      [88.002, 22],
      [88, 22],
    ];

    expect(validateRing(crossed)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'SELF_INTERSECTION' }),
      ]),
    );
  });

  it('validates a GeoJSON Polygon', () => {
    expect(
      validatePolygon({
        type: 'Polygon',
        coordinates: [validSquare],
      }),
    ).toEqual([]);
  });

  it('calculates a positive area for a valid polygon', () => {
    const area = calculatePolygonAreaAcres(validSquare);

    expect(area).toBeGreaterThan(0);
    expect(Number.isFinite(area)).toBe(true);
  });

  it('subtracts interior holes from polygon area', () => {
    const hole: LinearRing = [
      [88.0002, 22.0002],
      [88.0008, 22.0002],
      [88.0008, 22.0008],
      [88.0002, 22.0008],
      [88.0002, 22.0002],
    ];

    const outerArea = calculatePolygonAreaAcres(validSquare);

    const areaWithHole = calculatePolygonAreaAcres({
      type: 'Polygon',
      coordinates: [validSquare, hole],
    });

    expect(areaWithHole).toBeGreaterThan(0);
    expect(areaWithHole).toBeLessThan(outerArea);
  });

  it('returns zero for invalid polygon area', () => {
    const invalid: LinearRing = [
      [88, 22],
      [88.001, 22],
      [88, 22],
    ];

    expect(calculatePolygonAreaAcres(invalid)).toBe(0);
  });
});

describe('Field area mismatch validation', () => {
  it('accepts areas within the tolerance', () => {
    expect(validateAreaMismatch(10, 10.5)).toEqual([]);
  });

  it('flags areas exceeding the tolerance', () => {
    expect(validateAreaMismatch(10, 15)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INVALID_AREA' }),
      ]),
    );
  });

  it('rejects zero or negative stored area', () => {
    expect(validateAreaMismatch(0, 10)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INVALID_AREA' }),
      ]),
    );
  });
});

describe('Duplicate field detection', () => {
  const square: LinearRing = [
    [88, 22],
    [88.001, 22],
    [88.001, 22.001],
    [88, 22.001],
    [88, 22],
  ];

  it('detects identical polygons', () => {
    expect(areDuplicatePolygons(square, square)).toBe(true);
  });

  it('detects polygons with a different starting vertex', () => {
    const rotated: LinearRing = [
      [88.001, 22],
      [88.001, 22.001],
      [88, 22.001],
      [88, 22],
      [88.001, 22],
    ];

    expect(areDuplicatePolygons(square, rotated)).toBe(true);
  });

  it('detects reversed polygon direction', () => {
    const reversed: LinearRing = [
      [88, 22],
      [88, 22.001],
      [88.001, 22.001],
      [88.001, 22],
      [88, 22],
    ];

    expect(areDuplicatePolygons(square, reversed)).toBe(true);
  });

  it('does not classify different polygons as duplicates', () => {
    const different: LinearRing = [
      [88.002, 22],
      [88.003, 22],
      [88.003, 22.001],
      [88.002, 22.001],
      [88.002, 22],
    ];

    expect(areDuplicatePolygons(square, different)).toBe(false);
  });
});

describe('Field polygon overlap detection', () => {
  const first: LinearRing = [
    [88, 22],
    [88.002, 22],
    [88.002, 22.002],
    [88, 22.002],
    [88, 22],
  ];

  it('detects partially overlapping fields', () => {
    const second: LinearRing = [
      [88.001, 22],
      [88.003, 22],
      [88.003, 22.002],
      [88.001, 22.002],
      [88.001, 22],
    ];

    expect(polygonsOverlap(first, second)).toBe(true);
  });

  it('detects a field completely inside another field', () => {
    const inner: LinearRing = [
      [88.0005, 22.0005],
      [88.001, 22.0005],
      [88.001, 22.001],
      [88.0005, 22.001],
      [88.0005, 22.0005],
    ];

    expect(polygonsOverlap(first, inner)).toBe(true);
  });

  it('does not detect overlap when fields only touch at boundary', () => {
    const adjacent: LinearRing = [
      [88.002, 22],
      [88.004, 22],
      [88.004, 22.002],
      [88.002, 22.002],
      [88.002, 22],
    ];

    expect(polygonsOverlap(first, adjacent)).toBe(false);
  });

  it('does not detect overlap between separate fields', () => {
    const separate: LinearRing = [
      [88.01, 22],
      [88.012, 22],
      [88.012, 22.002],
      [88.01, 22.002],
      [88.01, 22],
    ];

    expect(polygonsOverlap(first, separate)).toBe(false);
  });

  it('detects identical fields as overlapping', () => {
    expect(polygonsOverlap(first, first)).toBe(true);
  });
});
describe('Geometry edge cases', () => {
  const outer: LinearRing = [
    [88, 22],
    [88.004, 22],
    [88.004, 22.004],
    [88, 22.004],
    [88, 22],
  ];

  const hole: LinearRing = [
    [88.001, 22.001],
    [88.003, 22.001],
    [88.003, 22.003],
    [88.001, 22.003],
    [88.001, 22.001],
  ];

  it('rejects a polygon with zero area (collinear vertices)', () => {
    const collinear: LinearRing = [
      [88, 22],
      [88.001, 22],
      [88.002, 22],
      [88, 22],
    ];

    expect(validateRing(collinear).length).toBeGreaterThan(0);
  });

  it('rejects a hole located outside the exterior ring', () => {
    const outsideHole: LinearRing = [
      [88.01, 22.01],
      [88.02, 22.01],
      [88.02, 22.02],
      [88.01, 22.02],
      [88.01, 22.01],
    ];

    expect(
      validatePolygon({
        type: 'Polygon',
        coordinates: [outer, outsideHole],
      }).length,
    ).toBeGreaterThan(0);
  });

  it('does not detect overlap when a field is entirely inside another field hole', () => {
    const fieldInsideHole: LinearRing = [
      [88.0015, 22.0015],
      [88.0025, 22.0015],
      [88.0025, 22.0025],
      [88.0015, 22.0025],
      [88.0015, 22.0015],
    ];

    const polygonWithHole: PolygonInput = {
      type: 'Polygon',
      coordinates: [outer, hole],
    };

    expect(polygonsOverlap(polygonWithHole, fieldInsideHole)).toBe(false);
  });
});
it('rejects a hole whose edges cross outside a concave exterior ring', () => {
  const concaveOuter: LinearRing = [
    [88, 22],
    [88.004, 22],
    [88.004, 22.004],
    [88.003, 22.004],
    [88.003, 22.001],
    [88.001, 22.001],
    [88.001, 22.004],
    [88, 22.004],
    [88, 22],
  ];

  const crossingHole: LinearRing = [
    [88.0005, 22.002],
    [88.0035, 22.002],
    [88.0035, 22.003],
    [88.0005, 22.003],
    [88.0005, 22.002],
  ];

  expect(
    validatePolygon({
      type: 'Polygon',
      coordinates: [concaveOuter, crossingHole],
    }).length,
  ).toBeGreaterThan(0);
});