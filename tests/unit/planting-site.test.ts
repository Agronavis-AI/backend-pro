import { classifyPixels, fieldCover } from '../../src/modules/recommend/landCover';
import { decideSite } from '../../src/modules/recommend/plantingSite';
import type { Ring } from '../../src/modules/satellite/polygon';

const square: Ring = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
  [0, 0],
];
const classify = (pixels: number[], rings = [square]) =>
  classifyPixels(pixels, 4, rings, 0, 4, 1, -1);
it('requires crop evidence and an availability answer, with active records taking priority', () => {
  const cover = classify(Array(16).fill(40));
  expect(decideSite(false, cover, null).status).toBe('confirm');
  expect(decideSite(false, cover, true).status).toBe('available');
  expect(decideSite(true, cover, true).status).toBe('occupied');
  expect(decideSite(false, cover, false).status).toBe('unavailable_today');
  expect(decideSite(false, 'unavailable', true).status).toBe('unknown');
});
it('holds back built surfaces, water, mixed pixels, narrow strips and undersized fields', () => {
  for (const value of [50, 80])
    expect(decideSite(false, classify(Array(16).fill(value)), true).status).toBe('nonfarm');
  expect(classify([50, ...Array(15).fill(40)])).toBe('mixed');
  expect(classify(Array(16).fill(0))).toBe('mixed');
  expect(
    classifyPixels(
      Array(12).fill(40),
      1,
      [
        [
          [0, 0],
          [1, 0],
          [1, 12],
          [0, 12],
        ],
      ],
      0,
      12,
      1,
      -1,
    ),
  ).toBe('mixed');
  expect(classify(Array(4).fill(40))).toBe('mixed');
});
it('masks holes and rejects invalid geometry before a network request', async () => {
  expect(
    classify(
      [50, ...Array(15).fill(40)],
      [
        square,
        [
          [0, 3],
          [1, 3],
          [1, 4],
          [0, 4],
        ],
      ],
    ),
  ).toBe('cropland');
  expect(await fieldCover({ type: 'Point', coordinates: [85, 25] })).toBe('mixed');
  expect(
    await fieldCover([
      [2000, 25],
      [85, 25],
      [85, 26],
    ]),
  ).toBe('mixed');
});
