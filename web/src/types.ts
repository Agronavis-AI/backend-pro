export type SyncQueueStatus = 'pending' | 'syncing' | 'synced' | 'failed' | 'conflict';

export interface AppConfig {
  supabaseUrl: string;
  supabaseAnonKey: string | null;
  apiBase: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string | null;
  expiresAtMs: number | null;
  userId: string;
  email: string | null;
}

export interface PartnerStaffProfile {
  staffId: string;
  userId: string;
  partnerId: string;
  partnerName: string;
  partnerCode: string;
  role: 'field_staff' | 'partner_admin';
}

export interface AssignedFieldItem {
  id: string;
  farmId: string;
  name: string;
  areaAcres: number;
  areaHectares: number | null;
  state: string | null;
  district: string | null;
  centerLatitude: number | null;
  centerLongitude: number | null;
  assignmentId: string;
  partnerId: string;
  assignedAt: string;
  expiresAt: string | null;
}

export interface DraftReading {
  readingType: string;
  value: number;
  unit: string;
  capturedAt: string;
  metadata?: Record<string, unknown>;
}

export interface DraftPhotoMetadata {
  localPhotoId: string;
  capturedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  checksum: string;
}

export interface DraftLocation {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: string;
}

export interface DraftConsent {
  obtained: boolean;
  capturedAt: string | null;
  method: string;
}

export interface FieldRecordSubmissionPayload {
  clientRecordId: string;
  fieldId: string;
  consent: {
    obtained: true;
    capturedAt: string;
    method: string;
  };
  readings: Array<{
    readingType: string;
    value: number;
    unit: string;
    capturedAt?: string;
    metadata?: Record<string, unknown>;
  }>;
  photos: DraftPhotoMetadata[];
  capturedAt: string;
  location: DraftLocation;
  integrity: {
    algorithm: 'SHA-256';
    salt: string;
    hash: string;
  };
}

export interface LocalPhotoProgress {
  localPhotoId: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  checksum: string;
  uploaded: boolean;
}

export interface LocalQueuedRecord {
  clientRecordId: string;
  fieldId: string;
  fieldName: string;
  payload: FieldRecordSubmissionPayload;
  status: SyncQueueStatus;
  serverRecordId: string | null;
  photoProgress: LocalPhotoProgress[];
  retryCount: number;
  nextRetryAt: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredPhotoBlob {
  id: string;
  clientRecordId: string;
  localPhotoId: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  checksum: string;
  blob: Blob;
  uploaded: boolean;
}

export interface RemoteFieldRecord {
  id: string;
  clientRecordId: string;
  fieldId: string;
  partnerId: string | null;
  submittedByUserId: string | null;
  capturedAt: string;
  consent: {
    obtained: boolean;
    capturedAt: string | null;
    method: string | null;
  };
  location: {
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
    capturedAt: string | null;
  };
  readings: Array<{
    id: string;
    readingType: string;
    value: number;
    unit: string;
    capturedAt: string | null;
    metadata: Record<string, unknown>;
  }>;
  photos: Array<{
    id: string;
    localPhotoId: string;
    capturedAt: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    contentType: string;
    checksum: string;
    uploadStatus: 'pending' | 'uploaded' | 'failed';
  }>;
  integrity: {
    algorithm: 'SHA-256';
    hash: string;
    verified: boolean;
  };
  syncStatus: 'pending' | 'uploading' | 'synced' | 'validation_failed';
  createdAt: string;
}

export interface RecordDraftInput {
  clientRecordId?: string;
  /** Optional pre-generated salt so a review hash matches the submitted hash. */
  integritySalt?: string;
  fieldId: string;
  consent: DraftConsent;
  readings: DraftReading[];
  photos: DraftPhotoMetadata[];
  capturedAt: string;
  location: DraftLocation | null;
}

export interface RecordStorage {
  saveRecord(record: LocalQueuedRecord): Promise<void>;
  getRecord(clientRecordId: string): Promise<LocalQueuedRecord | null>;
  listRecords(): Promise<LocalQueuedRecord[]>;
  deleteRecord(clientRecordId: string): Promise<void>;

  savePhoto(photo: StoredPhotoBlob): Promise<void>;
  getPhoto(clientRecordId: string, localPhotoId: string): Promise<StoredPhotoBlob | null>;
  listPhotosForRecord(clientRecordId: string): Promise<StoredPhotoBlob[]>;
  deletePhotosForRecord(clientRecordId: string): Promise<void>;

  saveAssignedFields(fields: AssignedFieldItem[]): Promise<void>;
  listAssignedFields(): Promise<AssignedFieldItem[]>;

  saveSession(session: AuthSession | null, staff: PartnerStaffProfile | null): Promise<void>;
  loadSession(): Promise<{ session: AuthSession | null; staff: PartnerStaffProfile | null }>;
}
