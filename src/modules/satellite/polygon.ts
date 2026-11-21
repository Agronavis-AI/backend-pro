/**
 * The field's own shape, for sampling the satellite over it.
 *
 * Readings used to be taken from a fixed 200 m square around the field's
 * centre, which for a one-acre plot is mostly the neighbours' land and for a
 * large one misses most of the crop. These helpers let the sample follow the
 * boundary the farmer actually drew.
 */

export type Ring = [number, number][];

/**
 * The outer ring of a GeoJSON Polygon, as stored on `farm_fields.polygon`.
 *
 * Holes are ignored: a field with a well in the middle is still that field,
 * and excluding the hole would only remove a few pixels from an average.
 */
export function ringOf(polygon: unknown): Ring | null {
  if (!polygon || typeof polygon !== 'object') return null;
  const geometry = polygon as { type?: string; coordinates?: unknown };
  if (geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) return null;

  const outer = geometry.coordinates[0];
  if (!Array.isArray(outer) || outer.length < 4) return null;

  const ring: Ring = [];
  for (const point of outer) {
    if (!Array.isArray(point) || point.length < 2) return null;
    const [lon, lat] = point as [unknown, unknown];
    if (typeof lon !== 'number' || typeof lat !== 'number') return null;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    ring.push([lon, lat]);
  }
  return ring;
}

/** `[minX, minY, maxX, maxY]` in whatever coordinates the ring is in. */
export function bboxOf(ring: Ring): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

/**
 * Ray casting: count the ring's edges a ray to the right crosses.
 *
 * Planar, so it must be given projected coordinates when the answer has to be
 * right — over a field a degree-space test would be wrong by the cosine of
 * the latitude, which at 22°N is about seven per cent.
 */
export function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    // Edges that straddle the ray's row, and whose crossing is to the right.
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
