import { intersectSegments } from "./lines";
import { equals, EPSILON, type Vec2 } from "./vec2";

/** A simple polygon as a closed ring of points. The last point is not repeated. */
export type Polygon = readonly Vec2[];

/** Signed area (shoelace). Positive for counter-clockwise rings. */
export function signedArea(polygon: Polygon): number {
  let sum = 0;
  for (let i = 0, n = polygon.length; i < n; i++) {
    const [x1, y1] = polygon[i]!;
    const [x2, y2] = polygon[(i + 1) % n]!;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

export const area = (polygon: Polygon): number => Math.abs(signedArea(polygon));
export const isCounterClockwise = (polygon: Polygon): boolean => signedArea(polygon) > 0;

/** The same ring, counter-clockwise. */
export function toCounterClockwise(polygon: Polygon): Vec2[] {
  return signedArea(polygon) < 0 ? [...polygon].reverse() : [...polygon];
}

export function perimeter(polygon: Polygon): number {
  let sum = 0;
  for (let i = 0, n = polygon.length; i < n; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % n]!;
    sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return sum;
}

/** Area centroid. Falls back to the vertex average for degenerate rings. */
export function centroid(polygon: Polygon): Vec2 {
  const a = signedArea(polygon);
  if (Math.abs(a) < EPSILON) {
    const n = polygon.length || 1;
    return [polygon.reduce((s, p) => s + p[0], 0) / n, polygon.reduce((s, p) => s + p[1], 0) / n];
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = polygon.length; i < n; i++) {
    const [x1, y1] = polygon[i]!;
    const [x2, y2] = polygon[(i + 1) % n]!;
    const f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
  }
  return [cx / (6 * a), cy / (6 * a)];
}

/** Even-odd point-in-polygon test. Points exactly on an edge may go either way. */
export function containsPoint(polygon: Polygon, p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Drops consecutive duplicate points (including a closing duplicate of the first point). */
export function removeDuplicatePoints(polygon: Polygon, tolerance = EPSILON): Vec2[] {
  const out: Vec2[] = [];
  for (const p of polygon) {
    if (!out.length || !equals(out[out.length - 1]!, p, tolerance)) out.push(p);
  }
  while (out.length > 1 && equals(out[0]!, out[out.length - 1]!, tolerance)) out.pop();
  return out;
}

/** True if any two non-adjacent edges cross or touch. O(n²), meant for small rings. */
export function isSelfIntersecting(polygon: Polygon): boolean {
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      // Adjacent edges share a vertex by construction.
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const c = polygon[j]!;
      const d = polygon[(j + 1) % n]!;
      if (intersectSegments(a, b, c, d)) return true;
    }
  }
  return false;
}
