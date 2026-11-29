/**
 * An array schema that rejects an oversized input *before* looking at its
 * elements.
 *
 * `z.array(x).max(n)` does not do that. Zod records the length failure and
 * calls `status.dirty()`, then parses every element anyway — see
 * `ZodArray._parse`, where the `maxLength` check adds its issue and falls
 * through to the `.map()` below it. So a request carrying 200,000 entries to a
 * field capped at 20 still runs 200,000 element validations before the 400
 * comes back, and each one allocates. That is the shape behind the zod
 * advisory for oversized constrained collections (GHSA-mrhx-c7xc-m3w5), which
 * has no fix in zod 3.
 *
 * Here the length is checked against `unknown`, which costs nothing per
 * element, and `.pipe` only runs the real element schema once that passes. An
 * oversized body is refused having validated nothing.
 *
 * Every limit should be well clear of real use — this is a ceiling on abuse,
 * not a product rule. A farmer who legitimately hits one of these is a bug
 * report, not an attacker.
 */

import { z } from 'zod';

export function boundedArray<T extends z.ZodTypeAny>(
  element: T,
  max: number,
  min = 0,
): z.ZodPipeline<z.ZodEffects<z.ZodUnknown, unknown, unknown>, z.ZodArray<T>> {
  const guard = z.unknown().superRefine((value, ctx) => {
    if (!Array.isArray(value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Expected an array' });
      return;
    }
    if (value.length > max) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_big,
        type: 'array',
        maximum: max,
        inclusive: true,
        message: `Expected at most ${max} items, received ${value.length}`,
      });
    }
    if (value.length < min) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_small,
        type: 'array',
        minimum: min,
        inclusive: true,
        message: `Expected at least ${min} items, received ${value.length}`,
      });
    }
  });

  return guard.pipe(z.array(element));
}
