import {
  add,
  closestPointOnSegment,
  containsPoint,
  dot,
  fromAngle,
  perp,
  scale,
  signedArea,
  sub,
  type Vec2,
} from "@keystone/geometry";
import { openingModel } from "./openingModel";
import {
  faceOffset,
  openingExtent,
  openingPlacement,
  toWorld,
  wallFrame,
  type OpeningCut,
  type WallFrame,
} from "./openings";
import { openingType } from "./openingTypes";
import type { RoofGeometry } from "./roofs";
import { stairPlanLines, type StairGeometry } from "./stairs";
import type { BlockEntity, OpeningEntity, WallEntity, WallTypeEntity } from "./schema";
import type { MaterialLookup } from "./materials";
import { layerBands, type LayerHatch } from "./wallTypes";
import type { WallOutline } from "./walls";

/** Height above a level's floor where its plan is cut, mm. */
export const PLAN_CUT_HEIGHT = 1200;

/**
 * How a plan item is drawn. Back to front:
 * - `under`: the level below, faint, for lining walls up.
 * - `room`: floor tint.
 * - `void`: an opening in the floor for a stair coming up from below.
 * - `block`: a massing block's footprint.
 * - `stair`: a stair's footprint, lightly filled.
 * - `stairLine`: a stair's sides, risers, landing and walking line below the cut (and the stair below
 *   seen through an opening).
 * - `stairHidden`: the same above the cut, dashed.
 * - `wallLow`: a wall lower than the cut, seen from above: outline only.
 * - `layer…`: one layer of a wall cut by the plane, filled by its material's hatch (`layerSolid` is
 *   plain poché, as generic walls are drawn).
 * - `wall`: the outline of a wall cut by the plane, over its layers.
 * - `sill`: edges seen below the cut, like the wall under a window.
 * - `hidden`: dashed outline of an opening the plane doesn't cut (a high window).
 * - `frame`: door linings and window frames cut by the plane.
 * - `glass`: glazing.
 * - `swing`: a door's swing arc.
 * - `leaf`: an open door leaf.
 * - `roof`: a roof overhead, dashed: its eave line, and its ridges, hips and valleys.
 * - `conflict`: an opening that doesn't fit its wall.
 */
export type PlanStyle =
  | "under"
  | "room"
  | "void"
  | "block"
  | "stair"
  | "stairLine"
  | "stairHidden"
  | "furniture"
  | "furnitureLine"
  | "furnitureHigh"
  | "wallLow"
  | LayerStyle
  | "wall"
  | "sill"
  | "hidden"
  | "frame"
  | "glass"
  | "swing"
  | "leaf"
  | "roof"
  | "conflict";

/** The plan style for a layer hatch: "layerBrick" for "brick". */
export type LayerStyle = `layer${Capitalize<LayerHatch>}`;

export const layerStyle = (hatch: LayerHatch): LayerStyle =>
  `layer${hatch[0]!.toUpperCase()}${hatch.slice(1)}` as LayerStyle;

/** Drawing order, back to front. */
export const PLAN_STYLES: readonly PlanStyle[] = [
  "under",
  "room",
  "void",
  "block",
  "stair",
  "stairLine",
  "stairHidden",
  "furniture",
  "furnitureLine",
  "furnitureHigh",
  "wallLow",
  "layerSolid",
  "layerConcrete",
  "layerBlock",
  "layerBrick",
  "layerTimber",
  "layerInsulation",
  "layerFinish",
  "layerAir",
  "wall",
  "sill",
  "hidden",
  "frame",
  "glass",
  "swing",
  "leaf",
  "roof",
  "conflict",
];

/** A polygon or polyline in plan, mm. */
export interface PlanItem {
  /** The entity it belongs to, if any. */
  readonly id: string | null;
  readonly style: PlanStyle;
  readonly points: readonly Vec2[];
  readonly closed: boolean;
}

export type PlanRegionKind = "opening" | "wall" | "block" | "stair" | "furniture" | "room" | "roof";

