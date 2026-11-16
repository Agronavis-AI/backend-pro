import type { NutrientLevel } from '@agronavis/shared-types';
import type { CropProfileRow } from '../../types/database.types';

/**
 * How well a crop suits this field, scored rather than gated.
 *
 * An earlier shape removed crops that failed a check. That is the wrong
 * instrument: the field belongs to the farmer, who may have a reason to plant
 * something the numbers rank poorly, and a list that silently drops options
 * cannot be argued with. Everything stays on the list; what changes is the
 * order, and every mark against a crop is written next to it.
 *
 * Each factor returns 0 to 1 with a note explaining any score below full.
 */

export interface Factor {
  score: number;
  note: string | null;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** `N/A` reads as medium: an unmeasured district should not sink every crop. */
const BAND_ORDER: Record<NutrientLevel, number> = { Low: 0, Medium: 1, High: 2, 'N/A': 1 };
const PROFILE_BAND: Record<string, number> = { low: 0, medium: 1, high: 2 };

/** Handles a window that wraps the year end, such as November to February. */
function inWindow(month: number, from: number, to: number): boolean {
  return from <= to ? month >= from && month <= to : month >= from || month <= to;
}

/** Months until a window opens, 0 when it is open now. */
function monthsUntil(month: number, from: number, to: number): number {
  if (inWindow(month, from, to)) return 0;
  return (from - month + 12) % 12;
}

export function sowingWindows(profile: CropProfileRow): string[] {
  const windows = [`${MONTHS[profile.sow_from_month - 1]} to ${MONTHS[profile.sow_to_month - 1]}`];
  if (profile.sow_from_month_2 !== null && profile.sow_to_month_2 !== null) {
    windows.push(`${MONTHS[profile.sow_from_month_2 - 1]} to ${MONTHS[profile.sow_to_month_2 - 1]}`);
  }
  return windows;
}

/**
 * Whether this is the month to sow it.
 *
 * The heaviest factor, and the one a ranking on soil and price alone never
 * applies — which is how a system recommends mango in November. A crop out of
 * season is not removed, but it sits below anything that can go in the ground
 * now, and it says when its window opens.
 */
export function scoreSeason(profile: CropProfileRow, month: number): Factor {
  const waits = [monthsUntil(month, profile.sow_from_month, profile.sow_to_month)];
  if (profile.sow_from_month_2 !== null && profile.sow_to_month_2 !== null) {
    waits.push(monthsUntil(month, profile.sow_from_month_2, profile.sow_to_month_2));
  }
  const wait = Math.min(...waits);

  if (wait === 0) return { score: 1, note: null };
  if (wait === 1) {
    return { score: 0.45, note: `sowing starts next month — ${sowingWindows(profile)[0]}` };
  }
  return {
    score: 0.1,
    note: `not sown in ${MONTHS[month - 1]}; its window is ${sowingWindows(profile).join(' or ')}`,
  };
}

export interface SoilReading {
  nitrogen: NutrientLevel;
  phosphorus: NutrientLevel;
  potassium: NutrientLevel;
  ph: number | null;
}

/**
 * Whether the ground can feed it.
 *
 * A nutrient short of what the crop wants costs part of the score and earns a
 * line saying which one — that shortfall is a fertiliser decision, not a
 * reason the crop cannot be grown here.
 */
export function scoreSoil(profile: CropProfileRow, soil: SoilReading | null): Factor {
  if (!soil) return { score: 0.7, note: 'no soil reading for this field yet' };

  const shortfalls: string[] = [];
  let score = 1;

  for (const [name, have, need] of [
    ['nitrogen', soil.nitrogen, profile.n_min_band],
    ['phosphorus', soil.phosphorus, profile.p_min_band],
    ['potassium', soil.potassium, profile.k_min_band],
  ] as const) {
    const gap = (PROFILE_BAND[need] ?? 0) - BAND_ORDER[have];
    if (gap > 0) {
      score -= gap * 0.15;
      shortfalls.push(`${name} reads ${have.toLowerCase()}, it wants ${need}`);
    }
  }

  if (soil.ph !== null) {
    const ph = Number(soil.ph);
    const min = Number(profile.ph_min);
    const max = Number(profile.ph_max);
    const outBy = ph < min ? min - ph : ph > max ? ph - max : 0;
    if (outBy > 0) {
      // Half a point outside a reference band is a note; two points is a real
      // problem, and the score should say which this is.
      score -= Math.min(0.4, outBy * 0.2);
      shortfalls.push(`soil is pH ${ph.toFixed(1)}, it prefers ${min}–${max}`);
    }
  }

  return {
    score: Math.max(0.05, score),
    note: shortfalls.length > 0 ? shortfalls.join('; ') : null,
  };
}

/**
 * Whether there is water for it.
 *
 * Rainfall alone decides nothing, since a field with a borewell grows what the
 * rain would not. The shortfall is reported as irrigation the farmer would
 * have to supply.
 */
export function scoreWater(profile: CropProfileRow, seasonRainfallMm: number | null): Factor {
  if (seasonRainfallMm === null) return { score: 0.8, note: null };

  const need = profile.water_mm_min;
  if (seasonRainfallMm >= need) return { score: 1, note: null };

  const shortfall = Math.round(need - seasonRainfallMm);
  const covered = seasonRainfallMm / need;
  return {
    score: Math.max(0.2, covered),
    note: `about ${shortfall} mm short of rain — it would need watering`,
  };
}

/** Whether it survives the heat or cold it is going into. */
export function scoreTemperature(profile: CropProfileRow, meanTempC: number | null): Factor {
  if (meanTempC === null) return { score: 0.9, note: null };

  if (meanTempC < profile.temp_min_c) {
    const under = profile.temp_min_c - meanTempC;
    return {
      score: Math.max(0.1, 1 - under * 0.12),
      note: `${Math.round(under)}°C colder than it likes right now`,
    };
  }
  if (meanTempC > profile.temp_max_c) {
    const over = meanTempC - profile.temp_max_c;
    return {
      score: Math.max(0.1, 1 - over * 0.12),
      note: `${Math.round(over)}°C hotter than it likes right now`,
    };
  }
  return { score: 1, note: null };
}

/**
 * The weights behind the ordering.
 *
 * Season leads because a crop that cannot be sown this month is not an option
 * this month whatever else is true of it. Money is weighted below suitability
 * on purpose: the most profitable crop on paper is a loss when the ground will
 * not carry it.
 */
export const WEIGHTS = { season: 0.35, soil: 0.25, water: 0.15, temperature: 0.1, value: 0.15 };

export function overallFit(factors: {
  season: Factor;
  soil: Factor;
  water: Factor;
  temperature: Factor;
  value: number;
}): number {
  return (
    factors.season.score * WEIGHTS.season +
    factors.soil.score * WEIGHTS.soil +
    factors.water.score * WEIGHTS.water +
    factors.temperature.score * WEIGHTS.temperature +
    factors.value * WEIGHTS.value
  );
}
