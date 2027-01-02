import { db } from '../../config/supabase';
import { fromPostgrest } from '../../shared/errors';

type EvidenceRow = {
  id: string;
  district_lgd: number | null;
  crop: string;
  season: string;
  metric: string;
  unit: string;
  cost_basis: string | null;
  year: number;
};

export async function readEconomicCoverage(stateCode: number, today: string) {
  const rows: EvidenceRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    let query = db
      .from('crop_economic_evidence')
      .select('id,district_lgd,crop,season,metric,unit,cost_basis,year')
      .eq('state_lgd', stateCode)
      .gte('valid_until', today)
      .lte('year', Number(today.slice(0, 4)))
      .order('id')
      .limit(500);
    if (cursor) query = query.gt('id', cursor);
    const page = await query;
    if (page.error) throw fromPostgrest(page.error, 'Read economic evidence coverage');
    rows.push(...page.data);
    if (page.data.length < 500) break;
    cursor = page.data[page.data.length - 1].id;
  }
  return summarizeEconomicCoverage(rows);
}

export function summarizeEconomicCoverage(rows: EvidenceRow[]) {
  const yields = new Map<number, Set<string>>();
  const costs = new Map<number, Set<string>>();
  const stateCosts = new Set<string>();
  const key = (row: EvidenceRow) =>
    `${row.crop.trim().toLowerCase()}|${row.season.trim().toLowerCase()}`;
  for (const row of rows) {
    if (row.metric === 'yield' && row.unit === 'kg/ha' && row.district_lgd !== null) {
      if (!yields.has(row.district_lgd)) yields.set(row.district_lgd, new Set());
      yields.get(row.district_lgd)!.add(key(row));
    }
    if (row.metric === 'cost' && row.unit === 'INR/ha' && row.cost_basis === 'C2') {
      if (row.district_lgd === null) stateCosts.add(key(row));
      else {
        if (!costs.has(row.district_lgd)) costs.set(row.district_lgd, new Set());
        costs.get(row.district_lgd)!.add(key(row));
      }
    }
  }
  const district = (code: number) => {
    const localYields = yields.get(code) ?? new Set<string>();
    const localCosts = costs.get(code) ?? new Set<string>();
    const pairs = [...localYields].filter((crop) => localCosts.has(crop) || stateCosts.has(crop));
    return {
      yieldCrops: localYields.size,
      districtCostCrops: localCosts.size,
      pairedCrops: pairs.length,
      pairedWithStateCost: pairs.filter((crop) => !localCosts.has(crop)).length,
    };
  };
  return {
    yieldStatus: yields.size ? 'ingested' : 'not_ingested',
    costStatus: costs.size || stateCosts.size ? 'ingested' : 'not_ingested',
    district,
  };
}
