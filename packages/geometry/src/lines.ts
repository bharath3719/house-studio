import { add, cross, dot, lerp, scale, sub, type Vec2 } from "./vec2";

export interface LineHit {
  point: Vec2;
  /** Parameter along the first line: point = p + d * s. */
  s: number;
  /** Parameter along the second line: point = q + e * t. */
  t: number;
}

/**
 * Intersection of the infinite lines `p + d·s` and `q + e·t`.
 * Returns null when the lines are parallel (or a direction is zero).
 */
export function intersectLines(p: Vec2, d: Vec2, q: Vec2, e: Vec2): LineHit | null {
  const denom = cross(d, e);
  if (Math.abs(denom) < 1e-12 * Math.max(1, dot(d, d) * dot(e, e))) return null;
  const w = sub(q, p);
  const s = cross(w, e) / denom;
  const t = cross(w, d) / denom;
  return { point: add(p, scale(d, s)), s, t };
}

/**
 * Intersection of segments `a–b` and `c–d`, endpoints included.
 * `s` and `t` are the parameters (0 to 1) along each segment.
 */
export function intersectSegments(a: Vec2, b: Vec2, c: Vec2, d: Vec2): LineHit | null {
  const hit = intersectLines(a, sub(b, a), c, sub(d, c));
  if (!hit) return null;
  const eps = 1e-9;
  if (hit.s < -eps || hit.s > 1 + eps || hit.t < -eps || hit.t > 1 + eps) return null;
  return hit;
}

export interface SegmentProjection {
  /** Closest point on the segment. */
  point: Vec2;
  /** Its parameter along the segment, clamped to 0 to 1. */
  t: number;
  distance: number;
}

/** The closest point to `p` on segment `a–b`. */
export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): SegmentProjection {
  const ab = sub(b, a);
  const lengthSq = dot(ab, ab);
  const t = lengthSq > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / lengthSq)) : 0;
  const point = lerp(a, b, t);
  return { point, t, distance: Math.hypot(p[0] - point[0], p[1] - point[1]) };
}

/** Parameter of `p` projected onto the infinite line through `a` and `b` (0 at `a`, 1 at `b`). */
export function projectParameter(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const lengthSq = dot(ab, ab);
  return lengthSq > 0 ? dot(sub(p, a), ab) / lengthSq : 0;
}
