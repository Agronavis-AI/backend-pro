import { polygonSchema } from '../../src/modules/farms/farms.schema';

const ringOf = (n: number) =>
  Array.from({ length: n }, (_, i) => [77 + i * 1e-5, 28 + i * 1e-5] as [number, number]);

describe('polygonSchema bounds', () => {
  it('accepts a boundary of the size a phone actually traces', () => {
    expect(polygonSchema.safeParse(ringOf(4)).success).toBe(true);
    expect(polygonSchema.safeParse(ringOf(120)).success).toBe(true);
    expect(
      polygonSchema.safeParse({ type: 'Polygon', coordinates: [ringOf(80)] }).success,
    ).toBe(true);
  });

  it('still needs three points to be a shape', () => {
    expect(polygonSchema.safeParse(ringOf(2)).success).toBe(false);
  });

  it('refuses a ring with more vertices than any field has', () => {
    expect(polygonSchema.safeParse(ringOf(1_000)).success).toBe(true);
    expect(polygonSchema.safeParse(ringOf(1_001)).success).toBe(false);
  });

  it('refuses a polygon with more rings than any field has', () => {
    const rings = (n: number) => Array.from({ length: n }, () => ringOf(4));
    expect(
      polygonSchema.safeParse({ type: 'Polygon', coordinates: rings(20) }).success,
    ).toBe(true);
    expect(
      polygonSchema.safeParse({ type: 'Polygon', coordinates: rings(21) }).success,
    ).toBe(false);
  });

  it('still rejects coordinates off the globe', () => {
    expect(polygonSchema.safeParse([[200, 28], [77, 28], [77, 29]]).success).toBe(false);
    expect(polygonSchema.safeParse([[77, 95], [77, 28], [78, 29]]).success).toBe(false);
  });
});
