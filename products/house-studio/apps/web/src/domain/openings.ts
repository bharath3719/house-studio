import {
  add,
  cross,
  dot,
  equals,
  intersectLines,
  normalize,
  perp,
  scale,
  sub,
  type Vec2,
} from "@keystone/geometry";
import type { OpeningEntity, WallEntity, WallSide } from "./schema";
import { JOIN_TOLERANCE, solveWalls, wallLength, wallOffsets, type WallOutline } from "./walls";

/** Least wall (mm) kept between an opening and a corner, a joining wall or another opening. */
export const OPENING_GAP = 10;
const EPS = 1e-6;

/** A range along a wall's reference line, mm from its start. */
export type Interval = readonly [number, number];

// ── Wall frame ──────────────────────────────────────────────────

/** A wall's local axes: `u` along the reference line from start to end, `v` towards the left face. */
export interface WallFrame {
  readonly origin: Vec2;
  readonly u: Vec2;
  readonly v: Vec2;
  readonly length: number;
  /** Distances from the reference line to the left and right faces. */
  readonly left: number;
  readonly right: number;
}

export function wallFrame(wall: WallEntity): WallFrame {
  const u = normalize(sub(wall.end, wall.start));
  return { origin: wall.start, u, v: perp(u), length: wallLength(wall), ...wallOffsets(wall) };
}

/** A plan point in a wall's local (along, across) coordinates. */
export function toLocal(frame: WallFrame, p: Vec2): Vec2 {
  const d = sub(p, frame.origin);
  return [dot(d, frame.u), dot(d, frame.v)];
}

export const toWorld = (frame: WallFrame, along: number, across: number): Vec2 =>
  add(frame.origin, add(scale(frame.u, along), scale(frame.v, across)));

/** The `v` coordinate of a face line. */
export const faceOffset = (frame: WallFrame, side: WallSide): number =>
  side === "left" ? frame.left : -frame.right;

/** Which face a local `v` is nearer to. */
export const sideAt = (frame: WallFrame, across: number): WallSide =>
  across >= (frame.left - frame.right) / 2 ? "left" : "right";

// ── Spans ───────────────────────────────────────────────────────

/** Where along a wall both faces run straight, between its end joins. Openings must sit inside it. */
export function clearSpan(wall: WallEntity, outline: WallOutline): Interval {
  const frame = wallFrame(wall);
  const along = (p: Vec2) => toLocal(frame, p)[0];
  const starts = [along(outline.rightStart), along(outline.leftStart)];
  const ends = [along(outline.rightEnd), along(outline.leftEnd)];
  if (outline.startJoint) starts.push(along(outline.startJoint));
  if (outline.endJoint) ends.push(along(outline.endJoint));
  return [Math.max(...starts), Math.min(...ends)];
}

/** One face, corner to corner. */
export function faceSpan(wall: WallEntity, outline: WallOutline, side: WallSide): Interval {
  const frame = wallFrame(wall);
  const [a, b] =
    side === "left" ? [outline.leftStart, outline.leftEnd] : [outline.rightStart, outline.rightEnd];
  return [toLocal(frame, a)[0], toLocal(frame, b)[0]];
}

/** Where another wall ends against one of this wall's faces (a T join). */
export interface Abutment {
  readonly side: WallSide;
  readonly from: number;
  readonly to: number;
}

/** The stretches of this wall's faces covered by walls (on its level) that end against it. */
export function abutments(
  wall: WallEntity,
  walls: readonly WallEntity[],
  tolerance = JOIN_TOLERANCE,
): Abutment[] {
  const frame = wallFrame(wall);
  const out: Abutment[] = [];
  for (const other of walls) {
    if (other.id === wall.id || other.level !== wall.level) continue;
    for (const endpoint of ["start", "end"] as const) {
      const p = other[endpoint];
      const [along, across] = toLocal(frame, p);
      if (Math.abs(across) > tolerance || along <= tolerance || along >= frame.length - tolerance) continue;
      const d = normalize(sub(endpoint === "start" ? other.end : other.start, p));
      const c = cross(frame.u, d);
      if (Math.abs(c) < 1e-6) continue; // runs along this wall, not against it
      const side: WallSide = c > 0 ? "left" : "right";
      const offsets = wallOffsets(other);
      // Face offsets relative to `d`, which points away from this wall.
      const { left, right } = endpoint === "start" ? offsets : { left: offsets.right, right: offsets.left };
      const n = perp(d);
      const face = toWorld(frame, 0, faceOffset(frame, side));
      const a = intersectLines(face, frame.u, add(p, scale(n, left)), d);
      const b = intersectLines(face, frame.u, sub(p, scale(n, right)), d);
      if (!a || !b) continue;
      out.push({ side, from: Math.min(a.s, b.s), to: Math.max(a.s, b.s) });
    }
  }
  return out;
}

