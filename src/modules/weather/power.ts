import axios from 'axios';
import type { Json, SolarDay } from '../../types';
import { dayOfYearFrom, referenceEt0 } from './et0';

const NASA_POWER_BASE = 'https://power.larc.nasa.gov/api/temporal/daily/point';
type PowerResponse = {
  properties?: { parameter?: Record<string, Record<string,number>> };
  parameters?: Record<string,{units:string}>;
  geometry?: Json;
  header?: { sources?: string[]; time_standard?: string; api?: Json };
};
export function powerRange(days: number, now = Date.now()) {
  const end = now - 2 * 86400000;
  return { start: new Date(end - (days - 1)*86400000).toISOString().slice(0,10), end: new Date(end).toISOString().slice(0,10) };
}

export async function fetchPower(lat:number,lon:number,start:string,end:string) {
      const { data } = await axios.get<PowerResponse>(NASA_POWER_BASE, {
        params: {
          start: start.replaceAll('-', ''),
          end: end.replaceAll('-', ''),
          latitude: lat.toFixed(4),
          longitude: lon.toFixed(4),
          community: 'AG',
          // FAO-56 inputs, then the two soil wetness layers. POWER publishes
          // no ET₀ of its own; it is computed below. GWETROOT is the one the
          // irrigation advice checks itself against — a modelled deficit over
          // a root zone that is already wet usually means rain or irrigation
          // the balance never saw.
          parameters:
            'ALLSKY_SFC_SW_DWN,T2M_MAX,T2M_MIN,RH2M,WS2M,PRECTOTCORR,GWETTOP,GWETROOT',
          format: 'JSON',
        },
        timeout: 15_000,
      });

  return data;
}
export function powerDays(data:PowerResponse, lat:number):SolarDay[] {
      const p = data?.properties?.parameter ?? {};
      const radiation: Record<string, number> = p.ALLSKY_SFC_SW_DWN ?? {};
      const tMaxAll: Record<string, number> = p.T2M_MAX ?? {};
      const tMinAll: Record<string, number> = p.T2M_MIN ?? {};
      const rhAll: Record<string, number> = p.RH2M ?? {};
      const windAll: Record<string, number> = p.WS2M ?? {};
      const precipAll: Record<string, number> = p.PRECTOTCORR ?? {};
      const wetTopAll: Record<string, number> = p.GWETTOP ?? {};
      const wetRootAll: Record<string, number> = p.GWETROOT ?? {};

      // POWER uses -999 for "no data"; those days must not reach the model.
      const valid = (v: number | undefined): v is number =>
        typeof v === 'number' && v > -900;

      return Object.keys(radiation)
        .sort()
        .flatMap<SolarDay>((key) => {
          const units = data.parameters?.ALLSKY_SFC_SW_DWN?.units?.toLowerCase() ?? '';
          const factor = units.includes('mj') ? 1 : /kw-?h/.test(units) ? 3.6 : null;
          const rawSolar = radiation[key];
          if (!factor || !valid(rawSolar)) return [];
          const solarRadiation = rawSolar * factor;
          const tMax = tMaxAll[key];
          const tMin = tMinAll[key];
          if (!valid(solarRadiation) || !valid(tMax) || !valid(tMin)) return [];

          const date = `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;

          // FAO-56 names 60% and 2 m/s as the substitutes when humidity or wind
          // are unavailable. Recording which were used keeps the report honest
          // about how firm each day's ET₀ is.
          const substituted: SolarDay['substituted'] = [];
          if (!valid(rhAll[key])) substituted.push('humidity');
          if (!valid(windAll[key])) substituted.push('wind');
          if (!valid(precipAll[key])) substituted.push('precipitation');

          const humidity = valid(rhAll[key]) ? rhAll[key]! : 60;
          const windSpeed2m = valid(windAll[key]) ? windAll[key]! : 2;

          const et0 = referenceEt0({
            tMax,
            tMin,
            rhMean: humidity,
            windSpeed2m,
            solarRadiation,
            latitude: lat,
            dayOfYear: dayOfYearFrom(new Date(`${date}T00:00:00Z`)),
          });

          return [
            {
              date,
              solarRadiation: Math.round(solarRadiation * 10) / 10,
              et0: Math.round(et0 * 100) / 100,
              precipitation: valid(precipAll[key]) ? Math.round(precipAll[key]! * 10) / 10 : 0,
              temperatureMax: Math.round(tMax),
              temperatureMin: Math.round(tMin),
              humidity: Math.round(humidity),
              windSpeed2m: Math.round(windSpeed2m * 10) / 10,
              // Left null rather than defaulted: a guessed soil moisture would
              // be checked against the water balance as though it were
              // measured, which is the opposite of the point.
              soilWetnessSurface: valid(wetTopAll[key])
                ? Math.round(wetTopAll[key]! * 1000) / 1000
                : null,
              soilWetnessRoot: valid(wetRootAll[key])
                ? Math.round(wetRootAll[key]! * 1000) / 1000
                : null,
              substituted,
            },
          ];
        });
}
export function powerEvidence(data:PowerResponse,day:string) {
  const key=day.replaceAll('-','');
  return {
    metadata:{product:'NASA POWER daily point AG', endpoint:NASA_POWER_BASE, geometry:data.geometry ?? null,
      sources:data.header?.sources ?? [], api:data.header?.api ?? null, timeStandard:data.header?.time_standard ?? null,
      parameters:data.parameters ?? {}, method:'agronavis-et0-v1'},
    raw:Object.fromEntries(Object.entries(data.properties?.parameter ?? {}).map(([name,series])=>[name,series[key] ?? null])),
  };
}
