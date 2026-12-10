import { add, centroid, closestPointOnSegment, containsPoint, dot, sub, type Vec2 } from "@keystone/geometry";
import { furnitureItem } from "./furnitureCatalog";
import { furniturePlanStrokes, type PlanStroke } from "./furnitureModel";
import type { FurnitureEntity, Vec3 } from "./schema";
import type { WallOutline } from "./walls";

/** A point in a piece's own frame, in plan: turned by its rotation and moved to its position. */
export function toPlanPoint(position: Vec2, rotation: number, local: Vec2): Vec2 {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return [position[0] + local[0] * c - local[1] * s, position[1] + local[0] * s + local[1] * c];
}

/** The four corners of a footprint `size` wide and deep, at a position and rotation, counter-clockwise. */
export function footprintAt(position: Vec2, rotation: number, size: Vec2 | Vec3): Vec2[] {
  const w = size[0] / 2;
  const d = size[1] / 2;
  return (
    [
      [-w, -d],
      [w, -d],
      [w, d],
      [-w, d],
    ] as Vec2[]
  ).map((p) => toPlanPoint(position, rotation, p));
}

/** A piece's footprint in plan. */
export const furnitureFootprint = (f: Pick<FurnitureEntity, "position" | "rotation" | "size">): Vec2[] =>
  footprintAt(f.position, f.rotation, f.size);

/** A piece's plan symbol, in plan coordinates. */
export function furnitureStrokes(
  f: Pick<FurnitureEntity, "item" | "position" | "rotation" | "size">,
): PlanStroke[] {
  return furniturePlanStrokes(furnitureItem(f.item).parts(f.size)).map((s) => ({
    closed: s.closed,
    points: s.points.map((p) => toPlanPoint(f.position, f.rotation, p)),
  }));
}

/** The rotation that turns a piece's front (local −y) to face along `direction`. */
export const rotationFacing = (direction: Vec2): number => Math.atan2(direction[0], -direction[1]);

/** A straight wall face a piece can stand against: from `a` to `b`, with the unit normal pointing away from the wall. */
export interface WallFace {
  readonly wall: string;
  readonly a: Vec2;
  readonly b: Vec2;
  readonly normal: Vec2;
}

/** Both faces of each wall outline. Faces shorter than 1 mm are skipped. */
export function wallFaces(outlines: Iterable<[string, WallOutline]>): WallFace[] {
  const faces: WallFace[] = [];
  for (const [wall, o] of outlines) {
    for (const [a, b, side] of [
      [o.rightStart, o.rightEnd, -1],
      [o.leftStart, o.leftEnd, 1],
    ] as const) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      // The right face looks to the right of the wall's direction, the left face to the left.
      faces.push({ wall, a, b, normal: [(-dy / len) * side, (dx / len) * side] });
    }
  }
  return faces;
}

export interface FurniturePlacementOptions {
  /** How far (mm) beyond where a piece's back would touch a face it still snaps to it. */
  readonly reach: number;
  /** Whole steps (mm) positions snap to: along a face from its nearer end, or on the plan grid. */
  readonly step: number;
  /** Alt: no snapping at all. */
  readonly free?: boolean;
  /**
   * Pieces already standing on the level at the same height (not counting the one being placed): a piece
   * against a wall slides against their sides and never ends up overlapping them.
   */
  readonly others?: readonly Pick<FurnitureEntity, "position" | "rotation" | "size">[];
}

export interface FurniturePlacement {
  readonly position: Vec2;
  readonly rotation: number;
  /** The face its back stands against, if any. */
  readonly face: WallFace | null;
  /** True if it also slid into a corner, against a second face beside it. */
  readonly corner: boolean;
}

const snapTo = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v);

/**
 * Where a piece `size` wide and deep goes when the pointer is at `point` (where its centre would be).
 * Near a wall face, with the point on the face's open side and over its length, it turns its back to the
 * face and stands against it, its nearer side a whole number of steps from the face's nearer end; if a
 * second face square to the first is within reach of its side, it slides against that one into the corner.
 * Of two faces about as near (in a corner), it backs onto the one `rotation` already faces away from.
 * Pieces already along the face (`others`) work like that too: it slides against the side of one within
 * reach, and out of any it would overlap, staying on the face between the walls across it. Elsewhere it
 * keeps `rotation` and snaps to the grid. With `free`, it goes exactly where the point is.
 */