/** An opening's extent along its host. */
export const openingExtent = (o: Pick<OpeningEntity, "offset" | "width">): Interval => [
  o.offset - o.width / 2,
  o.offset + o.width / 2,
];

/**
 * The stretches of `span` an opening's whole width may occupy: at least `gap` from the span's
 * ends and from every `blocked` range.
 */
export function freeSegments(span: Interval, blocked: readonly Interval[], gap = OPENING_GAP): Interval[] {
  let segments: Interval[] = [[span[0] + gap, span[1] - gap]];
  for (const [a, b] of blocked) {
    const lo = a - gap;
    const hi = b + gap;
    const next: Interval[] = [];
    for (const [s, e] of segments) {
      if (hi <= s || lo >= e) {
        next.push([s, e]);
        continue;
      }
      if (lo > s) next.push([s, lo]);
      if (hi < e) next.push([hi, e]);
    }
    segments = next;
  }
  return segments.filter(([s, e]) => e > s);
}

/** The centre nearest `want` at which `width` fits inside one of `segments`, or null if none is wide enough. */
export function nearestFit(want: number, width: number, segments: readonly Interval[]): number | null {
  let best: number | null = null;
  for (const [s, e] of segments) {
    if (e - s < width - EPS) continue;
    const c = Math.min(Math.max(want, s + width / 2), e - width / 2);
    if (best === null || Math.abs(c - want) < Math.abs(best - want) - EPS) best = c;
  }
  return best;
}

// ── Cuts ────────────────────────────────────────────────────────

/** A hole through a wall: along the wall from `u0` to `u1`, from `z0` to `z1` above its base. */
export interface OpeningCut {
  readonly id: string;
  readonly u0: number;
  readonly u1: number;
  readonly z0: number;
  readonly z1: number;
}

export interface WallOpenings {
  /** Holes to cut, in order along the wall. Each is inside the clear span and apart from the others. */
  readonly cuts: OpeningCut[];
  /** Openings that don't fit (outside the clear span, overlapping another, or no height left). They are not cut. */
  readonly conflicts: string[];
}

/**
 * Decides which of a wall's openings can be cut. Openings are taken in order along the wall;
 * one that reaches past the clear span or comes within {@link OPENING_GAP} of an earlier one is a conflict.
 * Heights are clipped to the wall, so a door taller than its wall cuts through the top.
 */
export function resolveOpenings(
  wall: WallEntity,
  outline: WallOutline,
  openings: readonly OpeningEntity[],
): WallOpenings {
  const span = clearSpan(wall, outline);
  const sorted = [...openings].sort((a, b) => a.offset - b.offset || (a.id < b.id ? -1 : 1));
  const cuts: OpeningCut[] = [];
  const conflicts: string[] = [];
  let lastEnd = -Infinity;
  for (const o of sorted) {
    const [u0, u1] = openingExtent(o);
    const z0 = Math.max(0, o.sill);
    const z1 = Math.min(wall.height, o.sill + o.height);
    const ok =
      u1 - u0 >= 1 &&
      z1 - z0 >= 1 &&
      u0 >= span[0] + OPENING_GAP - EPS &&
      u1 <= span[1] - OPENING_GAP + EPS &&
      u0 >= lastEnd + OPENING_GAP - EPS;
    if (!ok) {
      conflicts.push(o.id);
      continue;
    }
    cuts.push({ id: o.id, u0, u1, z0, z1 });
    lastEnd = u1;
  }
  return { cuts, conflicts };
}

/** Groups openings by host wall id. */
export function openingsByHost(openings: readonly OpeningEntity[]): Map<string, OpeningEntity[]> {
  const byHost = new Map<string, OpeningEntity[]>();
  for (const o of openings) {
    const list = byHost.get(o.host);
    if (list) list.push(o);
    else byHost.set(o.host, [o]);
  }
  return byHost;
}

// ── Keeping openings valid through wall edits ───────────────────

/**
 * Offsets that make every opening fit where it can. Openings that fit stay exactly where they are;
 * each one that doesn't moves the least distance to a free place on its wall, or stays put
 * (and shows as a conflict) if there is none. Returns only offsets that change.
 */
export function fitOpenings(
  walls: readonly WallEntity[],
  openings: readonly OpeningEntity[],
  outlines: ReadonlyMap<string, WallOutline> = solveWalls(walls),
): Map<string, number> {
  const wallsById = new Map(walls.map((w) => [w.id, w]));
  const result = new Map<string, number>();
  for (const [host, list] of openingsByHost(openings)) {
    const wall = wallsById.get(host);
    const outline = outlines.get(host);
    if (!wall || !outline) continue;
    const { cuts, conflicts } = resolveOpenings(wall, outline, list);
    if (!conflicts.length) continue;
    const span = clearSpan(wall, outline);
    const placed: Interval[] = cuts.map((c) => [c.u0, c.u1]);
    for (const id of conflicts) {
      const o = list.find((x) => x.id === id)!;
      if (Math.min(wall.height, o.sill + o.height) - Math.max(0, o.sill) < 1) continue; // sliding can't help
      const c = nearestFit(o.offset, o.width, freeSegments(span, placed));
      if (c === null) continue;
      result.set(o.id, c);
      placed.push(openingExtent({ offset: c, width: o.width }));
    }
  }
  return result;
}

