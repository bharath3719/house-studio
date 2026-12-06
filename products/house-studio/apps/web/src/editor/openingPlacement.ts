import {
  blockedRanges,
  faceLimits,
  faceOffset,
  freeSegments,
  gapsOf,
  clearSpan,
  nearestFit,
  openingExtent,
  snapCentre,
  toWorld,
  wallFrame,
  type FaceLimits,
  type Interval,
  type WallFrame,
} from "../domain/openings";
import type { OpeningEntity, WallEntity, WallSide } from "../domain/schema";
import { solveWalls, type WallOutline } from "../domain/walls";
import { formatLength, type UnitSystem } from "../units";
import type { DimOverlay } from "./overlay";

/** Everything needed to place or slide an opening along one wall. */
export interface HostContext {
  readonly wall: WallEntity;
  readonly frame: WallFrame;
  readonly outline: WallOutline;
  readonly walls: readonly WallEntity[];
  /** The wall's other openings (not the one being placed or moved). */
  readonly others: readonly OpeningEntity[];
  /** Where the opening's whole width may go. */
  readonly segments: readonly Interval[];
}

export function hostContext(
  walls: readonly WallEntity[],
  openings: readonly OpeningEntity[],
  hostId: string,
  excludeId?: string,
): HostContext | null {
  const wall = walls.find((w) => w.id === hostId);
  const outline = wall ? solveWalls(walls).get(wall.id) : undefined;
  if (!wall || !outline) return null;
  const others = openings.filter((o) => o.host === hostId && o.id !== excludeId);
  return {
    wall,
    frame: wallFrame(wall),
    outline,
    walls,
    others,
    segments: freeSegments(clearSpan(wall, outline), blockedRanges(wall, walls, others)),
  };
}

export interface Placement {
  /** Centre along the wall, mm from its start. */
  readonly centre: number;
  readonly side: WallSide;
  /** The nearest obstacles either side, along the `side` face. */
  readonly limits: FaceLimits;
  /** False when the opening fits nowhere near the pointer. */
  readonly valid: boolean;
}

export interface PlacementOptions {
  /** Gap rounding step, mm. */
  step: number;
  /** How close (mm) to the middle between limits snaps to it. */
  centreTolerance: number;
  /** Alt: no snapping. */
  free: boolean;
}

/** A snapped, fitted position for an opening of `width` wanted at `want` along the host. */
export function placeOpening(
  ctx: HostContext,
  want: number,
  width: number,
  side: WallSide,
  options: PlacementOptions,
): Placement {
  const around = faceLimits(ctx.wall, ctx.outline, ctx.walls, ctx.others, side, [want, want]);
  const snapped = options.free
    ? want
    : snapCentre(want, width, around, options.step, options.centreTolerance);
  const centre = nearestFit(snapped, width, ctx.segments);
  if (centre === null) return { centre: want, side, limits: around, valid: false };
  return {
    centre,
    side,
    limits: faceLimits(
      ctx.wall,
      ctx.outline,
      ctx.walls,
      ctx.others,
      side,
      openingExtent({ offset: centre, width }),
    ),
    valid: true,
  };
}

/** Which limit typed distances measure from: the one nearer the pointer. */
export const nearerLimit = (limits: FaceLimits, want: number): "start" | "end" =>
  want - limits.start <= limits.end - want ? "start" : "end";

/** The centre that leaves `gap` to the given limit, if the opening fits there exactly. */
export function centreForGap(
  ctx: HostContext,
  limits: FaceLimits,
  which: "start" | "end",
  gap: number,
  width: number,
): number | null {
  const centre = which === "start" ? limits.start + gap + width / 2 : limits.end - gap - width / 2;
  const fit = nearestFit(centre, width, ctx.segments);
  return fit !== null && Math.abs(fit - centre) < 1e-6 ? centre : null;
}

/**
 * Dimension lines from an opening's edges to the limits either side, along its face at height `z`.
 * `typed` replaces the active one's text while a distance is being typed.
 */
export function gapDims(
  ctx: HostContext,
  extent: Interval,
  limits: FaceLimits,
  z: number,
  units: UnitSystem,
  typing?: { which: "start" | "end"; text: string; invalid: boolean },
): DimOverlay[] {
  const v = faceOffset(ctx.frame, limits.side);
  const gaps = gapsOf(extent, limits);
  const dims: DimOverlay[] = [];
  for (const which of ["start", "end"] as const) {
    const [a, b] = which === "start" ? [limits.start, extent[0]] : [extent[1], limits.end];
    const active = typing?.which === which;
    if (b - a < 0.5 && !active) continue;
    dims.push({
      from: toWorld(ctx.frame, a, v),
      to: toWorld(ctx.frame, b, v),
      z,
      text: active ? typing.text : formatLength(gaps[which], units),
      active,
      invalid: active && typing.invalid,
    });
  }
  return dims;
}

/** Inspector gap names, as seen standing on the opening's side of the wall. */
export function gapSides(side: WallSide): { left: "start" | "end"; right: "start" | "end" } {
  // From the right face the wall's start is on your left; from the left face, on your right.
  return side === "right" ? { left: "start", right: "end" } : { left: "end", right: "start" };
}
