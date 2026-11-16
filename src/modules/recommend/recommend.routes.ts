import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware';
import { requireTwoFactor } from '../../middleware/two-factor.middleware';
import { readLimiter } from '../../middleware/rate-limit.middleware';
import { validate } from '../../middleware/validate.middleware';
import { handler } from '../../shared/http';
import { recommendController } from './recommend.controller';

const fieldParamSchema = z.object({ fieldId: z.string().uuid() });
const stateQuerySchema = z.object({ state: z.string().trim().min(2).max(100) });

export const recommendRoutes = Router();

recommendRoutes.use(requireAuth);
recommendRoutes.use(requireTwoFactor);

// The browse map: what suits a state, with no field behind it.
recommendRoutes.get(
  '/state',
  readLimiter,
  validate(stateQuerySchema, 'query'),
  handler(recommendController.forState),
);

recommendRoutes.get(
  '/field/:fieldId',
  readLimiter,
  validate(fieldParamSchema, 'params'),
  handler(recommendController.forField),
);
