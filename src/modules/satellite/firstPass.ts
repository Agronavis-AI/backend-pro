import { db } from '../../config/supabase';
import { logger } from '../../config/logger';
import { ringOf } from './polygon';
import { ndviService } from './ndvi.service';

/**
 * Measures a newly mapped field as soon as it is drawn.
 *
 * Without this a field has no vigour reading until the nightly job happens
 * to reach it, and that job is capped per run — so a farmer could draw a
 * boundary, open crop health and be told to wait for a satellite that had
 * already passed over days earlier. The scene is on AWS and the reading
 * takes about forty seconds; the only reason not to do it at once was that
 * nobody had asked for it.
 *
 * Deliberately not awaited by the request. Forty seconds is far too long to
 * hold a field-creation response open, and a failure here must never stop a
 * field being saved — the nightly job will pick it up either way.
 */
export function measureNewField(fieldId: string, lat: number, lon: number, polygon: unknown): void {
  void (async () => {
    try {
      const scenes = (await ndviService.clearScenes(lat, lon, 20)).slice(0, 1);
      const scene = scenes[0];
      if (!scene) {
        logger.info('New field has no clear pass yet', { fieldId });
        return;
      }

      const reading = await ndviService.readScene(scene, lat, lon, ringOf(polygon));
      if (!reading) {
        logger.info('New field could not be measured on its first pass', { fieldId, date: scene.date });
        return;
      }

      const { error } = await db.from('ndvi_readings').upsert(
        {
          field_id: fieldId,
          captured_on: reading.date,
          ndvi: reading.ndvi,
          pixels: reading.pixels,
          cloud_percent: reading.cloudPercent,
          scene_id: scene.id,
          grid: reading.grid ?? null,
        },
        // Overwrite, as the job does: a better measurement supersedes a worse.
        { onConflict: 'field_id,captured_on', ignoreDuplicates: false },
      );
      if (error) throw new Error(error.message);

      logger.info('New field measured', { fieldId, date: reading.date, ndvi: reading.ndvi });
    } catch (error) {
      // The field is saved and the job will try again tonight. This is a
      // convenience, not a step anything depends on.
      logger.warn('First-pass measurement failed', {
        fieldId,
        error: (error as Error).message,
      });
    }
  })();
}
