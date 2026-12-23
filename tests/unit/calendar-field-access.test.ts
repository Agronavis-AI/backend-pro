import { generateKeyPairSync } from 'node:crypto';
import { db } from '../../src/config/supabase';
import { fieldCalendar, saveIrrigation, saveAvailability } from '../../src/modules/recommend/calendar.service';
import { assertOwnsField } from '../../src/shared/ownership';

jest.mock('../../src/config/supabase', () => ({ db: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock('../../src/shared/ownership', () => ({ assertOwnsField: jest.fn() }));
jest.mock('../../src/modules/recommend/landCover', () => ({ fieldCover:jest.fn().mockResolvedValue('cropland') }));
const field = { crops:[], available_to_plant:true, get availability_day(){return new Date(Date.now()+19800000).toISOString().slice(0,10)}, state: 'Bihar', district: 'Supaul', irrigated: true, updated_at: 'rev1' };
const query = { limit:jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), maybeSingle: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  (db.from as jest.Mock).mockReturnValue(query);
});

it('scopes the field before looking up rules and saves irrigation only on the owned farm', async () => {
  query.maybeSingle.mockResolvedValueOnce({data:null});
  await expect(fieldCalendar('other', 'field', {})).rejects.toMatchObject({statusCode:404});
  expect(query.eq).toHaveBeenCalledWith('farms.farmer_id','other');
  expect(db.rpc).not.toHaveBeenCalled();
  (assertOwnsField as jest.Mock).mockRejectedValueOnce(new Error('Forbidden'));
  await expect(saveIrrigation('other','field',false)).rejects.toThrow('Forbidden');
  expect(query.update).not.toHaveBeenCalled();
  (assertOwnsField as jest.Mock).mockResolvedValueOnce('farm');
  query.maybeSingle.mockResolvedValueOnce({data: field});
  expect(await saveIrrigation('user','field',true)).toEqual({irrigated:true, calendarRevision:'rev1'});
  expect(query.eq).toHaveBeenCalledWith('farm_id','farm');
});
it('reads only the stored field district and includes its input revision in the signed response', async () => {
  const oldKey = process.env.CALENDAR_SIGNING_KEY;
  const oldId = process.env.CALENDAR_KEY_ID;
  try {
    process.env.CALENDAR_SIGNING_KEY = generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64');
    process.env.CALENDAR_KEY_ID = 'fixture';
    query.maybeSingle.mockResolvedValueOnce({data:field}).mockResolvedValueOnce({data:{...field,district:null}});
    (db.rpc as jest.Mock).mockResolvedValueOnce({data:{stateCode:10,rules:[],fetchedAt:'2026-12-01T10:00:00Z',release:{defaultEnabled:false,districts:{}}}});
    expect(JSON.parse((await fieldCalendar('user','field',{})).payload)).toMatchObject({accountId:'user',fieldRevision:'rev1',district:'Supaul',irrigated:true,decisions:[]});
    expect(db.rpc).toHaveBeenCalledWith('crop_calendar_scoped',{p_state:10,p_district:223});
    expect(JSON.parse((await fieldCalendar('user','field',{})).payload).decisions).toEqual([]);
    expect(db.rpc).toHaveBeenCalledTimes(1);
  } finally {
    if (oldKey === undefined) delete process.env.CALENDAR_SIGNING_KEY; else process.env.CALENDAR_SIGNING_KEY=oldKey;
    if (oldId === undefined) delete process.env.CALENDAR_KEY_ID; else process.env.CALENDAR_KEY_ID=oldId;
  }
});

it('rejects stale availability updates and scopes writes to the owned farm', async () => {
  (assertOwnsField as jest.Mock).mockResolvedValueOnce('farm');
  query.maybeSingle.mockResolvedValueOnce({ data: null });
  await expect(saveAvailability('user', 'field', true, 'old-revision')).rejects.toMatchObject({ statusCode: 409 });
  expect(query.eq).toHaveBeenCalledWith('farm_id', 'farm');
  expect(query.eq).toHaveBeenCalledWith('updated_at', 'old-revision');
});
