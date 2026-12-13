import type { StateMargins } from '../../types/api.types';
import { db } from '../../config/supabase';
import { badRequest, fromPostgrest } from '../../shared/errors';
import { TtlCache } from '../../shared/cache';
import directory from './districtDirectory.json';
import { freshPrices, MAX_PRICE_AGE_DAYS, type PriceRow } from './freshPrices';

type Profile = { crop: string; yield_q_per_acre: number; input_cost_acre: number; duration_days: number; mandi_commodity: string | null; sow_from_month: number; sow_to_month: number; sow_from_month_2: number | null; sow_to_month_2: number | null };
const cache = new TtlCache<StateMargins>(5 * 60_000);
const indiaDay = (date: Date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export function compareMargins(state: string, profiles: Profile[], rows: PriceRow[], now: Date): StateMargins {
  const quotes = freshPrices(rows, now);
  const month = Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', month: 'numeric' }).format(now));
  const inWindow = (from: number, to: number) => from <= to
    ? month >= from && month <= to
    : month >= from || month <= to;
  const crops = profiles.flatMap(p => {
    if (!inWindow(p.sow_from_month, p.sow_to_month) &&
        !(p.sow_from_month_2 && p.sow_to_month_2 && inWindow(p.sow_from_month_2, p.sow_to_month_2))) return [];
    const quote = quotes.get(p.mandi_commodity?.trim().toLowerCase() ?? '');
    if (!quote || !(p.yield_q_per_acre > 0) || !(p.input_cost_acre > 0)) return [];
    const revenue = Math.round(p.yield_q_per_acre * quote.price);
    return [{ crop: p.crop, margin: revenue - p.input_cost_acre, price: quote.price, date: quote.asOf,
      yieldPerAcre: p.yield_q_per_acre, costPerAcre: p.input_cost_acre, days: p.duration_days }];
  }).sort((a,b) => b.margin - a.margin || a.crop.localeCompare(b.crop));
  return { state, fetchedAt: now.toISOString(), profiles: profiles.length, eligibleProfiles: profiles.filter(p =>
    inWindow(p.sow_from_month, p.sow_to_month) ||
    !!(p.sow_from_month_2 && p.sow_to_month_2 && inWindow(p.sow_from_month_2, p.sow_to_month_2))).length, crops };
}

export async function stateMargins(code: number) {
  const state = Object.entries(directory).find(([, area]) => area.code === code)?.[0];
  if (!state) throw badRequest('Unknown state code');
  const now = new Date();
  const day = indiaDay(now);
  return cache.wrap(state + day, async () => {
    const { data: profiles, error } = await db.from('crop_profiles')
      .select('crop,yield_q_per_acre,input_cost_acre,duration_days,mandi_commodity,sow_from_month,sow_to_month,sow_from_month_2,sow_to_month_2');
    if (error) throw fromPostgrest(error, 'Read crop economics');
    const from = indiaDay(new Date(now.getTime() - MAX_PRICE_AGE_DAYS * 86400000));
    const rows: PriceRow[] = [];
    // Keyset pagination avoids letting the API row cap choose the winning crop.
    let cursor: string | undefined;
    for (;;) {
      let query = db.from('market_prices').select('id,commodity,arrival_date,modal_price')
        .ilike('state', state).ilike('unit','quintal').gte('arrival_date', from).lte('arrival_date', day)
        .order('id').limit(500);
      if (cursor) query = query.gt('id', cursor);
      const page = await query;
      if (page.error) throw fromPostgrest(page.error, 'Read state mandi prices');
      if (!page.data.length) break;
      rows.push(...page.data);
      cursor = page.data[page.data.length-1].id;
      if (page.data.length < 500) break;
    }
    return compareMargins(state, profiles ?? [], rows, now);
  });
}
