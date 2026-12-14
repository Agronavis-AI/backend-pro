
export type Position = [number, number];

export type LinearRing = Position[];

export type PolygonInput =
  | LinearRing
  | {
      type: 'Polygon';
      coordinates: LinearRing[];
    };

export interface GeometryIssue {
  code:
    | 'INVALID_RING'
    | 'RING_NOT_CLOSED'
    | 'SELF_INTERSECTION'
    | 'INVALID_COORDINATE'
    | 'INVALID_AREA'
    | 'AREA_MISMATCH';
  message: string;
}

const EARTH_RADIUS_METERS = 6_378_137;
const SQUARE_METERS_PER_ACRE = 4_046.8564224;
const EPSILON = 1e-10;

function getRings(polygon: PolygonInput): LinearRing[] {
  if (Array.isArray(polygon)) {
    return [polygon];
  }

  return polygon.coordinates;
}

function samePoint(a: Position, b: Position): boolean {
  return Math.abs(a[0] - b[0]) < EPSILON &&
    Math.abs(a[1] - b[1]) < EPSILON;
}

function isValidPosition(position: Position): boolean {
  return (
    Array.isArray(position) &&
    position.length === 2 &&
    Number.isFinite(position[0]) &&
    Number.isFinite(position[1]) &&
    position[0] >= -180 &&
    position[0] <= 180 &&
    position[1] >= -90 &&
    position[1] <= 90
  );
}

function orientation(a: Position, b: Position, c: Position): number {
  return (
    (b[0] - a[0]) * (c[1] - a[1]) -
    (b[1] - a[1]) * (c[0] - a[0])
  );
}

function onSegment(a: Position, b: Position, p: Position): boolean {
  return (
    Math.abs(orientation(a, b, p)) < EPSILON &&
    p[0] >= Math.min(a[0], b[0]) - EPSILON &&
    p[0] <= Math.max(a[0], b[0]) + EPSILON &&
    p[1] >= Math.min(a[1], b[1]) - EPSILON &&
    p[1] <= Math.max(a[1], b[1]) + EPSILON
  );
}

function segmentsIntersect(
  a: Position,
  b: Position,
  c: Position,
  d: Position,
): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);

  if (
    ((o1 > EPSILON && o2 < -EPSILON) ||
      (o1 < -EPSILON && o2 > EPSILON)) &&
    ((o3 > EPSILON && o4 < -EPSILON) ||
      (o3 < -EPSILON && o4 > EPSILON))
  ) {
    return true;
  }

  return (
    onSegment(a, b, c) ||
    onSegment(a, b, d) ||
    onSegment(c, d, a) ||
    onSegment(c, d, b)
  );
}

export function validateRing(ring: LinearRing): GeometryIssue[] {
  const issues: GeometryIssue[] = [];

  if (!Array.isArray(ring) || ring.length < 4) {
    return [{
      code: 'INVALID_RING',
      message: 'A closed polygon ring must contain at least four positions.',
    }];
  }

  if (!ring.every(isValidPosition)) {
    return [{
      code: 'INVALID_COORDINATE',
      message: 'Polygon contains invalid longitude or latitude coordinates.',
    }];
  }

  if (!samePoint(ring[0], ring[ring.length - 1])) {
    issues.push({
      code: 'RING_NOT_CLOSED',
      message: 'Polygon ring must end at its starting position.',
    });

    return issues;
  }

  const uniqueVertices = new Set(
    ring.slice(0, -1).map(([lng, lat]) => `${lng},${lat}`),
  );

  if (uniqueVertices.size < 3) {
    issues.push({
      code: 'INVALID_RING',
      message: 'A polygon ring must contain at least three distinct vertices.',
    });
    return issues;
  }

  const area = ringAreaSquareMeters(ring);

  if (!Number.isFinite(area) || area <= 0.01) {
    issues.push({
      code: 'INVALID_RING',
      message: 'Polygon ring must enclose a positive area.',
    });
  }

  const edgeCount = ring.length - 1;

  for (let i = 0; i < edgeCount; i++) {
    for (let j = i + 1; j < edgeCount; j++) {
      const adjacent = j === i + 1;
      const closingAdjacent = i === 0 && j === edgeCount - 1;

      if (adjacent || closingAdjacent) {
        continue;
      }

      if (
        segmentsIntersect(
          ring[i],
          ring[i + 1],
          ring[j],
          ring[j + 1],
        )
      ) {
        issues.push({
          code: 'SELF_INTERSECTION',
          message: 'Polygon contains intersecting edges.',
        });
        return issues;
      }
    }
  }

  return issues;
}

