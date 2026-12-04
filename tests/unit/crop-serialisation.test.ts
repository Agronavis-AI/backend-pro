import { toCrop } from '../../src/modules/crops/crops.service';
import type { CropRow } from '../../src/types/database.types';

const row = (over: Partial<CropRow> = {}): CropRow =>
  ({
    id: 'crop-1',
    farm_id: 'farm-1',
    field_id: 'field-1',
    name: 'Rice',
    variety: 'Medium Duration',
    category: 'cereal',
    sown_date: '2026-06-15',
    harvest_date: '2026-10-28',
    status: 'growing',
    shc_crop_id: 'SHC-1234',
    created_at: '2026-06-15T00:00:00.000Z',
    ...over,
  }) as CropRow;

describe('toCrop', () => {
  /**
   * The reason this file exists. The column is written when a crop is added
   * and was dropped on the way out, so a growing crop could never be matched
   * back to the scheme's fertiliser plan for it.
   */
  it('returns the scheme id the crop was created with', () => {
    expect(toCrop(row()).shcCropId).toBe('SHC-1234');
  });

  it('passes a crop added without one through as null', () => {
    expect(toCrop(row({ shc_crop_id: null })).shcCropId).toBeNull();
  });

  it('carries every field the app reads', () => {
    expect(toCrop(row())).toEqual({
      id: 'crop-1',
      farmId: 'farm-1',
      fieldId: 'field-1',
      name: 'Rice',
      variety: 'Medium Duration',
      category: 'cereal',
      sownDate: '2026-06-15',
      harvestDate: '2026-10-28',
      status: 'growing',
      shcCropId: 'SHC-1234',
      createdAt: '2026-06-15T00:00:00.000Z',
    });
  });
});
