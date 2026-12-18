import { ApiError, FieldApiClient } from './api.js';
import { buildSignedFieldRecordPayload, generateSalt, sha256Hex } from './crypto.js';
import { IndexedDbStorage } from './storage.js';
import { type QueuedPhotoInput, SyncEngine } from './sync.js';
import type {
  AppConfig,
  AssignedFieldItem,
  AuthSession,
  DraftConsent,
  DraftLocation,
  DraftPhotoMetadata,
  DraftReading,
  LocalQueuedRecord,
  PartnerStaffProfile,
  RemoteFieldRecord,
} from './types.js';

type ActiveView = 'login' | 'fields' | 'field-detail' | 'capture' | 'queue' | 'history';
type CaptureStep = 1 | 2 | 3 | 4 | 5;

interface DraftPhotoItem {
  metadata: DraftPhotoMetadata;
  blob: Blob;
  previewUrl: string;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return map[ch] ?? ch;
  });
}

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element #${id}`);
  return node;
}

const storage = new IndexedDbStorage();
const api = new FieldApiClient();
const syncEngine = new SyncEngine(storage, api);

const state: {
  config: AppConfig | null;
  session: AuthSession | null;
  staff: PartnerStaffProfile | null;
  twoFactorRequired: boolean;
  view: ActiveView;
  fields: AssignedFieldItem[];
  fieldSearch: string;
  selectedField: AssignedFieldItem | null;
  captureStep: CaptureStep;
  draftClientRecordId: string;
  draftIntegritySalt: string;
  draftCapturedAt: string;
  draftConsent: DraftConsent;
  draftLocation: DraftLocation | null;
  locationError: string | null;
  draftReadings: DraftReading[];
  draftPhotos: DraftPhotoItem[];
  photoError: string | null;
  reviewHashPreview: string | null;
  captureMessage: { kind: 'ok' | 'error' | 'warn'; text: string } | null;
  loginError: string | null;
  loginBusy: boolean;
  historyItems: RemoteFieldRecord[];
  historyPage: number;
  historyTotal: number;
  historyError: string | null;
  selectedRemoteRecord: RemoteFieldRecord | null;
  online: boolean;
} = {
  config: null,
  session: null,
  staff: null,
  twoFactorRequired: false,
  view: 'login',
  fields: [],
  fieldSearch: '',
  selectedField: null,
  captureStep: 1,
  draftClientRecordId: '',
  draftIntegritySalt: '',
  draftCapturedAt: '',
  draftConsent: { obtained: false, capturedAt: null, method: 'verbal_in_person' },
  draftLocation: null,
  locationError: null,
  draftReadings: [],
  draftPhotos: [],
  photoError: null,
  reviewHashPreview: null,
  captureMessage: null,
  loginError: null,
  loginBusy: false,
  historyItems: [],
  historyPage: 1,
  historyTotal: 0,
  historyError: null,
  selectedRemoteRecord: null,
  online: false,
};

function resetDraft(field: AssignedFieldItem | null): void {
  for (const photo of state.draftPhotos) {
    URL.revokeObjectURL(photo.previewUrl);
  }
  state.selectedField = field;
  state.captureStep = 1;
  // Fix identity, salt and record timestamp for this draft so the review hash
  // is the exact hash submitted with the queued record.
  state.draftClientRecordId = globalThis.crypto.randomUUID();
  state.draftIntegritySalt = generateSalt(32);
  state.draftCapturedAt = new Date().toISOString();
  state.draftConsent = { obtained: false, capturedAt: null, method: 'verbal_in_person' };
  state.draftLocation = null;
  state.locationError = null;
  state.draftReadings = [];
  state.draftPhotos = [];
  state.photoError = null;
  state.reviewHashPreview = null;
  state.captureMessage = null;
}

function captureCurrentPosition(): Promise<DraftLocation> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation is not supported on this device/browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(7)),
          longitude: Number(pos.coords.longitude.toFixed(7)),
          accuracyMeters: Number.isFinite(pos.coords.accuracy)
            ? Number(pos.coords.accuracy.toFixed(2))
            : null,
          capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location permission denied. Enable GPS or enter coordinates explicitly below.'));
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          reject(new Error('GPS position unavailable. Move outdoors or enter coordinates explicitly.'));
        } else {
          reject(new Error('Location request timed out. Retry GPS or enter coordinates explicitly.'));
        }
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

async function ensureFreshSession(): Promise<boolean> {
  if (!state.session) return false;
  if (
    state.session.refreshToken &&
    state.session.expiresAtMs &&
    state.session.expiresAtMs - Date.now() < 60_000 &&
    state.config?.supabaseAnonKey
  ) {
    try {
      const refreshed = await api.refreshSession(
        state.config.supabaseUrl,
        state.config.supabaseAnonKey,
        state.session.refreshToken,
      );
      state.session = refreshed;
      api.setAccessToken(refreshed.accessToken);
      await storage.saveSession(state.session, state.staff);
      syncEngine.clearAuthPause();
    } catch {
      return false;
    }
  }
  return true;
}

async function refreshAssignments(): Promise<void> {
  try {
    if (!(await ensureFreshSession())) return;
    const items = await api.listAssignments(1, 100);
    state.fields = items;
    await storage.saveAssignedFields(items);
  } catch {
    state.fields = await storage.listAssignedFields();
  }
}

async function refreshHistory(): Promise<void> {
  state.historyError = null;
  try {
    if (!(await ensureFreshSession())) return;
    const { items, total } = await api.listRecords(state.historyPage, 20);
    state.historyItems = items;
    state.historyTotal = total;
  } catch (error) {
    state.historyError = (error as Error).message;
  }
}

