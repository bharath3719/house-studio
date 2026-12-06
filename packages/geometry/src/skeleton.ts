import { signedArea, type Polygon } from "./polygon";
import { cross, dot, sub, type Vec2 } from "./vec2";

/** A point of the skeleton: where the wavefront passed it, and when. */
export interface SkeletonNode {
  readonly point: Vec2;
  /**
   * When the shrinking outline reached it. Edges move in at their weight per unit of time, so with
   * weights of `run / rise` (the cotangent of each edge's pitch) this is the height of a roof.
   */
  readonly time: number;
}

/** A skeleton segment between two nodes, and the two faces it separates. */
export interface SkeletonArc {
  readonly from: number;
  readonly to: number;
  readonly faces: readonly [number, number];
}

/** The area swept by one input edge. */
export interface SkeletonFace {
  /** The input edge: edge i runs from vertex i to vertex i + 1. */
  readonly edge: number;
  /**
   * Node indices around the face, counter-clockwise, starting with the edge's own two vertices
   * (nodes `edge` and `edge + 1`). Faces of edges with weight 0 stand upright, so in plan they are
   * flat along their edge.
   */
  readonly nodes: readonly number[];
}

export interface StraightSkeleton {
  /** The polygon's vertices (time 0) first, in order, then the nodes the wavefront met at. */
  readonly nodes: readonly SkeletonNode[];
  /** Every skeleton segment once, including the ones that run up edges of weight 0. */
  readonly arcs: readonly SkeletonArc[];
  /** One face per input edge, in edge order. */
  readonly faces: readonly SkeletonFace[];
}

/** A vertex of the shrinking outline: where it was at `t0` and how it moves. */
interface WaveVertex {
  readonly origin: Vec2;
  readonly t0: number;
  readonly vel: Vec2;
  /** False where its edges run back along each other (a spike): it has no direction of its own. */
  readonly moving: boolean;
  /** The node it started from. */
  readonly node: number;
  /** The input edge ending at it, and the one starting at it. */
  readonly inEdge: number;
  readonly outEdge: number;
}

type WaveEvent =
  | { readonly kind: "edge"; readonly time: number; readonly poly: WaveVertex[]; readonly index: number }
  | {
      readonly kind: "split";
      readonly time: number;
      readonly poly: WaveVertex[];
      readonly vertex: number;
      readonly edge: number;
    };

/**
 * The weighted straight skeleton of a simple counter-clockwise polygon: shrink it by moving every
 * edge inwards, parallel to itself, at its weight's speed, and follow where the corners go. Corners
 * that meet merge (edge events), corners that run into an edge split the outline in two (split
 * events), and pieces that close up finish as ridges. The corners' paths divide the polygon into one
 * face per edge, which is what hip, gable and shed roofs are made of: give pitched edges a weight of
 * `1 / tan(pitch)` and upright gable ends 0, and each node's time is its height.
 *
 * Built for the small outlines houses have (tens of corners): every step rescans for the next event,
 * O(n²) each. Events closer together than about a millionth of the polygon's size are handled as one,
 * so square plans, where many corners meet at once, come out with single ridge points. Returns null
 * if the polygon isn't counter-clockwise, has repeated points, every weight is 0, or the wavefront
 * can't be followed through (which tests haven't found for simple polygons).
 */
