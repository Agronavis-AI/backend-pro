import axios from 'axios';
import type {
  CurrentWeather,
  ForecastDay,
  Json,
  SolarDay,
  WeatherBundle,
} from '@agronavis/shared-types';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { db } from '../../config/supabase';
import { TtlCache } from '../../shared/cache';
import { upstreamFailure } from '../../shared/errors';
import { fetchPower, powerDays, powerRange } from './power';
import { archivedSolar } from './powerArchive';

const OWM_BASE = 'https://api.openweathermap.org/data/2.5';

/** The subset of an OpenWeatherMap forecast slot this service reads. */
interface OwmSlot {
  dt_txt: string;
  main: { temp: number; humidity: number };
  wind?: { speed?: number; deg?: number };
  rain?: { '3h'?: number };
  pop?: number;
  weather?: { description?: string; icon?: string }[];
}

const currentCache = new TtlCache<CurrentWeather>(30 * 60_000);
const forecastCache = new TtlCache<ForecastDay[]>(30 * 60_000);
const solarCache = new TtlCache<SolarDay[]>(12 * 60 * 60_000);

/** Coordinates rounded to ~1 km so neighbouring farms share a cache entry. */
const coordKey = (lat: number, lon: number, suffix = ''): string =>
  `${lat.toFixed(2)}:${lon.toFixed(2)}${suffix}`;

function requireOwmKey(): string {
  if (!env.OPENWEATHER_API_KEY) {
    throw upstreamFailure('Weather is unavailable: OPENWEATHER_API_KEY is not configured');
  }
  return env.OPENWEATHER_API_KEY;
}

async function getCurrent(lat: number, lon: number): Promise<CurrentWeather> {
  return currentCache.wrap(coordKey(lat, lon), async () => {
    try {
      const { data } = await axios.get(`${OWM_BASE}/weather`, {
        params: { lat, lon, units: 'metric', appid: requireOwmKey() },
        timeout: 10_000,
      });
      const icon: string = data.weather?.[0]?.icon ?? '01d';
      return {
        temp: Math.round(data.main.temp),
        feelsLike: Math.round(data.main.feels_like),
        humidity: data.main.humidity,
        windSpeed: Math.round(data.wind.speed * 3.6), // m/s → km/h
        description: data.weather?.[0]?.description ?? '',
        icon,
        iconUrl: `https://openweathermap.org/img/wn/${icon}@2x.png`,
        pressure: data.main.pressure,
        visibility: Math.round((data.visibility ?? 10_000) / 1000),
        observedAt: new Date((data.dt ?? Date.now() / 1000) * 1000).toISOString(),
      } satisfies CurrentWeather;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        throw upstreamFailure('OpenWeatherMap rejected the API key');
      }
      throw upstreamFailure(`Current weather unavailable: ${(error as Error).message}`);
    }
  });
}

async function getForecast(lat: number, lon: number): Promise<ForecastDay[]> {
  return forecastCache.wrap(coordKey(lat, lon), async () => {
    try {
      const { data } = await axios.get(`${OWM_BASE}/forecast`, {
        params: { lat, lon, units: 'metric', cnt: 40, appid: requireOwmKey() },
        timeout: 10_000,
      });

      // OWM returns 3-hour slots; fold them into calendar days.
      const byDate = new Map<string, OwmSlot[]>();
      for (const slot of (data.list ?? []) as OwmSlot[]) {
        const date = String(slot.dt_txt).split(' ')[0]!;
        const bucket = byDate.get(date);
        if (bucket) bucket.push(slot);
        else byDate.set(date, [slot]);
      }

      return Array.from(byDate.entries())
        .slice(0, 5)
        .map(([date, slots]) => {
          const temps = slots.map((s) => s.main.temp);
          const rain = slots.reduce((sum, s) => sum + (s.rain?.['3h'] ?? 0), 0);
          const pop = Math.max(...slots.map((s) => s.pop ?? 0));
          // The midday slot best represents the day's headline conditions.
          const noon =
            slots.find((s) => s.dt_txt.includes('12:00:00')) ?? slots[Math.floor(slots.length / 2)]!;
          return {
            date,
            tempMin: Math.round(Math.min(...temps)),
            tempMax: Math.round(Math.max(...temps)),
            humidity: Math.round(
              slots.reduce((sum, x) => sum + x.main.humidity, 0) / slots.length,
            ),
            rainMm: Math.round(rain * 10) / 10,
            windSpeed: Math.round((noon.wind?.speed ?? 0) * 3.6),
            windFromDeg:
              typeof noon.wind?.deg === 'number' ? Math.round(noon.wind.deg) : null,
            description: noon.weather?.[0]?.description ?? '',
            icon: noon.weather?.[0]?.icon ?? '01d',
            rainProbability: Math.round(pop * 100),
          } satisfies ForecastDay;
        });
    } catch (error) {
      throw upstreamFailure(`Forecast unavailable: ${(error as Error).message}`);
    }
  });
}

async function getSolar(lat: number, lon: number, days = 7): Promise<SolarDay[]> {
  const range = powerRange(days);
  if (process.env.POWER_ARCHIVE_ENABLED === 'true') return archivedSolar(lat, lon, range);
  return solarCache.wrap(coordKey(lat, lon, `:${range.start}:${range.end}`), async () => {
    try { return powerDays(await fetchPower(lat, lon, range.start, range.end), lat); }
    catch (error) {
      logger.warn('NASA POWER unavailable', { error: (error as Error).message });
      return [];
    }
  });
}

/** ET₀ minus rainfall across the most recent days, in mm. Null without data. */
export function waterDeficit(solar: SolarDay[], days = 3): number | null {
  if (solar.length === 0) return null;
  const recent = solar.slice(-days);
  const deficit = recent.reduce((sum, d) => sum + (d.et0 - d.precipitation), 0);
  return Math.round(deficit * 10) / 10;
}

export const weatherService = {
  getCurrent,
  getForecast,
  getSolar,

  async getBundle(lat: number, lon: number): Promise<WeatherBundle> {
    const [current, forecast, solar] = await Promise.all([
      getCurrent(lat, lon),
      getForecast(lat, lon),
      getSolar(lat, lon, 7),
    ]);
    return {
      current,
      forecast,
      solar,
      waterDeficitMm: waterDeficit(solar),
      fetchedAt: new Date().toISOString(),
    };
  },

  /**
   * Persists the latest bundle so the app can render weather offline and the
   * advisory generator has a value to fall back on when OWM is unreachable.
   */
  async saveSnapshot(farmId: string, bundle: WeatherBundle): Promise<void> {
    const { error } = await db.from('weather_snapshots').upsert(
      {
        farm_id: farmId,
        snapshot_date: new Date().toISOString().slice(0, 10),
        payload: bundle as unknown as Json,
      },
      { onConflict: 'farm_id,snapshot_date' },
    );
    if (error) logger.warn('Weather snapshot not saved', { farmId, error: error.message });
  },

  async getSnapshot(farmId: string): Promise<WeatherBundle | null> {
    const { data } = await db
      .from('weather_snapshots')
      .select('payload')
      .eq('farm_id', farmId)
      .order('snapshot_date', { ascending: false })
      .limit(1)
      .maybeSingle();
    return (data?.payload as unknown as WeatherBundle) ?? null;
  },
};
