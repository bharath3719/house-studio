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
export const SNAP_PX = { endpoint: 12, midpoint: 10, onWall: 10, align: 8, angle: 10, trace: 12 } as const;

export type SnapKind = "endpoint" | "midpoint" | "onWall" | "aligned" | "angle" | "trace" | "grid" | "free";

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface SnapGuide {
  from: Vec2;
  to: Vec2;
  /** `ray`: the locked drawing direction. `align`: lined up with another point. `trace`: a wall drawn in an underlay. */
  kind: "ray" | "align" | "trace";
}

/**
 * A wall found in an underlay near a point (ADR 0010), or a point on a CAD drawing's own linework
 * (ADR 0011), in plan mm.
 */
export interface TraceSnap {
  /**
   * Where to snap: where the wall meets another, its end, or the nearest point on its centreline; or, on a
   * drawing's linework, a vertex, a crossing of two lines, or the nearest point on a line.
   */
  point: Vec2;
  kind: "corner" | "end" | "centre" | "point" | "crossing" | "line";
  /** The wall's centreline end to end, or the line the point is on. */
  line: readonly [Vec2, Vec2];
  /** A wall's thickness face to face, mm; none for linework. */
  thickness?: number;
  /** For a corner or crossing, the other wall or line. */
  other?: readonly [Vec2, Vec2];
  /** For a corner, the other wall's thickness, mm. */
  otherThickness?: number;
}

