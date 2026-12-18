import type {
  AssignedFieldItem,
  AuthSession,
  LocalQueuedRecord,
  PartnerStaffProfile,
  RecordStorage,
  StoredPhotoBlob,
} from './types.js';

export type { RecordStorage };

const DB_NAME = 'agronavis_field_capture_v1';
const DB_VERSION = 1;

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionToPromise(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IndexedDbStorage implements RecordStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly idbFactory: IDBFactory = globalThis.indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = this.idbFactory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) {
          const store = db.createObjectStore('records', { keyPath: 'clientRecordId' });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('photos')) {
          const store = db.createObjectStore('photos', { keyPath: 'id' });
          store.createIndex('clientRecordId', 'clientRecordId', { unique: false });
        }
        if (!db.objectStoreNames.contains('fields')) {
          db.createObjectStore('fields', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    });
    return this.dbPromise;
  }

  async saveRecord(record: LocalQueuedRecord): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('records', 'readwrite');
    tx.objectStore('records').put(record);
    await transactionToPromise(tx);
  }

  async getRecord(clientRecordId: string): Promise<LocalQueuedRecord | null> {
    const db = await this.open();
    const tx = db.transaction('records', 'readonly');
    const result = await requestToPromise(
      tx.objectStore('records').get(clientRecordId) as IDBRequest<LocalQueuedRecord | undefined>,
    );
    await transactionToPromise(tx);
    return result ?? null;
  }

  async listRecords(): Promise<LocalQueuedRecord[]> {
    const db = await this.open();
    const tx = db.transaction('records', 'readonly');
    const all = await requestToPromise(
      tx.objectStore('records').getAll() as IDBRequest<LocalQueuedRecord[]>,
    );
    await transactionToPromise(tx);
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteRecord(clientRecordId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('records', 'readwrite');
    tx.objectStore('records').delete(clientRecordId);
    await transactionToPromise(tx);
  }

  async savePhoto(photo: StoredPhotoBlob): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').put(photo);
    await transactionToPromise(tx);
  }

  async getPhoto(clientRecordId: string, localPhotoId: string): Promise<StoredPhotoBlob | null> {
    const db = await this.open();
    const tx = db.transaction('photos', 'readonly');
    const id = `${clientRecordId}::${localPhotoId}`;
    const result = await requestToPromise(
      tx.objectStore('photos').get(id) as IDBRequest<StoredPhotoBlob | undefined>,
    );
    await transactionToPromise(tx);
    return result ?? null;
  }

  async listPhotosForRecord(clientRecordId: string): Promise<StoredPhotoBlob[]> {
    const db = await this.open();
    const tx = db.transaction('photos', 'readonly');
    const index = tx.objectStore('photos').index('clientRecordId');
    const rows = await requestToPromise(index.getAll(clientRecordId) as IDBRequest<StoredPhotoBlob[]>);
    await transactionToPromise(tx);
    return rows;
  }

  async deletePhotosForRecord(clientRecordId: string): Promise<void> {
    const existing = await this.listPhotosForRecord(clientRecordId);
    if (existing.length === 0) return;
    const db = await this.open();
    const tx = db.transaction('photos', 'readwrite');
    const store = tx.objectStore('photos');
    for (const item of existing) {
      store.delete(item.id);
    }
    await transactionToPromise(tx);
  }

  async saveAssignedFields(fields: AssignedFieldItem[]): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('fields', 'readwrite');
    const store = tx.objectStore('fields');
    store.clear();
    for (const field of fields) {
      store.put(field);
    }
    await transactionToPromise(tx);
  }

  async listAssignedFields(): Promise<AssignedFieldItem[]> {
    const db = await this.open();
    const tx = db.transaction('fields', 'readonly');
    const fields = await requestToPromise(
      tx.objectStore('fields').getAll() as IDBRequest<AssignedFieldItem[]>,
    );
    await transactionToPromise(tx);
    return fields;
  }

  async saveSession(
    session: AuthSession | null,
    staff: PartnerStaffProfile | null,
  ): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('meta', 'readwrite');
    const store = tx.objectStore('meta');
    if (session) {
      store.put({ key: 'auth_session', value: session });
    } else {
      store.delete('auth_session');
    }
    if (staff) {
      store.put({ key: 'staff_profile', value: staff });
    } else {
      store.delete('staff_profile');
    }
    await transactionToPromise(tx);
  }

  async loadSession(): Promise<{
    session: AuthSession | null;
    staff: PartnerStaffProfile | null;
  }> {
    const db = await this.open();
    const tx = db.transaction('meta', 'readonly');
    const store = tx.objectStore('meta');
    const [sessionRow, staffRow] = await Promise.all([
      requestToPromise(
        store.get('auth_session') as IDBRequest<{ key: string; value: AuthSession } | undefined>,
      ),
      requestToPromise(
        store.get('staff_profile') as IDBRequest<
          { key: string; value: PartnerStaffProfile } | undefined
        >,
      ),
    ]);
    await transactionToPromise(tx);
    return {
      session: sessionRow?.value ?? null,
      staff: staffRow?.value ?? null,
    };
  }
}
