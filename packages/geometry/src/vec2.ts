/** A 2D point or vector. Plain tuples so they serialize as-is in documents. */
export type Vec2 = readonly [x: number, y: number];

/** Default distance below which two points count as the same, in model units (mm). */
export const EPSILON = 1e-6;

export const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const scale = (v: Vec2, s: number): Vec2 => [v[0] * s, v[1] * s];
export const dot = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];
/** The z component of the 3D cross product. Positive when `b` is counter-clockwise from `a`. */
export const cross = (a: Vec2, b: Vec2): number => a[0] * b[1] - a[1] * b[0];
export const length = (v: Vec2): number => Math.hypot(v[0], v[1]);
export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];
/** The vector rotated 90° counter-clockwise: the left-hand normal of a direction. */
export const perp = (v: Vec2): Vec2 => [-v[1], v[0]];
export const negate = (v: Vec2): Vec2 => [-v[0], -v[1]];
/** The vector turned `radians` counter-clockwise. */
export function rotate(v: Vec2, radians: number): Vec2 {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c];
}

/** Unit vector in the same direction, or [0, 0] for a zero vector. */
export function normalize(v: Vec2): Vec2 {
  const len = length(v);
  return len > 0 ? [v[0] / len, v[1] / len] : [0, 0];
}

export function equals(a: Vec2, b: Vec2, tolerance = EPSILON): boolean {
  return Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;
}

/** Angle of a vector in radians, counter-clockwise from +x, in (-π, π]. */
export const angleOf = (v: Vec2): number => Math.atan2(v[1], v[0]);

/** Unit vector at `radians` counter-clockwise from +x. */
export const fromAngle = (radians: number): Vec2 => [Math.cos(radians), Math.sin(radians)];

/** Normalizes an angle to [0, 2π). */
export function normalizeAngle(radians: number): number {
  const full = Math.PI * 2;
  const a = radians % full;
  return a < 0 ? a + full : a;
}