const TRACE_LABELS: Record<TraceSnap["kind"], string> = {
  corner: "Plan corner",
  end: "Plan wall end",
  centre: "Plan wall",
  point: "Drawing point",
  crossing: "Drawing crossing",
  line: "Drawing line",
};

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
  /** For a point traced from an underlay: the thickness of the wall drawn there, mm. */
  thickness?: number;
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
  /** Walls drawn in underlays near a plan point, within a radius (mm), if tracing. */
  trace?: (point: Vec2, radius: number) => TraceSnap | null;
  /**
   * Offer the corners of traced walls' faces too, not only of their centrelines: plans are dimensioned to
   * outside faces, so Set scale needs them.
   */
  faces?: boolean;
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
 * on the step → alignment with existing points → the grid. When tracing, walls drawn in an underlay
 * join in: their corners and ends after endpoints, their centrelines with points on walls.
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

  const traced = input.trace ? traceNear(input, ground) : null;
  if (traced) {
    const guides: SnapGuide[] = [{ from: traced.line[0], to: traced.line[1], kind: "trace" }];
    if (traced.other) guides.push({ from: traced.other[0], to: traced.other[1], kind: "trace" });
    const label = TRACE_LABELS[traced.kind];
    const { thickness } = traced;
    const along = traced.kind === "centre" || traced.kind === "line";
    const near = (a: Vec2, b: Vec2) => screenDistance(toScreen(a, 0), toScreen(b, 0)) <= SNAP_PX.align;
    /** A traced corner or end too far off every axis from the anchor to be squared onto one. */
    let offAxis = false;
    if (!constrain && !along) {
      // Linework points are exact: only traced walls are squared up and nudged onto walls already drawn.
      const square = thickness !== undefined ? squareUp(traced.point, anchor, refPoints, near) : null;
      offAxis = thickness !== undefined && anchor !== null && !square;
      const point =
        thickness !== undefined
          ? ontoWalls(
              square?.point ?? traced.point,
              square ? [anchor!, square.point] : traced.line,
              walls,
              thickness / 2,
            )
          : traced.point;
      offer({
        point,
        kind: "trace",
        label,
        guides: square ? [...guides, { from: anchor!, to: point, kind: "ray" }, ...square.guides] : guides,
        priority: 1,
        ...(thickness !== undefined ? { thickness } : {}),
      });
    } else if (!constrain) {
      offer({
        point: traced.point,
        kind: "trace",
        label,
        guides,
        priority: 4,
        ...(thickness !== undefined ? { thickness } : {}),
      });
    }
    // The corners of the traced walls' faces around a corner.
    if (!constrain && input.faces && traced.kind === "corner" && traced.other && thickness !== undefined) {
      for (const point of faceCorners(
        traced.line,
        thickness,
        traced.other,
        traced.otherThickness ?? thickness,
      ))
        offer({ point, kind: "trace", label: "Plan face corner", guides, priority: 1, thickness });
    }
    // Where the traced wall meets a wall already drawn: the join a wall traced up to it should make, even
    // where the drawing's ink stops short of that wall or runs on past it.
    if (!constrain && thickness !== undefined) {
      const [a, b] = traced.line;
      for (const w of walls) {
        const hit = intersectLines(a, sub(b, a), w.start, sub(w.end, w.start));
        if (!hit || hit.t < 0 || hit.t > 1) continue;
        let point = hit.point;
        // Squared up from the anchor along the wall, as a traced corner is.
        const dir = anchor ? nearAxis(sub(point, anchor)) : null;
        const squared = dir && intersectLines(anchor!, dir, w.start, sub(w.end, w.start));
        if (squared && squared.s > 0 && squared.t >= 0 && squared.t <= 1) point = squared.point;
        const px = screenDistance(toScreen(point, 0), cursor);
        if (px <= SNAP_PX.trace)
          offer({ point, kind: "trace", label: TRACE_LABELS.corner, guides, priority: 1, px, thickness });
      }
    }
    // The locked direction meeting the traced wall's centreline, lined up and put onto walls already drawn
    // as a traced corner is. Beside a traced corner or end off the line being drawn it ranks with that, so
    // the nearer wins: in a scan, every door leaves wall ends and jambs in the ink just off that line.
    if (anchor && ray) {
      const [a, b] = traced.line;
      const hit = intersectLines(anchor, ray.dir, a, sub(b, a));
      if (hit && hit.s > 0 && screenDistance(toScreen(hit.point, 0), cursor) <= SNAP_PX.trace) {
        let point = hit.point;
        const lined: SnapGuide[] = [];
        if (thickness !== undefined && !constrain) {
          const square = squareUp(hit.point, anchor, refPoints, near);
          if (square) lined.push(...square.guides);
          point = ontoWalls(
            square?.point ?? hit.point,
            [anchor, square?.point ?? hit.point],
            walls,
            thickness / 2,
          );
        }
        offer({
          point,
          kind: "trace",
          label: TRACE_LABELS[thickness !== undefined ? "centre" : "line"],
          guides: [...guides, { from: anchor, to: point, kind: "ray" }, ...lined],
          priority: offAxis ? 1 : 2,
          ...(thickness !== undefined ? { thickness } : {}),
        });
      }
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
  const { point, kind, label, guides, z, from, thickness } = candidates[0]!;
  return {
    point,
    kind,
    label,
    guides,
    z,
    ...(from ? { from } : {}),
    ...(thickness !== undefined ? { thickness } : {}),
  };
}

/** How far off a 0/45/90° direction from the anchor a traced point may be and still be squared up onto it. */
const SQUARE_TOLERANCE = (3 * Math.PI) / 180;

/**
 * A traced corner or end within {@link SQUARE_TOLERANCE} of a 0/45/90° direction from the anchor, moved
 * onto that direction, and along it into line with another point (an earlier corner of the chain, a wall
 * end) that it is as nearly in line with, if that moves it no further than the alignment snap reaches. A scan or photo is never quite square, and a picture
 * straightened by eye is still a fraction of a degree out, so walls traced corner to corner would come out
 * a little skewed, and the wall closing a room most of all. Where a
 * wall ends against a window drawn as thin lines, its traced end can be a wall's thickness out too.
 */
function squareUp(
  point: Vec2,
  anchor: Vec2 | null,
  refs: readonly Vec2[],
  near: (a: Vec2, b: Vec2) => boolean,
): { point: Vec2; guides: SnapGuide[] } | null {
  if (!anchor) return null;
  const dir = nearAxis(sub(point, anchor));
  if (!dir) return null;
  const far = add(anchor, scale(dir, dot(sub(point, anchor), dir)));
  // Exactly in line with the anchor along a vertical or horizontal.
  const onRay: Vec2 = [
    Math.abs(dir[0]) < 1e-9 ? anchor[0] : far[0],
    Math.abs(dir[1]) < 1e-9 ? anchor[1] : far[1],
  ];
  let best: { point: Vec2; guides: SnapGuide[]; moved: number } | null = null;
  for (const r of refs) {
    if (distance(r, anchor) < 1 || distance(r, onRay) < 1) continue;
    const towards = nearAxis(sub(r, onRay));
    if (!towards || Math.abs(dot(towards, dir)) > 0.99) continue;
    const hit = intersectLines(anchor, dir, r, towards);
    if (!hit || hit.s <= 0) continue;
    const moved = distance(hit.point, onRay);
    if (!near(hit.point, onRay)) continue;
    // In line with it exactly, along a vertical or horizontal.
    const lined: Vec2 = [
      Math.abs(towards[0]) < 1e-9 ? r[0] : hit.point[0],
      Math.abs(towards[1]) < 1e-9 ? r[1] : hit.point[1],
    ];
    if (!best || moved < best.moved)
      best = { point: lined, guides: [{ from: r, to: lined, kind: "align" }], moved };
  }
  return best ?? { point: onRay, guides: [] };
}

/** The 0/45/90° direction within {@link SQUARE_TOLERANCE} of a vector, if any. */
function nearAxis(v: Vec2): Vec2 | null {
  for (const angle of AXIS_ANGLES) {
    const dir = fromAngle(angle);
    const along = dot(v, dir);
    if (along <= 0) continue;
    const across = v[0] * dir[1] - v[1] * dir[0];
    if (Math.abs(Math.atan2(across, along)) <= SQUARE_TOLERANCE) return dir;
  }
  return null;
}

/**
 * A traced corner or end moved onto the nearest wall already drawn that it stands within: within half
 * the traced thickness of that wall's faces. A drawing's walls are never quite where earlier traced walls
 * put them, and a new wall only joins one it ends on exactly. It moves along `line` (the traced wall, or
 * the direction it was squared up to) where that meets the wall, so the new wall keeps its direction.
 */
function ontoWalls(
  point: Vec2,
  line: readonly [Vec2, Vec2],
  walls: readonly WallEntity[],
  halfThickness: number,
): Vec2 {
  let best: { point: Vec2; distance: number } | null = null;
  for (const w of walls) {
    const near = closestPointOnSegment(point, w.start, w.end);
    const reach = halfThickness + w.thickness / 2;
    if (near.distance > reach) continue;
    const hit = intersectLines(line[0], sub(line[1], line[0]), w.start, sub(w.end, w.start));
    const onto =
      hit && hit.t >= 0 && hit.t <= 1 && distance(hit.point, point) <= reach ? hit.point : near.point;
    const moved = distance(onto, point);
    if (!best || moved < best.distance) best = { point: onto, distance: moved };
  }
  return best ? best.point : point;
}

/** The underlay wall near the pointer, looked for within {@link SNAP_PX.trace} screen pixels of it. */
/**
 * The four corners where the faces of two crossing walls meet, given their centrelines and thicknesses:
 * the inside and outside corners of an L, the corners either side of a T or a cross.
 */
export function faceCorners(
  a: readonly [Vec2, Vec2],
  thicknessA: number,
  b: readonly [Vec2, Vec2],
  thicknessB: number,
): Vec2[] {
  const da = sub(a[1], a[0]);
  const db = sub(b[1], b[0]);
  const la = Math.hypot(da[0], da[1]);
  const lb = Math.hypot(db[0], db[1]);
  if (!(la > 0) || !(lb > 0)) return [];
  const na: Vec2 = [-da[1] / la, da[0] / la];
  const nb: Vec2 = [-db[1] / lb, db[0] / lb];
  const corners: Vec2[] = [];
  for (const sa of [1, -1])
    for (const sb of [1, -1]) {
      const hit = intersectLines(
        add(a[0], scale(na, (sa * thicknessA) / 2)),
        da,
        add(b[0], scale(nb, (sb * thicknessB) / 2)),
        db,
      );
      if (hit) corners.push(hit.point);
    }
  return corners;
}

function traceNear(input: SnapInput, ground: Vec2): TraceSnap | null {
  const here = input.toScreen(ground, 0);
  const across = Math.hypot(
    input.toScreen([ground[0] + 1000, ground[1]], 0).x - here.x,
    input.toScreen([ground[0] + 1000, ground[1]], 0).y - here.y,
  );
  const up = Math.hypot(
    input.toScreen([ground[0], ground[1] + 1000], 0).x - here.x,
    input.toScreen([ground[0], ground[1] + 1000], 0).y - here.y,
  );
  const pxPerMm = Math.max(across, up) / 1000;
  if (!(pxPerMm > 0)) return null;
  return input.trace!(ground, SNAP_PX.trace / pxPerMm);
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
