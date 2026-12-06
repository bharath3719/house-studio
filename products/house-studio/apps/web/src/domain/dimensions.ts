import { add, distance, dot, fromAngle, perp, scale, sub, type Vec2 } from "@keystone/geometry";
import { faceOffset, openingExtent, toLocal, toWorld, wallFrame } from "./openings";
import type {
  DimensionAnchor,
  DimensionEntity,
  OpeningEntity,
  WallCorner,
  WallEntity,
  WallSide,
} from "./schema";
import type { WallOutline } from "./walls";

/** Points closer than this (mm) to where they were count as not moved. */
const MOVE_EPS = 1e-6;

/** What anchors are resolved against: the walls, their solved outlines and the openings, by id. */
export interface AnchorContext {
  readonly walls: ReadonlyMap<string, WallEntity>;
  readonly outlines: ReadonlyMap<string, WallOutline>;
  readonly openings: ReadonlyMap<string, OpeningEntity>;
}

export function anchorContext(
  walls: readonly WallEntity[],
  outlines: ReadonlyMap<string, WallOutline>,
  openings: readonly OpeningEntity[],
): AnchorContext {
  return {
    walls: new Map(walls.map((w) => [w.id, w])),
    outlines,
    openings: new Map(openings.map((o) => [o.id, o])),
  };
}

/** Where an anchor is now, or null if it can't be found (its wall or opening is gone, or has no body). */
export function resolveAnchor(anchor: DimensionAnchor, ctx: AnchorContext): Vec2 | null {
  switch (anchor.kind) {
    case "corner":
      return ctx.outlines.get(anchor.wall)?.[anchor.corner] ?? null;
    case "end":
      return ctx.walls.get(anchor.wall)?.[anchor.end] ?? null;
    case "face": {
      const wall = ctx.walls.get(anchor.wall);
      if (!wall) return null;
      const frame = wallFrame(wall);
      const along = anchor.from === "start" ? anchor.distance : frame.length - anchor.distance;
      return toWorld(frame, along, faceOffset(frame, anchor.side));
    }
    case "jamb": {
      const opening = ctx.openings.get(anchor.opening);
      const wall = opening ? ctx.walls.get(opening.host) : undefined;
      if (!opening || !wall) return null;
      const frame = wallFrame(wall);
      const [u0, u1] = openingExtent(opening);
      return toWorld(frame, anchor.edge === "start" ? u0 : u1, faceOffset(frame, anchor.side));
    }
  }
}

/** True if the wall or opening an anchor is attached to still exists. */
export function anchorExists(anchor: DimensionAnchor, ctx: AnchorContext): boolean {
  return anchor.kind === "jamb" ? ctx.openings.has(anchor.opening) : ctx.walls.has(anchor.wall);
}

/** A corner anchor. */
export const cornerAnchor = (wall: string, corner: WallCorner): DimensionAnchor => ({
  kind: "corner",
  wall,
  corner,
});

/** An anchor at the point on a wall face nearest `point`, measured from the nearer end so it stays put as the far end moves. */
export function faceAnchor(wall: WallEntity, side: WallSide, point: Vec2): DimensionAnchor {
  const frame = wallFrame(wall);
  const along = toLocal(frame, point)[0];
  const from = along <= frame.length / 2 ? "start" : "end";
  return {
    kind: "face",
    wall: wall.id,
    side,
    from,
    distance: from === "start" ? along : frame.length - along,
  };
}

/** A dimension's measured points as its anchors stand now; ends that can't be resolved keep their last point. */
export function resolveDimension(dim: DimensionEntity, ctx: AnchorContext): { start: Vec2; end: Vec2 } {
  return {
    start: (dim.startAnchor && resolveAnchor(dim.startAnchor, ctx)) ?? dim.start,
    end: (dim.endAnchor && resolveAnchor(dim.endAnchor, ctx)) ?? dim.end,
  };
}

/** Where a dimension is drawn. */
export interface DimensionGeometry {
  /** The measured points. */
  readonly start: Vec2;
  readonly end: Vec2;
  /** The dimension line, from opposite `start` to opposite `end`. */
  readonly lineStart: Vec2;
  readonly lineEnd: Vec2;
  /** The measuring direction and the side the line is offset towards. */
  readonly dir: Vec2;
  readonly normal: Vec2;
  /** The measured distance, mm. */
  readonly value: number;
}

/** The dimension line for measured points `start` and `end`: the distance between them along the dimension's direction. */
export function dimensionGeometry(
  dim: Pick<DimensionEntity, "angle" | "offset">,
  start: Vec2,
  end: Vec2,
): DimensionGeometry {
  const dir = fromAngle(dim.angle);
  const normal = perp(dir);
  const along = dot(sub(end, start), dir);
  const lineStart = add(start, scale(normal, dim.offset));
  return {
    start,
    end,
    lineStart,
    lineEnd: add(lineStart, scale(dir, along)),
    dir,
    normal,
    value: Math.abs(along),
  };
}

/** The offset that puts a dimension's line through `point`. */
export function offsetThrough(start: Vec2, angle: number, point: Vec2): number {
  return dot(sub(point, start), perp(fromAngle(angle)));
}

/** What keeping dimensions in line with an edit takes: ends to move, and dimensions to delete. */
export interface DimensionEdits {
  readonly update: Map<string, Partial<DimensionEntity>>;
  readonly remove: string[];
}

/**
 * Brings dimensions in line with the walls and openings they are attached to: ends whose anchor
 * moved get its new point, and a dimension attached to a wall or opening that is gone is deleted
 * with it (it would measure nothing). Free ends never change.
 */
export function followDimensions(dims: readonly DimensionEntity[], ctx: AnchorContext): DimensionEdits {
  const update = new Map<string, Partial<DimensionEntity>>();
  const remove: string[] = [];
  for (const dim of dims) {
    const anchors = [dim.startAnchor, dim.endAnchor];
    if (anchors.some((a) => a && !anchorExists(a, ctx))) {
      remove.push(dim.id);
      continue;
    }
    const patch: { start?: Vec2; end?: Vec2 } = {};
    const start = dim.startAnchor && resolveAnchor(dim.startAnchor, ctx);
    const end = dim.endAnchor && resolveAnchor(dim.endAnchor, ctx);
    if (start && distance(start, dim.start) > MOVE_EPS) patch.start = start;
    if (end && distance(end, dim.end) > MOVE_EPS) patch.end = end;
    if (patch.start || patch.end) update.set(dim.id, patch);
  }
  return { update, remove };
}
