import { ApiError, type FieldApiClient } from './api.js';
import { buildSignedFieldRecordPayload } from './crypto.js';
import type {
  LocalQueuedRecord,
  RecordDraftInput,
  RecordStorage,
  StoredPhotoBlob,
} from './types.js';

export interface QueuedPhotoInput {
  localPhotoId: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  checksum: string;
  blob: Blob;
}

export interface SyncOptions {
  force?: boolean;
  clientRecordId?: string;
  /** Retry pending records immediately after connectivity returns, without waiting out backoff. */
  ignoreBackoff?: boolean;
}

export interface SyncStatusSnapshot {
  online: boolean;
  syncing: boolean;
  authRequired: boolean;
  pendingCount: number;
  failedCount: number;
  syncedCount: number;
  lastCheckedAt: string | null;
}

export function computeBackoffMs(
  retryCount: number,
  baseMs = 2_000,
  maxMs = 300_000,
  jitterFraction = 0.2,
  randomFn: () => number = Math.random,
): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, retryCount - 1));
  const jitter = exp * jitterFraction * randomFn();
  return Math.min(maxMs, Math.round(exp + jitter));
}

function isRetryableError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  if (error.isNetworkError || error.status === 0) return true;
  return error.status === 429 || error.status >= 500;
}

export class SyncEngine {
  private syncingPromise: Promise<void> | null = null;
  private online = false;
  private authRequired = false;
  private lastCheckedAt: string | null = null;
  private listeners = new Set<() => void>();

  constructor(
    private readonly storage: RecordStorage,
    private readonly api: FieldApiClient,
    private readonly nowFn: () => number = () => Date.now(),
    private readonly randomFn: () => number = Math.random,
  ) {}

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  async getSnapshot(): Promise<SyncStatusSnapshot> {
    const records = await this.storage.listRecords();
    return {
      online: this.online,
      syncing: this.syncingPromise !== null,
      authRequired: this.authRequired,
      pendingCount: records.filter((r) => r.status === 'pending' || r.status === 'syncing').length,
      failedCount: records.filter((r) => r.status === 'failed' || r.status === 'conflict').length,
      syncedCount: records.filter((r) => r.status === 'synced').length,
      lastCheckedAt: this.lastCheckedAt,
    };
  }

  async verifyConnectivity(): Promise<boolean> {
    const reachable = await this.api.checkHealth();
    this.online = reachable;
    this.lastCheckedAt = new Date(this.nowFn()).toISOString();
    this.emit();
    return reachable;
  }

  clearAuthPause(): void {
    this.authRequired = false;
    this.emit();
  }

