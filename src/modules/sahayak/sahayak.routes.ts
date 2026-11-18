import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware';
import { requireTwoFactor } from '../../middleware/two-factor.middleware';
import { writeLimiter } from '../../middleware/rate-limit.middleware';
import { validate } from '../../middleware/validate.middleware';
import { sahayakController } from './sahayak.controller';
import { askSchema } from './sahayak.schema';

export const sahayakRoutes = Router();

sahayakRoutes.use(requireAuth);
sahayakRoutes.use(requireTwoFactor);

// The write limiter, not the read one: every call costs tokens upstream.
sahayakRoutes.post('/ask', writeLimiter, validate(askSchema, 'body'), sahayakController.ask);
