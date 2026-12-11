import type { Vec2 } from "@keystone/geometry";
import type { SurfaceMesh } from "./meshSink";
import type { ModelSlot, Vec3 } from "./schema";

/**
 * A piece of furniture's two finish slots: its main material (upholstery, a table top, cabinet fronts)
 * and its trim (legs, a frame, a worktop, a seat). See ADR 0008.
 */
export type FurnitureSlot = "main" | "trim" | ModelSlot;

/**
 * What a part is made of: one of the piece's finish slots, or a fixed material by id (a hob's glass, a
 * sink's steel, a plant's leaves), which no finish changes.
 */
export type PartMaterial = FurnitureSlot | { readonly material: string };

interface PartBase {
  readonly material: PartMaterial;
  /** Drawn in the plan symbol (default true): false for legs and other parts hidden under a top. */
  readonly plan?: boolean;
}

/** An upright box in the piece's own frame, mm, its upright edges optionally rounded. */
export interface BoxPart extends PartBase {
  readonly shape: "box";
  readonly min: Vec3;
  readonly max: Vec3;
  /** Radius of its upright edges, mm (0 or absent: square). */
  readonly radius?: number;
}

/** An upright elliptic frustum: legs, bowls, basins, shades, pots, round tops. */
export interface RoundPart extends PartBase {
  readonly shape: "round";
  readonly center: Vec2;
  /** Radii along x and y at its bottom, mm. */
  readonly bottom: Vec2;
  /** Radii at its top; defaults to `bottom`. 0 makes a cone. */
  readonly top?: Vec2;
  /** Bottom and top heights, mm. */
  readonly z: readonly [number, number];
}

/** Lines only in the plan symbol (a duvet's fold, a shower tray's falls): no 3D. */
export interface PlanLinePart {
  readonly shape: "line";
  readonly points: readonly Vec2[];
  readonly closed?: boolean;
}

/**
 * A part of a piece, in the piece's own frame: x across its front (−width/2 to width/2), y from its
 * front (−depth/2) to its back (depth/2), z up from its underside, mm.
 */
export type FurniturePart = BoxPart | RoundPart | PlanLinePart;

/** Segments in a full circle for round parts, and in each quarter of a rounded corner. */
const ROUND_SEGMENTS = 24;
const CORNER_SEGMENTS = 4;

/** A part's outline in plan with each point's outward normal (for smooth sides), counter-clockwise. */
interface Ring {
  readonly points: Vec2[];
  /** Outward unit normal per point; null for a box's square corners, whose sides are flat. */
  readonly normals: Vec2[] | null;
}

function boxRing(part: BoxPart): Ring {
  const [x0, y0] = part.min;
  const [x1, y1] = part.max;
  const r = Math.max(0, Math.min(part.radius ?? 0, (x1 - x0) / 2 - 0.01, (y1 - y0) / 2 - 0.01));
  if (r <= 0.5)
    return {
      points: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      normals: null,
    };
  const points: Vec2[] = [];
  const normals: Vec2[] = [];
  // Corner centres, counter-clockwise from the front right, each sweeping a quarter.
  const corners: [number, number, number][] = [
    [x1 - r, y0 + r, -Math.PI / 2],
    [x1 - r, y1 - r, 0],
    [x0 + r, y1 - r, Math.PI / 2],
    [x0 + r, y0 + r, Math.PI],
  ];
  for (const [cx, cy, from] of corners) {
    for (let k = 0; k <= CORNER_SEGMENTS; k++) {
      const a = from + (k / CORNER_SEGMENTS) * (Math.PI / 2);
      const n: Vec2 = [Math.cos(a), Math.sin(a)];
      points.push([cx + n[0] * r, cy + n[1] * r]);
      normals.push(n);
    }
  }
  return { points, normals };
}

function ellipse(center: Vec2, radii: Vec2): Vec2[] {
  const points: Vec2[] = [];
  for (let k = 0; k < ROUND_SEGMENTS; k++) {
    const a = (k / ROUND_SEGMENTS) * Math.PI * 2;
    points.push([center[0] + Math.cos(a) * radii[0], center[1] + Math.sin(a) * radii[1]]);
  }
  return points;
}

