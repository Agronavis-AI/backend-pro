import axios from 'axios';
import https from 'node:https';
import type {
  DrainageReport,
  PartnerFieldMonitoringItem,
  PartnerMonitoringFeed,
  Sentinel1Reading,
  WaterFlag,
} from '@agronavis/shared-types';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { db } from '../../config/supabase';
import { bboxOf, type Ring } from './polygon';

export const COPERNICUS_ATTRIBUTION = 'Contains modified Copernicus Sentinel data';

const CDSE_TOKEN_URL =
  'https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token';
const CDSE_STAC_URL = 'https://catalogue.dataspace.copernicus.eu/stac/search';
const CDSE_STATS_URL = 'https://sh.dataspace.copernicus.eu/api/v1/statistics';

/** Render has no IPv6 route out; pin IPv4 like ndvi.service.ts and fires.service.ts. */
const agent = new https.Agent({ family: 4, keepAlive: true });

const S1_EVALSCRIPT = `//VERSION=3
function setup() {
  return {
    input: [{ bands: ["VV", "VH", "dataMask"] }],
    output: [
      { id: "vv", bands: 1, sampleType: "FLOAT32" },
      { id: "vh", bands: 1, sampleType: "FLOAT32" },
      { id: "dataMask", bands: 1 }
    ]
  };
}
function evaluatePixel(sample) {
  return { vv: [sample.VV], vh: [sample.VH], dataMask: [sample.dataMask] };
}`;

export interface S1Thresholds {
  floodedVvMaxDb: number;
  floodedVhMaxDb: number;
  drainedVvMinDb: number;
  drainedVhMinDb: number;
  minPixels: number;
}

export function defaultThresholds(): S1Thresholds {
  return {
    floodedVvMaxDb: env.S1_FLOODED_VV_MAX_DB ?? -14.0,
    floodedVhMaxDb: env.S1_FLOODED_VH_MAX_DB ?? -21.0,
    drainedVvMinDb: env.S1_DRAINED_VV_MIN_DB ?? -11.5,
    drainedVhMinDb: env.S1_DRAINED_VH_MIN_DB ?? -18.5,
    minPixels: env.S1_MIN_PIXELS ?? 4,
  };
}

export function linearToDb(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 0) {
    throw new Error(`Backscatter linear value must be positive, got ${linear}`);
  }
  return Math.round(10 * Math.log10(linear) * 1000) / 1000;
}

/** Classify a Sentinel-1 pass into flooded, drained, transitional, or low_pixel_count. */
export function classifyWaterPass(
  vvDb: number,
  vhDb: number,
  pixels: number,
  thresholds: S1Thresholds = defaultThresholds(),
): WaterFlag {
  if (pixels < thresholds.minPixels) return 'low_pixel_count';
  if (vvDb <= thresholds.floodedVvMaxDb && vhDb <= thresholds.floodedVhMaxDb) return 'flooded';
  if (vvDb >= thresholds.drainedVvMinDb && vhDb >= thresholds.drainedVhMinDb) return 'drained';
  return 'transitional';
}

/**
 * Flag a drainage event when a pass is drained and follows a flooded or
 * transitional pass (or marks the start of an active drained state).
 */
export function isDrainageEvent(current: WaterFlag, previous: WaterFlag | null): boolean {
  if (current !== 'drained') return false;
  return previous === null || previous === 'flooded' || previous === 'transitional';
}

export function hasCdseCredentials(): boolean {
  return Boolean(
    (env.CDSE_CLIENT_ID && env.CDSE_CLIENT_SECRET) || (env.CDSE_USERNAME && env.CDSE_PASSWORD),
  );
}

async function authenticateCdse(): Promise<string> {
  const form = new URLSearchParams();
  if (env.CDSE_CLIENT_ID && env.CDSE_CLIENT_SECRET) {
    form.set('grant_type', 'client_credentials');
    form.set('client_id', env.CDSE_CLIENT_ID);
    form.set('client_secret', env.CDSE_CLIENT_SECRET);
  } else if (env.CDSE_USERNAME && env.CDSE_PASSWORD) {
    form.set('grant_type', 'password');
    form.set('client_id', 'cdse-public');
    form.set('username', env.CDSE_USERNAME);
    form.set('password', env.CDSE_PASSWORD);
  } else {
    throw new Error('CDSE credentials are not configured');
  }

  const { data } = await axios.post<{ access_token?: string }>(CDSE_TOKEN_URL, form.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 25_000,
    httpsAgent: agent,
  });

  if (!data.access_token) throw new Error('CDSE token response missing access_token');
  return data.access_token;
}

