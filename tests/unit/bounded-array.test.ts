import { z } from 'zod';
import { boundedArray } from '../../src/shared/boundedArray';

describe('boundedArray', () => {
  it('accepts an array within the bounds', () => {
    const schema = boundedArray(z.string(), 5);
    expect(schema.parse(['a', 'b'])).toEqual(['a', 'b']);
  });

  it('still validates elements', () => {
    const schema = boundedArray(z.string(), 5);
    expect(schema.safeParse(['a', 7]).success).toBe(false);
  });

  it('rejects a non-array', () => {
    expect(boundedArray(z.string(), 5).safeParse('abc').success).toBe(false);
  });

  it('enforces the maximum', () => {
    const schema = boundedArray(z.string(), 3);
    expect(schema.safeParse(['a', 'b', 'c']).success).toBe(true);
    expect(schema.safeParse(['a', 'b', 'c', 'd']).success).toBe(false);
  });

  it('enforces an optional minimum', () => {
    const schema = boundedArray(z.string(), 10, 2);
    expect(schema.safeParse(['a']).success).toBe(false);
    expect(schema.safeParse(['a', 'b']).success).toBe(true);
  });

  /**
   * The reason this helper exists. `z.array(x).max(n)` records the length
   * failure and parses every element regardless, so an oversized body still
   * pays for full validation before being refused.
   */
  it('does not touch the elements when the array is too long', () => {
    let seen = 0;
    const counted = z.string().superRefine(() => {
      seen += 1;
    });

    const oversized = Array.from({ length: 5_000 }, () => 'x');

    const plain = z.array(counted).max(10);
    expect(plain.safeParse(oversized).success).toBe(false);
    const withPlainMax = seen;

    seen = 0;
    const bounded = boundedArray(counted, 10);
    expect(bounded.safeParse(oversized).success).toBe(false);

    expect(withPlainMax).toBe(5_000); // zod validated all of them
    expect(seen).toBe(0); // the helper validated none
  });
});
