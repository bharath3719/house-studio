import {
  containsPoint,
  cross,
  dot,
  extrudePolygon,
  isSelfIntersecting,
  poleOfInaccessibility,
  signedArea,
  straightSkeleton,
  sub,
  triangulate,
  type Vec2,
} from "@keystone/geometry";
import { TriangleSink } from "./meshSink";
import { faceOffset, toLocal, wallFrame } from "./openings";
import type { RoofEdge, RoofEntity, Vec3, WallEntity, WallSide } from "./schema";

/** The arrangements the roof tool and inspector offer. Any mix of edges is a gable roof to them. */
export type RoofShapeName = "hip" | "gable" | "shed" | "flat";

/** What a roof's geometry is made from. */
export type RoofParams = Pick<
  RoofEntity,
  "outline" | "edges" | "pitch" | "overhang" | "thickness" | "baseHeight"
>;

/**
 * Weight standing in for 0 when a gable end meets an inside corner and the exact skeleton can't be
 * followed (see `straightSkeleton`): the gable leans 0.05 mm over 5 m.
 */
const NEARLY_UPRIGHT = 1e-5;
/** Gable infill lower than this (mm) isn't worth a panel. */
const MIN_INFILL_HEIGHT = 1;

export function roofShapeOf(edges: readonly RoofEdge[]): RoofShapeName {
  const slopes = edges.filter((e) => e === "slope").length;
  if (slopes === edges.length) return "hip";
  if (slopes === 0) return "flat";
  if (slopes === 1) return "shed";
  return "gable";
}

const at = <T>(list: readonly T[], i: number): T => list[((i % list.length) + list.length) % list.length]!;