/** Triangles with their own normals, in runs by surface. */
class Runs {
  private readonly runs = new Map<string, { positions: number[]; normals: number[] }>();

  private run(surface: string) {
    let run = this.runs.get(surface);
    if (!run) this.runs.set(surface, (run = { positions: [], normals: [] }));
    return run;
  }

  triangle(surface: string, a: Vec3, b: Vec3, c: Vec3, na: Vec3, nb: Vec3, nc: Vec3): void {
    const run = this.run(surface);
    run.positions.push(...a, ...b, ...c);
    run.normals.push(...na, ...nb, ...nc);
  }

  build(): SurfaceMesh<string> {
    const total = [...this.runs.values()].reduce((n, r) => n + r.positions.length, 0);
    const positions = new Float32Array(total);
    const normals = new Float32Array(total);
    const groups: { surface: string; start: number; count: number }[] = [];
    let offset = 0;
    // Slots first, then fixed materials, so a piece's groups come in a stable order.
    const order = [...this.runs.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    for (const surface of order) {
      const run = this.runs.get(surface)!;
      positions.set(run.positions, offset);
      normals.set(run.normals, offset);
      groups.push({ surface, start: offset / 3, count: run.positions.length / 3 });
      offset += run.positions.length;
    }
    return { positions, normals, groups };
  }
}

const rank = (surface: string) => (surface === "main" ? 0 : surface === "trim" ? 1 : 2);

/** The surface a part's triangles go in: `main`, `trim`, or `material:<id>` for a fixed material. */
export function partSurface(material: PartMaterial): string {
  return typeof material === "string" ? material : `material:${material.material}`;
}

const UP: Vec3 = [0, 0, 1];
const DOWN: Vec3 = [0, 0, -1];

/** An upright prism between two rings (same point count) at z0 and z1, with caps. */
function prism(
  runs: Runs,
  surface: string,
  bottom: Ring,
  top: Ring,
  z0: number,
  z1: number,
  slope = 0,
): void {
  const n = bottom.points.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a: Vec3 = [bottom.points[i]![0], bottom.points[i]![1], z0];
    const b: Vec3 = [bottom.points[j]![0], bottom.points[j]![1], z0];
    const c: Vec3 = [top.points[j]![0], top.points[j]![1], z1];
    const d: Vec3 = [top.points[i]![0], top.points[i]![1], z1];
    let ni: Vec3;
    let nj: Vec3;
    if (bottom.normals) {
      ni = tilt(bottom.normals[i]!, slope);
      nj = tilt(bottom.normals[j]!, slope);
    } else {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      ni = nj = tilt([dy / len, -dx / len], slope);
    }
    runs.triangle(surface, a, b, c, ni, nj, nj);
    runs.triangle(surface, a, c, d, ni, nj, ni);
  }
  cap(runs, surface, top, z1, false);
  cap(runs, surface, bottom, z0, true);
}

/** A flat cap over a convex ring: a fan from its centre. Skipped if the ring has shrunk to a point. */
function cap(runs: Runs, surface: string, ring: Ring, z: number, down: boolean): void {
  const n = ring.points.length;
  let cx = 0;
  let cy = 0;
  for (const [x, y] of ring.points) {
    cx += x / n;
    cy += y / n;
  }
  const spread = Math.max(...ring.points.map(([x, y]) => Math.hypot(x - cx, y - cy)));
  if (spread < 0.01) return;
  const centre: Vec3 = [cx, cy, z];
  const normal = down ? DOWN : UP;
  for (let i = 0; i < n; i++) {
    const p: Vec3 = [ring.points[i]![0], ring.points[i]![1], z];
    const q: Vec3 = [ring.points[(i + 1) % n]![0], ring.points[(i + 1) % n]![1], z];
    if (down) runs.triangle(surface, centre, q, p, normal, normal, normal);
    else runs.triangle(surface, centre, p, q, normal, normal, normal);
  }
}

/** A horizontal normal tilted up by `slope` (rise per unit run outward-in), normalised. */
function tilt(n: Vec2, slope: number): Vec3 {
  const len = Math.hypot(n[0], n[1], slope) || 1;
  return [n[0] / len, n[1] / len, slope / len];
}

