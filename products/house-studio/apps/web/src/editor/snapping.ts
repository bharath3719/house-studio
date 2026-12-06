import {
  add,
  angleOf,
  closestPointOnSegment,
  distance,
  dot,
  fromAngle,
  intersectLines,
  lerp,
  scale,
  sub,
  type Vec2,
} from "@keystone/geometry";
import type { WallEntity } from "../domain/schema";
import { snap } from "../units";

/** Screen distances (CSS px) within which each kind of snap engages. */
export const SNAP_PX = { endpoint: 12, midpoint: 10, onWall: 10, align: 8, angle: 10 } as const;

export type SnapKind = "endpoint" | "midpoint" | "onWall" | "aligned" | "angle" | "grid" | "free";

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface SnapGuide {
  from: Vec2;
  to: Vec2;
  /** `ray`: the locked drawing direction. `align`: lined up with another point. */
  kind: "ray" | "align";
}

export interface SnapResult {
  point: Vec2;
  kind: SnapKind;
  /** Short text for the snap marker, e.g. "Endpoint". */
  label: string | null;
  guides: SnapGuide[];
  /**
   * Height (mm) of the feature that was matched, for drawing the marker where the pointer is
   * (e.g. a wall's top edge). The point itself is always in plan, at the base.
   */
  z: number;
  /** For a point on a wall: the nearer end of the wall, which the point is a whole number of steps from. */
  from?: Vec2;
}

export interface SnapInput {
  /** The pointer in viewport pixels. */
  cursor: ScreenPoint;
  /** Where the pointer ray meets the horizontal plane at height z (mm), in plan. */
  cursorAt(z: number): Vec2 | null;
  /** Projects a plan point at height z to viewport pixels. */
  toScreen(p: Vec2, z: number): ScreenPoint;
  /** Walls to snap to (exclude the ones being drawn or dragged). */
  walls: readonly WallEntity[];
  /** Extra points to snap and align to, e.g. corners placed earlier in this chain. */
  points?: readonly Vec2[];
  /** The fixed end of the segment being drawn, if any. Enables angle locking. */
  anchor?: Vec2 | null;
  /** Grid and length step, mm. */
  step: number;
  /** Shift: lock the direction to 15° increments and snap only along it. */
  constrain?: boolean;
  /** Alt: no snapping at all. */
  free?: boolean;
}

const AXIS_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315].map((d) => (d * Math.PI) / 180);
const CONSTRAIN_STEP = Math.PI / 12; // 15°

interface Candidate extends SnapResult {
  priority: number;
  px: number;
}

type Offer = Omit<Candidate, "px" | "z"> & { px?: number; z?: number };

