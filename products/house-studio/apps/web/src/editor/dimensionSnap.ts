import {
  add,
  angleOf,
  closestPointOnSegment,
  dot,
  fromAngle,
  intersectLines,
  scale,
  sub,
  type Vec2,
} from "@keystone/geometry";
import { cornerAnchor, faceAnchor } from "../domain/dimensions";
import { faceOffset, openingExtent, toWorld, wallFrame } from "../domain/openings";
import { openingType } from "../domain/openingTypes";
import type { DimensionAnchor, OpeningEntity, WallCorner, WallEntity, WallSide } from "../domain/schema";
import type { WallOutline } from "../domain/walls";
import { snap } from "../units";
import { SNAP_PX, type ScreenPoint, type SnapGuide, type SnapKind } from "./snapping";

/** A point a dimension can measure from, and what it attaches to. */
export interface DimensionPoint {
  readonly point: Vec2;
  readonly anchor: DimensionAnchor | null;
  readonly label: string;
  /** Height (mm above the floor) it is also found at, e.g. the top of its wall. */
  readonly top: number;
}

/** A wall face a dimension can measure to, anywhere along it. */
export interface DimensionFace {
  readonly wall: WallEntity;
  readonly side: WallSide;
  readonly a: Vec2;
  readonly b: Vec2;
  readonly top: number;
}

export interface DimensionTargets {
  readonly points: readonly DimensionPoint[];
  readonly faces: readonly DimensionFace[];
}

const CORNERS: readonly WallCorner[] = ["rightStart", "rightEnd", "leftEnd", "leftStart"];

/** Everything on a level a dimension snaps to: wall corners and ends, door and window edges, and wall faces. */
export function dimensionTargets(
  walls: readonly WallEntity[],
  outlines: ReadonlyMap<string, WallOutline>,
  openings: readonly OpeningEntity[],
): DimensionTargets {
  const points: DimensionPoint[] = [];
  const faces: DimensionFace[] = [];
  const byId = new Map(walls.map((w) => [w.id, w]));
  for (const wall of walls) {
    const outline = outlines.get(wall.id);
    if (!outline) continue;
    for (const corner of CORNERS) {
      points.push({
        point: outline[corner],
        anchor: cornerAnchor(wall.id, corner),
        label: "Corner",
        top: wall.height,
      });
    }
    for (const end of ["start", "end"] as const) {
      points.push({
        point: wall[end],
        anchor: { kind: "end", wall: wall.id, end },
        label: "Wall end",
        top: wall.height,
      });
    }
    faces.push(
      { wall, side: "right", a: outline.rightStart, b: outline.rightEnd, top: wall.height },
      { wall, side: "left", a: outline.leftStart, b: outline.leftEnd, top: wall.height },
    );
  }
  for (const opening of openings) {
    const wall = byId.get(opening.host);
    if (!wall || !outlines.has(wall.id)) continue;
    const frame = wallFrame(wall);
    const [u0, u1] = openingExtent(opening);
    const label = openingType(opening.typeId).category === "door" ? "Door edge" : "Window edge";
    const top = Math.min(wall.height, opening.sill + opening.height);
    for (const side of ["left", "right"] as const) {
      for (const [edge, u] of [
        ["start", u0],
        ["end", u1],
      ] as const) {
        points.push({
          point: toWorld(frame, u, faceOffset(frame, side)),
          anchor: { kind: "jamb", opening: opening.id, edge, side },
          label,
          top,
        });
      }
    }
  }
  return { points, faces };
}

export interface DimensionSnapInput {
  /** The pointer in viewport pixels. */
  readonly cursor: ScreenPoint;
  /** Where the pointer ray meets the plane at height z (mm above the floor), in plan. */
  cursorAt(z: number): Vec2 | null;
  toScreen(p: Vec2, z: number): ScreenPoint;
  readonly targets: DimensionTargets;
  /** The first point, once placed: enables locked directions from it. */
  readonly from?: Vec2 | null;
  /** Grid and length step, mm. */
  readonly step: number;
  /** Shift: lock the direction from the first point to 15° steps. */
  readonly constrain?: boolean;
  /** Alt: no snapping. */
  readonly free?: boolean;
}

export interface DimensionSnap {
  readonly point: Vec2;
  /** What the point attaches to, or null for a free point. */
  readonly anchor: DimensionAnchor | null;
  readonly kind: SnapKind;
  readonly label: string | null;
  readonly guides: SnapGuide[];
  /** Height of the feature matched, for drawing the marker where the pointer is. */
  readonly z: number;
}

