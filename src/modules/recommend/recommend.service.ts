import type { NutrientLevel } from '@agronavis/shared-types';
import { db } from '../../config/supabase';
import { logger } from '../../config/logger';
import { freshPrices, type PriceRow, type Quoted } from './freshPrices';
import { fromPostgrest, notFound } from '../../shared/errors';
import type { CropProfileRow } from '../../types/database.types';
import { fertiliserPlan, type FertiliserPlan } from './fertiliser';
import { soilService } from '../soil/soil.service';
import { weatherService } from '../weather/weather.service';
import {
  overallFit,
  scoreSeason,
  scoreSoil,
  scoreTemperature,
  scoreWater,
  sowingWindows,
} from './scoring';

/**
 * What is worth planting in this field, ranked.
 *
 * The catalogue answers "what grows in your state" — 63 crops in West Bengal,
 * 117 in Karnataka — which is a list, not advice. This orders that list by
 * what suits the field and what it is worth, and keeps every crop on it: the
 * field belongs to the farmer, and a recommendation that quietly removes
 * options cannot be argued with.
 *
 * Everything behind it is already in the app: the district's soil card, live
 * weather over the field's own coordinates, and today's mandi rates.
 */

/** A quintal is 100 kg; Agmarknet quotes per quintal. */
const RAINFALL_SEASON_DAYS = 120;

export interface CropSuggestion {
  crop: string;
  category: CropProfileRow['category'];
  season: CropProfileRow['season'];
  durationDays: number;
  sowingWindows: string[];
  /** True when this month falls inside a sowing window. */
  sowableNow: boolean;
  /** 0–100. How well it suits this field right now. */
  fit: number;
  /** Null when no mandi has quoted this crop recently enough to use. */
  pricePerQuintal: number | null;
  /** The day the mandis behind that price reported. Null when there is none. */
  priceAsOf: string | null;
  expectedYieldQuintals: number;
  estimatedRevenue: number | null;
  estimatedInputCost: number;
  estimatedProfit: number | null;
  /** Everything working against it, in the farmer's words. Never hidden. */
  cautions: string[];
  /** What to buy and why, worked out for this field's own area. */
  fertiliser: FertiliserPlan;
  notes: string | null;
}

