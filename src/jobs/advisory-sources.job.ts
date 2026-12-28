import axios from 'axios';
import { createHash } from 'node:crypto';
import { db } from '../config/supabase';
import { logger } from '../config/logger';

// Fixed official publication pages. Monitoring detects changes; source-specific
// extraction must validate dates, geography and conditions before issuing advice.
export const advisorySources = [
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

export async function monitorAdvisorySources() {
  const failures: string[] = [];
  for (const source of advisorySources) {
    const prior = await db.from('advisory_source_checks').select('checksum').eq('source_id', source.id).maybeSingle();
    if (prior.error) throw prior.error;
    let checksum = prior.data?.checksum ?? null;
    let status: 'available' | 'changed' | 'unavailable' = 'unavailable';
    let detail: string | null = null;
    try {
      const response = await axios.get<string>(source.url, {
        timeout: 20000, maxContentLength: 4_000_000, maxRedirects: 0, responseType: 'text',
      });
      const next = publicationFingerprint(response.data, source.url);
      status = checksum && checksum !== next ? 'changed' : 'available';
      checksum = next;
    } catch (error) {
      detail = (error as Error).message.slice(0, 300);
      failures.push(source.id);
    }
    const saved = await db.from('advisory_source_checks').upsert({
      source_id: source.id, state_lgd: source.state, url: source.url,
      checked_at: new Date().toISOString(), status, checksum, detail,
    });
    if (saved.error) throw saved.error;
    logger.info('Official publication check', { source: source.id, status });
  }
  if (failures.length) throw new Error(`Publication checks unavailable: ${failures.join(', ')}`);
}
