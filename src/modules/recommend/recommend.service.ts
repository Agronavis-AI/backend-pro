import { localEconomics } from './economics';
import { districtFor } from './fieldCalendar';
import { indiaDate } from './plantingSite';
import westBengalReferences from './westBengalCalendars.json';
import { readPlantingSite } from './plantingSite';
import type { PlantingSite, CalendarCoverage } from '../../types/api.types';
import { db } from '../../config/supabase';
import { logger } from '../../config/logger';
import { freshPrices, type PriceRow, type Quoted } from './freshPrices';
import { fromPostgrest } from '../../shared/errors';
import type { CropProfileRow } from '../../types/database.types';
import { fertiliserPlan, type FertiliserPlan } from './fertiliser';
import { soilService } from '../soil/soil.service';
import { weatherService } from '../weather/weather.service';
import { scoreSoil, scoreTemperature } from './scoring';

const reportingMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', month: 'long' });

export interface CropSuggestion {
  crop: string;
  category: CropProfileRow['category'];
  season: CropProfileRow['season'];
  durationDays: number;
  minSeasonWaterMm?: number;
  sowingWindows: string[];
  /** Reserved for verified local planting decisions. */
  sowableNow: boolean;
  /** Nutrient and pH fit from the reference profile. */
  fit: number;
  /** Null when no mandi has quoted this crop recently enough to use. */
  pricePerQuintal: number | null;
  /** The day the mandis behind that price reported. Null when there is none. */
  priceAsOf: string | null;
  priceDistrict?: string | null;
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
  plantingSite?: PlantingSite;
  fieldId: string;
  fieldName: string;
  areaAcres: number;
  month: string;
  calendarStatus: 'unverified';
  /** Legacy count of verified sowing windows. */
  sowableNow: number;
  suggestions: CropSuggestion[];
}

/**
 * The modal price per quintal for each crop, where one is recent enough.
 *
 * This used to take the newest row per crop with no date check, from mirrors
 * that had stopped updating — so a figure from September arrived as today's
 * rate and the app put a rupee estimate on it. `freshPrices` drops anything
 * past the cutoff and takes the median across the mandis that reported, so a
 * crop with nothing current says nothing rather than something wrong.
 */
async function latestPrices(state: string | null, district: string | null): Promise<Map<string, Quoted>> {
  if (!state || !district) return new Map();
  const query = db
    .from('market_prices')
    .select('commodity, modal_price, arrival_date')
    .eq('state', state)
    .eq('district', district)
    .eq('unit', 'quintal')
    .order('arrival_date', { ascending: false })
    .limit(2000);

  const { data, error } = await query;
  if (error) {
    // A ranking without prices is still worth having; it orders on suitability
    // and says the money is unknown.
    logger.warn('Prices unavailable for recommendations', { error: error.message });
    return new Map();
  }

  return freshPrices((data ?? []) as PriceRow[]);
}

export interface StateRecommendation {
  state: string;
  month: string;
  /** Said on the screen, so nobody mistakes a state figure for their field's. */
  soilBasis: string;
  suggestions: CropSuggestion[];
}