const screenDistance = (a: ScreenPoint, b: ScreenPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Picks where a drawing point should land, CAD-style. In priority order:
 * existing endpoints → midpoints → the locked direction meeting a wall or an alignment line →
 * a point on a wall → the locked direction (0/45/90°…, or 15° steps with Shift) with the length
 * on the step → alignment with existing points → the grid.
 *
 * Distances are judged in screen pixels so snapping feels the same at every zoom. Wall points are
 * tested at their base and top, so hovering the top corner of a wall in 3D finds it too.
 */
export function snapPoint(input: SnapInput): SnapResult | null {
  const ground = input.cursorAt(0);
  if (!ground) return null;
  const { cursor, toScreen, walls, step } = input;
  const anchor = input.anchor ?? null;
  // Shift only constrains once there is a direction to constrain.
  const constrain = Boolean(input.constrain && anchor);

  if (input.free) {
    return {
      point: [Math.round(ground[0]), Math.round(ground[1])],
      kind: "free",
      label: null,
      guides: [],
      z: 0,
    };
  }

  const refPoints: Vec2[] = [...(input.points ?? []), ...walls.flatMap((w) => [w.start, w.end])];
  const candidates: Candidate[] = [];
  const offer = (c: Offer) =>
    candidates.push({ ...c, z: c.z ?? 0, px: c.px ?? screenDistance(toScreen(c.point, 0), cursor) });

  // The locked direction from the anchor, if any.
  let ray: { dir: Vec2; along: number } | null = null;
  if (anchor) {
    const rel = sub(ground, anchor);
    if (constrain) {
      const angle = Math.round(angleOf(rel) / CONSTRAIN_STEP) * CONSTRAIN_STEP;
      const dir = fromAngle(angle);
      ray = { dir, along: Math.max(0, dot(rel, dir)) };
    } else {
      let best: { dir: Vec2; along: number; px: number } | null = null;
      for (const angle of AXIS_ANGLES) {
        const dir = fromAngle(angle);
        const along = dot(rel, dir);
        if (along <= 0) continue;
        const px = screenDistance(toScreen(add(anchor, scale(dir, along)), 0), cursor);
        if (px <= SNAP_PX.angle && (!best || px < best.px)) best = { dir, along, px };
      }
      if (best) ray = best;
    }
  }

  if (!constrain) {
    // Endpoints and midpoints, tested at the wall's base and top.
    for (const w of walls) {
      for (const [p, priority, limit, label] of [
        [w.start, 0, SNAP_PX.endpoint, "Endpoint"],
        [w.end, 0, SNAP_PX.endpoint, "Endpoint"],
        [lerp(w.start, w.end, 0.5), 1, SNAP_PX.midpoint, "Midpoint"],
      ] as const) {
        const base = screenDistance(toScreen(p, 0), cursor);
        const top = screenDistance(toScreen(p, w.height), cursor);
        const px = Math.min(base, top);
        const z = top < base ? w.height : 0;
        if (px <= limit)
          offer({ point: p, kind: priority ? "midpoint" : "endpoint", label, guides: [], priority, px, z });
      }
    }
    for (const p of input.points ?? []) {
      const px = screenDistance(toScreen(p, 0), cursor);
      if (px <= SNAP_PX.endpoint)
        offer({ point: p, kind: "endpoint", label: "Endpoint", guides: [], priority: 0, px });
    }
  }

  if (anchor && ray) {
    const { dir } = ray;
    const rayGuide = (to: Vec2): SnapGuide => ({ from: anchor, to, kind: "ray" });
    // The locked direction meeting a wall.
    for (const w of walls) {
      const hit = intersectLines(anchor, dir, w.start, sub(w.end, w.start));
      if (!hit || hit.s <= 0 || hit.t < 0 || hit.t > 1) continue;
      const px = screenDistance(toScreen(hit.point, 0), cursor);
      if (px <= SNAP_PX.onWall) {
        offer({
          point: hit.point,
          kind: "onWall",
          label: "On wall",
          guides: [rayGuide(hit.point)],
          priority: 2,
          px,
        });
      }
    }
    // The locked direction crossing a vertical or horizontal line through another point.
    for (const r of refPoints) {
      for (const axis of [0, 1] as const) {
        if (Math.abs(dir[axis]) < 1e-9) continue;
        const s = (r[axis] - anchor[axis]) / dir[axis];
        if (s <= 0) continue;
        const point = add(anchor, scale(dir, s));
        if (distance(point, r) < 1) continue;
        const px = screenDistance(toScreen(point, 0), cursor);
        if (px <= SNAP_PX.align) {
          offer({
            point,
            kind: "aligned",
            label: "Aligned",
            guides: [rayGuide(point), { from: r, to: point, kind: "align" }],
            priority: 3,
            px,
          });
        }
      }
    }
    // Along the locked direction, length on the step.
    const along = Math.max(step, snap(ray.along, step));
    const point = add(anchor, scale(dir, along));
    offer({ point, kind: "angle", label: null, guides: [rayGuide(point)], priority: 5 });
  }

  if (!constrain) {
    // A point on a wall's reference line (for T joins), tested at the base and top planes, a whole
    // number of steps from the nearer end so walls started there land on round measurements.
    for (const w of walls) {
      for (const z of [0, w.height]) {
        const c = input.cursorAt(z);
        if (!c) continue;
        const hit = closestPointOnSegment(c, w.start, w.end);
        if (hit.t <= 0 || hit.t >= 1) continue;
        const px = screenDistance(toScreen(hit.point, z), cursor);
        if (px > SNAP_PX.onWall) continue;
        const { point, from } = stepAlongWall(w, hit.t, step);
        offer({ point, kind: "onWall", label: "On wall", guides: [], priority: 4, px, z, from });
      }
    }

    // Alignment with other points on x and/or y.
    let alignX: { r: Vec2; px: number } | null = null;
    let alignY: { r: Vec2; px: number } | null = null;
    for (const r of refPoints) {
      const pxX = screenDistance(toScreen([r[0], ground[1]], 0), cursor);
      if (pxX <= SNAP_PX.align && (!alignX || pxX < alignX.px)) alignX = { r, px: pxX };
      const pxY = screenDistance(toScreen([ground[0], r[1]], 0), cursor);
      if (pxY <= SNAP_PX.align && (!alignY || pxY < alignY.px)) alignY = { r, px: pxY };
    }
    if (alignX || alignY) {
      const point: Vec2 = [
        alignX ? alignX.r[0] : snap(ground[0], step),
        alignY ? alignY.r[1] : snap(ground[1], step),
      ];
      const guides: SnapGuide[] = [];
      if (alignX) guides.push({ from: alignX.r, to: point, kind: "align" });
      if (alignY) guides.push({ from: alignY.r, to: point, kind: "align" });
      offer({ point, kind: "aligned", label: "Aligned", guides, priority: alignX && alignY ? 6 : 7 });
    }

    offer({
      point: [snap(ground[0], step), snap(ground[1], step)],
      kind: "grid",
      label: null,
      guides: [],
      priority: 8,
    });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.priority - b.priority || a.px - b.px);
  const { point, kind, label, guides, z, from } = candidates[0]!;
  return from ? { point, kind, label, guides, z, from } : { point, kind, label, guides, z };
}

/**
 * The point at `t` along a wall's reference line, moved to a whole number of steps from the nearer
 * end. Stays where it is if rounding would put it on an end (the endpoint snap covers that).
 */
function stepAlongWall(wall: WallEntity, t: number, step: number): { point: Vec2; from: Vec2 } {
  const length = distance(wall.start, wall.end);
  const fromStart = t * length <= length / 2;
  const from = fromStart ? wall.start : wall.end;
  const along = snap(fromStart ? t * length : (1 - t) * length, step);
  const exact = lerp(wall.start, wall.end, t);
  if (along <= 0 || along >= length) return { point: exact, from };
  return { point: lerp(wall.start, wall.end, fromStart ? along / length : 1 - along / length), from };
}
