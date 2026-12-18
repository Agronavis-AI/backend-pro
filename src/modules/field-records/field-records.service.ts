import type {
  AssignedField,
  FieldRecordPhotoRow,
  FieldRecordPhotoView,
  FieldRecordReadingRow,
  FieldRecordReadingView,
  FieldRecordRow,
  FieldRecordSyncStatusView,
  FieldRecordView,
  Json,
  PartnerStaffContext,
} from '@agronavis/shared-types';
import { logger } from '../../config/logger';
import { db } from '../../config/supabase';
import {
  AppError,
  badRequest,
  conflict,
  forbidden,
  fromPostgrest,
  notFound,
  upstreamFailure,
} from '../../shared/errors';
import { fieldRecordIntegrityV1, sha256BufferHex } from './integrity';

export type FieldRecordPayload = {
  clientRecordId: string;
  fieldId: string;
  consent: { obtained: true; capturedAt: string; method: string };
  readings: Array<{
    readingType: string;
    value: number;
    unit: string;
    capturedAt?: string;
    metadata?: Record<string, unknown>;
  }>;
  photos: Array<{
    localPhotoId: string;
    capturedAt: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    contentType: 'image/jpeg' | 'image/png' | 'image/webp';
    checksum: string;
  }>;
  capturedAt: string;
  location: {
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    capturedAt: string;
  };
  integrity: { algorithm: 'SHA-256'; salt: string; hash: string };
};

export interface ListAssignmentsOptions {
  page: number;
  pageSize: number;
}

export interface ListFieldRecordsOptions {
  page: number;
  pageSize: number;
  fieldId?: string;
  syncStatus?: FieldRecordRow['sync_status'];
}

interface AssignmentJoinedRow {
  id: string;
  partner_id: string;
  field_id: string;
  assigned_at: string;
  expires_at: string | null;
  farm_fields: {
    id: string;
    farm_id: string;
    name: string;
    area_acres: number;
    area_hectares: number | null;
    state: string | null;
    district: string | null;
    center_latitude: number | null;
    center_longitude: number | null;
  };
}

interface FieldOwnerRow {
  id: string;
  farm_id: string;
  farms: { farmer_id: string };
}

interface AssignmentCheckRow {
  id: string;
  expires_at: string | null;
}

const EVIDENCE_BUCKET = 'field-record-evidence';
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const ALLOWED_PHOTO_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return 'code' in error && error.code === '23505';
}

function isStorageAlreadyExistsError(error: { message?: string; statusCode?: string | number }): boolean {
  const msg = (error.message ?? '').toLowerCase();
  const status = String(error.statusCode ?? '');
  return (
    status === '409' ||
    msg.includes('already exists') ||
    msg.includes('duplicate')
  );
}

