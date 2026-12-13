/**
 * Turning mirrored mandi rows into a price a farmer can plan around.
 *
 * Two things were wrong with taking the newest row per crop. It was never
 * checked for age, so a figure from a mirror that stopped updating months ago
 * came through as the current rate and the app said a crop "could earn about
 * ₹X" on the strength of it. And one row is one mandi: whichever happened to
 * report last set the number for the whole state, so an outlier moved it as
 * much as a real shift would.
 *
 * So: nothing older than the cutoff is used at all, and what is used is the
 * median across the mandis that reported on the most recent day — the same
 * reasoning the mandi screen's own pooling follows.
 */

/**
 * How old a price may be before it stops being worth quoting.
 *
 * Mandis publish daily, but not every mandi every day, and a holiday or a
 * quiet week is normal. Two weeks is long enough to ride that out and short
 * enough that a crop's price has not moved underneath it.
 */
export const MAX_PRICE_AGE_DAYS = 14;

export interface PriceRow {
  commodity: string;
  modal_price: number | string | null;
  arrival_date: string | null;
}

export interface Quoted {
  /** Median across the mandis that reported on `asOf`. */
  price: number;
  /** The day those mandis reported, so the screen can say when. */
  asOf: string;
}

function daysBetween(from: string, to: Date): number | null {
  const date = new Date(`${from}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  const indiaNow = new Date(to.getTime() + 330 * 60_000);
  const midnight = Date.UTC(indiaNow.getUTCFullYear(), indiaNow.getUTCMonth(), indiaNow.getUTCDate());
  return Math.floor((midnight - date.getTime()) / 86_400_000);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
    : sorted[mid]!;
}

/**
 * A price per crop, or nothing where the newest figure is too old.
 *
 * A crop left out is a crop the app says nothing about the money for, which
 * is the honest answer — far better than a confident number from September.
 */
export function freshPrices(
  rows: PriceRow[],
  now = new Date(),
  maxAgeDays = MAX_PRICE_AGE_DAYS,
): Map<string, Quoted> {
  /** Every usable row, grouped by crop and then by the day it is from. */
  const byCrop = new Map<string, Map<string, number[]>>();

  for (const row of rows) {
    const key = row.commodity?.trim().toLowerCase();
    if (!key || row.modal_price === null || !row.arrival_date) continue;

    const price = Number(row.modal_price);
    if (!Number.isFinite(price) || price <= 0) continue;

    const age = daysBetween(row.arrival_date, now);
    // A future date is a feed error, not a fresher price.
    if (age === null || age < 0 || age > maxAgeDays) continue;

    const days = byCrop.get(key) ?? new Map<string, number[]>();
    days.set(row.arrival_date, [...(days.get(row.arrival_date) ?? []), price]);
    byCrop.set(key, days);
  }

  const out = new Map<string, Quoted>();
  for (const [crop, days] of byCrop) {
    // The most recent day that reported at all, and every mandi on it.
    const asOf = [...days.keys()].sort().at(-1)!;
    out.set(crop, { price: median(days.get(asOf)!), asOf });
  }
  return out;
}
