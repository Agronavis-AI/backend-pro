import type {
  AppConfig,
  AssignedFieldItem,
  AuthSession,
  FieldRecordSubmissionPayload,
  PartnerStaffProfile,
  RemoteFieldRecord,
} from './types.js';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly isNetworkError = false,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  meta?: { count?: number; page?: number; pageSize?: number };
  error?: string;
  code?: string;
}

interface SupabaseAuthTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { id: string; email?: string };
  error_description?: string;
  msg?: string;
}

export class FieldApiClient {
  private accessToken: string | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
    private readonly apiBase = '/api/v1',
  ) {}

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  async loadConfig(): Promise<AppConfig> {
    const res = await this.safeFetch('/field-app/config.json', { method: 'GET' });
    if (!res.ok) {
      throw new ApiError(res.status, 'Failed to load application configuration');
    }
    return (await res.json()) as AppConfig;
  }

  async checkHealth(): Promise<boolean> {
    try {
      const res = await this.fetchImpl('/health', {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async signInWithPassword(
    supabaseUrl: string,
    supabaseAnonKey: string,
    email: string,
    password: string,
  ): Promise<AuthSession> {
    const url = `${supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=password`;
    const res = await this.safeFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ email, password }),
    });

    const data = (await res.json().catch(() => ({}))) as SupabaseAuthTokenResponse;
    if (!res.ok || !data.access_token) {
      throw new ApiError(
        res.status,
        data.error_description || data.msg || 'Invalid email or password',
        'AUTH_FAILED',
      );
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? null,
      expiresAtMs: data.expires_in ? Date.now() + data.expires_in * 1000 : null,
      userId: data.user?.id ?? '',
      email: data.user?.email ?? email,
    };
  }

  async refreshSession(
    supabaseUrl: string,
    supabaseAnonKey: string,
    refreshToken: string,
  ): Promise<AuthSession> {
    const url = `${supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=refresh_token`;
    const res = await this.safeFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    const data = (await res.json().catch(() => ({}))) as SupabaseAuthTokenResponse;
    if (!res.ok || !data.access_token) {
      throw new ApiError(res.status, data.error_description || 'Session refresh failed', 'AUTH_EXPIRED');
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresAtMs: data.expires_in ? Date.now() + data.expires_in * 1000 : null,
      userId: data.user?.id ?? '',
      email: data.user?.email ?? null,
    };
  }

  async verifyTwoFactor(code: string, isBackupCode = false): Promise<void> {
    const path = isBackupCode ? '/auth/2fa/verify-backup' : '/auth/2fa/verify';
    const body = isBackupCode ? { code } : { token: code };
    await this.requestJson<unknown>('POST', path, body);
  }

  async getStaffProfile(): Promise<PartnerStaffProfile> {
    const envelope = await this.requestJson<PartnerStaffProfile>('GET', '/field-records/me');
    return envelope.data!;
  }

  async listAssignments(page = 1, pageSize = 100): Promise<AssignedFieldItem[]> {
    const envelope = await this.requestJson<AssignedFieldItem[]>(
      'GET',
      `/field-records/assignments?page=${page}&pageSize=${pageSize}`,
    );
    return envelope.data ?? [];
  }

  async listRecords(
    page = 1,
    pageSize = 20,
    fieldId?: string,
  ): Promise<{ items: RemoteFieldRecord[]; total: number }> {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (fieldId) params.set('fieldId', fieldId);
    const envelope = await this.requestJson<RemoteFieldRecord[]>(
      'GET',
      `/field-records?${params.toString()}`,
    );
    return {
      items: envelope.data ?? [],
      total: envelope.meta?.count ?? (envelope.data ?? []).length,
    };
  }

  async getRecord(recordId: string): Promise<RemoteFieldRecord> {
    const envelope = await this.requestJson<RemoteFieldRecord>('GET', `/field-records/${recordId}`);
    return envelope.data!;
  }

  async createFieldRecord(payload: FieldRecordSubmissionPayload): Promise<RemoteFieldRecord> {
    const envelope = await this.requestJson<RemoteFieldRecord>('POST', '/field-records', payload);
    return envelope.data!;
  }

  async uploadPhoto(
    recordId: string,
    localPhotoId: string,
    blob: Blob,
    contentType: string,
  ): Promise<RemoteFieldRecord> {
    const form = new FormData();
    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
    form.append('file', blob, `${localPhotoId}.${ext}`);

    const headers: Record<string, string> = {};
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;

    const res = await this.safeFetch(
      `${this.apiBase}/field-records/${encodeURIComponent(recordId)}/photos/${encodeURIComponent(localPhotoId)}`,
      {
        method: 'POST',
        headers,
        body: form,
      },
    );

    const parsed = (await res.json().catch(() => ({}))) as ApiEnvelope<RemoteFieldRecord>;
    if (!res.ok || !parsed.success) {
      throw new ApiError(
        res.status,
        parsed.error || `Photo upload failed (${res.status})`,
        parsed.code,
      );
    }
    return parsed.data!;
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ApiEnvelope<T>> {
    const headers: Record<string, string> = {};
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await this.safeFetch(`${this.apiBase}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const parsed = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
    if (!res.ok || !parsed.success) {
      throw new ApiError(
        res.status,
        parsed.error || `Request failed with HTTP ${res.status}`,
        parsed.code,
      );
    }
    return parsed;
  }

  private async safeFetch(input: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(input, init);
    } catch (error) {
      throw new ApiError(
        0,
        (error as Error).message || 'Network unavailable',
        'NETWORK_ERROR',
        true,
      );
    }
  }
}