export function straightSkeleton(polygon: Polygon, weights?: readonly number[]): StraightSkeleton | null {
  const n = polygon.length;
  if (n < 3) return null;
  const w = weights ?? polygon.map(() => 1);
  if (w.length !== n || w.some((x) => !(x >= 0) || !Number.isFinite(x)) || w.every((x) => x === 0))
    return null;
  if (signedArea(polygon) <= 0) return null;

  // Each edge's line at time t: { x : normal · x = offset + weight · t }, normal pointing inwards.
  const dirs: Vec2[] = [];
  const normals: Vec2[] = [];
  const offsets: number[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % n]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len > 0)) return null;
    const u: Vec2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const normal: Vec2 = [-u[1], u[0]];
    dirs.push(u);
    normals.push(normal);
    offsets.push(dot(normal, a));
    minX = Math.min(minX, a[0]);
    minY = Math.min(minY, a[1]);
    maxX = Math.max(maxX, a[0]);
    maxY = Math.max(maxY, a[1]);
  }
  const size = Math.max(Math.hypot(maxX - minX, maxY - minY), 1e-9);
  /** Points closer than this are the same point. */
  const eps = size * 1e-7;

  const nodes: { point: Vec2; time: number }[] = polygon.map((p) => ({ point: [p[0], p[1]], time: 0 }));
  const arcs: SkeletonArc[] = [];
  /** Nodes made at the current event time, for joining corners that meet there. */
  let batch: number[] = [];

  const pos = (v: WaveVertex, t: number): Vec2 => [
    v.origin[0] + v.vel[0] * (t - v.t0),
    v.origin[1] + v.vel[1] * (t - v.t0),
  ];

  /** The velocity of the corner between two edges: it stays on both edges' moving lines. */
  const velocity = (inE: number, outE: number): Vec2 | null => {
    const n1 = normals[inE]!;
    const n2 = normals[outE]!;
    const det = cross(n1, n2);
    if (Math.abs(det) > 1e-12) {
      return [(w[inE]! * n2[1] - w[outE]! * n1[1]) / det, (n1[0] * w[outE]! - n2[0] * w[inE]!) / det];
    }
    // Parallel edges facing the same way at the same speed carry it along their shared normal. Any
    // other parallel pair (a spike, or one edge overtaking the other) is settled before moving on.
    if (dot(n1, n2) > 0 && Math.abs(w[inE]! - w[outE]!) <= 1e-12 * Math.max(w[inE]!, w[outE]!, 1)) {
      return [n1[0] * w[inE]!, n1[1] * w[inE]!];
    }
    return null;
  };

  const vertex = (point: Vec2, t: number, node: number, inE: number, outE: number): WaveVertex => {
    const vel = velocity(inE, outE);
    return {
      origin: point,
      t0: t,
      vel: vel ?? [0, 0],
      moving: vel !== null,
      node,
      inEdge: inE,
      outEdge: outE,
    };
  };

  /** The node at a point at time t, joining one made there at the same time. */
  const nodeAt = (point: Vec2, t: number): number => {
    for (const k of batch) {
      const p = nodes[k]!.point;
      if (Math.hypot(p[0] - point[0], p[1] - point[1]) < eps) return k;
    }
    nodes.push({ point: [point[0], point[1]], time: t });
    batch.push(nodes.length - 1);
    return nodes.length - 1;
  };

  /** Ends a corner's path at a node. */
  const finish = (v: WaveVertex, k: number) => {
    if (v.node !== k) arcs.push({ from: v.node, to: k, faces: [v.inEdge, v.outEdge] });
  };

  let polys: WaveVertex[][] = [polygon.map((p, i) => vertex([p[0], p[1]], 0, i, (i + n - 1) % n, i))];

  /** Merges corners i and i + 1 of a piece into one. */
  const merge = (poly: WaveVertex[], i: number, t: number): WaveVertex[] => {
    const m = poly.length;
    const a = poly[i]!;
    const b = poly[(i + 1) % m]!;
    const pa = pos(a, t);
    const pb = pos(b, t);
    const k = nodeAt([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2], t);
    finish(a, k);
    finish(b, k);
    const merged = vertex(nodes[k]!.point, t, k, a.inEdge, b.outEdge);
    const rest: WaveVertex[] = [];
    for (let j = 2; j < m; j++) rest.push(poly[(i + j) % m]!);
    return [merged, ...rest];
  };

  /** Splits a piece where corner vi touches the edge starting at corner ai. Null if it would turn a piece inside out. */
  const split = (
    poly: WaveVertex[],
    vi: number,
    ai: number,
    t: number,
  ): [WaveVertex[], WaveVertex[]] | null => {
    const m = poly.length;
    const v = poly[vi]!;
    const edge = poly[ai]!.outEdge;
    const p = pos(v, t);
    // The touching point, on the edge's line.
    const off = dot(normals[edge]!, p) - offsets[edge]! - w[edge]! * t;
    const at: Vec2 = [p[0] - normals[edge]![0] * off, p[1] - normals[edge]![1] * off];
    const first: WaveVertex[] = [];
    for (let j = (vi + 1) % m; ; j = (j + 1) % m) {
      first.push(poly[j]!);
      if (j === ai) break;
    }
    const second: WaveVertex[] = [];
    for (let j = (ai + 1) % m; j !== vi; j = (j + 1) % m) second.push(poly[j]!);
    const areaOf = (list: WaveVertex[]) => signedArea([at, ...list.map((x) => pos(x, t))]);
    if (areaOf(first) < -eps * size || areaOf(second) < -eps * size) return null;
    const k = nodeAt(at, t);
    finish(v, k);
    return [
      [vertex(nodes[k]!.point, t, k, edge, v.outEdge), ...first],
      [vertex(nodes[k]!.point, t, k, v.inEdge, edge), ...second],
    ];
  };

  /** A piece that has closed up (a point, or ridge lines with no area): its corners end, and its edges pair up as ridges. */
  const collapse = (poly: WaveVertex[], t: number) => {
    const ks = poly.map((v) => {
      const k = nodeAt(pos(v, t), t);
      finish(v, k);
      return k;
    });
    if (poly.length < 2) return;
    const unique = [...new Set(ks)];
    const pieces: { from: number; to: number; face: number }[] = [];
    for (let i = 0; i < poly.length; i++) {
      const from = ks[i]!;
      const to = ks[(i + 1) % poly.length]!;
      if (from === to) continue;
      const a = nodes[from]!.point;
      const d = sub(nodes[to]!.point, a);
      const len2 = dot(d, d);
      const inner = unique
        .filter((k) => k !== from && k !== to)
        .map((k) => {
          const r = sub(nodes[k]!.point, a);
          return { k, s: dot(r, d) / len2, off: Math.abs(cross(d, r)) / Math.sqrt(len2) };
        })
        .filter((x) => x.s > 0 && x.s < 1 && x.off < eps * 10)
        .sort((x, y) => x.s - y.s);
      const chain = [from, ...inner.map((x) => x.k), to];
      for (let j = 0; j + 1 < chain.length; j++)
        pieces.push({ from: chain[j]!, to: chain[j + 1]!, face: poly[i]!.outEdge });
    }
    const used = pieces.map(() => false);
    pieces.forEach((piece, i) => {
      if (used[i]) return;
      used[i] = true;
      const j = pieces.findIndex((o, k) => !used[k] && o.from === piece.to && o.to === piece.from);
      if (j >= 0) used[j] = true;
      arcs.push({
        from: piece.from,
        to: piece.to,
        faces: [piece.face, j >= 0 ? pieces[j]!.face : piece.face],
      });
    });
  };

  /**
   * Where two parallel edges facing the same way have become neighbours (the edges between them have
   * gone), they lie on one line at that moment, and from then on the faster one is ahead: the slower
   * one drops out of the piece. Its face ends along that line, a level ridge against the faster one's.
   */
  const overtake = (poly: WaveVertex[], t: number): WaveVertex[] | null => {
    const m = poly.length;
    for (let i = 0; i < m; i++) {
      const v = poly[i]!;
      if (v.moving || dot(normals[v.inEdge]!, normals[v.outEdge]!) <= 0) continue;
      const k = nodeAt(pos(v, t), t);
      finish(v, k);
      if (w[v.inEdge]! > w[v.outEdge]!) {
        // The edge after it drops out, up to the next corner.
        const next = poly[(i + 1) % m]!;
        const kn = nodeAt(pos(next, t), t);
        finish(next, kn);
        if (k !== kn) arcs.push({ from: k, to: kn, faces: [v.outEdge, v.inEdge] });
        const joined = vertex(nodes[kn]!.point, t, kn, v.inEdge, next.outEdge);
        const rest: WaveVertex[] = [];
        for (let j = 2; j < m; j++) rest.push(poly[(i + j) % m]!);
        return [joined, ...rest];
      }
      // The edge before it drops out, back to the corner before.
      const prev = poly[(i + m - 1) % m]!;
      const kp = nodeAt(pos(prev, t), t);
      finish(prev, kp);
      if (k !== kp) arcs.push({ from: kp, to: k, faces: [v.inEdge, v.outEdge] });
      const joined = vertex(nodes[kp]!.point, t, kp, prev.inEdge, v.outEdge);
      const rest: WaveVertex[] = [];
      for (let j = 1; j < m - 1; j++) rest.push(poly[(i + j) % m]!);
      return [joined, ...rest];
    }
    return null;
  };

  /**
   * Applies everything that happens at time t: corners that meet, pieces that close, edges
   * overtaken, corners lying on edges. Says whether anything changed, or null if the wavefront is
   * left in a state it can't move on from.
   */
  const settle = (t: number): boolean | null => {
    let any = false;
    for (let round = 0; round < 10 * n + 20; round++) {
      let changed = false;
      const next: WaveVertex[][] = [];
      for (let poly of polys) {
        // Corners that meet merge.
        for (let i = 0; poly.length > 1 && i < poly.length;) {
          const a = pos(poly[i]!, t);
          const b = pos(poly[(i + 1) % poly.length]!, t);
          if (Math.hypot(a[0] - b[0], a[1] - b[1]) < eps) {
            poly = merge(poly, i, t);
            changed = true;
            i = 0;
          } else i++;
        }
        const points = poly.map((v) => pos(v, t));
        let length = 0;
        for (let i = 0; i < points.length; i++) {
          const a = points[i]!;
          const b = points[(i + 1) % points.length]!;
          length += Math.hypot(b[0] - a[0], b[1] - a[1]);
        }
        if (poly.length < 3 || Math.abs(signedArea(points)) <= eps * Math.max(length, eps)) {
          collapse(poly, t);
          changed = true;
          continue;
        }
        const ahead = overtake(poly, t);
        if (ahead) {
          next.push(ahead);
          changed = true;
          continue;
        }
        // A corner lying on another edge of its piece splits it.
        const touch = touching(poly, points, t);
        if (touch) {
          next.push(...touch);
          changed = true;
          continue;
        }
        next.push(poly);
      }
      polys = next;
      any ||= changed;
      if (!changed) return polys.every((poly) => poly.every((v) => v.moving)) ? any : null;
    }
    return null;
  };

  /** Splits a piece at the first corner found lying on an edge that isn't its own, if any. */
  const touching = (poly: WaveVertex[], points: Vec2[], t: number): [WaveVertex[], WaveVertex[]] | null => {
    const m = poly.length;
    if (m < 4) return null;
    for (let vi = 0; vi < m; vi++) {
      const p = points[vi]!;
      for (let ai = 0; ai < m; ai++) {
        const bi = (ai + 1) % m;
        if (ai === vi || bi === vi) continue;
        const a = points[ai]!;
        const b = points[bi]!;
        const d = sub(b, a);
        const len = Math.hypot(d[0], d[1]);
        if (len < eps) continue;
        const r = sub(p, a);
        const s = dot(r, d) / len;
        if (s < -eps || s > len + eps || Math.abs(cross(d, r)) / len > eps) continue;
        const parts = split(poly, vi, ai, t);
        if (parts) return parts;
      }
    }
    return null;
  };

  /** The earliest event after time t. Edge events win ties: corners meeting come before anything they touch. */
  const nextEvent = (t: number): WaveEvent | null => {
    let best: WaveEvent | null = null;
    const tie = (time: number) => 1e-10 * (1 + Math.abs(time));
    for (const poly of polys) {
      const m = poly.length;
      for (let i = 0; i < m; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % m]!;
        const u = dirs[a.outEdge]!;
        const rate = dot(u, sub(b.vel, a.vel));
        if (rate >= -1e-12) continue;
        const length = dot(u, sub(pos(b, t), pos(a, t)));
        const time = t + Math.max(0, -length / rate);
        if (!best || time < best.time || (best.kind === "split" && time <= best.time + tie(time)))
          best = { kind: "edge", time, poly, index: i };
      }
      if (m < 4) continue;
      for (let vi = 0; vi < m; vi++) {
        const v = poly[vi]!;
        const pv = pos(v, t);
        for (let ai = 0; ai < m; ai++) {
          const bi = (ai + 1) % m;
          if (ai === vi || bi === vi) continue;
          const e = poly[ai]!.outEdge;
          const ahead = dot(normals[e]!, pv) - offsets[e]! - w[e]! * t;
          const closing = w[e]! - dot(normals[e]!, v.vel);
          if (closing <= 1e-12 || ahead < -eps) continue;
          const time = t + Math.max(0, ahead) / closing;
          if (best && (time >= best.time || (best.kind === "edge" && time >= best.time - tie(time))))
            continue;
          const p = pos(v, time);
          const a = pos(poly[ai]!, time);
          const b = pos(poly[bi]!, time);
          const u = dirs[e]!;
          const s = dot(u, sub(p, a));
          if (s < -eps || s > dot(u, sub(b, a)) + eps) continue;
          best = { kind: "split", time, poly, vertex: vi, edge: ai };
        }
      }
    }
    return best;
  };

  let time = 0;
  for (let iter = 0; polys.length; iter++) {
    if (iter > 40 * n + 100) return null;
    const event = nextEvent(time);
    if (!event) return null;
    time = Math.max(time, event.time);
    batch = [];
    // The event itself happens whatever the tolerances say, so every step makes progress. A split
    // that would turn a piece inside out is left to settling, where whatever happens at the same
    // moment (corners meeting first) comes before it.
    const index = polys.indexOf(event.poly);
    let forced = true;
    if (event.kind === "edge") {
      polys[index] = merge(event.poly, event.index, time);
    } else {
      const m = event.poly.length;
      const parts =
        split(event.poly, event.vertex, event.edge, time) ??
        split(event.poly, event.vertex, (event.edge + m - 1) % m, time) ??
        split(event.poly, event.vertex, (event.edge + 1) % m, time);
      if (parts) polys.splice(index, 1, ...parts);
      else forced = false;
    }
    const settled = settle(time);
    if (settled === null || (!forced && !settled)) return null;
  }

  const faces = traceFaces(n, nodes, arcs, dirs);
  if (!faces) return null;
  // Checked before it is trusted: every face's nodes on its plane, and faces that tile the polygon.
  const tol = size * 1e-6;
  let total = 0;
  for (const face of faces) {
    const e = face.edge;
    for (const k of face.nodes) {
      const { point, time } = nodes[k]!;
      if (time < -tol || Math.abs(dot(normals[e]!, point) - offsets[e]! - w[e]! * time) > tol) return null;
    }
    const area = signedArea(face.nodes.map((k) => nodes[k]!.point));
    if (area < -tol * size) return null;
    total += area;
  }
  if (Math.abs(total - signedArea(polygon)) > tol * size * n) return null;
  return { nodes, arcs, faces };
}

