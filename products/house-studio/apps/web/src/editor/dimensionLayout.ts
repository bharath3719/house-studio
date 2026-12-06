import type { Vec2 } from "@keystone/geometry";
import type { DimensionGeometry } from "../domain/dimensions";

export interface Pt {
  readonly x: number;
  readonly y: number;
}

/** A dimension laid out on screen. */
export interface DimensionLayout {
  /** The dimension line. */
  readonly a: Pt;
  readonly b: Pt;
  /** Extension lines from near the measured points to just past the dimension line. */
  readonly extensions: readonly (readonly [Pt, Pt])[];
  /** Architectural ticks across each end of the dimension line. */
  readonly ticks: readonly (readonly [Pt, Pt])[];
  /** Centre of the value text and its rotation (degrees clockwise, in [-90, 90): left to right, or bottom to top). */
  readonly label: Pt;
  readonly angle: number;
}

/** Gap (px) between a measured point and its extension line. */
const EXT_GAP = 4;
/** How far (px) extension lines run past the dimension line. */
const EXT_OVER = 6;
/** Half-length (px) of the end ticks. */
const TICK = 5;
/** Distance (px) of the value text's centre from the dimension line. */
const LABEL_GAP = 11;

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Pt) => Math.hypot(v.x, v.y);
const along = (p: Pt, d: Pt, t: number): Pt => ({ x: p.x + d.x * t, y: p.y + d.y * t });
const unit = (v: Pt): Pt => {
  const l = len(v);
  return l > 1e-9 ? { x: v.x / l, y: v.y / l } : { x: 0, y: 0 };
};

/**
 * Lays a dimension out on screen through `project` (plan point to screen pixels). The value sits
 * on the side of the line away from the measured points. Null if the line is too short to show.
 */
export function layoutDimension(g: DimensionGeometry, project: (p: Vec2) => Pt): DimensionLayout | null {
  const a = project(g.lineStart);
  const b = project(g.lineEnd);
  const line = sub(b, a);
  if (len(line) < 2) return null;
  const dir = unit(line);
  const extensions: [Pt, Pt][] = [];
  let away: Pt | null = null;
  for (const [point, end] of [
    [g.start, a],
    [g.end, b],
  ] as const) {
    const s = project(point);
    const v = sub(end, s);
    if (len(v) <= EXT_GAP) continue;
    const d = unit(v);
    away ??= d;
    extensions.push([along(s, d, EXT_GAP), along(end, d, EXT_OVER)]);
  }
  // Without extension lines (no offset), put the value above the line on screen.
  let normal: Pt = { x: dir.y, y: -dir.x };
  if (away) {
    if (normal.x * away.x + normal.y * away.y < 0) normal = { x: -normal.x, y: -normal.y };
  } else if (normal.y > 0) normal = { x: -normal.x, y: -normal.y };
  const tick: Pt = unit({ x: dir.x + normal.x, y: dir.y + normal.y });
  const ticks = [a, b].map((p) => [along(p, tick, -TICK), along(p, tick, TICK)] as const);
  // Text reads left to right, and vertical text bottom to top (from the right of the sheet).
  let angle = (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
  if (angle >= 90 - 1e-9) angle -= 180;
  else if (angle < -90 - 1e-9) angle += 180;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return { a, b, extensions, ticks, label: along(mid, normal, LABEL_GAP), angle };
}

/** True if a screen point is on the dimension line or its value (within `tolerance` px). */
export function hitsDimension(layout: DimensionLayout, p: Pt, tolerance = 6): boolean {
  const line = sub(layout.b, layout.a);
  const l2 = line.x * line.x + line.y * line.y;
  const t = Math.max(0, Math.min(1, ((p.x - layout.a.x) * line.x + (p.y - layout.a.y) * line.y) / l2));
  if (len(sub(p, along(layout.a, line, t))) <= tolerance) return true;
  // The value text: about 70 × 18 px around its centre, turned with the line.
  const r = (layout.angle * Math.PI) / 180;
  const d = sub(p, layout.label);
  const u = d.x * Math.cos(r) + d.y * Math.sin(r);
  const v = -d.x * Math.sin(r) + d.y * Math.cos(r);
  return Math.abs(u) <= 36 && Math.abs(v) <= 10;
}