async function updateConnectivityUi(): Promise<void> {
  const snap = await syncEngine.getSnapshot();
  state.online = snap.online;
  const pill = el('connectivity-pill');
  if (snap.authRequired) {
    pill.className = 'pill pill-danger';
    pill.textContent = 'Auth Required';
  } else if (snap.syncing) {
    pill.className = 'pill pill-online';
    pill.textContent = 'Syncing...';
  } else if (snap.online) {
    pill.className = 'pill pill-online';
    pill.textContent = 'Online · Verified';
  } else {
    pill.className = 'pill pill-offline';
    pill.textContent = 'Offline Mode';
  }

  const badge = el('queue-badge');
  const waiting = snap.pendingCount + snap.failedCount;
  if (waiting > 0) {
    badge.textContent = String(waiting);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function updateHeaderAndNav(): void {
  const subtitle = el('staff-subtitle');
  subtitle.textContent = state.staff
    ? `${state.staff.partnerName} (${state.staff.role})`
    : 'Partner Field Staff';

  const nav = el('bottom-nav');
  if (state.session && state.staff && !state.twoFactorRequired) {
    nav.classList.remove('hidden');
  } else {
    nav.classList.add('hidden');
  }

  const buttons = nav.querySelectorAll<HTMLButtonElement>('[data-nav]');
  buttons.forEach((btn) => {
    const target = btn.dataset.nav;
    const active =
      target === state.view || (target === 'fields' && state.view === 'field-detail');
    btn.classList.toggle('active', active);
  });
}

function showView(view: ActiveView): void {
  state.view = view;
  const views: ActiveView[] = ['login', 'fields', 'field-detail', 'capture', 'queue', 'history'];
  for (const name of views) {
    el(`${name}-view`).classList.toggle('hidden', name !== view);
  }
  updateHeaderAndNav();
  void renderCurrentView();
}

async function renderCurrentView(): Promise<void> {
  await updateConnectivityUi();
  if (state.view === 'login') renderLoginView();
  else if (state.view === 'fields') renderFieldsView();
  else if (state.view === 'field-detail') renderFieldDetailView();
  else if (state.view === 'capture') await renderCaptureView();
  else if (state.view === 'queue') await renderQueueView();
  else if (state.view === 'history') renderHistoryView();
}

function renderLoginView(): void {
  const container = el('login-view');
  const anonKeyConfigured = Boolean(state.config?.supabaseAnonKey);

  if (state.twoFactorRequired) {
    container.innerHTML = `
      <div class="stack">
        <h2>Two-Factor Verification</h2>
        <p class="muted">Your partner staff account has 2FA enabled. Enter your 6-digit authenticator code or backup code.</p>
        ${state.loginError ? `<div class="alert alert-error">${escapeHtml(state.loginError)}</div>` : ''}
        <form id="twofa-form" class="stack">
          <div>
            <label for="twofa-code">Verification Code</label>
            <input id="twofa-code" type="text" autocomplete="one-time-code" required placeholder="123456" />
          </div>
          <label class="row" style="justify-content:flex-start;">
            <input id="twofa-backup" type="checkbox" />
            <span>Use recovery backup code</span>
          </label>
          <button type="submit" class="btn-primary" ${state.loginBusy ? 'disabled' : ''}>
            ${state.loginBusy ? 'Verifying...' : 'Verify & Continue'}
          </button>
          <button id="signout-btn" type="button" class="btn-secondary">Cancel</button>
        </form>
      </div>
    `;
    document.getElementById('twofa-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const code = (document.getElementById('twofa-code') as HTMLInputElement).value.trim();
      const isBackup = (document.getElementById('twofa-backup') as HTMLInputElement).checked;
      state.loginBusy = true;
      state.loginError = null;
      renderLoginView();
      try {
        await api.verifyTwoFactor(code, isBackup);
        const staff = await api.getStaffProfile();
        state.staff = staff;
        state.twoFactorRequired = false;
        await storage.saveSession(state.session, staff);
        await refreshAssignments();
        showView('fields');
      } catch (err) {
        state.loginError = (err as Error).message;
      } finally {
        state.loginBusy = false;
        if (state.view === 'login') renderLoginView();
      }
    });
    document.getElementById('signout-btn')?.addEventListener('click', () => void signOut());
    return;
  }

  container.innerHTML = `
    <div class="stack">
      <h2>Partner Staff Sign In</h2>
      <p class="muted">Sign in with your authorized Agronavis partner staff account to access assigned fields and offline capture.</p>
      ${state.loginError ? `<div class="alert alert-error">${escapeHtml(state.loginError)}</div>` : ''}
      ${
        !anonKeyConfigured
          ? `<div class="alert alert-warn">Server <code>SUPABASE_ANON_KEY</code> is not configured. Provide your project's public anon key or paste a valid staff bearer token in Advanced Settings below.</div>`
          : ''
      }
      <form id="login-form" class="stack">
        <div>
          <label for="login-email">Email</label>
          <input id="login-email" type="email" autocomplete="username" placeholder="staff@partner.org" />
        </div>
        <div>
          <label for="login-password">Password</label>
          <input id="login-password" type="password" autocomplete="current-password" placeholder="Password" />
        </div>
        <details>
          <summary class="muted" style="cursor:pointer;">Connection / Token Settings</summary>
          <div class="stack" style="margin-top:8px;">
            <div>
              <label for="login-anon-key">Supabase Public Anon Key (optional override)</label>
              <input id="login-anon-key" type="text" value="${escapeHtml(state.config?.supabaseAnonKey ?? '')}" placeholder="eyJ..." />
            </div>
            <div>
              <label for="login-bearer-token">Direct Staff Access Token (optional)</label>
              <input id="login-bearer-token" type="password" placeholder="Paste JWT access token" />
            </div>
          </div>
        </details>
        <button type="submit" class="btn-primary" ${state.loginBusy ? 'disabled' : ''}>
          ${state.loginBusy ? 'Signing in...' : 'Sign In'}
        </button>
      </form>
    </div>
  `;

  document.getElementById('login-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = (document.getElementById('login-email') as HTMLInputElement).value.trim();
    const password = (document.getElementById('login-password') as HTMLInputElement).value;
    const anonKey = (document.getElementById('login-anon-key') as HTMLInputElement).value.trim();
    const bearer = (document.getElementById('login-bearer-token') as HTMLInputElement).value.trim();

    state.loginBusy = true;
    state.loginError = null;
    renderLoginView();

    try {
      let session: AuthSession;
      if (bearer) {
        session = {
          accessToken: bearer,
          refreshToken: null,
          expiresAtMs: null,
          userId: '',
          email: email || null,
        };
      } else {
        if (!email || !password) {
          throw new Error('Enter both email and password, or provide a direct staff token.');
        }
        const supabaseUrl = state.config?.supabaseUrl;
        const keyToUse = anonKey || state.config?.supabaseAnonKey;
        if (!supabaseUrl || !keyToUse) {
          throw new Error('Supabase URL and public anon key are required for password sign-in.');
        }
        session = await api.signInWithPassword(supabaseUrl, keyToUse, email, password);
      }

      state.session = session;
      api.setAccessToken(session.accessToken);
      syncEngine.clearAuthPause();

      try {
        const staff = await api.getStaffProfile();
        state.staff = staff;
        state.session.userId = staff.userId;
        state.twoFactorRequired = false;
        await storage.saveSession(state.session, staff);
        await refreshAssignments();
        await syncEngine.syncPending();
        showView('fields');
      } catch (err) {
        if (err instanceof ApiError && err.code === 'TWO_FACTOR_REQUIRED') {
          state.twoFactorRequired = true;
          renderLoginView();
          return;
        }
        state.session = null;
        api.setAccessToken(null);
        throw err;
      }
    } catch (err) {
      state.loginError = (err as Error).message;
    } finally {
      state.loginBusy = false;
      if (state.view === 'login') renderLoginView();
    }
  });
}

function renderFieldsView(): void {
  const container = el('fields-view');
  const query = state.fieldSearch.trim().toLowerCase();
  const filtered = state.fields.filter((f) => {
    if (!query) return true;
    return (
      f.name.toLowerCase().includes(query) ||
      (f.district ?? '').toLowerCase().includes(query) ||
      (f.state ?? '').toLowerCase().includes(query)
    );
  });

  const listHtml =
    filtered.length === 0
      ? `<div class="card"><p class="muted">No assigned fields match your search. Pull/Refresh when online to sync field assignments.</p></div>`
      : filtered
          .map(
            (field) => `
      <div class="list-item stack">
        <div class="row">
          <div>
            <strong>${escapeHtml(field.name)}</strong>
            <div class="muted">${escapeHtml([field.district, field.state].filter(Boolean).join(', ') || 'Location unmapped')} · ${field.areaAcres} ac</div>
          </div>
          <button type="button" class="btn-secondary btn-sm" data-open-field="${escapeHtml(field.id)}">Open</button>
        </div>
      </div>
    `,
          )
          .join('');

  container.innerHTML = `
    <div class="card stack">
      <div class="row">
        <div>
          <h2>Assigned Fields</h2>
          <div class="muted">${escapeHtml(state.staff?.partnerName ?? '')} · ${state.fields.length} assigned</div>
        </div>
        <div class="row">
          <button id="refresh-fields-btn" type="button" class="btn-secondary btn-sm">Refresh</button>
          <button id="logout-btn" type="button" class="btn-danger btn-sm">Sign Out</button>
        </div>
      </div>
      <input id="field-search-input" type="search" placeholder="Search assigned fields..." value="${escapeHtml(state.fieldSearch)}" />
    </div>
    ${listHtml}
  `;

  document.getElementById('field-search-input')?.addEventListener('input', (ev) => {
    state.fieldSearch = (ev.target as HTMLInputElement).value;
    renderFieldsView();
    const input = document.getElementById('field-search-input') as HTMLInputElement | null;
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });
  document.getElementById('refresh-fields-btn')?.addEventListener('click', async () => {
    await refreshAssignments();
    renderFieldsView();
  });
  document.getElementById('logout-btn')?.addEventListener('click', () => void signOut());
  container.querySelectorAll<HTMLButtonElement>('[data-open-field]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = state.fields.find((f) => f.id === btn.dataset.openField) ?? null;
      if (found) {
        state.selectedField = found;
        showView('field-detail');
      }
    });
  });
}

function renderFieldDetailView(): void {
  const container = el('field-detail-view');
  const field = state.selectedField;
  if (!field) {
    showView('fields');
    return;
  }

  container.innerHTML = `
    <div class="card stack">
      <div class="row">
        <h2>${escapeHtml(field.name)}</h2>
        <button id="back-to-fields-btn" type="button" class="btn-secondary btn-sm">Back</button>
      </div>
      <div class="muted">Field ID: <span class="mono">${escapeHtml(field.id)}</span></div>
      <div class="muted">Area: ${field.areaAcres} acres${field.areaHectares ? ` (${field.areaHectares} ha)` : ''}</div>
      <div class="muted">Region: ${escapeHtml([field.district, field.state].filter(Boolean).join(', ') || 'Unknown')}</div>
      <div class="muted">Center Coordinates: ${
        field.centerLatitude != null && field.centerLongitude != null
          ? `${field.centerLatitude}, ${field.centerLongitude}`
          : 'Not set'
      }</div>
      <div class="muted">Assigned: ${escapeHtml(new Date(field.assignedAt).toLocaleString())}${
        field.expiresAt ? ` · Expires ${escapeHtml(new Date(field.expiresAt).toLocaleDateString())}` : ''
      }</div>
      <button id="start-capture-btn" type="button" class="btn-primary">Start Field Record Capture</button>
    </div>
  `;

  document.getElementById('back-to-fields-btn')?.addEventListener('click', () => showView('fields'));
  document.getElementById('start-capture-btn')?.addEventListener('click', () => {
    resetDraft(field);
    showView('capture');
  });
}

async function renderCaptureView(): Promise<void> {
  const container = el('capture-view');

  if (!state.selectedField) {
    if (state.fields.length === 0) {
      container.innerHTML = `
        <div class="card stack">
          <h2>Field Capture</h2>
          <p class="muted">No assigned fields available. Refresh assigned fields when online.</p>
          <button id="go-fields-btn" type="button" class="btn-secondary">Back to Fields</button>
        </div>
      `;
      document.getElementById('go-fields-btn')?.addEventListener('click', () => showView('fields'));
      return;
    }

    container.innerHTML = `
      <div class="card stack">
        <h2>Select Assigned Field</h2>
        <select id="capture-field-select">
          ${state.fields
            .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)} (${f.areaAcres} ac)</option>`)
            .join('')}
        </select>
        <button id="choose-field-btn" type="button" class="btn-primary">Continue</button>
      </div>
    `;
    document.getElementById('choose-field-btn')?.addEventListener('click', () => {
      const id = (document.getElementById('capture-field-select') as HTMLSelectElement).value;
      const found = state.fields.find((f) => f.id === id) ?? null;
      resetDraft(found);
      void renderCaptureView();
    });
    return;
  }

  const field = state.selectedField;
  const stepNames = ['1. Consent', '2. GPS', '3. Tube', '4. Photos', '5. Review'];
  const stepperHtml = stepNames
    .map((label, idx) => {
      const num = (idx + 1) as CaptureStep;
      const cls =
        num === state.captureStep
          ? 'step-tab active'
          : num < state.captureStep
            ? 'step-tab done'
            : 'step-tab';
      return `<button type="button" class="${cls}" data-step="${num}">${label}</button>`;
    })
    .join('');

  const msgHtml = state.captureMessage
    ? `<div class="alert alert-${state.captureMessage.kind}">${escapeHtml(state.captureMessage.text)}</div>`
    : '';

  let bodyHtml = '';

  if (state.captureStep === 1) {
    bodyHtml = `
      <div class="stack">
        <h3>Farmer Consent Capture</h3>
        <p class="muted">Affirmative consent is mandatory before any field record can be queued or submitted.</p>
        <label class="row" style="justify-content:flex-start; background:#f7faf8; padding:12px; border-radius:10px; border:1px solid var(--line);">
          <input id="consent-checkbox" type="checkbox" ${state.draftConsent.obtained ? 'checked' : ''} />
          <span>Farmer explicitly gave affirmative consent for this visit, water-tube readings, and geotagged photos.</span>
        </label>
        <div>
          <label for="consent-method">Consent Method</label>
          <select id="consent-method">
            <option value="verbal_in_person" ${state.draftConsent.method === 'verbal_in_person' ? 'selected' : ''}>Verbal (In-person witness)</option>
            <option value="written_form" ${state.draftConsent.method === 'written_form' ? 'selected' : ''}>Signed paper consent form</option>
            <option value="digital_ack" ${state.draftConsent.method === 'digital_ack' ? 'selected' : ''}>Digital screen acknowledgement</option>
          </select>
        </div>
        ${
          state.draftConsent.obtained && state.draftConsent.capturedAt
            ? `<div class="alert alert-ok">Consent recorded at ${escapeHtml(new Date(state.draftConsent.capturedAt).toLocaleString())} (${escapeHtml(state.draftConsent.method)}).</div>`
            : `<div class="alert alert-warn">Consent not yet confirmed.</div>`
        }
        <button id="step1-next" type="button" class="btn-primary" ${!state.draftConsent.obtained ? 'disabled' : ''}>
          Next: Field Location
        </button>
      </div>
    `;
  } else if (state.captureStep === 2) {
    bodyHtml = `
      <div class="stack">
        <h3>Field Location Capture</h3>
        <p class="muted">Capture live GPS coordinates at the field. If GPS is unavailable or denied, retry or explicitly enter verified coordinates.</p>
        <button id="capture-gps-btn" type="button" class="btn-primary">Capture Device GPS</button>
        ${state.locationError ? `<div class="alert alert-warn">${escapeHtml(state.locationError)}</div>` : ''}
        ${
          state.draftLocation
            ? `<div class="alert alert-ok">
                Captured: ${state.draftLocation.latitude}, ${state.draftLocation.longitude}
                (accuracy: ${state.draftLocation.accuracyMeters ?? 'unknown'} m)<br/>
                Timestamp: ${escapeHtml(state.draftLocation.capturedAt)}
              </div>`
            : ''
        }
        <details>
          <summary class="muted" style="cursor:pointer;">Manual coordinate fallback (only when device GPS is unavailable)</summary>
          <div class="stack" style="margin-top:8px;">
            <div>
              <label for="manual-lat">Latitude (-90 to 90)</label>
              <input id="manual-lat" type="number" step="0.000001" value="${state.draftLocation?.latitude ?? ''}" />
            </div>
            <div>
              <label for="manual-lng">Longitude (-180 to 180)</label>
              <input id="manual-lng" type="number" step="0.000001" value="${state.draftLocation?.longitude ?? ''}" />
            </div>
            <button id="apply-manual-gps-btn" type="button" class="btn-secondary">Confirm Manual Coordinates</button>
          </div>
        </details>
        <div class="row">
          <button id="step2-prev" type="button" class="btn-secondary">Back</button>
          <button id="step2-next" type="button" class="btn-primary" ${!state.draftLocation ? 'disabled' : ''}>
            Next: Water-Tube Readings
          </button>
        </div>
      </div>
    `;
  } else if (state.captureStep === 3) {
    const readingsListHtml =
      state.draftReadings.length === 0
        ? `<div class="muted">No readings added yet. Add at least one water-tube reading or observation below.</div>`
        : state.draftReadings
            .map(
              (r, idx) => `
          <div class="list-item row">
            <div>
              <strong>${escapeHtml(r.readingType)}</strong>: ${r.value} ${escapeHtml(r.unit)}
              <div class="muted">${escapeHtml(new Date(r.capturedAt).toLocaleString())}</div>
            </div>
            <button type="button" class="btn-danger btn-sm" data-remove-reading="${idx}">Remove</button>
          </div>
        `,
            )
            .join('');

    bodyHtml = `
      <div class="stack">
        <h3>Water-Tube Readings</h3>
        <form id="add-reading-form" class="stack">
          <div>
            <label for="reading-type">Reading Type</label>
            <select id="reading-type">
              <option value="water_tube_depth">water_tube_depth</option>
              <option value="standing_water_level">standing_water_level</option>
              <option value="soil_moisture_observation">soil_moisture_observation</option>
            </select>
          </div>
          <div class="row">
            <div style="flex:1;">
              <label for="reading-value">Numeric Value</label>
              <input id="reading-value" type="number" step="0.01" required placeholder="e.g. -5.5 or 12" />
            </div>
            <div style="width:110px;">
              <label for="reading-unit">Unit</label>
              <select id="reading-unit">
                <option value="cm">cm</option>
                <option value="mm">mm</option>
                <option value="m">m</option>
                <option value="inch">inch</option>
              </select>
            </div>
          </div>
          <div>
            <label for="reading-note">Metadata / Tube Note (optional)</label>
            <input id="reading-note" type="text" maxlength="200" placeholder="e.g. Tube #1 north bund" />
          </div>
          <button type="submit" class="btn-secondary">Add Reading</button>
        </form>
        <div class="stack">${readingsListHtml}</div>
        <div class="row">
          <button id="step3-prev" type="button" class="btn-secondary">Back</button>
          <button id="step3-next" type="button" class="btn-primary" ${state.draftReadings.length === 0 ? 'disabled' : ''}>Next: Geotagged Photos</button>
        </div>
      </div>
    `;
  } else if (state.captureStep === 4) {
    const photosHtml =
      state.draftPhotos.length === 0
        ? `<div class="muted">No photos attached yet. Capture a field/water-tube photo below (optional or required per visit).</div>`
        : state.draftPhotos
            .map(
              (p, idx) => `
          <div class="list-item row">
            <div class="row">
              <img src="${escapeHtml(p.previewUrl)}" alt="Captured field evidence" class="photo-thumb" />
              <div>
                <div class="mono">${escapeHtml(p.metadata.localPhotoId)}</div>
                <div class="muted">${escapeHtml(p.metadata.contentType)} · ${p.metadata.latitude}, ${p.metadata.longitude}</div>
                <div class="mono">SHA-256: ${escapeHtml(p.metadata.checksum.slice(0, 16))}...</div>
              </div>
            </div>
            <button type="button" class="btn-danger btn-sm" data-remove-photo="${idx}">Remove</button>
          </div>
        `,
            )
            .join('');

    bodyHtml = `
      <div class="stack">
        <h3>Geotagged Photo Capture</h3>
        <p class="muted">Accepted: JPEG, PNG, WebP (max 10 MB). SHA-256 checksum and GPS coordinates are bound to each photo.</p>
        ${state.photoError ? `<div class="alert alert-error">${escapeHtml(state.photoError)}</div>` : ''}
        <input id="photo-file-input" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" />
        <div class="stack">${photosHtml}</div>
        <div class="row">
          <button id="step4-prev" type="button" class="btn-secondary">Back</button>
          <button id="step4-next" type="button" class="btn-primary">Next: Review & Queue</button>
        </div>
      </div>
    `;
  } else {
    let previewText = state.reviewHashPreview;
    if (!previewText && state.draftConsent.obtained && state.draftConsent.capturedAt && state.draftLocation) {
      try {
        const preview = await buildSignedFieldRecordPayload({
          clientRecordId: state.draftClientRecordId,
          integritySalt: state.draftIntegritySalt,
          fieldId: field.id,
          consent: state.draftConsent,
          readings: state.draftReadings,
          photos: state.draftPhotos.map((p) => p.metadata),
          capturedAt: state.draftCapturedAt,
          location: state.draftLocation,
        });
        previewText = preview.integrity.hash;
        state.reviewHashPreview = previewText;
      } catch {
        previewText = null;
      }
    }

    bodyHtml = `
      <div class="stack">
        <h3>Review & Offline Save</h3>
        <div class="list-item stack">
          <div><strong>Field:</strong> ${escapeHtml(field.name)}</div>
          <div><strong>Consent:</strong> ${state.draftConsent.obtained ? 'Obtained' : 'Missing'} (${escapeHtml(state.draftConsent.method)})</div>
          <div><strong>Location:</strong> ${
            state.draftLocation
              ? `${state.draftLocation.latitude}, ${state.draftLocation.longitude}`
              : 'Missing'
          }</div>
          <div><strong>Water-Tube Readings:</strong> ${state.draftReadings.length}</div>
          <div><strong>Geotagged Photos:</strong> ${state.draftPhotos.length}</div>
          <div class="mono"><strong>SHA-256 Preview:</strong> ${escapeHtml(previewText ?? 'Incomplete record')}</div>
        </div>
        <div class="row">
          <button id="step5-prev" type="button" class="btn-secondary">Back</button>
          <button id="save-offline-btn" type="button" class="btn-secondary">Save Offline Only</button>
          <button id="save-sync-btn" type="button" class="btn-primary">Save & Sync Now</button>
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="card stack">
      <div class="row">
        <div>
          <h2>Capture: ${escapeHtml(field.name)}</h2>
          <div class="muted">Offline-ready · Salted SHA-256</div>
        </div>
        <button id="change-field-btn" type="button" class="btn-secondary btn-sm">Change Field</button>
      </div>
      <div class="stepper">${stepperHtml}</div>
      ${msgHtml}
      ${bodyHtml}
    </div>
  `;

  document.getElementById('change-field-btn')?.addEventListener('click', () => {
    resetDraft(null);
    void renderCaptureView();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.captureStep = Number(btn.dataset.step) as CaptureStep;
      void renderCaptureView();
    });
  });

  // Step 1 events
  document.getElementById('consent-checkbox')?.addEventListener('change', (ev) => {
    const checked = (ev.target as HTMLInputElement).checked;
    state.draftConsent.obtained = checked;
    state.draftConsent.capturedAt = checked ? new Date().toISOString() : null;
    void renderCaptureView();
  });
  document.getElementById('consent-method')?.addEventListener('change', (ev) => {
    state.draftConsent.method = (ev.target as HTMLSelectElement).value;
    void renderCaptureView();
  });
  document.getElementById('step1-next')?.addEventListener('click', () => {
    state.captureStep = 2;
    void renderCaptureView();
  });

  // Step 2 events
  document.getElementById('capture-gps-btn')?.addEventListener('click', async () => {
    state.locationError = null;
    try {
      state.draftLocation = await captureCurrentPosition();
    } catch (err) {
      state.locationError = (err as Error).message;
    }
    void renderCaptureView();
  });
  document.getElementById('apply-manual-gps-btn')?.addEventListener('click', () => {
    const lat = Number((document.getElementById('manual-lat') as HTMLInputElement).value);
    const lng = Number((document.getElementById('manual-lng') as HTMLInputElement).value);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      state.locationError = 'Enter valid latitude (-90..90) and longitude (-180..180).';
    } else {
      state.locationError = null;
      state.draftLocation = {
        latitude: Number(lat.toFixed(7)),
        longitude: Number(lng.toFixed(7)),
        accuracyMeters: null,
        capturedAt: new Date().toISOString(),
      };
    }
    void renderCaptureView();
  });
  document.getElementById('step2-prev')?.addEventListener('click', () => {
    state.captureStep = 1;
    void renderCaptureView();
  });
  document.getElementById('step2-next')?.addEventListener('click', () => {
    state.captureStep = 3;
    void renderCaptureView();
  });

  // Step 3 events
  document.getElementById('add-reading-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const readingType = (document.getElementById('reading-type') as HTMLSelectElement).value;
    const value = Number((document.getElementById('reading-value') as HTMLInputElement).value);
    const unit = (document.getElementById('reading-unit') as HTMLSelectElement).value;
    const note = (document.getElementById('reading-note') as HTMLInputElement).value.trim();
    if (!Number.isFinite(value)) return;
    state.draftReadings.push({
      readingType,
      value,
      unit,
      capturedAt: new Date().toISOString(),
      ...(note ? { metadata: { note } } : {}),
    });
    state.reviewHashPreview = null;
    void renderCaptureView();
  });
  container.querySelectorAll<HTMLButtonElement>('[data-remove-reading]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.draftReadings.splice(Number(btn.dataset.removeReading), 1);
      state.reviewHashPreview = null;
      void renderCaptureView();
    });
  });
  document.getElementById('step3-prev')?.addEventListener('click', () => {
    state.captureStep = 2;
    void renderCaptureView();
  });
  document.getElementById('step3-next')?.addEventListener('click', () => {
    state.captureStep = 4;
    void renderCaptureView();
  });

  // Step 4 events
  document.getElementById('photo-file-input')?.addEventListener('change', async (ev) => {
    state.photoError = null;
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      state.photoError = 'Only JPEG, PNG, and WebP images are supported.';
      void renderCaptureView();
      return;
    }
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      state.photoError = 'Photo must be between 1 byte and 10 MB.';
      void renderCaptureView();
      return;
    }

    let photoLoc = state.draftLocation;
    let locationIsFresh = false;
    try {
      photoLoc = await captureCurrentPosition();
      locationIsFresh = true;
    } catch {
      if (!photoLoc) {
        state.photoError =
          'Geolocation unavailable for photo tagging. Capture or confirm field location in Step 2 first.';
        void renderCaptureView();
        return;
      }
    }

    // Preserve the GPS fix timestamp when available; only fall back to the
    // browser clock if the photo had to reuse the field location captured earlier.
    const photoCapturedAt = locationIsFresh
      ? photoLoc.capturedAt
      : new Date().toISOString();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const checksum = await sha256Hex(bytes);
    const localPhotoId = `photo_${globalThis.crypto.randomUUID()}`;
    const previewUrl = URL.createObjectURL(file);

    state.draftPhotos.push({
      blob: file,
      previewUrl,
      metadata: {
        localPhotoId,
        capturedAt: photoCapturedAt,
        latitude: photoLoc.latitude,
        longitude: photoLoc.longitude,
        accuracyMeters: photoLoc.accuracyMeters,
        contentType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
        checksum,
      },
    });
    state.reviewHashPreview = null;
    void renderCaptureView();
  });
  container.querySelectorAll<HTMLButtonElement>('[data-remove-photo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removePhoto);
      const removed = state.draftPhotos.splice(idx, 1)[0];
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      state.reviewHashPreview = null;
      void renderCaptureView();
    });
  });
  document.getElementById('step4-prev')?.addEventListener('click', () => {
    state.captureStep = 3;
    void renderCaptureView();
  });
  document.getElementById('step4-next')?.addEventListener('click', () => {
    state.captureStep = 5;
    void renderCaptureView();
  });

  // Step 5 events
  document.getElementById('step5-prev')?.addEventListener('click', () => {
    state.captureStep = 4;
    void renderCaptureView();
  });
  const saveRecord = async (syncNow: boolean) => {
    state.captureMessage = null;
    try {
      const photoInputs: QueuedPhotoInput[] = state.draftPhotos.map((p) => ({
        localPhotoId: p.metadata.localPhotoId,
        contentType: p.metadata.contentType,
        checksum: p.metadata.checksum,
        blob: p.blob,
      }));
      const queued = await syncEngine.enqueueRecord(
        {
          clientRecordId: state.draftClientRecordId,
          integritySalt: state.draftIntegritySalt,
          fieldId: field.id,
          consent: state.draftConsent,
          readings: state.draftReadings,
          photos: state.draftPhotos.map((p) => p.metadata),
          capturedAt: state.draftCapturedAt,
          location: state.draftLocation,
        },
        field.name,
        photoInputs,
      );
      resetDraft(null);
      if (syncNow) {
        void syncEngine.syncPending({ force: true, clientRecordId: queued.clientRecordId });
      }
      showView('queue');
    } catch (err) {
      state.captureMessage = { kind: 'error', text: (err as Error).message };
      void renderCaptureView();
    }
  };
  document.getElementById('save-offline-btn')?.addEventListener('click', () => void saveRecord(false));
  document.getElementById('save-sync-btn')?.addEventListener('click', () => void saveRecord(true));
}

