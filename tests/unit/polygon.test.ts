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
