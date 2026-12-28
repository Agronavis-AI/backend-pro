import axios from 'axios';
import { db } from '../config/supabase';
import { logger } from '../config/logger';

/**
 * Checking that an official publication page is still there and unchanged.
 *
 * Shared by the advisory monitor and the economics monitor, which were
 * about to hold two copies of the same retry, hashing and recording logic.
 */

export interface MonitoredSource {
  id: string;
  /** LGD code of the state it covers, or null for a national publication. */
  state: number | null;
  url: string;
}

export type SourceStatus = 'available' | 'changed' | 'unavailable';

/**
 * Why a source could not be read, in words someone can act on.
 *
 * An expired certificate is the case worth naming: it reads as a generic
 * network error, it is the publisher's to fix rather than ours, and the
 * temptation when it appears is to turn verification off. These feed data
 * that decides what a farmer plants and spends, so an unverified source is
 * worse than a missing one — a stranger able to intercept the connection
 * could change the cost of a crop. The job records it and waits.
 */
export function describeFetchFailure(error: unknown): string {
  const code = (error as { code?: string })?.code;
  const message = (error as Error)?.message ?? 'Unknown error';

  switch (code) {
    case 'CERT_HAS_EXPIRED':
      return 'The publisher\'s TLS certificate has expired. Waiting for them to renew it; '
        + 'verification is not being disabled, because this source sets what farmers spend.';
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY':
      return 'The publisher is not sending a complete certificate chain. Waiting for them to fix it.';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'The publisher\'s hostname did not resolve.';
    case 'ECONNABORTED':
    case 'ETIMEDOUT':
      return 'The publisher did not answer in time.';
    default:
      return message.slice(0, 300);
  }
}

/**
 * Reads one source and records what happened, whatever happened.
 *
 * Never throws for a source being down: a publisher's outage is a fact to
 * record, not a reason to abandon the rest of the run. The caller decides
 * what an unavailable source means for it.
 */
export async function checkSource(
  source: MonitoredSource,
  fingerprint: (body: string, url: string) => string,
): Promise<SourceStatus> {
  const prior = await db
    .from('advisory_source_checks')
    .select('checksum')
    .eq('source_id', source.id)
    .maybeSingle();
  if (prior.error) throw prior.error;

  let checksum = prior.data?.checksum ?? null;
  let status: SourceStatus = 'unavailable';
  let detail: string | null = null;

  try {
    const response = await axios.get<string>(source.url, {
      timeout: 20_000,
      maxContentLength: 4_000_000,
      maxRedirects: 0,
      responseType: 'text',
    });
    const next = fingerprint(response.data, source.url);
    status = checksum && checksum !== next ? 'changed' : 'available';
    checksum = next;
  } catch (error) {
    detail = describeFetchFailure(error);
  }

  const saved = await db.from('advisory_source_checks').upsert({
    source_id: source.id,
    state_lgd: source.state,
    url: source.url,
    checked_at: new Date().toISOString(),
    status,
    checksum,
    detail,
  });
  if (saved.error) throw saved.error;

  logger.info('Official publication check', { source: source.id, status, detail });
  return status;
}