export function placeFurniture(
  point: Vec2,
  size: Vec2 | Vec3,
  rotation: number,
  faces: readonly WallFace[],
  options: FurniturePlacementOptions,
): FurniturePlacement {
  if (options.free) return { position: point, rotation, face: null, corner: false };
  const w = size[0];
  const d = size[1];
  // Which way the piece faces now. Near two faces about as close as each other (in a corner), it backs
  // onto the one it would face away from as turned, so Space picks the wall rather than the pointer's
  // last millimetres; a face clearly nearer still wins.
  const front: Vec2 = [Math.sin(rotation), -Math.cos(rotation)];
  const tie = options.reach / 4;
  let best: { face: WallFace; along: number; length: number; gap: number; score: number } | null = null;
  for (const face of faces) {
    const edge = sub(face.b, face.a);
    const length = Math.hypot(edge[0], edge[1]);
    const u: Vec2 = [edge[0] / length, edge[1] / length];
    const rel = sub(point, face.a);
    const out = dot(rel, face.normal);
    const along = dot(rel, u);
    if (out < 0 || out > d / 2 + options.reach) continue;
    if (along < 0 || along > length) continue;
    const gap = Math.abs(out - d / 2);
    const score = gap + (Math.abs(dot(front, face.normal)) > 0.7 ? 0 : tie);
    if (!best || score < best.score) best = { face, along, length, gap, score };
  }
  if (!best) {
    return {
      position: [snapTo(point[0], options.step), snapTo(point[1], options.step)],
      rotation,
      face: null,
      corner: false,
    };
  }
  const { face, length } = best;
  const u: Vec2 = [(face.b[0] - face.a[0]) / length, (face.b[1] - face.a[1]) / length];
  // The nearer side sits a whole number of steps from the nearer end of the face.
  let along = best.along;
  if (along < length / 2) along = snapTo(along - w / 2, options.step) + w / 2;
  else along = length - snapTo(length - along - w / 2, options.step) - w / 2;

  // Into a corner: a face square to this one, facing back along it, near one of the piece's sides or
  // crossed by it.
  let corner = false;
  let nearest = options.reach;
  // The stretch of the face the piece can stand on: its length, cut short by walls across it.
  let lo = 0;
  let hi = length;
  for (const other of faces) {
    if (other === face) continue;
    const facing = dot(other.normal, u);
    if (Math.abs(facing) < 0.98) continue;
    // Where the other face's line crosses this face, along it; it must reach out past the piece's back.
    const at = dot(sub(other.a, face.a), u);
    const out0 = dot(sub(other.a, face.a), face.normal);
    const out1 = dot(sub(other.b, face.a), face.normal);
    if (Math.max(out0, out1) < Math.min(d, 100) || Math.min(out0, out1) > 1) continue;
    if (facing < 0 && best.along < at) hi = Math.min(hi, at);
    if (facing > 0 && best.along > at) lo = Math.max(lo, at);
    // Facing back along u (−u): the wall is on the +u side, against the piece's +u side; and vice versa.
    // The piece must be on the side the face looks to (not behind its wall).
    if (facing < 0 ? along >= at : along <= at) continue;
    const side = facing < 0 ? along + w / 2 : along - w / 2;
    // A piece that would run into the other wall always slides back out of it, however far.
    const into = facing < 0 ? side > at : side < at;
    const shift = Math.abs(at - side);
    if (!into && shift > nearest) continue;
    nearest = into ? -1 : shift;
    along = facing < 0 ? at - w / 2 : at + w / 2;
    corner = true;
  }

  // Beside pieces already along this face (a kitchen run, a bedside table by a bed): a side within reach
  // of one of theirs slides against it, unless a corner is nearer; and it doesn't stay overlapping one
  // while there's room on the face beside it. It never leaves the face or goes into a wall across it.
  const spans = spansAlong(face, u, d, options.others ?? []);
  if (spans.length) {
    const half = w / 2;
    const fits = (at: number) => at - half > lo - 0.5 && at + half < hi + 0.5;
    let reach = corner ? Math.max(0, nearest) : options.reach;
    let beside: number | null = null;
    for (const [n0, n1] of spans) {
      for (const [gap, at] of [
        [Math.abs(best.along - half - n1), n1 + half],
        [Math.abs(best.along + half - n0), n0 - half],
      ] as const) {
        if (gap > reach || !fits(at)) continue;
        reach = gap;
        beside = at;
      }
    }
    const before = along;
    if (beside !== null) along = beside;
    // Out of an overlap the shorter way that fits, once per piece at most (a row of them pushes it along).
    for (let i = 0; i < spans.length; i++) {
      const hit = spans.find(([n0, n1]) => along - half < n1 - 0.5 && along + half > n0 + 0.5);
      if (!hit) break;
      const from = along;
      const ways = [hit[0] - half, hit[1] + half].filter(fits);
      if (!ways.length) break;
      along = ways.reduce((a, b) => (Math.abs(b - from) < Math.abs(a - from) ? b : a));
    }
    if (along !== before) corner = false;
  }
  const base = add(face.a, [u[0] * along, u[1] * along]);
  return {
    position: add(base, [face.normal[0] * (d / 2), face.normal[1] * (d / 2)]),
    rotation: rotationFacing(face.normal),
    face,
    corner,
  };
}