export const recommendService = {
  async coverage(stateCode: number): Promise<CalendarCoverage> {
    const { data, error } = await db.rpc('crop_calendar_coverage', { p_state: stateCode });
    if (error) throw fromPostgrest(error, 'Load district calendar coverage');
    // Support databases still on 0036. An empty reference set after 0037
    // is authoritative, including when an editor withdraws a document.
    return stateCode === 19 && !data.references ? { ...data, references: westBengalReferences } : data;
  },

  async forState(state: string): Promise<StateRecommendation> {
    // Older clients interpret every state suggestion as a planting recommendation.
    return { state, month: reportingMonth.format(new Date()), soilBasis: 'District calendar required', suggestions: [] };
  },

  async forField(farmerId: string, fieldId: string): Promise<RecommendationReport> {
    const {field,site} = await readPlantingSite(farmerId,fieldId);
    if (site && site.status !== 'available') return {
      fieldId,fieldName:field.name,areaAcres:field.area_acres ?? 1,month:reportingMonth.format(new Date()),
      plantingSite:site,calendarStatus:'unverified',sowableNow:0,suggestions:[],
    };
    const { state, center_latitude: lat, center_longitude: lon } = field;
    const [{ data: profileRows, error: profileError }, soil, prices, current] = await Promise.all([
      db.from('crop_profiles').select('*'),
      soilService.getForField(farmerId, fieldId).catch(() => null),
      latestPrices(state, field.district),
      lat != null && lon != null ? weatherService.getCurrent(lat, lon).catch(() => null) : null,
    ]);
    if (profileError) throw fromPostgrest(profileError, 'Recommend crops');

    const profiles = (profileRows ?? []) as unknown as CropProfileRow[];
    const areaAcres = field.area_acres ?? 1;
    const place = districtFor(state, field.district);
    const economics = place ? await db.from('crop_economic_evidence').select('*')
      .eq('state_lgd', place.stateCode).gte('valid_until', indiaDate()) : null;
    if (economics?.error) logger.warn('Local economics unavailable', { code: economics.error.code });

    const soilReading = soil
      ? {
          nitrogen: soil.levels.nitrogen,
          phosphorus: soil.levels.phosphorus,
          potassium: soil.levels.potassium,
          ph: soil.phLevel,
        }
      : null;

    const suggestions = profiles.map((profile): CropSuggestion => {
      const soilFactor = scoreSoil(profile, soilReading);
      const temperature = scoreTemperature(profile, current?.temp ?? null);

      const quote = profile.mandi_commodity
        ? (prices.get(profile.mandi_commodity.toLowerCase()) ?? null)
        : null;
      const price = quote?.price ?? null;
      const local = place && economics?.data ? localEconomics(economics.data, place.stateCode,
        place.districtCode, profile.crop, profile.season, indiaDate()) : null;
      const yieldQuintals = (local?.yieldQuintalsPerAcre ?? Number(profile.yield_q_per_acre)) * areaAcres;
      const inputCost = Math.round((local?.costPerAcre ?? profile.input_cost_acre) * areaAcres);
      const revenue = price === null ? null : Math.round(price * yieldQuintals);
      const profit = revenue === null ? null : revenue - inputCost;

      const cautions = [local ? `District yield (${local.yieldSource.year}); ${local.costSource.district_lgd ? 'district' : 'state'} C2 cost (${local.costSource.year}).` : 'Reference yield and input costs; actual farm returns can differ.', soilFactor.note, temperature.note].filter((n): n is string => Boolean(n));
      if (price === null) cautions.push('No recent comparable district mandi price is available for this crop.');

      return {
        crop: profile.crop,
        category: profile.category,
        season: profile.season,
        durationDays: profile.duration_days,
        // National profiles describe crops. Only a reviewed district rule can authorize planting.
        sowingWindows: [],
        minSeasonWaterMm: profile.water_mm_min,
        sowableNow: false,
        fit: Math.round(soilFactor.score * 100),
        pricePerQuintal: price,
        priceAsOf: quote?.asOf ?? null,
        priceDistrict: quote ? field.district : null,
        expectedYieldQuintals: Math.round(yieldQuintals * 10) / 10,
        estimatedRevenue: revenue,
        estimatedInputCost: inputCost,
        estimatedProfit: profit,
        cautions,
        fertiliser: fertiliserPlan(profile, areaAcres, soilReading),
        notes: local ? `Yield: ${local.yieldSource.source_url} (${local.yieldSource.source_locator}); cost: ${local.costSource.source_url} (${local.costSource.source_locator})` : null,
      };
    })
      .sort((a, b) => b.fit - a.fit || a.crop.localeCompare(b.crop));

    return {
      fieldId,
      plantingSite: site,
      fieldName: field.name,
      areaAcres,
      month: reportingMonth.format(new Date()),
      calendarStatus: 'unverified',
      sowableNow: 0,
      suggestions,
    };
  },
};
