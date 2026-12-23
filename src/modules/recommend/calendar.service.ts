import { createPrivateKey, sign } from 'node:crypto';
import type { CalendarChoice, FieldCalendar, SignedCalendar } from '../../types/api.types';
import { db } from '../../config/supabase';
import { readPlantingSite, indiaDate } from './plantingSite';
import { conflict, AppError, fromPostgrest, notFound } from '../../shared/errors';
import { assertOwnsField } from '../../shared/ownership';
import { districtFor, resolveCalendar } from './fieldCalendar';

export function signCalendar(result: FieldCalendar, secret = process.env.CALENDAR_SIGNING_KEY, keyId = process.env.CALENDAR_KEY_ID): SignedCalendar {
  if (!secret || !keyId) throw new AppError(503, 'Field calendar signing is unavailable');
  const key = createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Calendar requires an Ed25519 key');
  const payload = JSON.stringify(result);
  return { keyId, payload, signature: sign(null, Buffer.from(payload), key).toString('base64') };
}

export async function fieldCalendar(accountId: string, fieldId: string, choice: CalendarChoice) {
  const {field:data,site} = await readPlantingSite(accountId,fieldId);
  const { state, district } = data;
  const place = districtFor(state, district);
  const coverage = place && (!site || site.status === 'available')
    ? await db.rpc('crop_calendar_scoped', { p_state: place.stateCode, p_district: place.districtCode }) : null;
  if (coverage?.error) throw fromPostgrest(coverage.error, 'Read district calendar');
  return signCalendar({ ...resolveCalendar({ accountId, fieldId, fieldRevision: data.updated_at, state, district, irrigated: data.irrigated ?? null, choice }, coverage?.data ?? null), plantingSite: site });
}

export async function saveIrrigation(accountId: string, fieldId: string, irrigated: boolean) {
  const farmId = await assertOwnsField(accountId, fieldId);
  const { data, error } = await db.from('farm_fields').update({ irrigated }).eq('farm_id', farmId)
    .eq('id', fieldId).select('irrigated,updated_at').maybeSingle();
  if (error) throw fromPostgrest(error, 'Save field irrigation');
  if (!data) throw notFound('Field not found');
  return { irrigated: data.irrigated, calendarRevision: data.updated_at };
}

export async function saveAvailability(accountId: string, fieldId: string, available: boolean, revision: string) {
  const farm = await assertOwnsField(accountId, fieldId);
  const {data,error} = await db.from('farm_fields').update({available_to_plant: available, availability_day: indiaDate()})
    .eq('farm_id',farm).eq('id',fieldId).eq('updated_at',revision).select('updated_at').maybeSingle();
  if (error) throw fromPostgrest(error,'Save field availability');
  if (!data) throw conflict('Field changed. Refresh before confirming availability.');
  return {calendarRevision:data.updated_at};
}