function edgeLength(outline: readonly Vec2[], i: number): number {
  const a = at(outline, i);
  const b = at(outline, i + 1);
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** True if the outline turns left at point i (it is counter-clockwise, so that is an outside corner). */
export function isOutsideCorner(outline: readonly Vec2[], i: number): boolean {
  const a = at(outline, i - 1);
  const p = at(outline, i);
  const b = at(outline, i + 1);
  return cross(sub(p, a), sub(b, p)) > 1e-9;
}

/** True if a gable can go on edge i: both its corners are outside corners, as at the end of a wing. */
export function canBeGable(outline: readonly Vec2[], i: number): boolean {
  return isOutsideCorner(outline, i) && isOutsideCorner(outline, i + 1);
}

/** Edges from longest to shortest (earlier first on a tie). */
function byLength(outline: readonly Vec2[]): number[] {
  return [...outline.keys()].sort((a, b) => edgeLength(outline, b) - edgeLength(outline, a) || a - b);
}

/**
 * How each edge finishes for a shape on an outline. `turn` picks among a shape's arrangements: for a
 * gable roof, gables on the short ends of each wing (0) or on the other wing-end edges (1), unless
 * two of those are side by side (an L's two long outside edges), which only makes a lopsided roof;
 * for a shed, which edge is low, counting from the longest.
 */
export function roofEdgesFor(outline: readonly Vec2[], shape: RoofShapeName, turn = 0): RoofEdge[] {
  const n = outline.length;
  if (shape === "hip") return outline.map(() => "slope");
  if (shape === "flat") return outline.map(() => "gable");
  if (shape === "shed") {
    const low = at(byLength(outline), turn);
    return outline.map((_, i) => (i === low ? "slope" : "gable"));
  }
  const ends = [...outline.keys()].filter((i) => canBeGable(outline, i));
  const short = ends.filter(
    (i) =>
      edgeLength(outline, i) <= edgeLength(outline, i - 1) + 1e-6 &&
      edgeLength(outline, i) <= edgeLength(outline, i + 1) + 1e-6,
  );
  // Never two gables side by side (a square's four equal edges): every other one.
  const primary: number[] = [];
  for (const i of short) if (!primary.includes((i + n - 1) % n)) primary.push(i);
  if (primary.length > 1 && primary.includes(0) && primary.includes(n - 1)) primary.pop();
  const others = ends.filter((i) => !primary.includes(i));
  const sideBySide = others.some((i) => others.includes((i + 1) % n));
  const gables = turn % 2 === 0 || sideBySide ? primary : others;
  const edges: RoofEdge[] = outline.map((_, i) => (gables.includes(i) ? "gable" : "slope"));
  return edges.includes("slope") && edges.includes("gable") ? edges : roofEdgesFor(outline, "hip");
}

/**
 * The next arrangement of the same shape ("turn the ridge"): a gable roof's gables move to the other
 * wing ends, a shed's low edge moves to the next edge. Null for shapes with nothing to turn.
 */
export function turnedEdges(outline: readonly Vec2[], edges: readonly RoofEdge[]): RoofEdge[] | null {
  const shape = roofShapeOf(edges);
  if (shape === "gable") {
    const first = roofEdgesFor(outline, "gable", 0);
    const same = first.every((e, i) => e === edges[i]);
    const next = same ? roofEdgesFor(outline, "gable", 1) : first;
    return next.every((e, i) => e === edges[i]) ? null : next;
  }
  if (shape === "shed") {
    const order = byLength(outline);
    return roofEdgesFor(outline, "shed", order.indexOf(edges.indexOf("slope")) + 1);
  }
  return null;
}

/**
 * The outline pushed out by `distance` (each edge moved out square to itself, corners mitred), or
 * null if that turns any edge inside out or makes the outline cross itself.
 */
export function offsetOutline(outline: readonly Vec2[], distance: number): Vec2[] | null {
  const n = outline.length;
  if (n < 3) return null;
  const lines = outline.map((a, i) => {
    const b = at(outline, i + 1);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u: Vec2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    // Outwards is to the right of a counter-clockwise outline.
    const out: Vec2 = [u[1], -u[0]];
    return { u, out, c: dot(out, a) + distance };
  });
  const result: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p = at(lines, i - 1);
    const q = lines[i]!;
    const det = cross(p.out, q.out);
    if (Math.abs(det) < 1e-12) {
      const a = outline[i]!;
      result.push([a[0] + q.out[0] * distance, a[1] + q.out[1] * distance]);
    } else {
      result.push([(p.c * q.out[1] - q.c * p.out[1]) / det, (p.out[0] * q.c - q.out[0] * p.c) / det]);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = result[i]!;
    const b = at(result, i + 1);
    if (dot(sub(b, a), lines[i]!.u) <= 1e-6) return null;
  }
  if (signedArea(result) <= 0 || isSelfIntersecting(result)) return null;
  return result;
}

/** One face of a roof, between its underside and top. */
export interface RoofFace {
  /** The edge of the eave line it rises from: a sloping face, or an upright gable end. */
  readonly edge: number;
  readonly slope: boolean;
  /** Indices into the roof's underside nodes, counter-clockwise seen from above. */
  readonly nodes: readonly number[];
}

/** A roof's shape, worked out from its outline and settings. Heights are above its level's floor. */
export interface RoofGeometry {
  /** The eave line: the outline pushed out by the overhang. */
  readonly eaves: readonly Vec2[];
  /** True for a roof with no sloping edges: one level slab over the eave line. */
  readonly flat: boolean;
  /** Points on the underside: the eave corners, then where faces meet (ridges, hips, valleys). */
  readonly nodes: readonly Vec3[];
  /** Sloping faces and upright gable ends; none for a flat roof. */
  readonly faces: readonly RoofFace[];
  /** Ridges, hips and valleys in plan, for drawing. */
  readonly lines: readonly (readonly [Vec2, Vec2])[];
  /** Height of the underside at the eaves. */
  readonly eaveHeight: number;
  /** Vertical depth of the roof: its thickness measured plumb. */
  readonly rise: number;
  /** Highest point of the top surface. */
  readonly top: number;
  /** Area of the top surface, along the slope, mm². */
  readonly area: number;
}

/**
 * A roof's faces from its outline and settings: the outline is pushed out by the overhang to the
 * eave line, and every sloping edge rises at the pitch from there (gable ends stand upright), as a
 * weighted straight skeleton (ADR 0005). The underside meets the outline at `baseHeight`, so it sits
 * on the walls' outer faces. Null if the overhang turns the outline inside out, or the edges leave part
 * of the outline that no sloping edge reaches (a shed sloping from a short edge of an L, say).
 */
export function roofGeometry(roof: RoofParams): RoofGeometry | null {
  const eaves = offsetOutline(roof.outline, roof.overhang);
  if (!eaves) return null;
  if (!roof.edges.includes("slope")) {
    return {
      eaves,
      flat: true,
      nodes: eaves.map(([x, y]) => [x, y, roof.baseHeight]),
      faces: [],
      lines: [],
      eaveHeight: roof.baseHeight,
      rise: roof.thickness,
      top: roof.baseHeight + roof.thickness,
      area: signedArea(eaves),
    };
  }
  const tan = Math.tan(roof.pitch);
  const run = 1 / tan;
  const weights = roof.edges.map((e) => (e === "slope" ? run : 0));
  const skeleton =
    straightSkeleton(eaves, weights) ??
    (weights.includes(0)
      ? straightSkeleton(
          eaves,
          weights.map((w) => w || NEARLY_UPRIGHT),
        )
      : null);
  if (!skeleton) return null;
  // Gable ends stand upright, so they cover nothing in plan. One that does (only possible with the
  // nearly upright stand-in) marks part of the outline that no sloping edge reaches: it can't be built.
  let upright = 0;
  for (const f of skeleton.faces)
    if (roof.edges[f.edge] !== "slope")
      upright += Math.abs(signedArea(f.nodes.map((k) => skeleton.nodes[k]!.point)));
  if (upright > signedArea(eaves) * 1e-4) return null;
  const eaveHeight = roof.baseHeight - roof.overhang * tan;
  const nodes: Vec3[] = skeleton.nodes.map(({ point, time }) => [point[0], point[1], eaveHeight + time]);
  const faces: RoofFace[] = skeleton.faces.map((f) => ({
    edge: f.edge,
    slope: roof.edges[f.edge] === "slope",
    nodes: f.nodes,
  }));
  // Lines between sloping faces; the ones bordering a gable run along its eave line, drawn already.
  const lines: [Vec2, Vec2][] = [];
  for (const arc of skeleton.arcs) {
    if (roof.edges[arc.faces[0]] !== "slope" || roof.edges[arc.faces[1]] !== "slope") continue;
    const a = skeleton.nodes[arc.from]!.point;
    const b = skeleton.nodes[arc.to]!.point;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1) lines.push([a, b]);
  }
  const rise = roof.thickness / Math.cos(roof.pitch);
  let planArea = 0;
  for (const face of faces)
    if (face.slope) planArea += signedArea(face.nodes.map((k) => skeleton.nodes[k]!.point));
  return {
    eaves,
    flat: false,
    nodes,
    faces,
    lines,
    eaveHeight,
    rise,
    top: Math.max(...nodes.map((p) => p[2])) + rise,
    area: planArea / Math.cos(roof.pitch),
  };
}