interface Candidate extends DimensionSnap {
  readonly priority: number;
  readonly px: number;
}

const AXIS_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315].map((d) => (d * Math.PI) / 180);
const CONSTRAIN_STEP = Math.PI / 12;
const dist = (a: ScreenPoint, b: ScreenPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Where a dimension point should land. In priority order: wall corners and ends, door and window
 * edges → the locked direction from the first point (0/45/90°…, or 15° steps with Shift) meeting
 * a wall face → a point on a wall face → the locked direction with its length on the step → the
 * grid. Points on walls and openings come with an anchor, so the dimension follows them.
 */
export function snapDimension(input: DimensionSnapInput): DimensionSnap | null {
  const ground = input.cursorAt(0);
  if (!ground) return null;
  const { cursor, toScreen, targets, step } = input;
  const from = input.from ?? null;
  const constrain = Boolean(input.constrain && from);
  if (input.free) {
    return {
      point: [Math.round(ground[0]), Math.round(ground[1])],
      anchor: null,
      kind: "free",
      label: null,
      guides: [],
      z: 0,
    };
  }
  const candidates: Candidate[] = [];

  if (!constrain) {
    for (const t of targets.points) {
      const base = dist(toScreen(t.point, 0), cursor);
      const top = dist(toScreen(t.point, t.top), cursor);
      const px = Math.min(base, top);
      if (px <= SNAP_PX.endpoint) {
        candidates.push({
          point: t.point,
          anchor: t.anchor,
          kind: "endpoint",
          label: t.label,
          guides: [],
          z: top < base ? t.top : 0,
          priority: 0,
          px,
        });
      }
    }
  }

  let ray: { dir: Vec2; along: number } | null = null;
  if (from) {
    const rel = sub(ground, from);
    if (constrain) {
      const dir = fromAngle(Math.round(angleOf(rel) / CONSTRAIN_STEP) * CONSTRAIN_STEP);
      ray = { dir, along: Math.max(0, dot(rel, dir)) };
    } else {
      let best: { dir: Vec2; along: number; px: number } | null = null;
      for (const angle of AXIS_ANGLES) {
        const dir = fromAngle(angle);
        const along = dot(rel, dir);
        if (along <= 0) continue;
        const px = dist(toScreen(add(from, scale(dir, along)), 0), cursor);
        if (px <= SNAP_PX.angle && (!best || px < best.px)) best = { dir, along, px };
      }
      ray = best;
    }
  }

  if (from && ray) {
    const { dir } = ray;
    for (const face of targets.faces) {
      const hit = intersectLines(from, dir, face.a, sub(face.b, face.a));
      if (!hit || hit.s <= 1e-6 || hit.t < 0 || hit.t > 1) continue;
      const px = dist(toScreen(hit.point, 0), cursor);
      if (px <= SNAP_PX.onWall) {
        candidates.push({
          point: hit.point,
          anchor: faceAnchor(face.wall, face.side, hit.point),
          kind: "onWall",
          label: "Wall face",
          guides: [{ from, to: hit.point, kind: "ray" }],
          z: 0,
          priority: 2,
          px,
        });
      }
    }
  }

  if (!constrain) {
    for (const face of targets.faces) {
      for (const z of [0, face.top]) {
        const c = input.cursorAt(z);
        if (!c) continue;
        const hit = closestPointOnSegment(c, face.a, face.b);
        if (hit.t < 0 || hit.t > 1) continue;
        const px = dist(toScreen(hit.point, z), cursor);
        if (px <= SNAP_PX.onWall) {
          candidates.push({
            point: hit.point,
            anchor: faceAnchor(face.wall, face.side, hit.point),
            kind: "onWall",
            label: hit.t > 0.49 && hit.t < 0.51 ? "Middle of face" : "Wall face",
            guides: [],
            z,
            priority: 4,
            px,
          });
        }
      }
    }
  }

  if (from && ray) {
    const point = add(from, scale(ray.dir, Math.max(step, snap(ray.along, step))));
    candidates.push({
      point,
      anchor: null,
      kind: "angle",
      label: null,
      guides: [{ from, to: point, kind: "ray" }],
      z: 0,
      priority: 5,
      px: dist(toScreen(point, 0), cursor),
    });
  }

  if (!constrain) {
    const point: Vec2 = [snap(ground[0], step), snap(ground[1], step)];
    candidates.push({ point, anchor: null, kind: "grid", label: null, guides: [], z: 0, priority: 8, px: 0 });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.priority - b.priority || a.px - b.px);
  const { point, anchor, kind, label, guides, z } = candidates[0]!;
  return { point, anchor, kind, label, guides, z };
}
