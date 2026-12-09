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
 * Elsewhere it keeps `rotation` and snaps to the grid. With `free`, it goes exactly where the point is.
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
  let best: { face: WallFace; along: number; length: number; gap: number } | null = null;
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
    if (!best || gap < best.gap) best = { face, along, length, gap };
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
  for (const other of faces) {
    if (other === face) continue;
    const facing = dot(other.normal, u);
    if (Math.abs(facing) < 0.98) continue;
    // Where the other face's line crosses this face, along it; it must reach out past the piece's back.
    const at = dot(sub(other.a, face.a), u);
    const out0 = dot(sub(other.a, face.a), face.normal);
    const out1 = dot(sub(other.b, face.a), face.normal);
    if (Math.max(out0, out1) < Math.min(d, 100) || Math.min(out0, out1) > 1) continue;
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
  const base = add(face.a, [u[0] * along, u[1] * along]);
  return {
    position: add(base, [face.normal[0] * (d / 2), face.normal[1] * (d / 2)]),
    rotation: rotationFacing(face.normal),
    face,
    corner,
  };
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