/**
 * Edges for a shape that make a roof that can be built, trying each of the shape's arrangements in
 * turn (a shed on a short edge of an L leaves part unreached, so it tries the next edge). Null if none
 * can, e.g. an overhang too big for the outline.
 */
export function arrangeRoof(roof: Omit<RoofParams, "edges">, shape: RoofShapeName): RoofEdge[] | null {
  const tried = new Set<string>();
  for (let turn = 0; turn < roof.outline.length; turn++) {
    const edges = roofEdgesFor(roof.outline, shape, turn);
    const key = edges.join();
    if (tried.has(key)) continue;
    tried.add(key);
    if (roofGeometry({ ...roof, edges })) return edges;
  }
  return null;
}

/**
 * The roof's next arrangement of the same shape that can be built ("turn the ridge"), skipping any
 * that can't. Null if there is no other.
 */
export function turnRoof(roof: RoofParams): RoofEdge[] | null {
  const start = roof.edges.join();
  let edges: readonly RoofEdge[] = roof.edges;
  for (let step = 0; step < roof.outline.length; step++) {
    const next = turnedEdges(roof.outline, edges);
    if (!next || next.join() === start) return null;
    if (roofGeometry({ ...roof, edges: next })) return next;
    edges = next;
  }
  return null;
}

/** Which surface of a roof a run of triangles is: the covering, the soffit underneath, or the cut edges. */
export type RoofSurface = "top" | "under" | "edge";

