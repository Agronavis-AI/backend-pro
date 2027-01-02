import { createHash } from 'node:crypto';
import { checkSource, type MonitoredSource } from './sourceCheck';

// Fixed official publication pages. Monitoring detects changes; source-specific
// extraction must validate dates, geography and conditions before issuing advice.
export const advisorySources: MonitoredSource[] = [
  { id: 'rpcau-advisories', state: 10, url: 'https://rpcau.ac.in/agromet-advisory-weather/' },
  { id: 'bau-advisories', state: 10, url: 'https://www.bausabour.ac.in/agro-advisory-services.aspx' },
  { id: 'bckv-varieties', state: 19, url: 'https://www.bckv.edu.in/index.php/en/bckv-ipr-crop-varieties2-en' },
];

export function publicationFingerprint(html: string, base: string): string {
  // Hash publication links instead of rotating cookies, counters or CSRF tokens.
  const links = new Set<string>();
  for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const url = new URL(match[1].replaceAll('&amp;', '&'), base);
      if (url.protocol === 'https:' && /\.(pdf|xlsx?|csv)$/i.test(url.pathname)) {
        url.hash = '';
        links.add(url.href);
      }
    } catch { /* Ignore malformed navigation links. */ }
  }
  if (!links.size) throw new Error('No supported publication links found');
  return createHash('sha256').update([...links].sort().join('\n')).digest('hex');
}

/** BCKV publishes its variety register as HTML tables, not document links. */
export function bckvVarietyFingerprint(html: string): string {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)]
    .map(match => match[1]
      .replace(/<\/(?:td|th|tr)>/gi, ' | ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&(?:nbsp|amp);/gi, ' ')
      .replace(/&#(?:x[0-9a-f]+|\d+);/gi, ' ')
      .replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(text => /\bcrop\s*\|/.test(text) && /\bvariety\s*\|/.test(text)
      && /registration|notification/.test(text) && text.length > 200);
  if (!tables.length) throw new Error('No BCKV crop-variety tables found');
  return createHash('sha256').update(tables.sort().join('\n')).digest('hex');
}

export async function monitorAdvisorySources() {
  const failures: string[] = [];
  for (const source of advisorySources) {
    const fingerprint = source.id === 'bckv-varieties'
      ? (body: string) => bckvVarietyFingerprint(body)
      : publicationFingerprint;
    if ((await checkSource(source, fingerprint)) === 'unavailable') {
      failures.push(source.id);
    }
  }
  if (failures.length) throw new Error(`Publication checks unavailable: ${failures.join(', ')}`);
}
