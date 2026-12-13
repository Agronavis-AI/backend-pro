import type { Request, Response } from 'express';
import { farmerId } from '../../middleware/auth.middleware';
import { ok } from '../../shared/http';
import { recommendService } from './recommend.service';

export const recommendController = {
  async coverage(req: Request, res: Response) {
    ok(res, await recommendService.coverage(Number(req.query.stateCode)));
  },

  async forField(req: Request, res: Response) {
    const { fieldId } = req.params as { fieldId: string };
    ok(res, await recommendService.forField(farmerId(req), fieldId));
  },

  async forState(req: Request, res: Response) {
    const { state } = req.query as unknown as { state: string };
    ok(res, await recommendService.forState(state));
  },
};
