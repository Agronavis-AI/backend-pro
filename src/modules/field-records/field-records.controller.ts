import type { Request, Response } from 'express';
import { partnerStaff } from '../../middleware/partner-staff.middleware';
import { badRequest } from '../../shared/errors';
import { created, ok } from '../../shared/http';
import {
  fieldRecordsService,
  type FieldRecordPayload,
  type ListAssignmentsOptions,
  type ListFieldRecordsOptions,
} from './field-records.service';

export const fieldRecordsController = {
  async me(req: Request, res: Response) {
    ok(res, partnerStaff(req));
  },

  async assignments(req: Request, res: Response) {
    const query = req.query as unknown as ListAssignmentsOptions;
    const { items, total } = await fieldRecordsService.assignments(partnerStaff(req), query);
    ok(res, items, { count: total, page: query.page, pageSize: query.pageSize });
  },

  async list(req: Request, res: Response) {
    const query = req.query as unknown as ListFieldRecordsOptions;
    const { items, total } = await fieldRecordsService.list(partnerStaff(req), query);
    ok(res, items, { count: total, page: query.page, pageSize: query.pageSize });
  },

  async create(req: Request, res: Response) {
    created(res, await fieldRecordsService.create(partnerStaff(req), req.body as FieldRecordPayload));
  },

  async get(req: Request, res: Response) {
    ok(res, await fieldRecordsService.get(partnerStaff(req), req.params.id!));
  },

  async syncStatus(req: Request, res: Response) {
    ok(res, await fieldRecordsService.syncStatus(partnerStaff(req), req.params.id!));
  },

  async uploadPhoto(req: Request, res: Response) {
    if (!req.file) throw badRequest('No photo uploaded - send it as multipart field "file"');
    ok(
      res,
      await fieldRecordsService.uploadPhoto(
        partnerStaff(req),
        req.params.id!,
        req.params.localPhotoId!,
        req.file,
      ),
    );
  },
};
