import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { db } from '../config/supabase';
import directory from '../modules/recommend/districtDirectory.json';

const row = z.object({
  state_lgd: z.number().int().positive(), district_lgd: z.number().int().positive().nullable(),
  crop: z.string().trim().min(1).transform(v => v.toLowerCase()),
  season: z.string().trim().min(1).transform(v => v.toLowerCase()),
  metric: z.enum(['yield', 'cost']), value: z.number().positive().max(999999999),
  unit: z.enum(['kg/ha', 'INR/ha']), cost_basis: z.enum(['A2', 'A2+FL', 'C2']).nullable(),
  year: z.number().int().min(1990).max(new Date().getUTCFullYear()),
  source_url: z.string().url().startsWith('https://'), source_locator: z.string().trim().min(1),
  source_checksum: z.string().regex(/^[a-f0-9]{64}$/), valid_until: z.string().date(),
}).strict().superRefine((r, context) => {
  const state = Object.values(directory).find(s => s.code === r.state_lgd);
  if (!state || (r.district_lgd !== null && !Object.values(state.districts).includes(r.district_lgd)))
    context.addIssue({ code: 'custom', message: 'District does not belong to the supplied state' });
  if (r.metric === 'yield' ? r.unit !== 'kg/ha' || r.cost_basis !== null : r.unit !== 'INR/ha' || !r.cost_basis)
    context.addIssue({ code: 'custom', message: 'Metric, unit and cost basis disagree' });
});

async function main() {
  const path = process.argv[2];
  if (!path) throw new Error('Pass a normalized economic evidence JSON file');
  const rows = z.array(row).min(1).max(10000).parse(JSON.parse(await readFile(path, 'utf8')));
  // One database statement prevents partial imports. Replays retain the original evidence.
  const { error } = await db.from('crop_economic_evidence').upsert(rows, {
    onConflict: 'state_lgd,district_lgd,crop,season,metric,cost_basis,year,source_checksum,source_locator',
    ignoreDuplicates: true,
  });
  if (error) throw error;
  process.stdout.write(`Validated and submitted ${rows.length} evidence rows\n`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