/**
 * Where pieces stand along a wall face, as [from, to] distances along it: those whose footprints reach
 * into the strip a piece `depth` deep against the face would take, so they'd sit beside it.
 */
function spansAlong(
  face: WallFace,
  u: Vec2,
  depth: number,
  others: readonly Pick<FurnitureEntity, "position" | "rotation" | "size">[],
): [number, number][] {
  const spans: [number, number][] = [];
  for (const other of others) {
    const corners = furnitureFootprint(other).map((c) => sub(c, face.a));
    const outs = corners.map((c) => dot(c, face.normal));
    if (Math.max(...outs) <= 1 || Math.min(...outs) >= depth - 1) continue;
    const alongs = corners.map((c) => dot(c, u));
    spans.push([Math.min(...alongs), Math.max(...alongs)]);
  }
  return spans;
}

/** How far a point inside a room is from its nearest edge. */
function clearance(polygon: readonly Vec2[], p: Vec2): number {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++)
    best = Math.min(best, closestPointOnSegment(p, polygon[i]!, polygon[(i + 1) % polygon.length]!).distance);
  return best;
}

/**
 * Where a ceiling light goes in a room: the middle of its outline when that's about as open as its most open
 * point `open` (where its label goes), else that point. A rectangle's most open points run along a ridge,
 * and the search can settle anywhere on it; its middle is where a light is wanted. In an L the middle can be
 * near the inside corner, so the open point wins. Whole mm.
 */
export function roomCentre(polygon: readonly Vec2[], open: Vec2): Vec2 {
  if (polygon.length < 3) return open;
  const c = centroid(polygon as Vec2[]);
  const middle: Vec2 = [Math.round(c[0]), Math.round(c[1])];
  if (!containsPoint(polygon as Vec2[], middle)) return open;
  return clearance(polygon, middle) >= 0.9 * clearance(polygon, open) ? middle : open;
}

/**
 * Where a ceiling fitting goes when the pointer is at `point`: on the centre of a room (its most open
 * point, where a light usually hangs) within reach, else on the grid, keeping `rotation`. Exactly there
 * with `free`.
 */
export function placeCeilingFitting(
  point: Vec2,
  rotation: number,
  centres: readonly Vec2[],
  options: FurniturePlacementOptions,
): FurniturePlacement {
  if (options.free) return { position: point, rotation, face: null, corner: false };
  let best: Vec2 | null = null;
  let nearest = options.reach;
  for (const c of centres) {
    const d = Math.hypot(c[0] - point[0], c[1] - point[1]);
    if (d <= nearest) {
      nearest = d;
      best = c;
    }
  }
  return {
    position: best ?? [snapTo(point[0], options.step), snapTo(point[1], options.step)],
    rotation,
    face: null,
    corner: false,
  };
}

/** How high a ceiling fitting's underside is for it to hang `height` tall from a ceiling, mm. */
export const ceilingElevation = (height: number, ceiling: number): number => Math.max(0, ceiling - height);

/** A quarter turn counter-clockwise, kept within (−π, π]. */
export function quarterTurn(rotation: number): number {
  let r = rotation + Math.PI / 2;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r <= -Math.PI) r += 2 * Math.PI;
  return r;
}