export interface RecommendationReport {
  fieldId: string;
  fieldName: string;
  areaAcres: number;
  month: string;
  /** The subset that can go in the ground this month. */
  sowableNow: number;
  suggestions: CropSuggestion[];
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * The modal price per quintal for each crop, where one is recent enough.
 *
 * This used to take the newest row per crop with no date check, from mirrors
 * that had stopped updating — so a figure from September arrived as today's
 * rate and the app put a rupee estimate on it. `freshPrices` drops anything
 * past the cutoff and takes the median across the mandis that reported, so a
 * crop with nothing current says nothing rather than something wrong.
 */
async function latestPrices(state: string | null): Promise<Map<string, Quoted>> {
  let query = db
    .from('market_prices')
    .select('commodity, modal_price, arrival_date')
    .order('arrival_date', { ascending: false })
    .limit(2000);
  if (state) query = query.eq('state', state);

  const { data, error } = await query;
  if (error) {
    // A ranking without prices is still worth having; it orders on suitability
    // and says the money is unknown.
    logger.warn('Prices unavailable for recommendations', { error: error.message });
    return new Map();
  }

  return freshPrices((data ?? []) as PriceRow[]);
}

/**
 * The soil a state mostly has, from the districts inside it.
 *
 * The Soil Health Card reports how many samples in each district fell in each
 * band. Summed across a state and taking the band most samples landed in, that
 * is a real figure for the region — not as good as one field's own card, but
 * far better than leaving soil out of a browse view entirely.
 *
 * Null when the state is not in the survey at all, which the caller reports
 * rather than papers over.
 */
async function stateSoil(state: string): Promise<{
  nitrogen: NutrientLevel;
  phosphorus: NutrientLevel;
  potassium: NutrientLevel;
  ph: number | null;
  districts: number;
} | null> {
  const { data, error } = await db
    .from('regional_soil_data')
    .select('n_low,n_medium,n_high,p_low,p_medium,p_high,k_low,k_medium,k_high,pH_Acidic,pH_Neutral,pH_Alkaline')
    .eq('State', state);

  if (error || !data || data.length === 0) return null;

  const rows = data as unknown as Record<string, number | null>[];
  const sum = (key: string) => rows.reduce((t, r) => t + (Number(r[key]) || 0), 0);

  const band = (prefix: string): NutrientLevel => {
    const counts: [NutrientLevel, number][] = [
      ['Low', sum(`${prefix}_low`)],
      ['Medium', sum(`${prefix}_medium`)],
      ['High', sum(`${prefix}_high`)],
    ];
    const [winner, top] = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
    return top === 0 ? 'N/A' : winner;
  };

  // The pH columns are sample counts, not readings, so the midpoint of the
  // dominant class is the most that can honestly be said.
  const acidic = sum('pH_Acidic');
  const neutral = sum('pH_Neutral');
  const alkaline = sum('pH_Alkaline');
  const phTotal = acidic + neutral + alkaline;
  const ph =
    phTotal === 0
      ? null
      : alkaline > neutral && alkaline > acidic
        ? 8.2
        : acidic > neutral
          ? 5.6
          : 7.0;

  return {
    nitrogen: band('n'),
    phosphorus: band('p'),
    potassium: band('k'),
    ph,
    districts: rows.length,
  };
}

/**
 * The same ranking for a whole state rather than one field.
 *
 * Three of the four factors are real at this scale: the sowing window is a
 * calendar, the price comes from that state's own mandis, and the soil is
 * the survey's own districts summed. Weather is not — a state spans climates
 * that have nothing to say to each other, and one temperature for Rajasthan
 * would be a number pretending to be a fact. It is left unscored, and the
 * field view is where real weather enters.
 */
export interface StateRecommendation {
  state: string;
  month: string;
  /** Said on the screen, so nobody mistakes a state figure for their field's. */
  soilBasis: string;
  suggestions: CropSuggestion[];
}

export const recommendService = {
  async forState(state: string): Promise<StateRecommendation> {
    const [{ data: profileRows, error }, prices, soil] = await Promise.all([
      db.from('crop_profiles').select('*'),
      latestPrices(state),
      stateSoil(state),
    ]);
    if (error) throw fromPostgrest(error, 'Recommend crops');

    const profiles = (profileRows ?? []) as unknown as CropProfileRow[];
    const month = new Date().getMonth() + 1;

    // Per acre, because a state has no area. The farmer's own field view is
    // the one that multiplies up.
    const scored = profiles.map((profile) => {
      const season = scoreSeason(profile, month);
      const soilFactor = scoreSoil(profile, soil);
      const quote = profile.mandi_commodity
        ? (prices.get(profile.mandi_commodity.toLowerCase()) ?? null)
        : null;
      const price = quote?.price ?? null;
      const revenue = price === null ? null : Math.round(price * Number(profile.yield_q_per_acre));
      const profit = revenue === null ? null : revenue - profile.input_cost_acre;
      return { profile, season, soilFactor, price, priceAsOf: quote?.asOf ?? null, revenue, profit };
    });

    const profits = scored.map((s) => s.profit).filter((p): p is number => p !== null);
    const best = profits.length > 0 ? Math.max(...profits) : 0;
    const worst = profits.length > 0 ? Math.min(...profits) : 0;
    const spread = best - worst;
    const neutral = { score: 1, note: null };

    const suggestions = scored
      .map((s) => {
        const value = s.profit === null ? 0.5 : spread > 0 ? (s.profit - worst) / spread : 0.5;
        const cautions = [s.season.note, s.soilFactor.note].filter((n): n is string => Boolean(n));
        if (s.price === null) cautions.push('no mandi price is published for this crop');

        return {
          crop: s.profile.crop,
          category: s.profile.category,
          season: s.profile.season,
          durationDays: s.profile.duration_days,
          sowingWindows: sowingWindows(s.profile),
          sowableNow: s.season.score === 1,
          fit: Math.round(
            overallFit({
              season: s.season,
              soil: s.soilFactor,
              water: neutral,
              temperature: neutral,
              value,
            }) * 100,
          ),
          pricePerQuintal: s.price,
          priceAsOf: s.priceAsOf,
          expectedYieldQuintals: Number(s.profile.yield_q_per_acre),
          estimatedRevenue: s.revenue,
          estimatedInputCost: s.profile.input_cost_acre,
          estimatedProfit: s.profit,
          cautions,
          fertiliser: fertiliserPlan(s.profile, 1, null),
          notes: s.profile.notes,
        } satisfies CropSuggestion;
      })
      .sort((a, b) => b.fit - a.fit || (b.estimatedProfit ?? 0) - (a.estimatedProfit ?? 0));

    return {
      state,
      month: MONTHS[month - 1],
      soilBasis: soil
        ? `soil from ${soil.districts} districts of ${state}`
        : 'no soil survey for this state',
      suggestions,
    };
  },

  async forField(farmerId: string, fieldId: string): Promise<RecommendationReport> {
    const { data: field, error: fieldError } = await db
      .from('farm_fields')
      .select('id, name, area_acres, center_latitude, center_longitude, farm_id')
      .eq('id', fieldId)
      .maybeSingle();
    if (fieldError) throw fromPostgrest(fieldError, 'Recommend crops');
    if (!field) throw notFound('That field is not here');

    const row = field as {
      name: string;
      area_acres: number | null;
      center_latitude: number | null;
      center_longitude: number | null;
      farm_id: string;
    };

    const { data: farm } = await db
      .from('farms')
      .select('state')
      .eq('id', row.farm_id)
      .maybeSingle();
    const state = (farm as { state: string | null } | null)?.state ?? null;

    const [{ data: profileRows, error: profileError }, soil, prices] = await Promise.all([
      db.from('crop_profiles').select('*'),
      soilService.getForField(farmerId, fieldId).catch(() => null),
      latestPrices(state),
    ]);
    if (profileError) throw fromPostgrest(profileError, 'Recommend crops');

    const profiles = (profileRows ?? []) as unknown as CropProfileRow[];
    const month = new Date().getMonth() + 1;
    const areaAcres = row.area_acres ?? 1;

    // Weather comes from the field's own coordinates, not a district average.
    let meanTempC: number | null = null;
    let seasonRainfallMm: number | null = null;
    if (row.center_latitude !== null && row.center_longitude !== null) {
      try {
        const bundle = await weatherService.getBundle(row.center_latitude, row.center_longitude);
        meanTempC = bundle.current?.temp ?? null;
        const days = bundle.forecast?.length ?? 0;
        if (days > 0) {
          const total = bundle.forecast.reduce((sum, d) => sum + (d.rainMm ?? 0), 0);
          // Five days stretched over a season is a rough figure and is used as
          // one: it only ever softens a score and adds a note about watering.
          seasonRainfallMm = (total / days) * RAINFALL_SEASON_DAYS;
        }
      } catch {
        // Offline, or the upstream is down. Suitability still stands.
      }
    }

    const soilReading = soil
      ? {
          nitrogen: soil.levels.nitrogen,
          phosphorus: soil.levels.phosphorus,
          potassium: soil.levels.potassium,
          ph: soil.phLevel,
        }
      : null;

    const scored = profiles.map((profile) => {
      const season = scoreSeason(profile, month);
      const soilFactor = scoreSoil(profile, soilReading);
      const water = scoreWater(profile, seasonRainfallMm);
      const temperature = scoreTemperature(profile, meanTempC);

      const quote = profile.mandi_commodity
        ? (prices.get(profile.mandi_commodity.toLowerCase()) ?? null)
        : null;
      const price = quote?.price ?? null;
      const yieldQuintals = Number(profile.yield_q_per_acre) * areaAcres;
      const inputCost = Math.round(profile.input_cost_acre * areaAcres);
      const revenue = price === null ? null : Math.round(price * yieldQuintals);
      const profit = revenue === null ? null : revenue - inputCost;

      return {
        profile,
        season,
        soilFactor,
        water,
        temperature,
        price,
        priceAsOf: quote?.asOf ?? null,
        yieldQuintals,
        inputCost,
        revenue,
        profit,
      };
    });

    /**
     * Money is ranked against the other options rather than scored in rupees.
     * A field of one acre and a field of ten produce very different totals,
     * and the question is which crop pays best here — not how big the farm is.
     */
    const profits = scored.map((s) => s.profit).filter((p): p is number => p !== null);
    const best = profits.length > 0 ? Math.max(...profits) : 0;
    const worst = profits.length > 0 ? Math.min(...profits) : 0;
    const spread = best - worst;

    const suggestions: CropSuggestion[] = scored
      .map((s) => {
        // An unpriced crop sits mid-table rather than last: no quote is not
        // evidence of a poor return.
        const value =
          s.profit === null ? 0.5 : spread > 0 ? (s.profit - worst) / spread : 0.5;

        const cautions = [s.season.note, s.soilFactor.note, s.water.note, s.temperature.note]
          .filter((n): n is string => Boolean(n));
        if (s.price === null) cautions.push('no mandi price is published for this crop');

        return {
          crop: s.profile.crop,
          category: s.profile.category,
          season: s.profile.season,
          durationDays: s.profile.duration_days,
          sowingWindows: sowingWindows(s.profile),
          sowableNow: s.season.score === 1,
          fit: Math.round(
            overallFit({
              season: s.season,
              soil: s.soilFactor,
              water: s.water,
              temperature: s.temperature,
              value,
            }) * 100,
          ),
          pricePerQuintal: s.price,
          priceAsOf: s.priceAsOf,
          expectedYieldQuintals: Math.round(s.yieldQuintals * 10) / 10,
          estimatedRevenue: s.revenue,
          estimatedInputCost: s.inputCost,
          estimatedProfit: s.profit,
          cautions,
          fertiliser: fertiliserPlan(s.profile, areaAcres, soilReading),
          notes: s.profile.notes,
        };
      })
      .sort((a, b) => b.fit - a.fit || (b.estimatedProfit ?? 0) - (a.estimatedProfit ?? 0));

    return {
      fieldId,
      fieldName: row.name,
      areaAcres,
      month: MONTHS[month - 1],
      sowableNow: suggestions.filter((s) => s.sowableNow).length,
      suggestions,
    };
  },
};