export interface RoofMesh {
  /** Flat-shaded, non-indexed triangles. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly groups: readonly {
    readonly surface: RoofSurface;
    readonly start: number;
    readonly count: number;
  }[];
}

/**
 * The roof as one closed solid: the sloping faces as its underside and, `rise` above, its top, joined
 * around the edge by plumb-cut fascias at the eaves and verges along the gables. A flat roof is the
 * eave line extruded.
 */
export function roofMesh(geometry: RoofGeometry): RoofMesh {
  if (geometry.flat) {
    const prism = extrudePolygon(geometry.eaves, geometry.eaveHeight, geometry.eaveHeight + geometry.rise);
    const g = prism.groups;
    return {
      positions: prism.positions,
      normals: prism.normals,
      groups: [
        { surface: "under", start: g.bottom[0], count: g.bottom[1] },
        { surface: "top", start: g.top[0], count: g.top[1] },
        { surface: "edge", start: g.sides[0], count: g.sides[1] },
      ],
    };
  }
  const { nodes, rise } = geometry;
  const up = (k: number): Vec3 => [nodes[k]![0], nodes[k]![1], nodes[k]![2] + rise];
  const sink = new TriangleSink<RoofSurface>();
  const directed = new Set<string>();
  const slopes = geometry.faces.filter((f) => f.slope);
  for (const face of slopes) {
    const ring = face.nodes;
    ring.forEach((k, i) => directed.add(`${k}>${at(ring, i + 1)}`));
    const triangles = triangulate(ring.map((k) => [nodes[k]![0], nodes[k]![1]] as Vec2));
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [ring[triangles[t]!]!, ring[triangles[t + 1]!]!, ring[triangles[t + 2]!]!];
      sink.add("top", up(a), up(b), up(c));
      sink.add("under", nodes[a]!, nodes[c]!, nodes[b]!);
    }
  }
  // Wherever a sloping face's edge has no sloping face on its other side, the roof ends: a plumb strip.
  for (const face of slopes) {
    const ring = face.nodes;
    ring.forEach((a, i) => {
      const b = at(ring, i + 1);
      if (directed.has(`${b}>${a}`)) return;
      const pa = nodes[a]!;
      const pb = nodes[b]!;
      const outward: Vec3 = [pb[1] - pa[1], pa[0] - pb[0], 0];
      sink.add("edge", pa, pb, up(b), outward);
      sink.add("edge", pa, up(b), up(a), outward);
    });
  }
  return sink.build(["top", "under", "edge"]);
}

/** The underside's height at a plan point on one face's plane, from the eave line. */
function faceHeight(geometry: RoofGeometry, face: RoofFace, p: Vec2, tan: number): number {
  const a = geometry.eaves[face.edge]!;
  const b = at(geometry.eaves, face.edge + 1);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const inward = (-(b[1] - a[1]) * (p[0] - a[0]) + (b[0] - a[0]) * (p[1] - a[1])) / len;
  return geometry.eaveHeight + inward * tan;
}

/**
 * The upright panel that fills a gable end down to the wall plate, in the plane of the outline edge
 * (the walls' outer face): its profile as (distance along the edge from its start, height above the
 * floor), counter-clockwise seen from outside. Null where nothing needs filling.
 */