  /**
   * Persists a validated, signed field record and all photo blobs locally in
   * IndexedDB before any network call is attempted.
   */
  async enqueueRecord(
    draft: RecordDraftInput,
    fieldName: string,
    photoBlobs: QueuedPhotoInput[],
  ): Promise<LocalQueuedRecord> {
    const payload = await buildSignedFieldRecordPayload(draft);
    const nowIso = new Date(this.nowFn()).toISOString();

    for (const photo of photoBlobs) {
      const stored: StoredPhotoBlob = {
        id: `${payload.clientRecordId}::${photo.localPhotoId}`,
        clientRecordId: payload.clientRecordId,
        localPhotoId: photo.localPhotoId,
        contentType: photo.contentType,
        checksum: photo.checksum,
        blob: photo.blob,
        uploaded: false,
      };
      await this.storage.savePhoto(stored);
    }

    const record: LocalQueuedRecord = {
      clientRecordId: payload.clientRecordId,
      fieldId: payload.fieldId,
      fieldName,
      payload,
      status: 'pending',
      serverRecordId: null,
      photoProgress: payload.photos.map((p) => ({
        localPhotoId: p.localPhotoId,
        contentType: p.contentType,
        checksum: p.checksum,
        uploaded: false,
      })),
      retryCount: 0,
      nextRetryAt: this.nowFn(),
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await this.storage.saveRecord(record);
    this.emit();
    return record;
  }

  async syncPending(options: SyncOptions = {}): Promise<void> {
    if (this.syncingPromise) {
      return this.syncingPromise;
    }

    this.syncingPromise = this.runSync(options).finally(() => {
      this.syncingPromise = null;
      this.emit();
    });

    this.emit();
    return this.syncingPromise;
  }

  private async runSync(options: SyncOptions): Promise<void> {
    const reachable = await this.verifyConnectivity();
    if (!reachable) {
      return;
    }

    const all = await this.storage.listRecords();
    const now = this.nowFn();

    const targets = all.filter((record) => {
      if (options.clientRecordId && record.clientRecordId !== options.clientRecordId) {
        return false;
      }
      if (record.status === 'synced' || record.status === 'conflict') {
        return false;
      }
      if (options.force) {
        return true;
      }
      if (record.status === 'failed') {
        return false;
      }
      return options.ignoreBackoff === true || record.nextRetryAt <= now;
    });

    for (const item of targets) {
      if (this.authRequired && !options.force) break;
      await this.syncOne(item.clientRecordId);
    }
  }

  private async syncOne(clientRecordId: string): Promise<void> {
    let record = await this.storage.getRecord(clientRecordId);
    if (!record || record.status === 'synced') return;

    record = {
      ...record,
      status: 'syncing',
      updatedAt: new Date(this.nowFn()).toISOString(),
    };
    await this.storage.saveRecord(record);
    this.emit();

    try {
      let serverRecordId = record.serverRecordId;
      if (!serverRecordId) {
        const created = await this.api.createFieldRecord(record.payload);
        serverRecordId = created.id;
        record = {
          ...record,
          serverRecordId,
          photoProgress: record.photoProgress.map((p) => {
            const remote = created.photos.find((rp) => rp.localPhotoId === p.localPhotoId);
            return remote?.uploadStatus === 'uploaded' ? { ...p, uploaded: true } : p;
          }),
          updatedAt: new Date(this.nowFn()).toISOString(),
        };
        await this.storage.saveRecord(record);
        this.emit();
      }

      for (const photo of record.photoProgress) {
        if (photo.uploaded) continue;
        const storedPhoto = await this.storage.getPhoto(record.clientRecordId, photo.localPhotoId);
        if (!storedPhoto) {
          throw new ApiError(400, `Missing local photo data for ${photo.localPhotoId}`, 'MISSING_BLOB');
        }

        await this.api.uploadPhoto(
          serverRecordId,
          photo.localPhotoId,
          storedPhoto.blob,
          storedPhoto.contentType,
        );

        await this.storage.savePhoto({ ...storedPhoto, uploaded: true });
        record = {
          ...record,
          photoProgress: record.photoProgress.map((p) =>
            p.localPhotoId === photo.localPhotoId ? { ...p, uploaded: true } : p,
          ),
          updatedAt: new Date(this.nowFn()).toISOString(),
        };
        await this.storage.saveRecord(record);
        this.emit();
      }

      record = {
        ...record,
        status: 'synced',
        lastError: null,
        updatedAt: new Date(this.nowFn()).toISOString(),
      };
      await this.storage.saveRecord(record);
      this.online = true;
      this.authRequired = false;
      this.emit();
    } catch (error) {
      const now = this.nowFn();
      const message = (error as Error).message || 'Sync failed';

      if (error instanceof ApiError && error.status === 401) {
        this.authRequired = true;
        await this.storage.saveRecord({
          ...record,
          status: 'pending',
          lastError: 'Authentication expired — sign in again to resume sync',
          updatedAt: new Date(now).toISOString(),
        });
        this.emit();
        return;
      }

      if (error instanceof ApiError && error.status === 409) {
        await this.storage.saveRecord({
          ...record,
          status: 'conflict',
          lastError: message,
          updatedAt: new Date(now).toISOString(),
        });
        this.emit();
        return;
      }

      if (!isRetryableError(error)) {
        await this.storage.saveRecord({
          ...record,
          status: 'failed',
          lastError: message,
          updatedAt: new Date(now).toISOString(),
        });
        this.emit();
        return;
      }

      if (error instanceof ApiError && error.isNetworkError) {
        this.online = false;
      }

      const nextRetryCount = record.retryCount + 1;
      const delayMs = computeBackoffMs(nextRetryCount, 2_000, 300_000, 0.2, this.randomFn);
      await this.storage.saveRecord({
        ...record,
        status: 'pending',
        retryCount: nextRetryCount,
        nextRetryAt: now + delayMs,
        lastError: message,
        updatedAt: new Date(now).toISOString(),
      });
      this.emit();
    }
  }
}
