import { type NextFunction, type Request, type Response, Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../../middleware/auth.middleware';
import { requirePartnerStaff } from '../../middleware/partner-staff.middleware';
import { standardLimiter, uploadLimiter } from '../../middleware/rate-limit.middleware';
import { requireTwoFactor } from '../../middleware/two-factor.middleware';
import { validate } from '../../middleware/validate.middleware';
import { AppError, badRequest } from '../../shared/errors';
import { handler } from '../../shared/http';
import { fieldRecordsController } from './field-records.controller';
import {
  createFieldRecordSchema,
  idParamSchema,
  listAssignmentsQuerySchema,
  listFieldRecordsQuerySchema,
  photoParamSchema,
} from './field-records.schema';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
}).single('file');

function handlePhotoUpload(req: Request, res: Response, next: NextFunction): void {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    const code = (err as { code?: string }).code;
    if (code === 'LIMIT_FILE_SIZE') {
      return next(new AppError(413, 'Photo exceeds the 10 MB limit', 'PAYLOAD_TOO_LARGE'));
    }
    return next(badRequest((err as Error).message || 'Invalid multipart photo upload'));
  });
}

export const fieldRecordRoutes = Router();

fieldRecordRoutes.use(requireAuth);
fieldRecordRoutes.use(standardLimiter);
fieldRecordRoutes.use(requireTwoFactor);
fieldRecordRoutes.use(requirePartnerStaff);

fieldRecordRoutes.get('/me', handler(fieldRecordsController.me));
fieldRecordRoutes.get(
  '/assignments',
  validate(listAssignmentsQuerySchema, 'query'),
  handler(fieldRecordsController.assignments),
);
fieldRecordRoutes.get(
  '/',
  validate(listFieldRecordsQuerySchema, 'query'),
  handler(fieldRecordsController.list),
);
fieldRecordRoutes.post(
  '/',
  validate(createFieldRecordSchema),
  handler(fieldRecordsController.create),
);
fieldRecordRoutes.get('/:id', validate(idParamSchema, 'params'), handler(fieldRecordsController.get));
fieldRecordRoutes.get(
  '/:id/sync-status',
  validate(idParamSchema, 'params'),
  handler(fieldRecordsController.syncStatus),
);
fieldRecordRoutes.post(
  '/:id/photos/:localPhotoId',
  uploadLimiter,
  validate(photoParamSchema, 'params'),
  handlePhotoUpload,
  handler(fieldRecordsController.uploadPhoto),
);