async function renderQueueView(): Promise<void> {
  const container = el('queue-view');
  const [records, snap] = await Promise.all([storage.listRecords(), syncEngine.getSnapshot()]);

  const itemsHtml =
    records.length === 0
      ? `<div class="card"><p class="muted">Offline queue is empty. Captured records appear here immediately and survive browser restarts.</p></div>`
      : records
          .map((item: LocalQueuedRecord) => {
            const totalPhotos = item.photoProgress.length;
            const uploadedPhotos = item.photoProgress.filter((p) => p.uploaded).length;
            const stepsTotal = 1 + totalPhotos;
            const stepsDone = (item.serverRecordId ? 1 : 0) + uploadedPhotos;
            const pct = Math.round((stepsDone / stepsTotal) * 100);

            const statusBadge =
              item.status === 'synced'
                ? 'alert-ok'
                : item.status === 'failed' || item.status === 'conflict'
                  ? 'alert-error'
                  : 'alert-warn';

            return `
          <div class="list-item stack">
            <div class="row">
              <div>
                <strong>${escapeHtml(item.fieldName)}</strong>
                <div class="mono">${escapeHtml(item.clientRecordId)}</div>
              </div>
              <span class="pill ${statusBadge}">${escapeHtml(item.status.toUpperCase())}</span>
            </div>
            <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
            <div class="muted">
              Progress: ${stepsDone}/${stepsTotal} · Readings: ${item.payload.readings.length} · Photos: ${uploadedPhotos}/${totalPhotos}
              ${item.retryCount > 0 ? ` · Retries: ${item.retryCount}` : ''}
            </div>
            ${
              item.lastError
                ? `<div class="alert alert-error">${escapeHtml(item.lastError)}</div>`
                : ''
            }
            <div class="row">
              ${
                item.status !== 'synced' && item.status !== 'conflict'
                  ? `<button type="button" class="btn-primary btn-sm" data-retry-id="${escapeHtml(item.clientRecordId)}">Retry Now</button>`
                  : ''
              }
              <button type="button" class="btn-danger btn-sm" data-delete-local="${escapeHtml(item.clientRecordId)}">Remove Local</button>
            </div>
          </div>
        `;
          })
          .join('');

  container.innerHTML = `
    <div class="card stack">
      <div class="row">
        <div>
          <h2>Offline Queue & Sync</h2>
          <div class="muted">
            Pending: ${snap.pendingCount} · Failed: ${snap.failedCount} · Synced: ${snap.syncedCount}
          </div>
        </div>
        <button id="sync-all-btn" type="button" class="btn-primary btn-sm" ${snap.syncing ? 'disabled' : ''}>
          ${snap.syncing ? 'Syncing...' : 'Sync All Now'}
        </button>
      </div>
      ${
        snap.authRequired
          ? `<div class="alert alert-error row">
              <span>Authentication expired. Sign in again to upload queued records.</span>
              <button id="reauth-btn" type="button" class="btn-primary btn-sm">Sign In</button>
            </div>`
          : ''
      }
    </div>
    ${itemsHtml}
  `;

  document.getElementById('sync-all-btn')?.addEventListener('click', () => {
    void syncEngine.syncPending({ force: true });
  });
  document.getElementById('reauth-btn')?.addEventListener('click', () => {
    state.session = null;
    api.setAccessToken(null);
    showView('login');
  });
  container.querySelectorAll<HTMLButtonElement>('[data-retry-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void syncEngine.syncPending({ force: true, clientRecordId: btn.dataset.retryId });
    });
  });
  container.querySelectorAll<HTMLButtonElement>('[data-delete-local]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteLocal!;
      await storage.deletePhotosForRecord(id);
      await storage.deleteRecord(id);
      await renderQueueView();
      await updateConnectivityUi();
    });
  });
}