/**
 * Walks each edge's face: from the edge's end back to its start along the arcs bordering it, keeping
 * the face on the left where a node offers more than one way on.
 */
function traceFaces(
  n: number,
  nodes: readonly SkeletonNode[],
  arcs: readonly SkeletonArc[],
  dirs: readonly Vec2[],
): SkeletonFace[] | null {
  const byFace: number[][] = Array.from({ length: n }, () => []);
  arcs.forEach((arc, i) => {
    if (arc.from === arc.to) return;
    byFace[arc.faces[0]]!.push(i);
    if (arc.faces[1] !== arc.faces[0]) byFace[arc.faces[1]]!.push(i);
  });
  const faces: SkeletonFace[] = [];
  for (let e = 0; e < n; e++) {
    const start = e;
    const end = (e + 1) % n;
    const own = byFace[e]!;
    const used = new Set<number>();
    const path = [start, end];
    let current = end;
    let heading: Vec2 = dirs[e]!;
    while (current !== start) {
      const options = own.filter(
        (i) => !used.has(i) && (arcs[i]!.from === current || arcs[i]!.to === current),
      );
      if (!options.length || path.length > own.length + 3) return null;
      let pick = options[0]!;
      if (options.length > 1) {
        // The first way on clockwise from straight back keeps the face on the left.
        const back = Math.atan2(-heading[1], -heading[0]);
        let bestTurn = Infinity;
        for (const i of options) {
          const other = arcs[i]!.from === current ? arcs[i]!.to : arcs[i]!.from;
          const d = sub(nodes[other]!.point, nodes[current]!.point);
          if (Math.hypot(d[0], d[1]) < 1e-12) {
            // Straight up: only the way on if nothing in plan is.
            if (bestTurn === Infinity) pick = i;
            continue;
          }
          let turn = back - Math.atan2(d[1], d[0]);
          while (turn <= 1e-12) turn += Math.PI * 2;
          if (turn < bestTurn) {
            bestTurn = turn;
            pick = i;
          }
        }
      }
      used.add(pick);
      const arc = arcs[pick]!;
      const next = arc.from === current ? arc.to : arc.from;
      const d = sub(nodes[next]!.point, nodes[current]!.point);
      if (Math.hypot(d[0], d[1]) > 1e-12) heading = d;
      current = next;
      if (current !== start) path.push(current);
    }
    faces.push({ edge: e, nodes: path });
  }
  return faces;
}
