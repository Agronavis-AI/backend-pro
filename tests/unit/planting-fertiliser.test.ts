import { db } from '../../src/config/supabase';
import { plantingFertiliser } from '../../src/modules/crops/plantingFertiliser';
import { soilService } from '../../src/modules/soil/soil.service';

jest.mock('../../src/config/supabase', () => ({ db: { from: jest.fn() } }));
jest.mock('../../src/modules/soil/soil.service', () => ({ soilService: { getForField: jest.fn() } }));
function query(data: unknown) {
  return { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), maybeSingle: jest.fn().mockResolvedValue({ data }) };
}
it('uses the planting profile after renaming and scopes both planting and field to the caller', async () => {
  const crop = query({ field_id: 'field', shc_crop_id: 'scheme', fertiliser_profile_crop: 'rice', name: 'Renamed' });
  const field = query({ id: 'field', name: 'North', area_acres: 2 });
  const profile = query({ crop: 'rice', n_kg_per_acre: 22, p_kg_per_acre: 0, k_kg_per_acre: 0 });
  (db.from as jest.Mock).mockReturnValueOnce(crop).mockReturnValueOnce(field).mockReturnValueOnce(profile);
  (soilService.getForField as jest.Mock).mockResolvedValue(null);
  expect(await plantingFertiliser('user', 'planting')).toMatchObject({
    cropId: 'planting', schemeId: 'scheme', fieldId: 'field', areaAcres: 2, plan: { needed: { n: 44 } },
  });
  expect(profile.eq).toHaveBeenCalledWith('crop', 'rice');
  expect(crop.eq).toHaveBeenCalledWith('farmer_id', 'user');
  expect(field.eq).toHaveBeenCalledWith('farms.farmer_id', 'user');
});
it('returns an explicit gap for unlinked plantings and rejects unknown plantings', async () => {
  (db.from as jest.Mock).mockReturnValueOnce(query({ field_id: 'field', fertiliser_profile_crop: null })).mockReturnValueOnce(query(null));
  expect(await plantingFertiliser('user', 'legacy')).toBeNull();
  await expect(plantingFertiliser('user', 'other')).rejects.toMatchObject({ statusCode: 404 });
});
