import type { Vec2 } from "@keystone/geometry";
import type { SnapGuide, SnapKind } from "./snapping";

/** A temporary dimension line, e.g. from a door's edge to the nearest corner. */
export interface DimOverlay {
  from: Vec2;
  to: Vec2;
  /** Height above the base the line is drawn at, mm. */
  z: number;
  text: string;
  /** The one a typed distance applies to. */
  active?: boolean;
  invalid?: boolean;
}

/** A wall, opening or room name found in a picture, under review (ADR 0015, 0016), in plan coordinates (mm). */
export interface FoundShape {
  /**
   * A wall's band, an opening's gap across its wall (both closed), a swing or glazing line (open), or the box
   * of a room's name read in the picture, with the name as `text`.
   */
  readonly kind: "wall" | "opening" | "line" | "name";
  readonly points: readonly Vec2[];
  /** For a name: what it reads. */
  readonly text?: string;
  /** Found with a confidence under `UNSURE`: worth a look. */
  readonly unsure: boolean;
  /** Left out: it won't be made. */
  readonly dropped: boolean;
  /** Under the pointer: a click leaves it out or puts it back. */
  readonly hot: boolean;
}

/**
 * Screen-space drawing aids, described in plan coordinates (mm). The React overlay projects
 * them to the viewport on every camera change, so they stay crisp and pinned to the model.
 */
export interface DrawOverlay {
  /** Where the next point will land, and why. */
  marker: { point: Vec2; kind: SnapKind; label: string | null; z?: number } | null;
  guides: readonly SnapGuide[];
  /** The segment being drawn or dragged, labelled with its length and angle. */
  segment: {
    from: Vec2;
    to: Vec2;
    /** Text typed so far for an exact length, if any. */
    typed: string | null;
    invalid: boolean;
  } | null;
  /** Distances to nearby obstacles while placing or sliding an opening. */
  dims?: readonly DimOverlay[];
  /**
   * Footprints of what a tool is about to place (the 3D view shows a ghost object instead), drawn
   * in the plan view only.
   */
  shapes?: readonly { readonly points: readonly Vec2[]; readonly invalid?: boolean }[];
  /** What Find walls found, under review: drawn in the plan view only. */
  found?: readonly FoundShape[];
  /** A dimension being placed, drawn like a real one. */
  dimension?: {
    readonly start: Vec2;
    readonly end: Vec2;
    readonly angle: number;
    readonly offset: number;
  } | null;
}

export const EMPTY_OVERLAY: DrawOverlay = { marker: null, guides: [], segment: null };