interface S1StacScene {
  id: string;
  date: string;
  orbit: string | null;
}

async function searchRecentScenes(ring: Ring, days: number): Promise<Map<string, S1StacScene>> {
  const [minLon, minLat, maxLon, maxLat] = bboxOf(ring);
  const from = new Date(Date.now() - days * 86_400_000).toISOString();
  const to = new Date().toISOString();

  const { data } = await axios.post<{
    features?: { id?: string; properties?: Record<string, unknown> }[];
  }>(
    CDSE_STAC_URL,
    {
      collections: ['sentinel-1-grd'],
      bbox: [minLon, minLat, maxLon, maxLat],
      datetime: `${from}/${to}`,
      limit: 50,
    },
    { timeout: 25_000, httpsAgent: agent },
  );

  const byDate = new Map<string, S1StacScene>();
  for (const f of data.features ?? []) {
    const id = String(f.id ?? '');
    const date = String(f.properties?.datetime ?? '').slice(0, 10);
    const orbitRaw = f.properties?.['sat:orbit_state'];
    if (id && date && !byDate.has(date)) {
      byDate.set(date, { id, date, orbit: orbitRaw ? String(orbitRaw) : null });
    }
  }
  return byDate;
}

export interface FetchedS1Pass {
  date: string;
  vvDb: number;
  vhDb: number;
  vhVvDb: number;
  pixels: number;
  sceneId: string;
  orbitDirection: string | null;
}

interface StatsBucket {
  interval?: { from?: string };
  outputs?: {
    vv?: { bands?: { B0?: { stats?: { mean?: number; sampleCount?: number; noDataCount?: number } } } };
    vh?: { bands?: { B0?: { stats?: { mean?: number; sampleCount?: number; noDataCount?: number } } } };
  };
}

/** Fetch recent Sentinel-1 VV/VH passes over a GeoJSON Polygon via CDSE. */
export async function fetchRecentS1Passes(
  ring: Ring,
  days = 14,
): Promise<FetchedS1Pass[]> {
  const token = await authenticateCdse();
  const scenes = await searchRecentScenes(ring, days);
  const from = new Date(Date.now() - days * 86_400_000).toISOString();
  const to = new Date().toISOString();

  const { data } = await axios.post<{ data?: StatsBucket[] }>(
    CDSE_STATS_URL,
    {
      input: {
        bounds: { geometry: { type: 'Polygon', coordinates: [ring] } },
        data: [
          {
            type: 'sentinel-1-grd',
            dataFilter: { acquisitionMode: 'IW', polarization: 'DV', mosaickingOrder: 'mostRecent' },
            processing: { backCoeff: 'GAMMA0_TERRAIN', orthorectify: true },
          },
        ],
      },
      aggregation: {
        timeRange: { from, to },
        aggregationInterval: { of: 'P1D' },
        resx: 10,
        resy: 10,
        evalscript: S1_EVALSCRIPT,
      },
    },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      timeout: 45_000,
      httpsAgent: agent,
    },
  );

  const passes: FetchedS1Pass[] = [];
  for (const bucket of data.data ?? []) {
    const date = String(bucket.interval?.from ?? '').slice(0, 10);
    const vvStats = bucket.outputs?.vv?.bands?.B0?.stats;
    const vhStats = bucket.outputs?.vh?.bands?.B0?.stats;
    const sampleCount = Number(vvStats?.sampleCount ?? 0);
    const noDataCount = Number(vvStats?.noDataCount ?? 0);
    const pixels = Math.max(0, sampleCount - noDataCount);
    const vvMean = vvStats?.mean;
    const vhMean = vhStats?.mean;
    if (!date || vvMean == null || vhMean == null || vvMean <= 0 || vhMean <= 0 || pixels <= 0) {
      continue;
    }

    const vvDb = linearToDb(Number(vvMean));
    const vhDb = linearToDb(Number(vhMean));
    const scene = scenes.get(date);
    passes.push({
      date,
      vvDb,
      vhDb,
      vhVvDb: Math.round((vhDb - vvDb) * 1000) / 1000,
      pixels,
      sceneId: scene?.id ?? `S1_GRD_${date}`,
      orbitDirection: scene?.orbit ?? null,
    });
  }

  return passes.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function toReading(row: {
  captured_on: string;
  vv_db: number;
  vh_db: number;
  vh_vv_db: number;
  water_flag: WaterFlag;
  drainage_event: boolean;
  pixels: number;
  scene_id: string;
  orbit_direction: string | null;
}): Sentinel1Reading {
  return {
    date: row.captured_on,
    vvDb: Number(row.vv_db),
    vhDb: Number(row.vh_db),
    vhVvDb: Number(row.vh_vv_db),
    waterFlag: row.water_flag,
    drainageEvent: Boolean(row.drainage_event),
    pixels: Number(row.pixels),
    sceneId: row.scene_id,
    orbitDirection: row.orbit_direction ?? null,
  };
}

