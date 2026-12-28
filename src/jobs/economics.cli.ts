import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { db } from '../config/supabase';
import { verifyAndLocate } from './sourceArchive';
import directory from '../modules/recommend/districtDirectory.json';

/**
 * Importing district yield and cost, with the document it came from.
 *
 * `source_checksum` existed from the start, but nothing ever checked it
 * against real bytes — it was whatever a human typed into the JSON. A
 * matching checksum only proves a byte count; it says nothing to a farmer
 * or an auditor asking a year later what the number actually was, once the
 * publisher's page has moved on or its certificate has lapsed again.
 *
 * `source_file`, now optional per row, names a local copy of the document
 * that produced it. When present, its bytes are hashed, checked against the
 * asserted checksum, and archived in the private `source-evidence` bucket —
 * once per document, however many rows cite it, so the same PDF supplying
 * forty district figures is stored once, not forty times.
 *
 * Still optional: historical rows entered before a document was kept on hand
 * can be imported without one, and stay exactly as honest as the checksum
 * alone ever was. `source_path` is null for those, which is the schema
 * saying outright what is and is not archived.
 */

const row = z.object({
  state_lgd: z.number().int().positive(), district_lgd: z.number().int().positive().nullable(),
  crop: z.string().trim().min(1).transform(v => v.toLowerCase()),
  season: z.string().trim().min(1).transform(v => v.toLowerCase()),
  metric: z.enum(['yield', 'cost']), value: z.number().positive().max(999999999),
  unit: z.enum(['kg/ha', 'INR/ha']), cost_basis: z.enum(['A2', 'A2+FL', 'C2']).nullable(),
  year: z.number().int().min(1990).max(new Date().getUTCFullYear()),
  source_url: z.string().url().startsWith('https://'), source_locator: z.string().trim().min(1),
  source_checksum: z.string().regex(/^[a-f0-9]{64}$/), valid_until: z.string().date(),
  // Local path to the document this row was read from. Not stored; consumed
  // at import time to verify and archive, then dropped before the upsert.
  source_file: z.string().trim().min(1).optional(),
}).strict().superRefine((r, context) => {
  const state = Object.values(directory).find(s => s.code === r.state_lgd);
  if (!state || (r.district_lgd !== null && !Object.values(state.districts).includes(r.district_lgd)))
    context.addIssue({ code: 'custom', message: 'District does not belong to the supplied state' });
  if (r.metric === 'yield' ? r.unit !== 'kg/ha' || r.cost_basis !== null : r.unit !== 'INR/ha' || !r.cost_basis)
    context.addIssue({ code: 'custom', message: 'Metric, unit and cost basis disagree' });
});

type Row = z.infer<typeof row>;

/**
 * Verifies and archives every document a batch cites, once each.
 *
 * Fails the whole import on a mismatch rather than importing some rows and
 * not others: a checksum that does not match its file means the row asserts
 * a source it cannot prove, and silently accepting the rest of the batch
 * would bury that next to evidence that did check out.
 */
async function archiveSourceDocuments(rows: Row[]): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  const byChecksum = new Map(rows.filter(r => r.source_file).map(r => [r.source_checksum, r.source_file!]));

  for (const [checksum, file] of byChecksum) {
    const bytes = await readFile(file);
    const { path, contentType } = verifyAndLocate(file, bytes, checksum);

    // The checksum is the key, so the same document imported again is the
    // same object: upsert rather than erroring on an existing archive.
    const { error } = await db.storage
      .from('source-evidence')
      .upload(path, bytes, { contentType, upsert: true });
    if (error) throw new Error(`Archiving ${file} failed: ${error.message}`);

    paths.set(checksum, path);
  }
  return paths;
}

async function main() {
  const path = process.argv[2];
  if (!path) throw new Error('Pass a normalized economic evidence JSON file');
  const rows = z.array(row).min(1).max(10000).parse(JSON.parse(await readFile(path, 'utf8')));

  const archived = await archiveSourceDocuments(rows);
  const toWrite = rows.map(({ source_file, ...r }) => ({
    ...r,
    source_path: archived.get(r.source_checksum) ?? null,
  }));

  // One database statement prevents partial imports. Replays retain the original evidence.
  const { error } = await db.from('crop_economic_evidence').upsert(toWrite, {
    onConflict: 'state_lgd,district_lgd,crop,season,metric,cost_basis,year,source_checksum,source_locator',
    ignoreDuplicates: true,
  });
  if (error) throw error;

  const withDocument = toWrite.filter(r => r.source_path).length;
  process.stdout.write(
    `Validated and submitted ${rows.length} evidence rows `
    + `(${withDocument} with an archived source document, ${archived.size} unique)\n`,
  );
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
