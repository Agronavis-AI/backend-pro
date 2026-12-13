import { db } from '../../config/supabase';
import { fromPostgrest, notFound } from '../../shared/errors';
import { fertiliserPlan } from '../recommend/fertiliser';
import { soilService } from '../soil/soil.service';

export async function plantingFertiliser(accountId: string, cropId: string) {
  const { data: crop, error } = await db.from('crops')
    .select('field_id,shc_crop_id,fertiliser_profile_crop').eq('id', cropId).eq('farmer_id', accountId).maybeSingle();
  if (error) throw fromPostgrest(error, 'Read planting');
  if (!crop) throw notFound('Planting not found');
  if (!crop.field_id || !crop.fertiliser_profile_crop) return null;

  const [field, profile] = await Promise.all([
    db.from('farm_fields').select('id,name,area_acres,farms!inner(farmer_id)').eq('id', crop.field_id)
      .eq('farms.farmer_id', accountId).maybeSingle(),
    db.from('crop_profiles').select('*').eq('crop', crop.fertiliser_profile_crop).maybeSingle(),
  ]);
  if (field.error || profile.error) throw fromPostgrest(field.error ?? profile.error, 'Read planting profile');
  if (!field.data || !profile.data || !(field.data.area_acres > 0)) return null;
  const soil = await soilService.getForField(accountId, crop.field_id);
  return { cropId, schemeId: crop.shc_crop_id, fieldId: field.data.id, fieldName: field.data.name,
    areaAcres: field.data.area_acres, plan: fertiliserPlan(profile.data, field.data.area_acres, soil?.levels ?? null) };
}
