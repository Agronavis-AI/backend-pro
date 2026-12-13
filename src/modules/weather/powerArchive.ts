import Redis from 'ioredis';
import type { SolarDay } from '../../types';
import { db } from '../../config/supabase';
import { logger } from '../../config/logger';
import { fromPostgrest } from '../../shared/errors';

let cache: Redis | undefined;
export function redisOptions(endpoint: string) {
  const url = new URL(endpoint);
  if (!['redis:', 'rediss:'].includes(url.protocol)) throw new Error('Invalid Redis endpoint');
  return { host: url.hostname, port: Number(url.port || 6379), username: decodeURIComponent(url.username) || undefined,
    password: decodeURIComponent(url.password) || undefined, db: Number(url.pathname.slice(1) || 0),
    ...(url.protocol === 'rediss:' ? { tls: { servername: url.hostname } } : {}) };
}

function cacheClient() {
  const endpoint = process.env.WEATHER_CACHE_REDIS_URL;
  if (!endpoint) return;
  if (!cache) {
    cache = new Redis({ ...redisOptions(endpoint), enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 300 });
    cache.on('error', () => logger.debug('Weather cache unavailable'));
  }
  return cache.status === 'ready' ? cache : undefined;
}

export async function archivedSolar(latitude:number, longitude:number, range:{start:string; end:string}):Promise<SolarDay[]> {
  const lat=Number(latitude.toFixed(4)), lon=Number(longitude.toFixed(4));
  const key=`power:v1:${lat}:${lon}:${range.start}:${range.end}`;
  const redis=cacheClient();
  const hit=await redis?.get(key).catch(()=>null);
  if(hit) {
    try { const rows=JSON.parse(hit); if(Array.isArray(rows) && rows.every(r=>r?.observationId && r.date>=range.start && r.date<=range.end)) return rows; }
    catch { /* Evicted or damaged cache entries are rebuilt from Postgres. */ }
  }
  const {data,error}=await db.rpc('power_history',{p_lat:lat,p_lon:lon,p_start:range.start,p_end:range.end});
  if(error) throw fromPostgrest(error,'Read weather observations');
  const days=data ?? [];
  const known=new Set(days.map(d=>d.date));
  const missing=[];
  for(let ms=Date.parse(range.start);ms<=Date.parse(range.end);ms+=86400000) {
    const day=new Date(ms).toISOString().slice(0,10);
    if(!known.has(day)) missing.push({latitude:lat,longitude:lon,day});
  }
  if(missing.length) {
    const write=await db.from('power_work').upsert(missing,{onConflict:'latitude,longitude,day',ignoreDuplicates:true});
    if(write.error) logger.warn('Could not schedule weather refresh',{code:write.error.code});
  }
  await redis?.set(key,JSON.stringify(days),'EX',missing.length?30:600).catch(()=>{});
  return days;
}
