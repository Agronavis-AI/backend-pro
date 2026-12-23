import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, farmerId } from '../../middleware/auth.middleware';
import { requireTwoFactor } from '../../middleware/two-factor.middleware';
import { readLimiter, writeLimiter } from '../../middleware/rate-limit.middleware';
import { validate } from '../../middleware/validate.middleware';
import { fieldCalendar, saveAvailability, saveIrrigation } from './calendar.service';
import { ok, handler } from '../../shared/http';
import { calendarInventory } from './calendarInventory';
import { stateMargins } from './stateMargins';
import { recommendController } from './recommend.controller';

const fieldParamSchema = z.object({ fieldId: z.string().uuid() });
const stateQuerySchema = z.object({ state: z.string().trim().min(2).max(100) });

export const recommendRoutes = Router();

recommendRoutes.use(requireAuth);
recommendRoutes.use(requireTwoFactor);

const stateCodeQuery = z.object({ stateCode: z.coerce.number().int().positive().max(99) });
recommendRoutes.get('/inventory', readLimiter, validate(stateCodeQuery, 'query'), handler(async (req, res) => {
  ok(res, await calendarInventory(Number(req.query.stateCode)));
}));
recommendRoutes.get('/state/margins', readLimiter, validate(stateCodeQuery, 'query'), handler(async (req, res) => {
  ok(res, await stateMargins(Number(req.query.stateCode)));
}));

recommendRoutes.get(
  '/coverage',
  readLimiter,
  validate(stateCodeQuery, 'query'),
  handler(recommendController.coverage),
);

// Compatibility for installed clients that expect the state response shape.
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

const calendarQuery = z.object({
  crop: z.string().trim().min(1).max(120).optional(),
  variety: z.string().trim().min(1).max(200).optional(),
}).refine(q => !q.variety || !!q.crop, 'A variety requires its crop');

recommendRoutes.get('/field/:fieldId/calendar', readLimiter, validate(fieldParamSchema, 'params'),
  validate(calendarQuery, 'query'), handler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    ok(res, await fieldCalendar(farmerId(req), req.params.fieldId!, req.query));
  }));
recommendRoutes.patch('/field/:fieldId/irrigation', writeLimiter, validate(fieldParamSchema, 'params'),
  validate(z.object({ irrigated: z.boolean() })), handler(async (req, res) => {
    ok(res, await saveIrrigation(farmerId(req), req.params.fieldId!, req.body.irrigated));
  }));

recommendRoutes.patch('/field/:fieldId/availability', writeLimiter, validate(fieldParamSchema, 'params'),
  validate(z.object({available:z.boolean(), revision:z.string().datetime({offset:true})})), handler(async (req,res) => {
    ok(res,await saveAvailability(farmerId(req),req.params.fieldId!,req.body.available,req.body.revision));
  }));