/**
 * Approximate spherical area of a closed linear ring.
 * Returns square meters.
 */
function ringAreaSquareMeters(ring: LinearRing): number {
  let area = 0;

  for (let i = 0; i < ring.length - 1; i++) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[i + 1];

    const lon1 = (lng1 * Math.PI) / 180;
    const lon2 = (lng2 * Math.PI) / 180;
    const latitude1 = (lat1 * Math.PI) / 180;
    const latitude2 = (lat2 * Math.PI) / 180;

    area += (lon2 - lon1) *
      (2 + Math.sin(latitude1) + Math.sin(latitude2));
  }

  return Math.abs(area * EARTH_RADIUS_METERS ** 2 / 2);
}

/**
 * Calculates polygon area in acres.
 * GeoJSON interior rings (holes) are subtracted.
 */
export function calculatePolygonAreaAcres(
  polygon: PolygonInput,
): number {
  const rings = getRings(polygon);

  if (rings.length === 0 || rings.some((ring) => validateRing(ring).length > 0)) {
    return 0;
  }

  const outerArea = ringAreaSquareMeters(rings[0]);
  const holeArea = rings
    .slice(1)
    .reduce((total, ring) => total + ringAreaSquareMeters(ring), 0);

  const area = Math.max(0, outerArea - holeArea);

  return area / SQUARE_METERS_PER_ACRE;
}

export function validatePolygon(polygon: PolygonInput): GeometryIssue[] {
  const rings = getRings(polygon);

  if (!rings.length) {
    return [{
      code: 'INVALID_RING',
      message: 'Polygon must contain an exterior ring.',
    }];
  }

  const issues = rings.flatMap(validateRing);

  if (issues.length > 0) {
    return issues;
  }

  const outerRing = rings[0];

  for (let i = 1; i < rings.length; i++) {
    const hole = rings[i];

    for (const point of hole.slice(0, -1)) {
      if (classifyPointInRing(point, outerRing) !== 1) {
        issues.push({
          code: 'INVALID_RING',
          message: 'Interior rings must be strictly inside the exterior ring.',
        });

        return issues;
      }
    }

    const outerEdgeCount = outerRing.length - 1;
    const holeEdgeCount = hole.length - 1;

    for (let outerIndex = 0; outerIndex < outerEdgeCount; outerIndex++) {
      for (let holeIndex = 0; holeIndex < holeEdgeCount; holeIndex++) {
        if (
          segmentsIntersect(
            outerRing[outerIndex],
            outerRing[outerIndex + 1],
            hole[holeIndex],
            hole[holeIndex + 1],
          )
        ) {
          issues.push({
            code: 'INVALID_RING',
            message: 'Interior rings must not cross or touch the exterior ring.',
          });

          return issues;
        }
      }
    }
  }

  return issues;
}

export function validateAreaMismatch(
  storedAreaAcres: number,
  calculatedAreaAcres: number,
  tolerancePercent = 10,
): GeometryIssue[] {
  if (
    !Number.isFinite(storedAreaAcres) ||
    storedAreaAcres <= 0 ||
    !Number.isFinite(calculatedAreaAcres) ||
    calculatedAreaAcres <= 0
  ) {
    return [{
      code: 'INVALID_AREA',
      message: 'Stored and calculated field areas must be positive numbers.',
    }];
  }

  const differencePercent =
    (Math.abs(storedAreaAcres - calculatedAreaAcres) / storedAreaAcres) * 100;

  if (differencePercent > tolerancePercent) {
    return [{
      code: 'INVALID_AREA',
      message: `Stored and calculated field areas differ by ${differencePercent.toFixed(2)}%.`,
    }];
  }

  return [];
}


/**
 * Creates a deterministic ring representation.
 * Ignores the starting vertex and clockwise/counter-clockwise direction.
 */
function canonicalRingKey(ring: LinearRing): string {
  const vertices = ring.slice(0, -1);

  const normalize = (point: Position): string =>
    `${Object.is(point[0], -0) ? 0 : point[0]},${Object.is(point[1], -0) ? 0 : point[1]}`;

  const rotations = (points: Position[]): string[] => {
    return points.map((_, index) => {
      const rotated = [
        ...points.slice(index),
        ...points.slice(0, index),
      ];

      return rotated.map(normalize).join('|');
    });
  };

  const forward = rotations(vertices);
  const reversed = rotations([...vertices].reverse());

  return [...forward, ...reversed].sort()[0] ?? '';
}

/**
 * Compares polygon geometry independent of ring start position,
 * ring direction, and the order of interior rings.
 */