/** An area that picks an entity in the plan. Also the outline drawn when it is selected. */
export interface PlanRegion {
  readonly id: string;
  readonly kind: PlanRegionKind;
  readonly polygon: readonly Vec2[];
  /** Lines inside it that pick it too when the point is near one (a roof's ridges, hips and valleys). */
  readonly lines?: readonly (readonly [Vec2, Vec2])[];
}

/** One level drawn as a plan. */
export interface PlanDrawing {
  readonly items: readonly PlanItem[];
  /** Front to back: the order they are picked in. */
  readonly regions: readonly PlanRegion[];
  /** Extent of what's on the level (or the level below, if it's empty), for framing. */
  readonly bounds: { readonly min: Vec2; readonly max: Vec2 } | null;
}

export const EMPTY_PLAN: PlanDrawing = { items: [], regions: [], bounds: null };

export interface PlanInput {
  /** Walls on the level. */
  readonly walls: readonly WallEntity[];
  /** Wall types by id, for drawing layers. Walls whose type is missing are drawn as one generic layer. */
  readonly types?: ReadonlyMap<string, WallTypeEntity>;
  /** Materials by id, for each layer's hatch (the document's, else the library's). Defaults to the library. */
  readonly materials?: MaterialLookup;
  /** Their solved outlines (walls without one are too short to draw). */
  readonly outlines: ReadonlyMap<string, WallOutline>;
  /** Openings hosted by those walls. */
  readonly openings: readonly OpeningEntity[];
  /** Holes cut for the openings that fit; the others are conflicts. */
  readonly cuts: ReadonlyMap<string, OpeningCut>;
  /** Areas the walls enclose; `id` is the room, or null while it has none yet. */
  readonly rooms: readonly { readonly id: string | null; readonly polygon: readonly Vec2[] }[];
  /** Blocks on the level. */
  readonly blocks: readonly BlockEntity[];
  /** Roofs on the level, with their shape as shown now. */
  readonly roofs?: readonly {
    readonly id: string;
    readonly geometry: Pick<RoofGeometry, "eaves" | "lines">;
  }[];
  /** Stairs on the level, with their shape as shown now. */
  readonly stairs?: readonly { readonly id: string; readonly geometry: StairGeometry }[];
  /**
   * Furniture on the level: its footprint, its symbol (closed outlines and open lines, in plan), and
   * whether it hangs above the cut (drawn dashed).
   */
  readonly furniture?: readonly {
    readonly id: string;
    readonly footprint: readonly Vec2[];
    readonly strokes: readonly { readonly points: readonly Vec2[]; readonly closed: boolean }[];
    readonly high: boolean;
  }[];
  /** Stairs coming up from the level below: the openings they cut in this floor, and the stair seen through. */
  readonly stairsBelow?: readonly StairGeometry[];
  /** Wall outlines on the level below, drawn faintly. */
  readonly below?: readonly (readonly Vec2[])[];
  /** Cut height above the level's floor, mm. */
  readonly cutHeight?: number;
}

/** Areas below this (mm²) left over from clipping are dropped. */
const MIN_PIECE_AREA = 1;

/**
 * Keeps the part of a polygon where `min <= u <= max` along a wall's axis (Sutherland–Hodgman).
 * Cut lines fall inside a wall's clear span, where its outline crosses each line exactly twice,
 * so the result is a simple polygon.
 */
export function clipAlong(polygon: readonly Vec2[], frame: WallFrame, min: number, max: number): Vec2[] {
  return clipBand(polygon, frame.origin, frame.u, min, max);
}

/**
 * Keeps the part of a polygon where `min <= v <= max` across a wall. A wall outline (or a piece of
 * one) runs between its two faces and is crossed by any line parallel to them exactly twice, so the
 * result is a simple polygon.
 */
export function clipAcross(polygon: readonly Vec2[], frame: WallFrame, min: number, max: number): Vec2[] {
  return clipBand(polygon, frame.origin, frame.v, min, max);
}

