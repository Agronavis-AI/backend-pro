export type EconomicEvidence = {
  state_lgd: number;
  district_lgd: number | null;
  crop: string;
  season: string;
  metric: 'yield' | 'cost';
  value: number;
  unit: string;
  cost_basis: string | null;
  year: number;
  source_url: string;
  source_locator: string;
  source_checksum: string;
  /** Path in the `source-evidence` bucket, or null if no document was archived. */
  source_path: string | null;
  valid_until: string;
}

const hectaresPerAcre = 0.40468564224;

/** Same-year conflicting sources suppress an estimate until resolved. */
export function localEconomics(rows: EconomicEvidence[], state: number, district: number,
  crop: string, season: string, today: string) {
  const eligible = rows.filter(r => r.state_lgd === state &&
    (r.district_lgd === district || r.district_lgd === null) &&
    r.crop.trim().toLowerCase() === crop.trim().toLowerCase() &&
    r.season.trim().toLowerCase() === season.trim().toLowerCase() &&
    r.valid_until >= today && r.year <= Number(today.slice(0, 4)) &&
    Number.isFinite(Number(r.value)) && Number(r.value) > 0);
  function choose(metric: 'yield' | 'cost') {
    const candidates = eligible.filter(r => r.metric === metric &&
      (metric === 'yield' ? r.unit === 'kg/ha' && r.district_lgd === district :
        r.unit === 'INR/ha' && r.cost_basis === 'C2'));
    const local = candidates.filter(r => r.district_lgd === district);
    const scoped = local.length ? local : candidates;
    const year = Math.max(...scoped.map(r => r.year));
    const latest = scoped.filter(r => r.year === year);
    return new Set(latest.map(r => Number(r.value))).size === 1 ? latest[0] : undefined;
  }
  const yieldRow = choose('yield');
  const costRow = choose('cost');
  if (!yieldRow || !costRow) return null;
  return {
    yieldQuintalsPerAcre: Number(yieldRow.value) * hectaresPerAcre / 100,
    costPerAcre: Number(costRow.value) * hectaresPerAcre,
    yieldSource: yieldRow,
    costSource: costRow,
  };
}