function renderHistoryView(): void {
  const container = el('history-view');
  const detailHtml = state.selectedRemoteRecord
    ? `
    <div class="card stack">
      <div class="row">
        <h3>Record Detail</h3>
        <button id="close-detail-btn" type="button" class="btn-secondary btn-sm">Close</button>
      </div>
      <div class="mono">ID: ${escapeHtml(state.selectedRemoteRecord.id)}</div>
      <div class="mono">Client ID: ${escapeHtml(state.selectedRemoteRecord.clientRecordId)}</div>
      <div><strong>Sync Status:</strong> ${escapeHtml(state.selectedRemoteRecord.syncStatus)}</div>
      <div><strong>Consent:</strong> ${state.selectedRemoteRecord.consent.obtained ? 'Obtained' : 'Missing'} (${escapeHtml(state.selectedRemoteRecord.consent.method ?? '-')})</div>
      <div><strong>Readings:</strong> ${state.selectedRemoteRecord.readings.length}</div>
      ${state.selectedRemoteRecord.readings
        .map((r) => `<div class="muted">· ${escapeHtml(r.readingType)}: ${r.value} ${escapeHtml(r.unit)}</div>`)
        .join('')}
      <div><strong>Photos:</strong> ${state.selectedRemoteRecord.photos.length}</div>
      ${state.selectedRemoteRecord.photos
        .map((p) => `<div class="muted">· ${escapeHtml(p.localPhotoId)} (${escapeHtml(p.uploadStatus)})</div>`)
        .join('')}
      <div class="mono">Hash: ${escapeHtml(state.selectedRemoteRecord.integrity.hash)} (Salt private on server)</div>
    </div>
  `
    : '';

  const listHtml =
    state.historyItems.length === 0
      ? `<div class="card"><p class="muted">No synced server records loaded yet.</p></div>`
      : state.historyItems
          .map(
            (r) => `
      <div class="list-item row">
        <div>
          <strong>${escapeHtml(new Date(r.capturedAt).toLocaleString())}</strong>
          <div class="mono">${escapeHtml(r.clientRecordId)}</div>
          <div class="muted">Status: ${escapeHtml(r.syncStatus)} · Readings: ${r.readings.length} · Photos: ${r.photos.length}</div>
        </div>
        <button type="button" class="btn-secondary btn-sm" data-inspect-record="${escapeHtml(r.id)}">Inspect</button>
      </div>
    `,
          )
          .join('');

  container.innerHTML = `
    <div class="card stack">
      <div class="row">
        <div>
          <h2>Record History</h2>
          <div class="muted">Total on server: ${state.historyTotal} · Page ${state.historyPage}</div>
        </div>
        <button id="refresh-history-btn" type="button" class="btn-secondary btn-sm">Refresh</button>
      </div>
      ${state.historyError ? `<div class="alert alert-error">${escapeHtml(state.historyError)}</div>` : ''}
      <div class="row">
        <button id="hist-prev-btn" type="button" class="btn-secondary btn-sm" ${state.historyPage <= 1 ? 'disabled' : ''}>Prev</button>
        <button id="hist-next-btn" type="button" class="btn-secondary btn-sm" ${state.historyPage * 20 >= state.historyTotal ? 'disabled' : ''}>Next</button>
      </div>
    </div>
    ${detailHtml}
    ${listHtml}
  `;

  document.getElementById('refresh-history-btn')?.addEventListener('click', async () => {
    await refreshHistory();
    renderHistoryView();
  });
  document.getElementById('hist-prev-btn')?.addEventListener('click', async () => {
    state.historyPage = Math.max(1, state.historyPage - 1);
    await refreshHistory();
    renderHistoryView();
  });
  document.getElementById('hist-next-btn')?.addEventListener('click', async () => {
    state.historyPage += 1;
    await refreshHistory();
    renderHistoryView();
  });
  document.getElementById('close-detail-btn')?.addEventListener('click', () => {
    state.selectedRemoteRecord = null;
    renderHistoryView();
  });
  container.querySelectorAll<HTMLButtonElement>('[data-inspect-record]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedRemoteRecord =
        state.historyItems.find((item) => item.id === btn.dataset.inspectRecord) ?? null;
      renderHistoryView();
    });
  });
}

