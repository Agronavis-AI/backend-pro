import { bboxOf, pointInRing, ringOf, type Ring } from '../../src/modules/satellite/polygon';

/**
 * The sample window and the mask are both built from these, so a wrong
 * answer here means a reading taken off the wrong ground.
 */
describe('field geometry', () => {
  const square: Ring = [
    [88.42, 22.61],
    [88.44, 22.61],
    [88.44, 22.63],
    [88.42, 22.63],
    [88.42, 22.61],
  ];

  describe('reading a stored polygon', () => {
    it('takes the outer ring', () => {
      expect(ringOf({ type: 'Polygon', coordinates: [square] })).toHaveLength(5);
    });

    it('ignores holes rather than failing on them', () => {
      const withHole = { type: 'Polygon', coordinates: [square, square] };
      expect(ringOf(withHole)).toHaveLength(5);
    });

    it('refuses anything that is not a usable polygon', () => {
      expect(ringOf(null)).toBeNull();
      expect(ringOf({ type: 'Point', coordinates: [1, 2] })).toBeNull();
      expect(ringOf({ type: 'Polygon', coordinates: [[[1, 2]]] })).toBeNull();
      expect(ringOf({ type: 'Polygon', coordinates: [[[1, 2], [3, 'x'], [4, 5], [1, 2]]] })).toBeNull();
    });
  });

  it('bounds the ring', () => {
    expect(bboxOf(square)).toEqual([88.42, 22.61, 88.44, 22.63]);
  });

  describe('pixel inside the field', () => {
    it('is true in the middle and false outside', () => {
      expect(pointInRing(88.43, 22.62, square)).toBe(true);
      expect(pointInRing(88.41, 22.62, square)).toBe(false);
      expect(pointInRing(88.43, 22.60, square)).toBe(false);
    });

    it('handles a concave shape, where a bounding box would not', () => {
      // An L: the notch is inside the bbox but outside the field.
      const ell: Ring = [
        [0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2], [0, 0],
      ];
      expect(pointInRing(0.5, 0.5, ell)).toBe(true);
      expect(pointInRing(1.5, 1.5, ell)).toBe(false);
    });
  });
});

/**
 * Smallholdings are the common case here, so the rule that decides whether
 * a boundary can be masked by is worth pinning.
 *
 * The pixel grid is aligned to the satellite scene, not to the field, so how
 * many pixel centres land inside a small plot depends on where the grid
 * happens to fall. That is the whole reason a fallback is needed: the same
 * field can yield a workable count or none at all.
 */
describe('when a boundary is too small to mask by', () => {
  const pixelsInside = (widthM: number, heightM: number, offset: number): number => {
    const half = Math.max(60, Math.max(widthM, heightM) / 2);
    const side = Math.max(1, Math.round((half * 2) / 10));
    const ring: Ring = [
      [-widthM / 2, -heightM / 2],
      [widthM / 2, -heightM / 2],
      [widthM / 2, heightM / 2],
      [-widthM / 2, heightM / 2],
      [-widthM / 2, -heightM / 2],
    ];
    let inside = 0;
    for (let i = 0; i < side * side; i += 1) {
      const px = -half + offset + ((i % side) + 0.5) * 10;
      const py = half + offset - (Math.floor(i / side) + 0.5) * 10;
      if (pointInRing(px, py, ring)) inside += 1;
    }
    return inside;
  };

  const across = (w: number, h: number) =>
    [0, 2, 4, 6, 8].map((offset) => pixelsInside(w, h, offset));

  it('a two-acre field has plenty to average however the grid falls', () => {
    expect(Math.min(...across(108, 114))).toBeGreaterThanOrEqual(4);
  });

  it('a tenth-of-an-acre plot can fall to nothing, depending on the grid', () => {
    // 35 x 17 m is under two pixels tall. One alignment catches a row of
    // centres, the next catches none — which is exactly what the sync hit.
    expect(Math.min(...across(35, 17))).toBeLessThan(4);
  });
});