export function gableProfile(roof: RoofParams, geometry: RoofGeometry, edge: number): Vec2[] | null {
  if (geometry.flat || roof.edges[edge] !== "gable") return null;
  const a = roof.outline[edge]!;
  const b = at(roof.outline, edge + 1);
  const d = sub(b, a);
  const len = Math.hypot(d[0], d[1]);
  if (len < 1) return null;
  const inward: Vec2 = [-d[1] / len, d[0] / len];
  const tan = Math.tan(roof.pitch);
  const slopes = geometry.faces.filter((f) => f.slope);
  // Where the edge crosses the lines between faces, the profile bends.
  const breaks = [0, 1];
  for (const face of slopes) {
    face.nodes.forEach((k, i) => {
      const p = geometry.nodes[k]!;
      const q = geometry.nodes[at(face.nodes, i + 1)]!;
      const e: Vec2 = [q[0] - p[0], q[1] - p[1]];
      const den = cross(d, e);
      if (Math.abs(den) < 1e-9) return;
      const r: Vec2 = [p[0] - a[0], p[1] - a[1]];
      const s = cross(r, e) / den;
      const t = cross(r, d) / den;
      if (s > 1e-9 && s < 1 - 1e-9 && t >= -1e-9 && t <= 1 + 1e-9) breaks.push(s);
    });
  }
  breaks.sort((x, y) => x - y);
  const heights = new Map<number, number>();
  for (let i = 0; i + 1 < breaks.length; i++) {
    const s0 = breaks[i]!;
    const s1 = breaks[i + 1]!;
    if (s1 - s0 < 1e-9) continue;
    // The face over the middle of this stretch, looked for just inside the outline.
    const mid = (s0 + s1) / 2;
    const probe: Vec2 = [a[0] + d[0] * mid + inward[0] * 0.5, a[1] + d[1] * mid + inward[1] * 0.5];
    const face = slopes.find((f) =>
      containsPoint(
        f.nodes.map((k) => [geometry.nodes[k]![0], geometry.nodes[k]![1]] as Vec2),
        probe,
      ),
    );
    if (!face) continue;
    for (const s of [s0, s1]) {
      const z = faceHeight(geometry, face, [a[0] + d[0] * s, a[1] + d[1] * s], tan);
      heights.set(s, Math.max(heights.get(s) ?? -Infinity, z));
    }
  }
  const top = [...heights.entries()]
    .sort((x, y) => y[0] - x[0])
    .map(([s, z]) => [s * len, Math.max(z, roof.baseHeight)] as Vec2);
  if (!top.some(([, z]) => z > roof.baseHeight + MIN_INFILL_HEIGHT)) return null;
  const profile: Vec2[] = [
    [0, roof.baseHeight],
    [len, roof.baseHeight],
  ];
  for (const p of top) {
    const last = profile[profile.length - 1]!;
    if (Math.abs(p[0] - last[0]) < 1e-6 && Math.abs(p[1] - last[1]) < 1e-6) continue;
    profile.push(p);
  }
  if (
    Math.abs(profile[profile.length - 1]![0]) < 1e-6 &&
    Math.abs(profile[profile.length - 1]![1] - roof.baseHeight) < 1e-6
  )
    profile.pop();
  return profile.length >= 3 && signedArea(profile) > 0 ? profile : null;
}

/** Which surface of a gable infill: the outer face, the inner face, or its cut edges. */
export type InfillSurface = "outside" | "inside" | "edge";

/**
 * A gable infill as a closed solid: its profile in the plane of outline edge `edge`, made `depth` deep
 * inwards from there.
 */
export function gableInfillMesh(
  roof: RoofParams,
  edge: number,
  profile: readonly Vec2[],
  depth: number,
): {
  positions: Float32Array;
  normals: Float32Array;
  groups: { surface: InfillSurface; start: number; count: number }[];
} {
  const a = roof.outline[edge]!;
  const b = at(roof.outline, edge + 1);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const u: Vec2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const inward: Vec2 = [-u[1], u[0]];
  const world = ([s, z]: Vec2, v: number): Vec3 => [
    a[0] + u[0] * s + inward[0] * v,
    a[1] + u[1] * s + inward[1] * v,
    z,
  ];
  const sink = new TriangleSink<InfillSurface>();
  const out: Vec3 = [-inward[0], -inward[1], 0];
  const back: Vec3 = [inward[0], inward[1], 0];
  const triangles = triangulate(profile);
  for (let t = 0; t < triangles.length; t += 3) {
    const [p, q, r] = [profile[triangles[t]!]!, profile[triangles[t + 1]!]!, profile[triangles[t + 2]!]!];
    sink.add("outside", world(p, 0), world(q, 0), world(r, 0), out);
    sink.add("inside", world(p, depth), world(q, depth), world(r, depth), back);
  }
  profile.forEach((p, i) => {
    const q = at(profile, i + 1);
    // Outwards from a counter-clockwise profile is to the right of each edge.
    const ds = q[0] - p[0];
    const dz = q[1] - p[1];
    const outward: Vec3 = [u[0] * dz, u[1] * dz, -ds];
    sink.add("edge", world(p, 0), world(q, 0), world(q, depth), outward);
    sink.add("edge", world(p, 0), world(q, depth), world(p, depth), outward);
  });
  return sink.build(["outside", "inside", "edge"]);
}