/** Keeps the part of a polygon between two lines across `axis` (Sutherland–Hodgman). */
function clipBand(polygon: readonly Vec2[], origin: Vec2, axis: Vec2, min: number, max: number): Vec2[] {
  const along = (p: Vec2) => dot(sub(p, origin), axis);
  let result: Vec2[] = [...polygon];
  for (const [limit, sign] of [
    [min, 1],
    [max, -1],
  ] as const) {
    if (!Number.isFinite(limit) || !result.length) continue;
    const inside = (p: Vec2) => sign * (along(p) - limit) >= -1e-9;
    const next: Vec2[] = [];
    for (let i = 0; i < result.length; i++) {
      const a = result[i]!;
      const b = result[(i + 1) % result.length]!;
      const ina = inside(a);
      const inb = inside(b);
      if (ina) next.push(a);
      if (ina !== inb) {
        const ua = along(a);
        const ub = along(b);
        const t = (limit - ua) / (ub - ua);
        next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    result = next;
  }
  return result;
}

/** A rectangle along a wall from `u0` to `u1`, between offsets `v0` and `v1` across it. */
function wallRect(frame: WallFrame, u0: number, u1: number, v0: number, v1: number): Vec2[] {
  return [toWorld(frame, u0, v0), toWorld(frame, u1, v0), toWorld(frame, u1, v1), toWorld(frame, u0, v1)];
}

/** A block's footprint, counter-clockwise. */
export function blockFootprint(block: BlockEntity): Vec2[] {
  const [x, y] = block.position;
  const [w, d] = block.size;
  const u = fromAngle(block.rotation);
  const v = perp(u);
  const at = (a: number, b: number) => add([x, y], add(scale(u, a), scale(v, b)));
  return [at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)];
}

/**
 * Draws one level as a plan cut `cutHeight` above its floor: walls cut by the plane, one hatched band
 * per layer under the wall's outline, broken where doors and windows pass through it, the frames, glass and open leaves with their
 * swings (taken from the same part models as the 3D view), the faces of the wall seen below a
 * window, openings above or below the cut dashed, room floors, blocks, stairs (dashed above the cut),
 * openings in the floor with the stair below seen through them, roofs overhead dashed, and the level
 * below faintly.
 */
export function buildPlanDrawing(input: PlanInput): PlanDrawing {
  const cutHeight = input.cutHeight ?? PLAN_CUT_HEIGHT;
  const items: PlanItem[] = [];
  const openingRegions: PlanRegion[] = [];
  const wallRegions: PlanRegion[] = [];
  const blockRegions: PlanRegion[] = [];
  const furnitureRegions: PlanRegion[] = [];
  const stairRegions: PlanRegion[] = [];
  const roomRegions: PlanRegion[] = [];
  const roofRegions: PlanRegion[] = [];
  const add_ = (id: string | null, style: PlanStyle, points: readonly Vec2[], closed = true) =>
    items.push({ id, style, points, closed });

  for (const polygon of input.below ?? []) add_(null, "under", polygon);

  for (const room of input.rooms) {
    add_(room.id, "room", room.polygon);
    if (room.id) roomRegions.push({ id: room.id, kind: "room", polygon: room.polygon });
  }

  for (const below of input.stairsBelow ?? []) {
    add_(null, "void", below.outline);
    for (const line of stairPlanLines(below, Infinity).solid) add_(null, "stairLine", line, false);
  }

  for (const { id, geometry } of input.stairs ?? []) {
    add_(id, "stair", geometry.outline);
    const lines = stairPlanLines(geometry, cutHeight);
    for (const line of lines.solid) add_(id, "stairLine", line, false);
    for (const line of lines.hidden) add_(id, "stairHidden", line, false);
    stairRegions.push({ id, kind: "stair", polygon: geometry.outline });
  }

  for (const block of input.blocks) {
    const footprint = blockFootprint(block);
    add_(block.id, "block", footprint);
    blockRegions.push({ id: block.id, kind: "block", polygon: footprint });
  }

  // Furniture under the cut: filled outlines with thin lines; above it (wall units, a TV): dashed.
  for (const piece of input.furniture ?? []) {
    for (const stroke of piece.strokes) {
      const style: PlanStyle = piece.high ? "furnitureHigh" : stroke.closed ? "furniture" : "furnitureLine";
      add_(piece.id, style, stroke.points, stroke.closed);
    }
    furnitureRegions.push({ id: piece.id, kind: "furniture", polygon: piece.footprint });
  }

  const byHost = new Map<string, OpeningEntity[]>();
  for (const o of input.openings) {
    const list = byHost.get(o.host);
    if (list) list.push(o);
    else byHost.set(o.host, [o]);
  }

  for (const wall of input.walls) {
    const outline = input.outlines.get(wall.id);
    if (!outline) continue;
    const frame = wallFrame(wall);
    const vLeft = faceOffset(frame, "left");
    const vRight = faceOffset(frame, "right");
    wallRegions.push({ id: wall.id, kind: "wall", polygon: outline.polygon });
    const cutsWall = wall.height > cutHeight;
    const hosted = byHost.get(wall.id) ?? [];
    // Openings the plane passes through break the wall's poché.
    const breaks: [number, number][] = [];

    for (const opening of hosted) {
      const cut = input.cuts.get(opening.id);
      const [u0, u1] = cut ? [cut.u0, cut.u1] : openingExtent(opening);
      const footprint = wallRect(frame, u0, u1, vRight, vLeft);
      openingRegions.push({ id: opening.id, kind: "opening", polygon: footprint });
      if (!cut) {
        add_(opening.id, "conflict", footprint);
        continue;
      }
      if (!cutsWall || cut.z0 >= cutHeight || cut.z1 <= cutHeight) {
        add_(opening.id, "hidden", footprint);
        continue;
      }
      breaks.push([u0, u1]);
      drawOpening(opening, wall, frame, cut, cutHeight, add_);
    }

    if (!cutsWall) {
      add_(wall.id, "wallLow", outline.polygon);
      continue;
    }
    breaks.sort((a, b) => a[0] - b[0]);
    const bands = layerBands(wall, frame, input.types?.get(wall.typeId), input.materials);
    let from = -Infinity;
    for (const [u0, u1] of [...breaks, [Infinity, Infinity] as [number, number]]) {
      const piece = clipAlong(outline.polygon, frame, from, u0);
      from = u1;
      if (piece.length < 3 || Math.abs(signedArea(piece)) <= MIN_PIECE_AREA) continue;
      for (const band of bands) {
        const strip = bands.length === 1 ? piece : clipAcross(piece, frame, band.v0, band.v1);
        if (strip.length >= 3 && Math.abs(signedArea(strip)) > MIN_PIECE_AREA)
          add_(wall.id, layerStyle(band.material.hatch), strip);
      }
      add_(wall.id, "wall", piece);
    }
  }

  for (const { id, geometry } of input.roofs ?? []) {
    add_(id, "roof", geometry.eaves);
    for (const line of geometry.lines) add_(id, "roof", line, false);
    roofRegions.push({ id, kind: "roof", polygon: geometry.eaves, lines: geometry.lines });
  }

  const regions = [
    ...openingRegions,
    ...wallRegions,
    ...furnitureRegions,
    ...blockRegions,
    ...stairRegions,
    ...roomRegions,
    ...roofRegions,
  ];
  return {
    items,
    regions,
    bounds: boundsOf(regions.length ? regions.map((r) => r.polygon) : (input.below ?? [])),
  };
}

/** The symbol of an opening cut by the plane, in its wall's frame. */
function drawOpening(
  opening: OpeningEntity,
  wall: WallEntity,
  frame: WallFrame,
  cut: OpeningCut,
  cutHeight: number,
  add_: (id: string | null, style: PlanStyle, points: readonly Vec2[], closed?: boolean) => void,
): void {
  const { point, angle } = openingPlacement(wall, (cut.u0 + cut.u1) / 2);
  const u = fromAngle(angle);
  const v = perp(u);
  const local = (x: number, y: number): Vec2 => add(point, add(scale(u, x), scale(v, y)));
  const model = openingModel(openingType(opening.typeId), {
    width: cut.u1 - cut.u0,
    height: cut.z1 - cut.z0,
    depth: wall.thickness,
    hinge: opening.hinge,
    side: opening.side,
  });
  // The wall below a window is seen from above: its faces run across the opening.
  if (cut.z0 > 0) {
    for (const side of ["left", "right"] as const) {
      const offset = faceOffset(frame, side);
      add_(opening.id, "sill", [toWorld(frame, cut.u0, offset), toWorld(frame, cut.u1, offset)], false);
    }
  }
  for (const part of model.parts) {
    // Leaves are drawn open, from the swings; handles would only clutter the plan.
    if (part.material === "leaf" || part.material === "handle") continue;
    const bottom = cut.z0 + part.center[2] - part.size[2] / 2;
    const top = cut.z0 + part.center[2] + part.size[2] / 2;
    if (bottom >= cutHeight) continue;
    const [cx, cy] = part.center;
    const [sx, sy] = part.size;
    const rect = [
      local(cx - sx / 2, cy - sy / 2),
      local(cx + sx / 2, cy - sy / 2),
      local(cx + sx / 2, cy + sy / 2),
      local(cx - sx / 2, cy + sy / 2),
    ];
    const style: PlanStyle = top <= cutHeight ? "sill" : part.material === "glass" ? "glass" : "frame";
    add_(opening.id, style, rect);
  }
  // Swings come as an arc then the open leaf, per leaf.
  model.swings.forEach((line, i) =>
    add_(
      opening.id,
      i % 2 === 0 ? "swing" : "leaf",
      line.map(([x, y]) => local(x, y)),
      false,
    ),
  );
}

function boundsOf(polygons: readonly (readonly Vec2[])[]): PlanDrawing["bounds"] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const polygon of polygons) {
    for (const [x, y] of polygon) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return Number.isFinite(minX) ? { min: [minX, minY], max: [maxX, maxY] } : null;
}