export function areDuplicatePolygons(
  first: PolygonInput,
  second: PolygonInput,
): boolean {
  const firstRings = getRings(first);
  const secondRings = getRings(second);

  if (
    validatePolygon(first).length > 0 ||
    validatePolygon(second).length > 0 ||
    firstRings.length !== secondRings.length
  ) {
    return false;
  }

  const firstKeys = firstRings.map(canonicalRingKey).sort();
  const secondKeys = secondRings.map(canonicalRingKey).sort();

  return firstKeys.every((key, index) => key === secondKeys[index]);
}

/**
 * Returns:
 *  1 = strictly inside
 *  0 = on boundary
 * -1 = outside
 */
function classifyPointInRing(
  point: Position,
  ring: LinearRing,
): -1 | 0 | 1 {
  let inside = false;

  for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
    const a = ring[j];
    const b = ring[i];

    if (onSegment(a, b, point)) {
      return 0;
    }

    const intersects =
      (a[1] > point[1]) !== (b[1] > point[1]) &&
      point[0] <
        ((b[0] - a[0]) * (point[1] - a[1])) /
          (b[1] - a[1]) +
          a[0];

    if (intersects) {
      inside = !inside;
    }
  }

  return inside ? 1 : -1;
}

/**
 * Checks whether a point lies strictly inside the polygon area.
 * Points inside an interior hole are not considered inside.
 */
function classifyPointInPolygon(
  point: Position,
  polygon: PolygonInput,
): -1 | 0 | 1 {
  const rings = getRings(polygon);

  const outerResult = classifyPointInRing(point, rings[0]);

  if (outerResult !== 1) {
    return outerResult;
  }

  for (const hole of rings.slice(1)) {
    const holeResult = classifyPointInRing(point, hole);

    if (holeResult === 0) {
      return 0;
    }

    if (holeResult === 1) {
      return -1;
    }
  }

  return 1;
}

/**
 * Detects a proper edge crossing.
 * Collinear or endpoint-only boundary contact is not a proper crossing.
 */
function edgesProperlyCross(
  a: Position,
  b: Position,
  c: Position,
  d: Position,
): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);

  return (
    ((o1 > EPSILON && o2 < -EPSILON) ||
      (o1 < -EPSILON && o2 > EPSILON)) &&
    ((o3 > EPSILON && o4 < -EPSILON) ||
      (o3 < -EPSILON && o4 > EPSILON))
  );
}

/**
 * Detects positive-area intersection between two valid polygons.
 * Boundary-only contact is not treated as overlap.
 */

export function polygonsOverlap(
  first: PolygonInput,
  second: PolygonInput,
): boolean {
  if (
    validatePolygon(first).length > 0 ||
    validatePolygon(second).length > 0
  ) {
    return false;
  }

  if (areDuplicatePolygons(first, second)) {
    return true;
  }

  const firstRings = getRings(first);
  const secondRings = getRings(second);

  const firstOuter = firstRings[0];
  const secondOuter = secondRings[0];

  // 1. Check proper crossings between exterior boundaries.
  for (let i = 0; i < firstOuter.length - 1; i++) {
    for (let j = 0; j < secondOuter.length - 1; j++) {
      if (
        edgesProperlyCross(
          firstOuter[i],
          firstOuter[i + 1],
          secondOuter[j],
          secondOuter[j + 1],
        )
      ) {
        return true;
      }
    }
  }

  // 2. Check vertices strictly inside the other polygon.
  for (const ring of firstRings) {
    for (const point of ring.slice(0, -1)) {
      if (classifyPointInPolygon(point, second) === 1) {
        return true;
      }
    }
  }

  for (const ring of secondRings) {
    for (const point of ring.slice(0, -1)) {
      if (classifyPointInPolygon(point, first) === 1) {
        return true;
      }
    }
  }

  // 3. Check edge midpoints. This catches partially overlapping
  // polygons whose boundaries share collinear segments.
  const hasInteriorMidpoint = (
    sourceRings: LinearRing[],
    target: PolygonInput,
  ): boolean => {
    for (const ring of sourceRings) {
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i];
        const b = ring[i + 1];

        const midpoint: Position = [
          (a[0] + b[0]) / 2,
          (a[1] + b[1]) / 2,
        ];

        if (classifyPointInPolygon(midpoint, target) === 1) {
          return true;
        }
      }
    }

    return false;
  };

  if (hasInteriorMidpoint(firstRings, second)) {
    return true;
  }

  if (hasInteriorMidpoint(secondRings, first)) {
    return true;
  }

  return false;
}
