import { db } from '../../config/supabase';
import { fromPostgrest, notFound } from '../../shared/errors';
import type { PlantingSite } from '../../types/api.types';
import { fieldCover, type LandCover } from './landCover';

export function pilotState(state: string | null) {
  return ['bihar', 'west bengal'].includes(state?.trim().toLowerCase() ?? '');
}
export const indiaDate = (time = Date.now()) =>
  new Date(time + 19800000).toISOString().slice(0, 10);

export function decideSite(
  occupied: boolean,
  cover: LandCover,
  available: boolean | null,
): PlantingSite {
  if (occupied)
    return { status: 'occupied', reason: 'An active planting is recorded on this field.' };
  if (available === false)
    return {
      status: 'unavailable_today',
      reason: 'You marked this field as unavailable for planting today.',
    };
  if (cover === 'nonfarm')
    return {
      status: 'nonfarm',
      reason:
        'The mapped boundary is predominantly built-up land or water in ESA WorldCover 2021. Check the boundary.',
    };
  if (cover === 'unavailable')
    return {
      status: 'unknown',
      reason: 'Land-cover evidence is unavailable. Reconnect and try again.',
    };
  if (cover === 'mixed')
    return {
      status: 'unknown',
      reason:
        'The boundary does not contain enough clearly mapped cropland. Check that it follows the field edges.',
    };
  if (available === null)
    return {
      status: 'confirm',
      reason: 'Is this boundary agricultural land with no standing crop, available to plant today?',
    };
  return {
    status: 'available',
    reason: 'Mapped cropland in ESA WorldCover 2021. You confirmed the field is available today.',
  };
}

export async function readPlantingSite(account: string, id: string) {
  const { data: f, error } = await db
    .from('farm_fields')
    .select(
      'name,area_acres,center_latitude,center_longitude,state,district,irrigated,updated_at,polygon,available_to_plant,availability_day,crops(status),farms!inner(farmer_id)',
    )
    .eq('id', id)
    .eq('farms.farmer_id', account)
    .eq('crops.status', 'active')
    .limit(1, { referencedTable: 'crops' })
    .maybeSingle();
  if (error) throw fromPostgrest(error, 'Read field planting status');
  if (!f) throw notFound('Field not found');
  let site: PlantingSite | undefined;
  if (pilotState(f.state)) {
    const occupied = f.crops.length > 0;
    const available = f.availability_day === indiaDate() ? (f.available_to_plant ?? null) : null;
    const cover = occupied || available === false ? 'unavailable' : await fieldCover(f.polygon);
    site = decideSite(occupied, cover, available);
  }
  return { field: f, site };
}