async function signOut(): Promise<void> {
  state.session = null;
  state.staff = null;
  state.twoFactorRequired = false;
  state.fields = [];
  api.setAccessToken(null);
  await storage.saveSession(null, null);
  showView('login');
}

async function bootstrap(): Promise<void> {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/field-app/sw.js', { scope: '/field-app/' }).catch(() => undefined);
  }

  el('bottom-nav').addEventListener('click', (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-nav]');
    const nav = target?.dataset.nav as ActiveView | undefined;
    if (!nav) return;
    if (nav === 'history') {
      void refreshHistory().then(() => showView('history'));
    } else {
      showView(nav);
    }
  });

  syncEngine.onChange(() => {
    void updateConnectivityUi();
    if (state.view === 'queue') {
      void renderQueueView();
    }
  });

  window.addEventListener('online', () => {
    // Connectivity returned: make an immediate attempt, but keep the auth pause
    // and non-retryable failure states intact.
    void syncEngine.syncPending({ ignoreBackoff: true });
  });
  window.addEventListener('offline', () => {
    void syncEngine.verifyConnectivity();
  });
  setInterval(() => {
    if (state.session && state.staff && !state.twoFactorRequired) {
      void syncEngine.syncPending();
    }
  }, 15_000);

  try {
    state.config = await api.loadConfig();
  } catch {
    state.config = null;
  }

  const saved = await storage.loadSession();
  state.fields = await storage.listAssignedFields();

  if (saved.session && saved.staff) {
    state.session = saved.session;
    state.staff = saved.staff;
    api.setAccessToken(saved.session.accessToken);
    showView('fields');
    void syncEngine.verifyConnectivity().then(async (reachable) => {
      if (reachable) {
        await refreshAssignments();
        await syncEngine.syncPending();
        if (state.view === 'fields') renderFieldsView();
      }
    });
  } else {
    showView('login');
    void syncEngine.verifyConnectivity();
  }
}

void bootstrap();
