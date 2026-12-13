import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { db } from '../config/supabase';
import { logger } from '../config/logger';
import type { Json } from '../types';
import { fetchPower, powerDays, powerEvidence, powerRange } from '../modules/weather/power';
import { redisOptions } from '../modules/weather/powerArchive';

type Work = { latitude:number; longitude:number; startDay:string; endDay:string };
type PendingWork = { latitude:number; longitude:number; day:string };
export const powerJobId = (w:Work) => `${w.latitude}_${w.longitude}_${w.startDay}_${w.endDay}`;
export function groupPendingWork(rows:PendingWork[]):Work[] {
  const grouped=new Map<string, PendingWork[]>();
  for (const row of rows) {
    const key=`${row.latitude}:${row.longitude}`;
    grouped.set(key,[...(grouped.get(key) ?? []),row]);
  }
  return [...grouped.values()].map(group=>({latitude:group[0]!.latitude,longitude:group[0]!.longitude,
    startDay:group.map(r=>r.day).sort()[0]!,endDay:group.map(r=>r.day).sort().at(-1)!}));
}
export async function ingest(w:Work) {
  const data=await fetchPower(w.latitude,w.longitude,w.startDay,w.endDay);
  const readings=powerDays(data,w.latitude);
  let recorded=0;
  for (const reading of readings) {
    if (reading.date < w.startDay || reading.date > w.endDay) continue;
    const evidence=powerEvidence(data,reading.date);
    const {error}=await db.rpc('power_record',{p_lat:w.latitude,p_lon:w.longitude,p_day:reading.date,
      p_fetched:new Date().toISOString(),p_raw:evidence.raw,p_metadata:evidence.metadata,p_reading:reading as unknown as Json});
    if(error) throw new Error(error.message);
    recorded++;
  }
  // POWER can publish a range with a few unavailable days. Successful days are
  // archived; untouched work rows stay in Postgres and are retried later.
  if (!recorded) throw new Error('NASA POWER returned no valid observations for requested range');
}

export async function startPowerWorker() {
  const queueUrl=process.env.WEATHER_QUEUE_REDIS_URL, cacheUrl=process.env.WEATHER_CACHE_REDIS_URL;
  if(!queueUrl || !cacheUrl) throw new Error('Configure both weather Redis instances');
  const queueConn=redisOptions(queueUrl);
  const inspect=async (url:string,policy:string) => {
    const client=new Redis({...redisOptions(url),maxRetriesPerRequest:1,commandTimeout:5000});
    try {
      const info=await client.info();
      const id=/^run_id:([^\r\n]+)/m.exec(info)?.[1];
      if(!id || !info.includes(`maxmemory_policy:${policy}\r\n`)) throw new Error(`Expected Redis memory policy ${policy}`);
      return id;
    } finally {client.disconnect();}
  };
  const [queueId,cacheId]=await Promise.all([inspect(queueUrl,'noeviction'),inspect(cacheUrl,'allkeys-lru')]);
  if(queueId===cacheId) throw new Error('Weather queue and cache require separate Redis instances');
  const queue=new Queue<Work>('power-daily',{connection:queueConn});
  const worker=new Worker<Work>('power-daily',job=>ingest(job.data),{connection:queueConn,concurrency:1,limiter:{max:1,duration:1000}});
  worker.on('error',err=>logger.error('Weather worker error',{message:err.message}));
  worker.on('failed',(job,err)=>logger.warn('Weather ingestion failed',{id:job?.id,error:err.message}));
  let running=false;
  async function reconcile() {
    if(running)return;
    running=true;
    try {
      const end=powerRange(7).end;
      const schedule=await db.rpc('power_schedule',{p_end:end});
      if(schedule.error)throw new Error(schedule.error.message);
      const {data,error}=await db.rpc('power_next_work',{p_limit:100});
      if(error)throw new Error(error.message);
      if(data?.length) {
        const jobs=groupPendingWork(data as PendingWork[]);
        await queue.addBulk(jobs.map(w=>({name:'observe',data:w,opts:{jobId:powerJobId(w),
        attempts:3,backoff:{type:'exponential',delay:15000},removeOnComplete:true,removeOnFail:true}})));
        logger.info('Weather work queued',{pendingDays:data.length,rangeJobs:jobs.length});
      }
    } catch(error){ logger.error('Weather reconciliation failed',{message:(error as Error).message}); }
    finally {running=false;}
  }
  const timer=setInterval(()=>void reconcile(),60000);
  await reconcile();
  return async()=>{clearInterval(timer);await worker.close();await queue.close();};
}
if(require.main===module) {
  startPowerWorker().then(close=>{
    process.once('SIGTERM',()=>void close());
    process.once('SIGINT',()=>void close());
  }).catch(err=>{logger.error('Weather worker startup failed',{message:err.message});process.exitCode=1;});
}