/**
 * Builds a piece's mesh from its parts: flat-shaded boxes and smooth-sided round parts, in runs by
 * surface (`main`, `trim`, then `material:<id>` for fixed materials). Plan-only lines add nothing.
 */
export function furnitureMesh(parts: readonly FurniturePart[]): SurfaceMesh<string> {
  const runs = new Runs();
  for (const part of parts) {
    if (part.shape === "line") continue;
    const surface = partSurface(part.material);
    if (part.shape === "box") {
      if (!(part.max[0] > part.min[0] && part.max[1] > part.min[1] && part.max[2] > part.min[2])) continue;
      const ring = boxRing(part);
      prism(runs, surface, ring, ring, part.min[2], part.max[2]);
      continue;
    }
    const [z0, z1] = part.z;
    if (!(z1 > z0)) continue;
    const top = part.top ?? part.bottom;
    const bottomRing = ellipse(part.center, part.bottom);
    const topRing = ellipse(part.center, top);
    const normals = bottomRing.map((_, k): Vec2 => {
      const a = (k / ROUND_SEGMENTS) * Math.PI * 2;
      // Outward normal of an ellipse: its gradient, using the larger end's radii.
      const rx = Math.max(part.bottom[0], top[0]) || 1;
      const ry = Math.max(part.bottom[1], top[1]) || 1;
      const nx = Math.cos(a) / rx;
      const ny = Math.sin(a) / ry;
      const len = Math.hypot(nx, ny) || 1;
      return [nx / len, ny / len];
    });
    // A frustum narrowing upwards leans its sides up.
    const meanBottom = (part.bottom[0] + part.bottom[1]) / 2;
    const meanTop = (top[0] + top[1]) / 2;
    const slope = (meanBottom - meanTop) / (z1 - z0);
    prism(runs, surface, { points: bottomRing, normals }, { points: topRing, normals }, z0, z1, slope);
  }
  return runs.build();
}

/** A drawn line in a piece's plan symbol, in its own frame, mm. */
export interface PlanStroke {
  readonly points: readonly Vec2[];
  readonly closed: boolean;
}

/** The plan symbol of a piece's parts, in its own frame: each part's outline seen from above, and plan lines. */
export function furniturePlanStrokes(parts: readonly FurniturePart[]): PlanStroke[] {
  const strokes: PlanStroke[] = [];
  for (const part of parts) {
    if (part.shape === "line") {
      strokes.push({ points: part.points, closed: part.closed ?? false });
      continue;
    }
    if (part.plan === false) continue;
    if (part.shape === "box") {
      if (!(part.max[0] > part.min[0] && part.max[1] > part.min[1])) continue;
      strokes.push({ points: boxRing(part).points, closed: true });
    } else {
      const top = part.top ?? part.bottom;
      const radii: Vec2 = [Math.max(part.bottom[0], top[0]), Math.max(part.bottom[1], top[1])];
      if (radii[0] > 0 && radii[1] > 0) strokes.push({ points: ellipse(part.center, radii), closed: true });
    }
  }
  return strokes;
}

/** The box a piece's parts fill, in its own frame: [min, max]. */
export function partsBounds(parts: readonly FurniturePart[]): [Vec3, Vec3] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number, z: number) => {
    min[0] = Math.min(min[0]!, x);
    min[1] = Math.min(min[1]!, y);
    min[2] = Math.min(min[2]!, z);
    max[0] = Math.max(max[0]!, x);
    max[1] = Math.max(max[1]!, y);
    max[2] = Math.max(max[2]!, z);
  };
  for (const part of parts) {
    if (part.shape === "line") continue;
    if (part.shape === "box") {
      grow(...part.min);
      grow(...part.max);
    } else {
      const top = part.top ?? part.bottom;
      const rx = Math.max(part.bottom[0], top[0]);
      const ry = Math.max(part.bottom[1], top[1]);
      grow(part.center[0] - rx, part.center[1] - ry, part.z[0]);
      grow(part.center[0] + rx, part.center[1] + ry, part.z[1]);
    }
  }
  return [min as unknown as Vec3, max as unknown as Vec3];
}