/** Stored Sentinel-1 drainage monitoring JSON for one field. */
export async function storedDrainageFor(fieldId: string, limit = 24): Promise<DrainageReport> {
  const { data, error } = await db
    .from('sentinel1_readings')
    .select(
      'captured_on, vv_db, vh_db, vh_vv_db, water_flag, drainage_event, pixels, scene_id, orbit_direction',
    )
    .eq('field_id', fieldId)
    .order('captured_on', { ascending: false })
    .limit(limit);

  if (error) {
    logger.warn('Stored Sentinel-1 drainage readings unavailable', {
      fieldId,
      error: error.message,
    });
    return {
      fieldId,
      available: false,
      latest: null,
      drainageEvents: [],
      history: [],
      attribution: COPERNICUS_ATTRIBUTION,
    };
  }

  const history = (data ?? []).map((r) =>
    toReading(
      r as {
        captured_on: string;
        vv_db: number;
        vh_db: number;
        vh_vv_db: number;
        water_flag: WaterFlag;
        drainage_event: boolean;
        pixels: number;
        scene_id: string;
        orbit_direction: string | null;
      },
    ),
  );

  return {
    fieldId,
    available: true,
    latest: history[0] ?? null,
    drainageEvents: history.filter((h) => h.drainageEvent),
    history,
    attribution: COPERNICUS_ATTRIBUTION,
  };
}

/** PII-free partner monitoring JSON feed across owned partner fields (or all partner fields). */
export async function partnerMonitoringFeed(farmerId: string): Promise<PartnerMonitoringFeed> {
  const { data: fields, error } = await db
    .from('farm_fields')
    .select('id, area_acres, state, district, farms!inner(farmer_id)')
    .eq('farms.farmer_id', farmerId)
    .eq('is_partner', true)
    .order('created_at', { ascending: true });

  if (error) {
    logger.warn('Partner monitoring feed unavailable', { error: error.message });
    return {
      generatedAt: new Date().toISOString(),
      available: false,
      fields: [],
      attribution: COPERNICUS_ATTRIBUTION,
    };
  }

  const fieldRows = (fields ?? []) as unknown as {
    id: string;
    area_acres: number;
    state: string | null;
    district: string | null;
  }[];

  const items: PartnerFieldMonitoringItem[] = [];
  for (const field of fieldRows) {
    const report = await storedDrainageFor(field.id, 30);
    items.push({
      fieldId: field.id,
      areaAcres: Number(field.area_acres),
      district: field.district,
      state: field.state,
      latest: report.latest,
      drainageEventCount: report.drainageEvents.length,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    available: true,
    fields: items,
    attribution: COPERNICUS_ATTRIBUTION,
  };
}

export const sentinel1Service = {
  classifyWaterPass,
  isDrainageEvent,
  linearToDb,
  hasCdseCredentials,
  fetchRecentS1Passes,
  storedDrainageFor,
  partnerMonitoringFeed,
};
