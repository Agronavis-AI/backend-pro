import type { CalendarChoice, CalendarCoverage, CalendarDecision, DistrictCalendarRule as Rule, FieldCalendar } from '../../types/api.types';
import directory from './districtDirectory.json';

const day = 86_400_000;
const ist = 330 * 60_000;
const key = (s: string) => s.trim().toLowerCase().replaceAll('&', 'and').replace(/\s+/g, ' ');
const placeKey = (state: string, district: string) =>
  JSON.stringify([key(state).replace(/^the /, '').replace(/ islands$/, ''), key(district).replace(/ district$/, '')]);

// Same LGD inventory as the app's bundled India state/district directory.
const places = new Map<string, { stateCode: number; districtCode: number } | null>();
for (const [state, area] of Object.entries(directory)) {
  for (const [district, districtCode] of Object.entries(area.districts)) {
    const id = placeKey(state, district);
    places.set(id, places.has(id) ? null : { stateCode: area.code, districtCode });
  }
}
export function districtFor(state: string | null, district: string | null) {
  return state && district ? places.get(placeKey(state, district)) ?? null : null;
}

type Outcome = Pick<CalendarDecision, 'status' | 'rules'>;

function match(rules: Rule[], today: string, irrigated: boolean, variety?: string): Outcome {
  const eligible = rules.filter(r => (!r.irrigation || (r.irrigation === 'Irrigated') === irrigated)
    && (!r.variety || (variety && key(r.variety) === key(variety))));
  if (!eligible.length) return { status: 'unverified', rules: [] };
  const specificity = (r: Rule) => Number(!!r.irrigation) + Number(!!r.variety);
  const highest = Math.max(...eligible.map(specificity));
  const specific = eligible.filter(r => specificity(r) === highest);
  const open = specific.filter(r => r.windowStart <= today && today <= r.windowEnd);
  if (!open.length) return { status: 'closed', rules: specific };
  // Equally specific but incomparable conditions (one variety, one irrigation)
  // must agree before either can authorize an action.
  const condition = (r: Rule) => JSON.stringify([r.irrigation, r.variety && key(r.variety)]);
  const activeConditions = new Set(open.map(condition));
  if (specific.some(r => !activeConditions.has(condition(r)))) return { status: 'conflict', rules: specific };
  const windows = new Set(open.map(r => `${r.windowStart}/${r.windowEnd}`));
  return { status: windows.size === 1 ? 'open' : 'conflict', rules: open };
}

function distinguish(results: Outcome[], status: 'variety' | 'irrigation'): Outcome {
  const evidence = [...new Map(results.flatMap(r => r.rules).map(r => [r.id, r])).values()];
  const actions = new Set(results.map(r => r.status === 'open'
    ? `open/${r.rules[0].windowEnd}` : r.status === 'conflict' || r.status === 'variety' ? r.status : 'inactive'));
  if (actions.size > 1) return { status, rules: evidence };
  return { status: results.find(r => r.status !== 'unverified')?.status ?? 'unverified', rules: evidence };
}

function decide(rules: Rule[], today: string, irrigated: boolean | null, choice: CalendarChoice, district: string): CalendarDecision {
  const varieties = choice.variety ? [choice.variety] : [undefined, ...new Set(rules.flatMap(r => r.variety ? [r.variety] : []))];
  const forWater = (water: boolean) => distinguish(varieties.map(v => match(rules, today, water, v)), 'variety');
  const result = irrigated === null ? distinguish([forWater(true), forWater(false)], 'irrigation') : forWater(irrigated);
  const first = rules[0];
  const label = [first.crop, first.season, district, first.operation].join(' · ');
  const dates = [...new Set(result.rules.map(r => `${r.windowStart} to ${r.windowEnd}`))].join(', ');
  const reasons = {
    open: `${first.operation === 'Direct sowing' ? 'Sow now' : first.operation} · window closes ${result.rules[0]?.windowEnd}`,
    closed: `Outside the reviewed window of ${dates}`,
    variety: 'Select the variety to check the planting window',
    irrigation: 'The planting decision depends on field irrigation',
    conflict: 'Reviewed windows disagree. This action needs review',
    unverified: 'No reviewed window matches these field conditions',
  };
  return { ...result, rules: result.rules.length ? result.rules : rules, reason: `${label} — ${reasons[result.status]}` };
}

type Scope = Pick<FieldCalendar, 'accountId' | 'fieldRevision' | 'fieldId' | 'state' | 'district' | 'irrigated' | 'choice'>;
export function resolveCalendar(scope: Scope, coverage: CalendarCoverage | null, now = new Date()): FieldCalendar {
  const fetchedAt = coverage?.fetchedAt ?? now.toISOString();
  const local = Date.parse(fetchedAt) + ist;
  const today = new Date(local).toISOString().slice(0, 10);
  const expiresAt = new Date((Math.floor(local / day) + 1) * day - ist).toISOString();
  const place = districtFor(scope.state, scope.district);
  const groups = new Map<string, Rule[]>();
  if (place && coverage?.stateCode === place.stateCode && coverage.release &&
    (coverage.release.districts[place.districtCode] ?? coverage.release.defaultEnabled)) {
    for (const r of coverage.rules) {
      if (r.districtCode !== place.districtCode || r.reviewedOn > today || r.reviewExpiresOn <= today ||
        (scope.choice.crop && key(scope.choice.crop) !== key(r.crop))) continue;
      const group = JSON.stringify([key(r.crop), key(r.season), r.operation]);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(r);
    }
  }
  const decisions = [...groups.values()].map(r => decide(r, today, scope.irrigated, scope.choice, scope.district!));
  const soon = new Date(local + 7 * day).toISOString().slice(0, 10);
  return { schema: 1, ...scope, fetchedAt, expiresAt, decisions,
    reviewDueSoon: decisions.some(d => d.rules.some(r => r.reviewExpiresOn <= soon)) };
}