/** Distance from a point to a segment. */
function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const hit = closestPointOnSegment(p, a, b);
  return Math.hypot(hit.point[0] - p[0], hit.point[1] - p[1]);
}

/** Distance from a point to a polygon's boundary. */
function edgeDistance(polygon: readonly Vec2[], p: Vec2): number {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++)
    best = Math.min(best, segmentDistance(p, polygon[i]!, polygon[(i + 1) % polygon.length]!));
  return best;
}

/** Distance from a point to a region's outline or any of its lines. */
function regionLineDistance(region: PlanRegion, p: Vec2): number {
  let best = edgeDistance(region.polygon, p);
  for (const [a, b] of region.lines ?? []) best = Math.min(best, segmentDistance(p, a, b));
  return best;
}

/** The region nearest a point among some, if within `tolerance`. */
function nearest(regions: readonly PlanRegion[], point: Vec2, tolerance: number): PlanRegion | null {
  let near: { region: PlanRegion; d: number } | null = null;
  for (const region of regions) {
    const d = regionLineDistance(region, point);
    if (d <= tolerance && (!near || d < near.d - 1e-9)) near = { region, d };
  }
  return near?.region ?? null;
}

/**
 * The region under a plan point. Doors, windows, walls, blocks and stairs are found first if the point is
 * inside one, then if it is within `tolerance` (mm) of one, so thin walls stay easy to hit at any
 * zoom. Roofs, drawn overhead, come next when the point is near their eave line or a ridge, hip or
 * valley; then rooms the point is inside; then roofs it is inside. `accept` can refuse regions.
 */
export function pickPlan(
  regions: readonly PlanRegion[],
  point: Vec2,
  tolerance: number,
  accept: (region: PlanRegion) => boolean = () => true,
): PlanRegion | null {
  const solid = regions.filter((r) => r.kind !== "room" && r.kind !== "roof" && accept(r));
  const inside = solid.find((r) => containsPoint(r.polygon, point));
  if (inside) return inside;
  const roofs = regions.filter((r) => r.kind === "roof" && accept(r));
  const near = nearest(solid, point, tolerance) ?? nearest(roofs, point, tolerance);
  if (near) return near;
  return (
    regions.find((r) => r.kind === "room" && accept(r) && containsPoint(r.polygon, point)) ??
    roofs.find((r) => containsPoint(r.polygon, point)) ??
    null
  );
}