/**
 * New offsets for openings after walls change from `before` to `after`.
 * An opening keeps its distance from the end of its wall that stayed put (from the start when
 * both ends moved, as in a move), then {@link fitOpenings} settles any that no longer fit.
 * Returns only offsets that differ from the openings' current ones.
 */
export function followOpenings(
  before: readonly WallEntity[],
  after: readonly WallEntity[],
  openings: readonly OpeningEntity[],
): Map<string, number> {
  const old = new Map(before.map((w) => [w.id, w]));
  const now = new Map(after.map((w) => [w.id, w]));
  const moved = openings.map((o) => {
    const a = old.get(o.host);
    const b = now.get(o.host);
    if (!a || !b) return o;
    const startMoved = !equals(a.start, b.start, EPS);
    const endMoved = !equals(a.end, b.end, EPS);
    return startMoved && !endMoved ? { ...o, offset: wallLength(b) - (wallLength(a) - o.offset) } : o;
  });
  const fitted = fitOpenings(after, moved);
  const result = new Map<string, number>();
  moved.forEach((o, i) => {
    const offset = fitted.get(o.id) ?? o.offset;
    if (offset !== openings[i]!.offset) result.set(o.id, offset);
  });
  return result;
}

// ── Placement and measuring ─────────────────────────────────────

/** Ranges an opening must keep clear of: joining walls on either face and the wall's other openings. */
export function blockedRanges(
  wall: WallEntity,
  walls: readonly WallEntity[],
  others: readonly OpeningEntity[],
): Interval[] {
  return [
    ...abutments(wall, walls).map((a): Interval => [a.from, a.to]),
    ...others.filter((o) => o.host === wall.id).map(openingExtent),
  ];
}

/** The nearest things either side of a point along one face: corners, joining walls, other openings. */
export interface FaceLimits {
  readonly side: WallSide;
  /** Towards the wall's start. */
  readonly start: number;
  /** Towards the wall's end. */
  readonly end: number;
}

/**
 * The limits around the stretch `around` on a face: the closest obstacle edge at or before its
 * start and at or after its end. Obstacles overlapping it are ignored.
 */
export function faceLimits(
  wall: WallEntity,
  outline: WallOutline,
  walls: readonly WallEntity[],
  others: readonly OpeningEntity[],
  side: WallSide,
  around: Interval,
): FaceLimits {
  const [faceStart, faceEnd] = faceSpan(wall, outline, side);
  let start = faceStart;
  let end = faceEnd;
  const obstacles: Interval[] = [
    ...abutments(wall, walls)
      .filter((a) => a.side === side)
      .map((a): Interval => [a.from, a.to]),
    ...others.filter((o) => o.host === wall.id).map(openingExtent),
  ];
  for (const [a, b] of obstacles) {
    if (b <= around[0] + EPS) start = Math.max(start, b);
    else if (a >= around[1] - EPS) end = Math.min(end, a);
  }
  return { side, start, end };
}

/** Distances from an opening's edges to the limits either side. */
export const gapsOf = (extent: Interval, limits: FaceLimits) => ({
  start: extent[0] - limits.start,
  end: limits.end - extent[1],
});

/**
 * Snaps a wanted centre along a face: to the middle between the limits when within `centreTolerance`,
 * else so the gap to the nearer limit is a whole number of `step`s. The result still has to be fitted.
 */
export function snapCentre(
  want: number,
  width: number,
  limits: FaceLimits,
  step: number,
  centreTolerance: number,
): number {
  const middle = (limits.start + limits.end) / 2;
  if (Math.abs(want - middle) <= centreTolerance) return middle;
  if (want - limits.start <= limits.end - want) {
    const gap = Math.round((want - width / 2 - limits.start) / step) * step;
    return limits.start + gap + width / 2;
  }
  const gap = Math.round((limits.end - (want + width / 2)) / step) * step;
  return limits.end - gap - width / 2;
}

/** Where an opening sits in plan and how it turns: its centre (mid-thickness) and the wall's direction. */
export function openingPlacement(wall: WallEntity, centre: number): { point: Vec2; angle: number } {
  const frame = wallFrame(wall);
  return {
    point: toWorld(frame, centre, (frame.left - frame.right) / 2),
    angle: Math.atan2(frame.u[1], frame.u[0]),
  };
}