function matchesImageMagicBytes(buffer: Buffer, mimetype: string): boolean {
  if (mimetype === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimetype === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimetype === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function canonicalFieldRecordPayload(payload: FieldRecordPayload) {
  return {
    clientRecordId: payload.clientRecordId,
    fieldId: payload.fieldId,
    consent: payload.consent,
    readings: payload.readings,
    photos: payload.photos,
    capturedAt: payload.capturedAt,
    location: payload.location,
  };
}

function toReadingView(reading: FieldRecordReadingRow): FieldRecordReadingView {
  return {
    id: reading.id,
    readingType: reading.reading_type,
    value: Number(reading.value),
    unit: reading.unit,
    capturedAt: reading.captured_at,
    metadata: reading.metadata,
  };
}

function toPhotoView(photo: FieldRecordPhotoRow): FieldRecordPhotoView {
  return {
    id: photo.id,
    localPhotoId: photo.local_photo_id,
    capturedAt: photo.captured_at,
    latitude: Number(photo.latitude),
    longitude: Number(photo.longitude),
    accuracyMeters: photo.accuracy_m === null ? null : Number(photo.accuracy_m),
    contentType: photo.content_type,
    checksum: photo.checksum,
    uploadStatus: photo.upload_status,
  };
}

function toRecordView(
  row: FieldRecordRow,
  readings: FieldRecordReadingRow[],
  photos: FieldRecordPhotoRow[],
): FieldRecordView {
  return {
    id: row.id,
    clientRecordId: row.client_record_id,
    fieldId: row.field_id,
    partnerId: row.partner_id,
    submittedByUserId: row.submitted_by_user_id,
    capturedAt: row.captured_at,
    consent: {
      obtained: row.consent_obtained,
      capturedAt: row.consent_captured_at,
      method: row.consent_method,
    },
    location: {
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      accuracyMeters: row.location_accuracy_m === null ? null : Number(row.location_accuracy_m),
      capturedAt: row.location_captured_at,
    },
    readings: readings.map(toReadingView),
    photos: photos.map(toPhotoView),
    // Salt must remain private in PostgreSQL and never leave the server.
    integrity: { algorithm: 'SHA-256', hash: row.hash, verified: true },
    syncStatus: row.sync_status,
    createdAt: row.created_at,
  };
}

async function assertStaffAssignedToField(
  staff: PartnerStaffContext,
  fieldId: string,
): Promise<{ farmId: string; farmerId: string }> {
  const { data: field, error: fieldError } = await db
    .from('farm_fields')
    .select('id, farm_id, farms!inner(farmer_id)')
    .eq('id', fieldId)
    .maybeSingle<FieldOwnerRow>();

  if (fieldError) throw fromPostgrest(fieldError, 'Load field');
  if (!field) throw notFound('Field not found');

  const { data: assignment, error: assignmentError } = await db
    .from('field_staff_assignments')
    .select('id, expires_at')
    .eq('staff_id', staff.staffId)
    .eq('partner_id', staff.partnerId)
    .eq('field_id', fieldId)
    .eq('active', true)
    .maybeSingle<AssignmentCheckRow>();

  if (assignmentError) throw fromPostgrest(assignmentError, 'Verify field assignment');
  if (!assignment) {
    throw forbidden('You are not assigned to this field');
  }
  if (assignment.expires_at && new Date(assignment.expires_at).getTime() <= Date.now()) {
    throw forbidden('Your assignment to this field has expired');
  }

  return { farmId: field.farm_id, farmerId: field.farms.farmer_id };
}

async function resolveDuplicateRecord(
  staff: PartnerStaffContext,
  farmerId: string,
  payload: FieldRecordPayload,
): Promise<FieldRecordView | null> {
  const { data: existing, error } = await db
    .from('field_records')
    .select('id, partner_id, submitted_by_user_id, payload')
    .eq('farmer_id', farmerId)
    .eq('client_record_id', payload.clientRecordId)
    .maybeSingle<{
      id: string;
      partner_id: string | null;
      submitted_by_user_id: string | null;
      payload: Json;
    }>();

  if (error) throw fromPostgrest(error, 'Check duplicate field record');
  if (!existing) return null;

  if (existing.partner_id !== staff.partnerId || existing.submitted_by_user_id !== staff.userId) {
    throw conflict('This client record id is already reserved');
  }

  // Salt and hash are deliberately excluded: idempotency is about the field
  // record itself, and a replay after a crash may regenerate a fresh salt.
  if (
    fieldRecordIntegrityV1.canonicalize(existing.payload) !==
    fieldRecordIntegrityV1.canonicalize(payload)
  ) {
    throw conflict('This client record id was already used with different data');
  }

  return fieldRecordsService.get(staff, existing.id);
}

function mapRpcError(error: { message: string; code?: string; details?: string }): Error {
  if (error.code === 'P0002') return notFound('Field not found');
  if (error.code === '42501') return forbidden(error.message || 'Not authorized for this field');
  if (error.code === '23514' || error.code === '22023') return badRequest(error.message);
  return fromPostgrest(error, 'Create field record');
}

export const fieldRecordsService = {
  async assignments(
    staff: PartnerStaffContext,
    options: ListAssignmentsOptions = { page: 1, pageSize: 50 },
  ): Promise<{ items: AssignedField[]; total: number }> {
    const offset = (options.page - 1) * options.pageSize;
    const nowIso = new Date().toISOString();

    const { data, error, count } = await db
      .from('field_staff_assignments')
      .select(
        'id, partner_id, field_id, assigned_at, expires_at, farm_fields!inner(id, farm_id, name, area_acres, area_hectares, state, district, center_latitude, center_longitude)',
        { count: 'exact' },
      )
      .eq('staff_id', staff.staffId)
      .eq('partner_id', staff.partnerId)
      .eq('active', true)
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
      .order('assigned_at', { ascending: true })
      .range(offset, offset + options.pageSize - 1);

    if (error) throw fromPostgrest(error, 'List field assignments');

    const nowMs = Date.now();
    const rows = ((data ?? []) as unknown as AssignmentJoinedRow[]).filter(
      (row) => !row.expires_at || new Date(row.expires_at).getTime() > nowMs,
    );

    const items: AssignedField[] = rows.map((row) => ({
      id: row.farm_fields.id,
      farmId: row.farm_fields.farm_id,
      name: row.farm_fields.name,
      areaAcres: Number(row.farm_fields.area_acres),
      areaHectares:
        row.farm_fields.area_hectares === null ? null : Number(row.farm_fields.area_hectares),
      state: row.farm_fields.state,
      district: row.farm_fields.district,
      centerLatitude:
        row.farm_fields.center_latitude === null ? null : Number(row.farm_fields.center_latitude),
      centerLongitude:
        row.farm_fields.center_longitude === null
          ? null
          : Number(row.farm_fields.center_longitude),
      assignmentId: row.id,
      partnerId: row.partner_id,
      assignedAt: row.assigned_at,
      expiresAt: row.expires_at,
    }));

    return { items, total: count ?? items.length };
  },

  async list(
    staff: PartnerStaffContext,
    options: ListFieldRecordsOptions,
  ): Promise<{ items: FieldRecordView[]; total: number }> {
    if (options.fieldId && staff.role !== 'partner_admin') {
      await assertStaffAssignedToField(staff, options.fieldId);
    }

    const offset = (options.page - 1) * options.pageSize;
    let query = db
      .from('field_records')
      .select('*', { count: 'exact' })
      .eq('partner_id', staff.partnerId);

    if (staff.role !== 'partner_admin') {
      query = query.eq('submitted_by_user_id', staff.userId);
    }
    if (options.fieldId) {
      query = query.eq('field_id', options.fieldId);
    }
    if (options.syncStatus) {
      query = query.eq('sync_status', options.syncStatus);
    }

    const { data, error, count } = await query
      .order('captured_at', { ascending: false })
      .order('created_at', { ascending: false })
      .range(offset, offset + options.pageSize - 1);

    if (error) throw fromPostgrest(error, 'List field records');

    const rows = (data ?? []) as FieldRecordRow[];
    if (rows.length === 0) {
      return { items: [], total: count ?? 0 };
    }

    const ids = rows.map((r) => r.id);
    const [{ data: readings, error: readingError }, { data: photos, error: photoError }] =
      await Promise.all([
        db.from('field_record_readings').select('*').in('field_record_id', ids),
        db.from('field_record_photos').select('*').in('field_record_id', ids),
      ]);

    if (readingError) throw fromPostgrest(readingError, 'Load field record readings');
    if (photoError) throw fromPostgrest(photoError, 'Load field record photos');

    const readingsByRecord = new Map<string, FieldRecordReadingRow[]>();
    for (const r of (readings ?? []) as FieldRecordReadingRow[]) {
      const list = readingsByRecord.get(r.field_record_id) ?? [];
      list.push(r);
      readingsByRecord.set(r.field_record_id, list);
    }

    const photosByRecord = new Map<string, FieldRecordPhotoRow[]>();
    for (const p of (photos ?? []) as FieldRecordPhotoRow[]) {
      const list = photosByRecord.get(p.field_record_id) ?? [];
      list.push(p);
      photosByRecord.set(p.field_record_id, list);
    }

    const items = rows.map((row) =>
      toRecordView(row, readingsByRecord.get(row.id) ?? [], photosByRecord.get(row.id) ?? []),
    );

    return { items, total: count ?? items.length };
  },

  async create(staff: PartnerStaffContext, payload: FieldRecordPayload): Promise<FieldRecordView> {
    const { farmerId } = await assertStaffAssignedToField(staff, payload.fieldId);

    const isValidHash = fieldRecordIntegrityV1.verify(
      canonicalFieldRecordPayload(payload),
      payload.integrity.salt,
      payload.integrity.hash,
    );
    if (!isValidHash) {
      throw badRequest('Salted SHA-256 hash verification failed');
    }

    const existing = await resolveDuplicateRecord(staff, farmerId, payload);
    if (existing) {
      return existing;
    }

    const { data: createdId, error: rpcError } = await db.rpc('create_field_record_atomic', {
      p_field_id: payload.fieldId,
      p_client_record_id: payload.clientRecordId,
      p_captured_at: payload.capturedAt,
      p_consent_obtained: payload.consent.obtained,
      p_consent_captured_at: payload.consent.capturedAt,
      p_consent_method: payload.consent.method,
      p_latitude: payload.location.latitude,
      p_longitude: payload.location.longitude,
      p_location_accuracy_m: payload.location.accuracyMeters,
      p_location_captured_at: payload.location.capturedAt,
      p_salt: payload.integrity.salt,
      p_hash: payload.integrity.hash,
      p_payload: payload as unknown as Json,
      p_readings: payload.readings as unknown as Json,
      p_photos: payload.photos as unknown as Json,
      p_partner_id: staff.partnerId,
      p_submitted_by_user_id: staff.userId,
      p_farmer_id: farmerId,
    });

    if (rpcError) {
      if (isUniqueViolation(rpcError)) {
        const duplicate = await resolveDuplicateRecord(staff, farmerId, payload);
        if (duplicate) return duplicate;
      }
      throw mapRpcError(rpcError);
    }

    if (!createdId) {
      throw fromPostgrest({ message: 'Atomic creation returned no record id' }, 'Create field record');
    }

    logger.info('Field record created', {
      staffId: staff.staffId,
      partnerId: staff.partnerId,
      recordId: createdId,
      fieldId: payload.fieldId,
      readingCount: payload.readings.length,
      photoCount: payload.photos.length,
    });

    return this.get(staff, createdId);
  },

  async get(staff: PartnerStaffContext, recordId: string): Promise<FieldRecordView> {
    const { data: record, error } = await db
      .from('field_records')
      .select('*')
      .eq('id', recordId)
      .maybeSingle<FieldRecordRow>();

    if (error) throw fromPostgrest(error, 'Load field record');
    if (!record) throw notFound('Field record not found');

    if (record.partner_id !== staff.partnerId) {
      throw forbidden('You do not have access to another partner\'s field record');
    }
    if (staff.role !== 'partner_admin' && record.submitted_by_user_id !== staff.userId) {
      throw forbidden('You do not have access to another staff member\'s field record');
    }
    if (staff.role !== 'partner_admin') {
      await assertStaffAssignedToField(staff, record.field_id);
    }

    const [{ data: readings, error: readingError }, { data: photos, error: photoError }] =
      await Promise.all([
        db.from('field_record_readings').select('*').eq('field_record_id', recordId),
        db.from('field_record_photos').select('*').eq('field_record_id', recordId),
      ]);

    if (readingError) throw fromPostgrest(readingError, 'Load field record readings');
    if (photoError) throw fromPostgrest(photoError, 'Load field record photos');

    return toRecordView(
      record,
      (readings ?? []) as FieldRecordReadingRow[],
      (photos ?? []) as FieldRecordPhotoRow[],
    );
  },

  async syncStatus(staff: PartnerStaffContext, recordId: string): Promise<FieldRecordSyncStatusView> {
    const record = await this.get(staff, recordId);
    return { id: record.id, syncStatus: record.syncStatus, photos: record.photos };
  },

  async uploadPhoto(
    staff: PartnerStaffContext,
    recordId: string,
    localPhotoId: string,
    file: { buffer: Buffer; mimetype: string; size: number },
  ): Promise<FieldRecordView> {
    const record = await this.get(staff, recordId);
    const photo = record.photos.find((item) => item.localPhotoId === localPhotoId);
    if (!photo) throw notFound('Photo metadata not found for this field record');

    if (file.size <= 0 || file.buffer.length === 0) {
      throw badRequest('Photo file is empty');
    }
    if (file.size > MAX_PHOTO_BYTES || file.buffer.length > MAX_PHOTO_BYTES) {
      throw new AppError(413, 'Photo exceeds the 10 MB limit', 'PAYLOAD_TOO_LARGE');
    }
    if (!ALLOWED_PHOTO_MIME.has(file.mimetype) || file.mimetype !== photo.contentType) {
      throw badRequest('Photo MIME type does not match the submitted metadata');
    }
    if (!matchesImageMagicBytes(file.buffer, file.mimetype)) {
      throw badRequest('Photo file contents do not match its declared image MIME type');
    }

    const checksum = sha256BufferHex(file.buffer);
    if (checksum !== photo.checksum) {
      throw badRequest('Photo checksum does not match the submitted metadata');
    }

    const extension =
      file.mimetype === 'image/jpeg' ? 'jpg' : file.mimetype === 'image/png' ? 'png' : 'webp';
    const path = `${staff.userId}/${recordId}/${localPhotoId}.${extension}`;

    let existedInStorage = false;
    const { error: uploadError } = await db.storage
      .from(EVIDENCE_BUCKET)
      .upload(path, file.buffer, { contentType: file.mimetype, upsert: false });

    if (uploadError) {
      if (!isStorageAlreadyExistsError(uploadError)) {
        const { error: markFailedError } = await db
          .from('field_record_photos')
          .update({ upload_status: 'failed', updated_at: new Date().toISOString() })
          .eq('id', photo.id)
          .eq('field_record_id', recordId);
        if (markFailedError) {
          logger.warn('Failed to mark photo upload_status=failed', {
            recordId,
            photoId: photo.id,
            error: markFailedError.message,
          });
        }
        throw upstreamFailure(`Photo upload failed: ${uploadError.message}`);
      }

      // Duplicate upload retry: never trust an existing storage object blindly.
      const { data: existingObject, error: downloadError } = await db.storage
        .from(EVIDENCE_BUCKET)
        .download(path);

      if (downloadError || !existingObject) {
        throw upstreamFailure(
          `Existing storage object could not be verified: ${downloadError?.message ?? 'missing object'}`,
        );
      }

      const existingBytes = Buffer.from(await existingObject.arrayBuffer());
      const existingChecksum = sha256BufferHex(existingBytes);
      if (existingChecksum !== photo.checksum) {
        throw conflict('Existing storage object does not match expected photo checksum');
      }
      existedInStorage = true;
    }

    const nowIso = new Date().toISOString();
    const { error: photoError } = await db
      .from('field_record_photos')
      .update({ object_path: path, upload_status: 'uploaded', updated_at: nowIso })
      .eq('id', photo.id)
      .eq('field_record_id', recordId);

    if (photoError) {
      if (!existedInStorage) {
        await db.storage
          .from(EVIDENCE_BUCKET)
          .remove([path])
          .catch(() => undefined);
      }
      throw fromPostgrest(photoError, 'Mark field record photo uploaded');
    }

    const { data: allPhotos, error: photosCheckError } = await db
      .from('field_record_photos')
      .select('id, upload_status, object_path')
      .eq('field_record_id', recordId);

    if (photosCheckError) {
      throw fromPostgrest(photosCheckError, 'Check field record photo uploads');
    }

    const photoRows = (allPhotos ?? []) as Array<{
      id: string;
      upload_status: string;
      object_path: string | null;
    }>;

    const allVerified =
      photoRows.length > 0 &&
      photoRows.every((row) => row.upload_status === 'uploaded' && Boolean(row.object_path));

    if (allVerified) {
      const { error: syncUpdateError } = await db
        .from('field_records')
        .update({ sync_status: 'synced', updated_at: nowIso })
        .eq('id', recordId)
        .eq('partner_id', staff.partnerId);

      if (syncUpdateError) {
        throw fromPostgrest(syncUpdateError, 'Mark field record synced');
      }
    } else if (record.syncStatus === 'pending') {
      const { error: uploadingUpdateError } = await db
        .from('field_records')
        .update({ sync_status: 'uploading', updated_at: nowIso })
        .eq('id', recordId)
        .eq('partner_id', staff.partnerId);

      if (uploadingUpdateError) {
        throw fromPostgrest(uploadingUpdateError, 'Mark field record uploading');
      }
    }

    logger.info('Field record photo verified and uploaded', {
      staffId: staff.staffId,
      partnerId: staff.partnerId,
      recordId,
      localPhotoId,
      deduplicated: existedInStorage,
      allVerified,
    });

    return this.get(staff, recordId);
  },
};
