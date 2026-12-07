import { removeDuplicatePoints, triangulate, type Vec2 } from "@keystone/geometry";
import { toLocal, wallFrame, type Interval, type OpeningCut } from "./openings";
import type { WallEntity } from "./schema";
import type { WallOutline } from "./walls";

/**
 * What a group of a wall mesh's triangles shows:
 * - `face`: one of the two long faces. `part` counts the face splits passed to {@link buildWallMesh}
 *   before it, so each part can show its own finish (0 when the face isn't split).
 * - `layer`: where a layer is seen across the wall: free ends, opening reveals, sills and heads, the base.
 * - `cut`: a layer's strip of the top, which reads like a section cut from above.
 * `band` indexes the bands passed to {@link buildWallMesh}, right face first.
 */
export type WallSurface =
  | { readonly kind: "face"; readonly side: "left" | "right"; readonly part: number }
  | { readonly kind: "layer"; readonly band: number }
  | { readonly kind: "cut"; readonly band: number };

/** Flat-shaded, non-indexed triangles, grouped by what they show. */
export interface WallMeshData {
  positions: Float32Array;
  normals: Float32Array;
  /** Vertex ranges, in order, covering every vertex once. */
  groups: { start: number; count: number; surface: WallSurface }[];
}

/** A layer's extent across the wall, `v` growing towards the left face. */
export interface MeshBand {
  readonly v0: number;
  readonly v1: number;
}

/** A point in the wall's local frame: along, across (towards the left face), up. */
type Local = readonly [u: number, v: number, z: number];

/** Collects triangles in local coordinates, each wound so it faces along its normal. */
class Triangles {
  readonly points: Local[] = [];
  readonly normals: Local[] = [];

  add(a: Local, b: Local, c: Local, n: Local): void {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const facing =
      n[0] * (ab[1]! * ac[2]! - ab[2]! * ac[1]!) +
      n[1] * (ab[2]! * ac[0]! - ab[0]! * ac[2]!) +
      n[2] * (ab[0]! * ac[1]! - ab[1]! * ac[0]!);
    if (facing >= 0) this.points.push(a, b, c);
    else this.points.push(a, c, b);
    this.normals.push(n, n, n);
  }

  quad(a: Local, b: Local, c: Local, d: Local, n: Local): void {
    this.add(a, b, c, n);
    this.add(a, c, d, n);
  }
}

const sortedUnique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

/** Sorted, with values closer than `eps` to the one before dropped. */
const sortedApart = (values: number[], eps = 1e-6) =>
  sortedUnique(values).filter((v, i, list) => i === 0 || v - list[i - 1]! > eps);

/**
 * The points where the segment from `a` to `b` (local `[u, v]`) crosses each of `levels` (values of
 * `v`), in order from `a`. Each point has exactly that `v`, and its `u` is interpolated from the end
 * with the lower `v`, so the same crossing comes out identical whichever way the segment is walked.
 */
function crossings(a: Vec2, b: Vec2, levels: readonly number[]): Vec2[] {
  const [lo, hi] = a[1] <= b[1] ? [a, b] : [b, a];
  const span = hi[1] - lo[1];
  if (span <= 1e-9) return [];
  const points = levels
    .filter((v) => v > lo[1] + 1e-9 && v < hi[1] - 1e-9)
    .map((v): Vec2 => [lo[0] + ((hi[0] - lo[0]) * (v - lo[1])) / span, v]);
  return a[1] <= b[1] ? points : points.reverse();
}

/** A closed ring with a vertex added wherever an edge crosses one of `levels`. */
function refine(ring: readonly Vec2[], levels: readonly number[]): Vec2[] {
  const out: Vec2[] = [];
  ring.forEach((a, i) => {
    out.push(a, ...crossings(a, ring[(i + 1) % ring.length]!, levels));
  });
  return out;
}

