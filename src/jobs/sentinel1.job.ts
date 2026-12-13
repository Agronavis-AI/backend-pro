import type { WaterFlag } from '@agronavis/shared-types';
import { logger } from '../config/logger';
import { db } from '../config/supabase';
import { ringOf } from '../modules/satellite/polygon';
import {
  classifyWaterPass,
  hasCdseCredentials,
  isDrainageEvent,
  sentinel1Service,
} from '../modules/satellite/sentinel1.service';

/** How far back each scheduled Sentinel-1 monitoring run checks for new passes. */
const LOOKBACK_DAYS = 14;

/**
 * Fetches recent Sentinel-1 backscatter passes over partner fields, classifies
 * flooded vs. drained state, flags drainage events, and persists to `sentinel1_readings`.
 *
 * Scheduled every 12 hours (`S1_SYNC_CRON`) so every new satellite pass shows up
 * within 24 hours.
 */
export async function runSentinel1Sync(): Promise<{
  fields: number;
  measured: number;
  drainageEvents: number;
  skipped: number;
}> {
  if (!hasCdseCredentials()) {
    logger.info('Sentinel-1 sync skipped — CDSE credentials not configured');
    return { fields: 0, measured: 0, drainageEvents: 0, skipped: 0 };
  }

  const { data: partnerFields, error } = await db
    .from('farm_fields')
    .select('id, polygon')
    .eq('is_partner', true);

  if (error) {
    logger.warn('Sentinel-1 sync could not list partner fields', { error: error.message });
    return { fields: 0, measured: 0, drainageEvents: 0, skipped: 0 };
  }

  const fields = (partnerFields ?? []) as { id: string; polygon: unknown }[];
  let measured = 0;
  let drainageEvents = 0;
  let skipped = 0;

  for (const field of fields) {
    const ring = ringOf(field.polygon);
    if (!ring) {
      skipped += 1;
      continue;
    }

    try {
      const passes = await sentinel1Service.fetchRecentS1Passes(ring, LOOKBACK_DAYS);
      if (passes.length === 0) continue;

      const { data: priorRows } = await db
        .from('sentinel1_readings')
        .select('captured_on, water_flag')
        .eq('field_id', field.id)
        .order('captured_on', { ascending: false })
        .limit(10);

      const seenDates = new Set<string>();
      const priorFlagByDate = new Map<string, WaterFlag>();
      for (const r of (priorRows ?? []) as { captured_on: string; water_flag: WaterFlag }[]) {
        seenDates.add(r.captured_on);
        priorFlagByDate.set(r.captured_on, r.water_flag);
      }

      // Track the most recent water flag chronologically to detect transitions into drained.
      const existingSorted = [...priorFlagByDate.entries()].sort((a, b) =>
        a[0].localeCompare(b[0]),
      );
      let prevFlag: WaterFlag | null =
        existingSorted.length > 0 ? existingSorted[existingSorted.length - 1]![1] : null;

      for (const pass of passes) {
        const flag = classifyWaterPass(pass.vvDb, pass.vhDb, pass.pixels);
        if (seenDates.has(pass.date)) {
          prevFlag = flag;
          skipped += 1;
          continue;
        }

        const event = isDrainageEvent(flag, prevFlag);
        const { error: writeError } = await db.from('sentinel1_readings').upsert(
          {
            field_id: field.id,
            captured_on: pass.date,
            vv_db: pass.vvDb,
            vh_db: pass.vhDb,
            vh_vv_db: pass.vhVvDb,
            water_flag: flag,
            drainage_event: event,
            pixels: pass.pixels,
            scene_id: pass.sceneId,
            orbit_direction: pass.orbitDirection,
          },
          { onConflict: 'field_id,captured_on', ignoreDuplicates: false },
        );

        if (writeError) {
          logger.warn('Sentinel-1 reading not stored', {
            fieldId: field.id,
            date: pass.date,
            error: writeError.message,
          });
        } else {
          measured += 1;
          if (event) drainageEvents += 1;
          prevFlag = flag;
        }
      }
    } catch (failure) {
      logger.warn('Sentinel-1 sync failed for a partner field', {
        fieldId: field.id,
        error: (failure as Error).message,
      });
    }
  }

  logger.info('Sentinel-1 sync finished', {
    fields: fields.length,
    measured,
    drainageEvents,
    skipped,
  });
  return { fields: fields.length, measured, drainageEvents, skipped };
}
