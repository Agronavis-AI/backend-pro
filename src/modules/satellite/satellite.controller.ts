import type { Request, Response } from 'express';
import { ringOf } from './polygon';
import { farmerId } from '../../middleware/auth.middleware';
import { ok } from '../../shared/http';
import { assertOwnsFarm, assertOwnsField } from '../../shared/ownership';
import { db } from '../../config/supabase';
import { satelliteService } from './satellite.service';
import { ndviService } from './ndvi.service';
import { sentinel1Service } from './sentinel1.service';
import { fieldRecordService } from './fieldRecord.service';
import { heatmapDataUri } from './heatmap';

/** Centre of a field the caller owns, or null when it has no boundary yet. */
async function fieldCentre(farmer: string, fieldId: string) {
  await assertOwnsField(farmer, fieldId);
  const { data } = await db
    .from('farm_fields')
    .select('center_latitude, center_longitude')
    .eq('id', fieldId)
    .maybeSingle();

  const lat = data?.center_latitude == null ? null : Number(data.center_latitude);
  const lon = data?.center_longitude == null ? null : Number(data.center_longitude);
  return lat == null || lon == null ? null : { lat, lon };
}

export const satelliteController = {
  /** When Sentinel-2 last saw this field, and how much of it was cloud. */
  async forField(req: Request, res: Response) {
    const centre = await fieldCentre(farmerId(req), req.params.fieldId!);
    if (!centre) {
      ok(res, { passes: [], lastClear: null, nextExpected: null, available: true, mapped: false });
      return;
    }

    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    ok(res, { ...(await satelliteService.passesFor(centre.lat, centre.lon, days)), mapped: true });
  },

  /**
   * Crop vigour for a field, from what the nightly job has measured.
   *
   * Reads stored rows only. Computing one costs about forty seconds against
   * AWS, which is fine for a job and impossible for a screen.
   */
  async ndvi(req: Request, res: Response) {
    const fieldId = req.params.fieldId!;
    await assertOwnsField(farmerId(req), fieldId);

    const report = await ndviService.storedFor(fieldId);

    // The heatmap, drawn from the stored grid and sent inline. See heatmap.ts
    // for why it is a data URI rather than a hosted file.
    const centre = await fieldCentre(farmerId(req), fieldId);

    // The overlay has to be placed on the ground the grid was read from, so
    // the bounds are computed from the same boundary the job sampled.
    const { data: shape } = await db
      .from('farm_fields')
      .select('polygon')
      .eq('id', fieldId)
      .maybeSingle();
    const ring = ringOf((shape as { polygon?: unknown } | null)?.polygon);
    const grid = report.latest?.grid ?? null;

    ok(res, {
      ...report,
      // The grids are a couple of kilobytes each and nothing reads them on the
      // app side, so only the picture travels.
      history: report.history.map(({ grid: _g, ...rest }) => rest),
      latest: report.latest ? { ...report.latest, grid: undefined } : null,
      previous: report.previous ? { ...report.previous, grid: undefined } : null,
      heatmap: grid ? heatmapDataUri(grid) : null,
      bounds:
        centre && grid
          ? ndviService.boundsForGrid(centre.lat, centre.lon, ring, grid.side)
          : centre
            ? ndviService.sampleBounds(centre.lat, centre.lon, ring)
            : null,
    });
  },

  /** The same, for a farm with no mapped field — its single stored point. */
  async forFarm(req: Request, res: Response) {
    const farm = await assertOwnsFarm(farmerId(req), req.params.farmId!);
    const lat = Number(farm.latitude);
    const lon = Number(farm.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      ok(res, { passes: [], lastClear: null, nextExpected: null, available: true, mapped: false });
      return;
    }

    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    ok(res, { ...(await satelliteService.passesFor(lat, lon, days)), mapped: true });
  },

  /** Sentinel-1 radar water-management & drainage events for a field (B4). */
  async drainage(req: Request, res: Response) {
    const fieldId = req.params.fieldId!;
    await assertOwnsField(farmerId(req), fieldId);
    const limit = Math.min(60, Math.max(1, Number(req.query.limit) || 24));
    ok(res, await sentinel1Service.storedDrainageFor(fieldId, limit));
  },

  /** Partner-field Sentinel-1 monitoring feed JSON (B4). */
  async partnerMonitoring(req: Request, res: Response) {
    ok(res, await sentinel1Service.partnerMonitoringFeed(farmerId(req)));
  },

  /** List W2 field-records for a field. */
  async listFieldRecords(req: Request, res: Response) {
    const records = await fieldRecordService.listForField(farmerId(req), req.params.fieldId!);
    ok(res, records, { count: records.length });
  },

  /** Save or update a W2 field-record log for a field & season. */
  async upsertFieldRecord(req: Request, res: Response) {
    ok(res, await fieldRecordService.upsert(farmerId(req), req.body));
  },
};