/**
 * Builds a wall's solid: its plan outline extruded to its height, with a rectangular hole through
 * the full thickness for each opening. With `layers` (right face first, covering the thickness),
 * every surface that runs across the wall is split where layers meet, so each layer can show its
 * own material on the top, the ends and the reveals.
 *
 * Works in the wall's own frame. Each long face is split into columns at the openings' edges; each
 * solid cell of a column is triangulated as a ladder between its two sides, picking up the corners
 * of the neighbouring cells so no vertex sits in the middle of another triangle's edge. The caps
 * are the outline, split where an opening reaches the floor or the top. The result is closed: every
 * edge is shared by exactly two triangles.
 *
 * `cuts` must come from {@link resolveOpenings}: sorted, inside the clear span and apart. `splits` are
 * extra places along each long face (distance from the wall's start, mm) where it is cut into parts, so
 * parts of a face can show different finishes; they become column edges like the openings' sides. A
 * split inside an opening is left out, and the opening's column goes with the part before the split.
 */
export function buildWallMesh(
  wall: WallEntity,
  outline: WallOutline,
  cuts: readonly OpeningCut[],
  layers?: readonly MeshBand[],
  splits?: { readonly left?: readonly number[]; readonly right?: readonly number[] },
): WallMeshData {
  const frame = wallFrame(wall);
  const height = wall.height;
  const vLeft = frame.left;
  const vRight = -frame.right;
  const bands: readonly MeshBand[] = layers?.length ? layers : [{ v0: vRight, v1: vLeft }];
  // Where one layer meets the next, across the wall.
  const levels = bands.slice(0, -1).map((b) => b.v1);
  const bandAt = (v: number) => {
    const i = bands.findIndex((b) => v <= b.v1 + 1e-9);
    return i < 0 ? bands.length - 1 : i;
  };
  const along = (p: Vec2) => toLocal(frame, p)[0];
  // Corners lie on the face lines by construction; pin them there exactly.
  const rs: Vec2 = [along(outline.rightStart), vRight];
  const re: Vec2 = [along(outline.rightEnd), vRight];
  const le: Vec2 = [along(outline.leftEnd), vLeft];
  const ls: Vec2 = [along(outline.leftStart), vLeft];
  const sj = outline.startJoint ? toLocal(frame, outline.startJoint) : null;
  const ej = outline.endJoint ? toLocal(frame, outline.endJoint) : null;

  const buckets = new Map<string, { surface: WallSurface; tris: Triangles }>();
  const bucket = (surface: WallSurface): Triangles => {
    const key =
      surface.kind === "face" ? `face:${surface.side}:${surface.part}` : `${surface.kind}:${surface.band}`;
    let entry = buckets.get(key);
    if (!entry) {
      entry = { surface, tris: new Triangles() };
      buckets.set(key, entry);
    }
    return entry.tris;
  };
  const cutEdges = cuts.flatMap((c) => [c.u0, c.u1]);
  // Face splits strictly inside each face and outside the openings: one off the face changes nothing,
  // and one across an opening falls between its sides, which already break the face. Parts are still
  // counted against every split given, so they keep matching the caller's list.
  const inCut = (u: number) => cuts.some((c) => u > c.u0 + 1e-6 && u < c.u1 - 1e-6);
  const faceSplits = (list: readonly number[] | undefined, from: number, to: number) =>
    sortedApart((list ?? []).filter((u) => u > from + 1e-6 && u < to - 1e-6 && !inCut(u)));
  const rightSplits = faceSplits(splits?.right, rs[0], re[0]);
  const leftSplits = faceSplits(splits?.left, ls[0], le[0]);
  const partOf = (list: readonly number[] | undefined, u: number) => (list ?? []).filter((s) => s < u).length;

  // Long faces, column by column: columns break at the openings' sides and at the face splits.
  const longFace = (
    v: number,
    from: number,
    to: number,
    normal: Local,
    side: "left" | "right",
    cutsAt: readonly number[],
    given: readonly number[] | undefined,
  ) => {
    const breaks = sortedApart([from, ...cutEdges, ...cutsAt, to]);
    const holeAt = (u: number) => cuts.find((c) => u > c.u0 && u < c.u1);
    const solid = (i: number): Interval[] => {
      if (i < 0 || i >= breaks.length - 1) return [];
      const cut = holeAt((breaks[i]! + breaks[i + 1]!) / 2);
      if (!cut) return [[0, height]];
      const cells: Interval[] = [];
      if (cut.z0 > 0) cells.push([0, cut.z0]);
      if (cut.z1 < height) cells.push([cut.z1, height]);
      return cells;
    };
    for (let i = 0; i < breaks.length - 1; i++) {
      const ua = breaks[i]!;
      const ub = breaks[i + 1]!;
      const middle = (ua + ub) / 2;
      const faces = bucket({ kind: "face", side, part: partOf(given, middle) });
      for (const [lo, hi] of solid(i)) {
        const inside = (cells: Interval[]) => cells.flat().filter((z) => z > lo && z < hi);
        const left = sortedUnique([lo, hi, ...inside(solid(i - 1))]);
        const right = sortedUnique([lo, hi, ...inside(solid(i + 1))]);
        ladder(left, right, (a, b, c) =>
          faces.add([a[0] ? ub : ua, v, a[1]], [b[0] ? ub : ua, v, b[1]], [c[0] ? ub : ua, v, c[1]], normal),
        );
      }
    }
  };
  longFace(vRight, rs[0], re[0], [0, -1, 0], "right", rightSplits, splits?.right);
  longFace(vLeft, ls[0], le[0], [0, 1, 0], "left", leftSplits, splits?.left);

  // Caps: the outline, split where openings reach them, with every column edge as a vertex, then
  // into one strip per layer.
  const rightU = sortedApart([rs[0], ...cutEdges, ...rightSplits, re[0]]);
  const leftU = sortedApart([ls[0], ...cutEdges, ...leftSplits, le[0]]);
  const cap = (z: number, gaps: Interval[], normal: Local, kind: "layer" | "cut") => {
    const bounds: number[] = [-Infinity, ...gaps.flat(), Infinity];
    for (let i = 0; i < bounds.length; i += 2) {
      const lo = bounds[i]!;
      const hi = bounds[i + 1]!;
      const within = (u: number) => u >= lo && u <= hi;
      const ring: Vec2[] = rightU.filter(within).map((u): Vec2 => [u, vRight]);
      if (hi === Infinity && ej) ring.push(ej);
      ring.push(
        ...leftU
          .filter(within)
          .reverse()
          .map((u): Vec2 => [u, vLeft]),
      );
      if (lo === -Infinity && sj) ring.push(sj);
      const section = removeDuplicatePoints(ring, 1e-6);
      if (section.length < 3) continue;
      const fine = refine(section, levels);
      bands.forEach((band, b) => {
        // The section is monotone across the wall, so its vertices within a band, in order, outline it.
        const strip = removeDuplicatePoints(
          fine.filter((p) => p[1] >= band.v0 - 1e-9 && p[1] <= band.v1 + 1e-9),
          1e-6,
        );
        if (strip.length < 3) return;
        const target = bucket({ kind, band: b });
        const tris = triangulate(strip);
        for (let k = 0; k < tris.length; k += 3) {
          const [a, p, c] = [strip[tris[k]!]!, strip[tris[k + 1]!]!, strip[tris[k + 2]!]!];
          target.add([a[0], a[1], z], [p[0], p[1], z], [c[0], c[1], z], normal);
        }
      });
    }
  };
  const gapsWhere = (test: (c: OpeningCut) => boolean) =>
    cuts.filter(test).map((c): Interval => [c.u0, c.u1]);
  cap(
    0,
    gapsWhere((c) => c.z0 <= 0),
    [0, 0, -1],
    "layer",
  );
  cap(
    height,
    gapsWhere((c) => c.z1 >= height),
    [0, 0, 1],
    "cut",
  );

  // Ends: the outline edges between the faces, full height, split where layers meet.
  for (const chain of [
    [re, ...(ej ? [ej] : []), le],
    [ls, ...(sj ? [sj] : []), rs],
  ]) {
    const corners = removeDuplicatePoints(chain, 1e-6);
    const points = corners.flatMap((p, k) =>
      k + 1 < corners.length ? [p, ...crossings(p, corners[k + 1]!, levels)] : [p],
    );
    for (let k = 0; k + 1 < points.length; k++) {
      const [p, q] = [points[k]!, points[k + 1]!];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-6) continue;
      // Outward from a counter-clockwise ring: to the right of each edge.
      const n: Local = [(q[1] - p[1]) / len, -(q[0] - p[0]) / len, 0];
      bucket({ kind: "layer", band: bandAt((p[1] + q[1]) / 2) }).quad(
        [p[0], p[1], 0],
        [q[0], q[1], 0],
        [q[0], q[1], height],
        [p[0], p[1], height],
        n,
      );
    }
  }

  // Reveals: the jambs, sill and head lining each hole, one strip per layer.
  bands.forEach((band, b) => {
    const target = bucket({ kind: "layer", band: b });
    const [va, vb] = [band.v0, band.v1];
    for (const { u0, u1, z0, z1 } of cuts) {
      target.quad([u0, va, z0], [u0, vb, z0], [u0, vb, z1], [u0, va, z1], [1, 0, 0]);
      target.quad([u1, va, z0], [u1, vb, z0], [u1, vb, z1], [u1, va, z1], [-1, 0, 0]);
      if (z0 > 0) target.quad([u0, va, z0], [u1, va, z0], [u1, vb, z0], [u0, vb, z0], [0, 0, 1]);
      if (z1 < height) target.quad([u0, va, z1], [u1, va, z1], [u1, vb, z1], [u0, vb, z1], [0, 0, -1]);
    }
  });

  // Local → plan.
  const sets = [...buckets.values()].filter((entry) => entry.tris.points.length);
  const count = sets.reduce((sum, entry) => sum + entry.tris.points.length, 0);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const groups: WallMeshData["groups"] = [];
  const [ox, oy] = frame.origin;
  const [ux, uy] = frame.u;
  const [vx, vy] = frame.v;
  let i = 0;
  for (const { surface, tris } of sets) {
    groups.push({ start: i, count: tris.points.length, surface });
    tris.points.forEach((p, k) => {
      const n = tris.normals[k]!;
      positions[i * 3] = ox + ux * p[0] + vx * p[1];
      positions[i * 3 + 1] = oy + uy * p[0] + vy * p[1];
      positions[i * 3 + 2] = p[2];
      normals[i * 3] = ux * n[0] + vx * n[1];
      normals[i * 3 + 1] = uy * n[0] + vy * n[1];
      normals[i * 3 + 2] = n[2];
      i++;
    });
  }
  return { positions, normals, groups };
}

/**
 * Triangulates the strip between two vertical polylines that share their bottom and top heights.
 * Emits triangles as [side, z] pairs, side 0 = left, 1 = right. Every triangle has corners on both
 * sides, so none is degenerate.
 */
function ladder(
  left: readonly number[],
  right: readonly number[],
  emit: (a: [number, number], b: [number, number], c: [number, number]) => void,
): void {
  let i = 0;
  let j = 0;
  while (i < left.length - 1 || j < right.length - 1) {
    const stepLeft = j >= right.length - 1 || (i < left.length - 1 && left[i + 1]! <= right[j + 1]!);
    if (stepLeft) {
      emit([0, left[i]!], [1, right[j]!], [0, left[i + 1]!]);
      i++;
    } else {
      emit([0, left[i]!], [1, right[j]!], [1, right[j + 1]!]);
      j++;
    }
  }
}
