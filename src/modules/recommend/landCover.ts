import { createHash } from 'node:crypto';
import { bboxOf, pointInRing, type Ring } from '../satellite/polygon';
import { TtlCache } from '../../shared/cache';

export type LandCover = 'cropland' | 'nonfarm' | 'mixed' | 'unavailable';
const cache = new TtlCache<LandCover>(86400000);
const pending = new Map<string, Promise<LandCover>>();

function ringsOf(polygon: unknown): Ring[] | null {
  const geo = polygon as { type?: string; coordinates?: unknown } | null;
  const rings: unknown = Array.isArray(polygon)
    ? [polygon]
    : geo?.type === 'Polygon' && geo.coordinates;
  if (!Array.isArray(rings) || !rings.length || rings.length > 20) return null;
  for (const ring of rings) {
    if (
      !Array.isArray(ring) ||
      ring.length < 3 ||
      ring.length > 1000 ||
      !ring.every(
        (p) =>
          Array.isArray(p) &&
          Number.isFinite(p[0]) &&
          Number.isFinite(p[1]) &&
          p[0] >= 68 &&
          p[0] <= 98 &&
          p[1] >= 6 &&
          p[1] <= 38,
      )
    )
      return null;
  }
  return rings as Ring[];
}

// Classify native pixel centres within the polygon, excluding holes. Keep
// unknown and no-data pixels in the denominator so they cannot imply cropland.
export function classifyPixels(
  values: ArrayLike<number>,
  width: number,
  rings: Ring[],
  left: number,
  top: number,
  dx: number,
  dy: number,
): LandCover {
  let total = 0,
    crop = 0,
    nonfarm = 0,
    hasInterior = false;
  const holes = rings.slice(1);
  const inside = (x: number, y: number) =>
    pointInRing(x, y, rings[0]) && !holes.some((r) => pointInRing(x, y, r));
  for (let i = 0; i < values.length; i++) {
    const x = left + ((i % width) + 0.5) * dx,
      y = top + (Math.floor(i / width) + 0.5) * dy;
    if (!inside(x, y)) continue;
    if (
      !hasInterior &&
      inside(x - dx, y) &&
      inside(x + dx, y) &&
      inside(x, y - dy) &&
      inside(x, y + dy)
    )
      hasInterior = true;
    total++;
    if (values[i] === 40) crop++;
    if (values[i] === 50 || values[i] === 80) nonfarm++;
  }
  if (total < 9) return 'mixed';
  if (nonfarm / total >= 0.8) return 'nonfarm';
  return hasInterior && crop / total >= 0.9 && nonfarm === 0 ? 'cropland' : 'mixed';
}

async function readCover(rings: Ring[]): Promise<LandCover> {
  const [west, south, east, north] = bboxOf(rings[0]);
  const lat = Math.floor(south / 3) * 3,
    lon = Math.floor(west / 3) * 3;
  if (east > lon + 3 || north > lat + 3 || east <= west || north <= south) return 'mixed';
  const tile = 'N' + String(lat).padStart(2, '0') + 'E' + String(lon).padStart(3, '0');
  const url =
    'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_' +
    tile +
    '_Map.tif';
  const { fromUrl } = require('geotiff') as typeof import('geotiff');
  const signal = AbortSignal.timeout(8000);
  const tiff = await fromUrl(url, { allowFullFile: false }, signal);
  try {
    const image = await tiff.getImage();
    const [ox, oy] = image.getOrigin(),
      [dx, dy] = image.getResolution();
    if (!(dx > 0 && dy < 0)) return 'unavailable';
    const x = Math.floor((west - ox) / dx),
      y = Math.floor((north - oy) / dy);
    const right = Math.ceil((east - ox) / dx),
      bottom = Math.ceil((south - oy) / dy);
    const area = (right - x) * (bottom - y);
    if (
      x < 0 ||
      y < 0 ||
      right > image.getWidth() ||
      bottom > image.getHeight() ||
      area > 65536 ||
      area * rings.reduce((n, r) => n + r.length, 0) > 3000000
    )
      return 'mixed';
    const pixels = await image.readRasters({
      window: [x, y, right, bottom],
      samples: [0],
      interleave: true,
      signal,
    });
    return classifyPixels(pixels, right - x, rings, ox + x * dx, oy + y * dy, dx, dy);
  } finally {
    await tiff.close();
  }
}

export async function fieldCover(polygon: unknown): Promise<LandCover> {
  const rings = ringsOf(polygon);
  if (!rings) return 'mixed';
  const key = createHash('sha256').update(JSON.stringify(rings)).digest('hex');
  const hit = cache.get(key) ?? pending.get(key);
  if (hit) return hit;
  if (pending.size >= 4) return 'unavailable';
  const work = readCover(rings)
    .then((value) => {
      if (value !== 'unavailable') cache.set(key, value);
      return value;
    })
    .catch((): LandCover => 'unavailable')
    .finally(() => pending.delete(key));
  pending.set(key, work);
  return work;
}
