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
  /** A dimension being placed, drawn like a real one. */
  dimension?: {
    readonly start: Vec2;
    readonly end: Vec2;
    readonly angle: number;
    readonly offset: number;
  } | null;
}

export const EMPTY_OVERLAY: DrawOverlay = { marker: null, guides: [], segment: null };
