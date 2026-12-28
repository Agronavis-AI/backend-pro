import { createHash } from 'node:crypto';
import { db } from '../config/supabase';
import { logger } from '../config/logger';
import { checkSource, type MonitoredSource } from './sourceCheck';

/**
 * Keeping district yield and cultivation cost current.
 *
 * Margins are the reason a farmer changes what they plant, and they rest on
 * two figures this app does not produce: how much a district actually
 * harvests, and what it costs to grow there. Both come from the Directorate
 * of Economics and Statistics and both go stale — yields annually, the cost
 * studies on their own schedule.
 *
 * What this job does today is watch the publications and record what it
 * finds, so a release that has moved shows up the next morning instead of
 * whenever somebody thinks to look. The figures themselves still arrive
 * through `npm run import:economics`, which validates state and district
 * codes, units, cost basis, year and checksum before a row is written.
 *
 * It deliberately stops short of parsing those releases. The cost studies
 * are PDFs whose tables differ by year and state, and a wrong column read
 * silently becomes a wrong margin on a farmer's screen. Watching is honest;
 * guessing is not.
 */

/** The publications a margin depends on. National, so no state code. */
export const economicsSources: MonitoredSource[] = [
  {
    id: 'desagri-cost-studies',
    state: null,
    url: 'https://desagri.gov.in/divisions-cell/cost-studies-cs/',
  },
  {
    id: 'desagri-sdds',
    state: null,
    url: 'https://desagri.gov.in/divisions-cell/special-data-dissemination-standards-sdds/',
  },
];

/**
 * A page's publication links, hashed.
 *
 * The same reasoning as the advisory monitor: hashing the whole page would
 * report a change every time a counter or a session token rotated. What
 * matters is whether the documents on offer have changed.
 */
export function economicsFingerprint(html: string, base: string): string {
  const links = new Set<string>();
  for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const url = new URL(match[1]!.replaceAll('&amp;', '&'), base);
      if (url.protocol === 'https:' && /\.(pdf|xlsx?|csv)$/i.test(url.pathname)) {
        url.hash = '';
        links.add(url.href);
      }
    } catch {
      /* Ignore malformed navigation links. */
    }
  }
  if (!links.size) throw new Error('No supported publication links found');
  return createHash('sha256').update([...links].sort().join('\n')).digest('hex');
}

/**
 * How much of the margin calculation has real local evidence behind it.
 *
 * Logged every run so the gap between "the pipeline works" and "farmers are
 * seeing district figures" stays visible. It was possible to believe this
 * module was finished while no rows existed at all.
 */
async function reportCoverage(): Promise<void> {
  const { data, error } = await db
    .from('crop_economic_evidence')
    .select('metric, district_lgd, year')
    .limit(10_000);
  if (error) {
    logger.warn('Economic evidence coverage unavailable', { error: error.message });
    return;
  }

  const rows = data ?? [];
  const districts = new Set(rows.map((r) => r.district_lgd).filter((d) => d !== null));
  logger.info('Economic evidence coverage', {
    rows: rows.length,
    yields: rows.filter((r) => r.metric === 'yield').length,
    costs: rows.filter((r) => r.metric === 'cost').length,
    districtsWithEvidence: districts.size,
  });
}

export async function runEconomicsSync(): Promise<void> {
  const unavailable: string[] = [];

  for (const source of economicsSources) {
    const status = await checkSource(source, economicsFingerprint);
    if (status === 'unavailable') unavailable.push(source.id);
  }

  await reportCoverage();

  /*
   * A publisher being down is not this job failing.
   *
   * It is recorded against the source, the next run tries again, and the
   * margins already imported go on being served within their validity. The
   * job only reports a problem when every source it watches is unreachable,
   * which is the shape of something wrong at our end.
   */
  if (unavailable.length === economicsSources.length) {
    throw new Error(`No economics publication could be read: ${unavailable.join(', ')}`);
  }
}
