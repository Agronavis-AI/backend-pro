import type { FieldRecord, FieldRecordRow, UpsertFieldRecordPayload, WaterRegime } from '@agronavis/shared-types';
import { db } from '../../config/supabase';
import { fromPostgrest } from '../../shared/errors';
import { assertOwnsField } from '../../shared/ownership';

function toFieldRecord(row: FieldRecordRow): FieldRecord {
  const rawEvents = Array.isArray(row.drainage_events) ? row.drainage_events : [];
  return {
    id: row.id,
    fieldId: row.field_id,
    season: row.season,
    crop: row.crop,
    variety: row.variety,
    waterRegime: row.water_regime,
    transplantingDate: row.transplanting_date,
    harvestDate: row.harvest_date,
    drainageEvents: rawEvents as FieldRecord['drainageEvents'],
    organicAmendmentType: row.organic_amendment_type,
    organicAmendmentTPerHa:
      row.organic_amendment_t_per_ha == null ? null : Number(row.organic_amendment_t_per_ha),
    yieldKg: row.yield_kg == null ? null : Number(row.yield_kg),
    recordedAt: row.recorded_at,
  };
}

export const fieldRecordService = {
  async listForField(farmerId: string, fieldId: string): Promise<FieldRecord[]> {
    await assertOwnsField(farmerId, fieldId);
    const { data, error } = await db
      .from('field_records')
      .select('*')
      .eq('field_id', fieldId)
      .order('season', { ascending: false });
    if (error) throw fromPostgrest(error, 'List field records');
    return (data ?? []).map((row) => toFieldRecord(row as FieldRecordRow));
  },

  async upsert(farmerId: string, payload: UpsertFieldRecordPayload): Promise<FieldRecord> {
    await assertOwnsField(farmerId, payload.fieldId);
    const { data, error } = await db
      .from('field_records')
      .upsert(
        {
          field_id: payload.fieldId,
          season: payload.season,
          crop: payload.crop,
          variety: payload.variety ?? null,
          water_regime: payload.waterRegime as WaterRegime,
          transplanting_date: payload.transplantingDate ?? null,
          harvest_date: payload.harvestDate ?? null,
          drainage_events: payload.drainageEvents ?? [],
          organic_amendment_type: payload.organicAmendmentType ?? null,
          organic_amendment_t_per_ha: payload.organicAmendmentTPerHa ?? null,
          yield_kg: payload.yieldKg ?? null,
          recorded_at: new Date().toISOString(),
        },
        { onConflict: 'field_id,season', ignoreDuplicates: false },
      )
      .select('*')
      .single();

    if (error) throw fromPostgrest(error, 'Save field record');
    return toFieldRecord(data as FieldRecordRow);
  },
};
