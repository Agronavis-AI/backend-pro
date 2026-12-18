import axios from 'axios';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { logger } from '../config/logger';
import { db } from '../config/supabase';
import { bulletins, pmfby } from '../modules/recommend/calendarSources';
import { fromPostgrest } from '../shared/errors';
import type { Json } from '../types/database.types';

const run = promisify(execFile);
type Source = typeof pmfby | (typeof bulletins)[number];

async function suspend(source: Source, checked: string, raw?: Buffer) {
  const { error } = await db.rpc('calendar_suspend', {
    p_feed: source.id,
    p_checked: checked,
    p_original: raw?.toString('base64') ?? null,
  });
  if (error) throw fromPostgrest(error, 'Suspend changed calendar');
}

async function pull(source: Source) {
  const checked = new Date().toISOString();
  const response = await axios.get<ArrayBuffer>(source.url, {
    responseType: 'arraybuffer',
    timeout: 45000,
    maxContentLength: 16_000_000,
    maxRedirects: 0,
    validateStatus: (s) => s === 200 || s === 404 || s === 410,
  });
  if (response.status !== 200) {
    await suspend(source, checked);
    return 'withdrawn';
  }
  const raw = Buffer.from(response.data);
  const dir = await mkdtemp(join(tmpdir(), 'agronavis-calendar-'));
  try {
    const path = join(dir, 'source.pdf');
    await writeFile(path, raw);
    const python = resolve('.calendar-python/bin/python');
    const args =
      source.kind === 'historical'
        ? ['history', path]
        : ['bulletin', path, source.state, source.documentName];
    let data: Json;
    try {
      if (
        source.kind === 'historical' &&
        createHash('sha256').update(raw).digest('hex') !==
          '4b65674b922405a89c852e6901a741c34cce549d03e94f05da1a18fa93e95047'
      )
        throw new Error('Historical edition changed');
      const { stdout } = await run(
        existsSync(python) ? python : 'python3',
        ['calendar/extract.py', ...args],
        { timeout: 180000, maxBuffer: 8_000_000 },
      );
      data = JSON.parse(stdout);
    } catch (error) {
      // A successful HTTP response with a changed layout can no longer support the old advice.
      const unsupported =
        (error as { code?: number }).code === 65 ||
        (error as Error).message === 'Historical edition changed';
      if (!unsupported) throw error;
      await suspend(source, checked, raw);
      return 'unsupported';
    }
    const { data: status, error } = await db.rpc('calendar_publish', {
      p_feed: source.id,
      p_url: source.url,
      p_checked: checked,
      p_original: raw.toString('base64'),
      p_data: data,
      p_state: source.kind === 'bulletin' ? source.stateCode : null,
      p_district: source.kind === 'bulletin' ? source.districtCode : null,
    });
    if (error) throw fromPostgrest(error, 'Import calendar');
    return status;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function syncCalendars(group: 'historical' | 'bulletin') {
  const results: Record<string, string> = {};
  let failed = false;
  for (const source of group === 'historical' ? [pmfby] : bulletins) {
    try {
      results[source.id] = await pull(source);
    } catch (error) {
      failed = true;
      logger.warn('Calendar source failed', {
        feed: source.id,
        message: (error as Error).message.slice(0, 500),
      });
    }
  }
  logger.info('Calendar import finished', { results });
  if (failed) throw new Error('One or more calendar sources could not be imported');
  return results;
}