/**
 * The wall whose outer face runs along outline edge `edge` (the longest stretch of it, if several do),
 * and which of its faces that is: a gable infill takes its depth and finishes from it.
 */
export function wallUnderEdge(
  outline: readonly Vec2[],
  edge: number,
  walls: readonly WallEntity[],
): { wall: WallEntity; side: WallSide } | null {
  const a = outline[edge]!;
  const b = at(outline, edge + 1);
  let best: { wall: WallEntity; side: WallSide; overlap: number } | null = null;
  for (const wall of walls) {
    const frame = wallFrame(wall);
    if (!(frame.length > 0)) continue;
    const [ua, va] = toLocal(frame, a);
    const [ub, vb] = toLocal(frame, b);
    for (const side of ["left", "right"] as const) {
      const v = faceOffset(frame, side);
      if (Math.abs(va - v) > 1 || Math.abs(vb - v) > 1) continue;
      const overlap = Math.min(Math.max(ua, ub), frame.length) - Math.max(Math.min(ua, ub), 0);
      if (overlap > 1 && (!best || overlap > best.overlap)) best = { wall, side, overlap };
    }
  }
  return best && { wall: best.wall, side: best.side };
}

/** A point well inside a roof's outline, for telling which footprint it stands over. */
export function roofProbe(outline: readonly Vec2[]): Vec2 {
  return poleOfInaccessibility(outline, 10);
}

/** True if two outlines are the same ring of points, from whichever point each starts. */
export function sameOutline(a: readonly Vec2[], b: readonly Vec2[], tolerance = 1e-6): boolean {
  if (a.length !== b.length) return false;
  const close = (p: Vec2, q: Vec2) =>
    Math.abs(p[0] - q[0]) <= tolerance && Math.abs(p[1] - q[1]) <= tolerance;
  const start = b.findIndex((p) => close(p, a[0]!));
  return start >= 0 && a.every((p, i) => close(p, at(b, start + i)));
}

/**
 * How edges finish on a new outline, taken from the old one: each new edge takes the kind of the
 * nearest old edge running the same way. Edges with no such edge, or that meet an inside corner
 * (where a gable makes no sense), slope, unless nothing sloped before.
 */
export function remapEdges(
  before: readonly Vec2[],
  edges: readonly RoofEdge[],
  after: readonly Vec2[],
): RoofEdge[] {
  const fallback: RoofEdge = edges.includes("slope") ? "slope" : "gable";
  const lines = before.map((a, i) => {
    const b = at(before, i + 1);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { a, u: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as Vec2, len };
  });
  return after.map((a, j) => {
    const b = at(after, j + 1);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u: Vec2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let kind = fallback;
    let bestScore = Infinity;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (dot(line.u, u) < Math.cos((2 * Math.PI) / 180)) continue;
      const across = Math.abs(cross(line.u, sub(mid, line.a)));
      const s0 = dot(sub(a, line.a), line.u);
      const s1 = dot(sub(b, line.a), line.u);
      const gap = Math.max(0, Math.min(s0, s1) - line.len, -Math.max(s0, s1));
      if (across + gap < bestScore) {
        bestScore = across + gap;
        kind = edges[i]!;
      }
    }
    return kind === "gable" && fallback === "slope" && !canBeGable(after, j) ? "slope" : kind;
  });
}

/**
 * Where a roof goes when the walls under it change: onto the footprint that now holds its probe point,
 * with its edges carried across. Null if it already matches its footprint, or stands over none (it
 * then keeps its outline until walls close around it again).
 */
export function followFootprint(
  roof: Pick<RoofEntity, "outline" | "edges">,
  footprints: readonly (readonly Vec2[])[],
): Pick<RoofEntity, "outline" | "edges"> | null {
  const probe = roofProbe(roof.outline);
  const target = footprints.find((f) => containsPoint(f, probe));
  if (!target || sameOutline(roof.outline, target)) return null;
  return { outline: [...target], edges: remapEdges(roof.outline, roof.edges, target) };
}

/** The footprint holding a plan point, if any. */
export function footprintAt(footprints: readonly (readonly Vec2[])[], point: Vec2): readonly Vec2[] | null {
  return footprints.find((f) => containsPoint(f, point)) ?? null;
}
