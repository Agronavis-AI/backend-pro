import type { NutrientLevel } from '@agronavis/shared-types';
import type { CropProfileRow } from '../../types/database.types';

/**
 * How much fertiliser to buy, and of what.
 *
 * Nothing here is predicted. The scheme publishes what each crop needs, the
 * soil card says what the district already holds, and the bags carry a fixed
 * nutrient content — so the quantity is arithmetic, and it can be shown.
 *
 * Nutrients are quoted the way the scheme and the bags do: nitrogen as N,
 * phosphorus as P₂O₅ and potassium as K₂O. Converting to elemental P and K
 * here would halve the phosphorus figure and leave a farmer buying half the
 * DAP they need.
 */

/** Nutrient content by weight of the three fertilisers sold everywhere. */
const UREA_N = 0.46;
const DAP_N = 0.18;
const DAP_P = 0.46;
const MOP_K = 0.60;

/**
 * The scheme's own adjustment for what the ground already carries: a district
 * testing low gets a quarter more than the book figure, one testing high gets
 * a quarter less. `N/A` is treated as medium — an unmeasured district should
 * get the standard dose, not a guess in either direction.
 */
const BAND_FACTOR: Record<NutrientLevel, number> = {
  Low: 1.25,
  Medium: 1.0,
  High: 0.75,
  'N/A': 1.0,
};

export interface FertiliserPlan {
  /** Nutrient targets for the whole field, kilograms. */
  needed: { n: number; p: number; k: number };
  /** What to buy, in kilograms, and roughly how many 50 kg bags. */
  products: { name: string; kg: number; bags: number; supplies: string }[];
  /** How the figures were arrived at, for a farmer who wants to check them. */
  workings: string[];
}

const round = (n: number) => Math.round(n * 10) / 10;
const bags = (kg: number) => Math.round((kg / 50) * 10) / 10;

/**
 * A fertiliser plan for one field.
 *
 * Phosphorus is met first with DAP, because DAP carries nitrogen too and
 * buying urea before accounting for it is how farmers end up over-applying
 * nitrogen — the most common and most expensive mistake in the whole exercise.
 */
export function fertiliserPlan(
  profile: CropProfileRow,
  areaAcres: number,
  soil: { nitrogen: NutrientLevel; phosphorus: NutrientLevel; potassium: NutrientLevel } | null,
): FertiliserPlan {
  const factor = (band: NutrientLevel | undefined) => (band ? BAND_FACTOR[band] : 1);

  const n = Number(profile.n_kg_per_acre) * areaAcres * factor(soil?.nitrogen);
  const p = Number(profile.p_kg_per_acre) * areaAcres * factor(soil?.phosphorus);
  const k = Number(profile.k_kg_per_acre) * areaAcres * factor(soil?.potassium);

  const workings: string[] = [
    `${profile.crop} takes about ${profile.n_kg_per_acre}:${profile.p_kg_per_acre}:${profile.k_kg_per_acre} kg of N:P:K an acre`,
    `over ${round(areaAcres)} acre${areaAcres === 1 ? '' : 's'} that is ${round(Number(profile.n_kg_per_acre) * areaAcres)}:${round(Number(profile.p_kg_per_acre) * areaAcres)}:${round(Number(profile.k_kg_per_acre) * areaAcres)} kg`,
  ];

  if (soil) {
    const adjusted = (['nitrogen', 'phosphorus', 'potassium'] as const)
      .filter((key) => soil[key] === 'Low' || soil[key] === 'High')
      .map((key) => `${key} reads ${soil[key].toLowerCase()} here, so ${soil[key] === 'Low' ? 'a quarter more' : 'a quarter less'}`);
    if (adjusted.length > 0) workings.push(adjusted.join('; '));
  } else {
    workings.push('no soil reading for this field, so the standard dose is used');
  }

  const products: FertiliserPlan['products'] = [];

  // DAP covers the phosphorus, and brings nitrogen with it.
  const dapKg = p > 0 ? p / DAP_P : 0;
  const nitrogenFromDap = dapKg * DAP_N;
  if (dapKg > 0) {
    products.push({
      name: 'DAP',
      kg: round(dapKg),
      bags: bags(dapKg),
      supplies: `${round(p)} kg P₂O₅ and ${round(nitrogenFromDap)} kg N`,
    });
  }

  // Urea tops up whatever nitrogen the DAP did not already supply.
  const ureaKg = Math.max(0, (n - nitrogenFromDap) / UREA_N);
  if (ureaKg > 0.5) {
    products.push({
      name: 'Urea',
      kg: round(ureaKg),
      bags: bags(ureaKg),
      supplies: `${round(ureaKg * UREA_N)} kg N`,
    });
    workings.push(`DAP already supplies ${round(nitrogenFromDap)} kg of the nitrogen, so only the rest comes from urea`);
  } else if (dapKg > 0 && n > 0) {
    workings.push('the DAP alone covers the nitrogen, so no urea is needed');
  }

  const mopKg = k > 0 ? k / MOP_K : 0;
  if (mopKg > 0) {
    products.push({
      name: 'MOP',
      kg: round(mopKg),
      bags: bags(mopKg),
      supplies: `${round(k)} kg K₂O`,
    });
  }

  return { needed: { n: round(n), p: round(p), k: round(k) }, products, workings };
}
