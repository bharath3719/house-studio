import { closestPointOnSegment, cross, distance, dot, intersectLines, type Vec2 } from "@keystone/geometry";

/**
 * Walls found in CAD linework (ADR 0011). A wall in a CAD plan is two parallel lines, its faces. Lines are
 * paired into bands (a centreline and a thickness), bands along one line are joined across junctions and
 * across the gaps doors and windows leave, and wall ends are carried to the centreline of the wall they
 * meet, so corners and T junctions close. Pure and framework-free; lengths in mm, angles in radians.
 */

export interface Segment {
  readonly a: Vec2;
  readonly b: Vec2;
}

export interface Arc {
  readonly centre: Vec2;
  readonly radius: number;
  readonly from: Vec2;
  readonly to: Vec2;
}

/** What tells a gap in a wall is a door or a window. */
export interface WallEvidence {
  /** Linework on door layers. */
  readonly doors: readonly Segment[];
  /** Linework on window layers (glazing lines across a gap). */
  readonly windows: readonly Segment[];
  /** Arcs that may be door swings. */
  readonly arcs: readonly Arc[];
}

export const NO_EVIDENCE: WallEvidence = { doors: [], windows: [], arcs: [] };

export interface FoundOpening {
  readonly category: "door" | "window";
  /** Its centre, mm along the wall from its start, and its width. */
  readonly offset: number;
  readonly width: number;
  /** A door with a leaf hung from each jamb. */
  readonly double: boolean;
  /** The jamb a single door hangs from, and the face it opens towards, looking from start to end. */
  readonly hinge: "start" | "end";
  readonly side: "left" | "right";
}

export interface FoundWall {
  /** Its centreline. */
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thickness: number;
  readonly openings: readonly FoundOpening[];
}

export interface FoundWalls {
  readonly walls: readonly FoundWall[];
  /** Where walls meet: corners, T junctions and crossings. */
  readonly corners: readonly Vec2[];
  /** Free wall ends and the jambs of openings, on the centreline. */
  readonly ends: readonly Vec2[];
}

export interface WallFinding {
  /** Thinnest and thickest wall, face to face. */
  readonly minThickness: number;
  readonly maxThickness: number;
  /** Narrowest and widest gap a door or window fills. */
  readonly minOpening: number;
  readonly maxOpening: number;
}

export const WALL_FINDING: WallFinding = {
  minThickness: 50,
  maxThickness: 600,
  minOpening: 300,
  maxOpening: 5000,
};

/** Lines within this angle are parallel. */
const PARALLEL = (0.5 * Math.PI) / 180;
/** Pieces of line within this distance of one line, and this close end to end, are one line. */
const SAME_LINE = 0.5;
const JOIN_GAP = 1;
/** Walls meeting at less than this angle don't join. */
const MIN_JOIN_SIN = Math.sin((20 * Math.PI) / 180);
/** Glazing lines are within this angle of their wall. */
const GLAZING_SIN = Math.sin((2 * Math.PI) / 180);

/** Lines of one direction, in a shared frame: along `d`, offset along `n`. */
interface Family {
  readonly d: Vec2;
  readonly n: Vec2;
  readonly lines: Line[];
}

/** A face line: offset `c` along the family's normal, from `s0` to `s1` along its direction. */
interface Line {
  readonly id: number;
  readonly c: number;
  readonly s0: number;
  readonly s1: number;
}

/** A pair of face lines: offsets `lo` to `hi`, from `u0` to `u1` along. */
interface Band {
  readonly family: number;
  readonly lo: number;
  readonly hi: number;
  readonly u0: number;
  readonly u1: number;
  /** The face lines below and above. */
  readonly faces: readonly [number, number];
}

interface Gap {
  readonly a: number;
  readonly b: number;
  readonly opening: Omit<FoundOpening, "offset" | "width">;
}

/** A wall along a family's line, before its ends are carried to the walls they meet. */
interface Run {
  readonly family: number;
  readonly centre: number;
  readonly thickness: number;
  u0: number;
  u1: number;
  readonly gaps: Gap[];
}

const at = (f: Family, along: number, offset: number): Vec2 => [
  f.d[0] * along + f.n[0] * offset,
  f.d[1] * along + f.n[1] * offset,
];

/** Sorts segments into families of parallel lines and merges pieces of one line. */
function families(segments: readonly Segment[]): Family[] {
  const raw: { theta: number; a: Vec2; b: Vec2; length: number }[] = [];
  for (const { a, b } of segments) {
    const length = distance(a, b);
    if (!(length >= JOIN_GAP) || !Number.isFinite(length)) continue;
    let theta = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (theta < 0) theta += Math.PI;
    if (theta >= Math.PI - 1e-12) theta -= Math.PI;
    raw.push({ theta, a, b, length });
  }
  raw.sort((p, q) => p.theta - q.theta);
  const groups: (typeof raw)[] = [];
  for (const r of raw) {
    const g = groups[groups.length - 1];
    // Measured from the group's first line, so slowly turning curves don't chain every direction together.
    if (g && r.theta - g[0]!.theta <= PARALLEL) g.push(r);
    else groups.push([r]);
  }
  // Directions just under 180° are the same as just over 0°.
  if (groups.length > 1) {
    const first = groups[0]!;
    const last = groups[groups.length - 1]!;
    if (first[first.length - 1]!.theta + Math.PI - last[0]!.theta <= PARALLEL) {
      first.push(...last);
      groups.pop();
    }
  }
  const result: Family[] = [];
  let id = 0;
  for (const group of groups) {
    const longest = group.reduce((p, q) => (q.length > p.length ? q : p));
    const d: Vec2 = [Math.cos(longest.theta), Math.sin(longest.theta)];
    const n: Vec2 = [-d[1], d[0]];
    const pieces = group
      .map((r) => {
        const sa = dot(d, r.a);
        const sb = dot(d, r.b);
        return { c: (dot(n, r.a) + dot(n, r.b)) / 2, s0: Math.min(sa, sb), s1: Math.max(sa, sb) };
      })
      .sort((p, q) => p.c - q.c);
    const lines: Line[] = [];
    let cluster: typeof pieces = [];
    const flush = () => {
      if (!cluster.length) return;
      let weight = 0;
      let sum = 0;
      for (const p of cluster) {
        weight += p.s1 - p.s0;
        sum += p.c * (p.s1 - p.s0);
      }
      const c = sum / weight;
      cluster.sort((p, q) => p.s0 - q.s0);
      let s0 = cluster[0]!.s0;
      let s1 = cluster[0]!.s1;
      for (const p of cluster.slice(1)) {
        if (p.s0 <= s1 + JOIN_GAP) s1 = Math.max(s1, p.s1);
        else {
          lines.push({ id: id++, c, s0, s1 });
          s0 = p.s0;
          s1 = p.s1;
        }
      }
      lines.push({ id: id++, c, s0, s1 });
      cluster = [];
    };
    for (const p of pieces) {
      if (cluster.length && p.c - cluster[cluster.length - 1]!.c > SAME_LINE) flush();
      cluster.push(p);
    }
    flush();
    lines.sort((p, q) => p.c - q.c || p.s0 - q.s0);
    result.push({ d, n, lines });
  }
  return result;
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

/** Pairs of facing lines in a family: neighbours with nothing between them, then stacked layers merged. */
function bandsOf(f: Family, family: number, options: WallFinding): Band[] {
  const { lines } = f;
  const pairs: Band[] = [];
  for (let i = 0; i < lines.length; i++) {
    const li = lines[i]!;
    for (let j = i + 1; j < lines.length; j++) {
      const lj = lines[j]!;
      if (lj.c - li.c > options.maxThickness) break;
      if (lj.c - li.c <= SAME_LINE) continue;
      const u0 = Math.max(li.s0, lj.s0);
      const u1 = Math.min(li.s1, lj.s1);
      if (u1 - u0 < 10) continue;
      // Nothing may run between them over half their shared length.
      let between = false;
      for (let k = i + 1; k < j && !between; k++) {
        const lk = lines[k]!;
        if (lk.c - li.c > SAME_LINE / 2 && lj.c - lk.c > SAME_LINE / 2)
          between = overlap(lk.s0, lk.s1, u0, u1) >= 0.5 * (u1 - u0);
      }
      if (!between) pairs.push({ family, lo: li.c, hi: lj.c, u0, u1, faces: [li.id, lj.id] });
    }
  }
  return stack(pairs, options);
}

/**
 * Bands stacked on a shared face line (a cavity, an insulation layer, a plaster line) become one band,
 * where they overlap, as long as it isn't thicker than a wall can be.
 */
function stack(bands: Band[], options: WallFinding): Band[] {
  let list = bands;
  for (let pass = 0; pass < 8; pass++) {
    let merged = false;
    const out: Band[] = [];
    const used = new Set<Band>();
    const sorted = [...list].sort((p, q) => p.lo - q.lo);
    for (const a of sorted) {
      if (used.has(a)) continue;
      const b = sorted.find(
        (q) =>
          !used.has(q) &&
          q !== a &&
          q.faces[0] === a.faces[1] &&
          q.hi - a.lo <= options.maxThickness &&
          overlap(a.u0, a.u1, q.u0, q.u1) >= 0.8 * Math.min(a.u1 - a.u0, q.u1 - q.u0),
      );
      if (!b) continue;
      used.add(a);
      used.add(b);
      merged = true;
      const u0 = Math.max(a.u0, b.u0);
      const u1 = Math.min(a.u1, b.u1);
      out.push({ family: a.family, lo: a.lo, hi: b.hi, u0, u1, faces: [a.faces[0], b.faces[1]] });
      for (const piece of [a, b])
        for (const [s, e] of [
          [piece.u0, u0],
          [u1, piece.u1],
        ] as const)
          if (e - s > 10) out.push({ ...piece, u0: s, u1: e });
    }
    for (const band of sorted) if (!used.has(band)) out.push(band);
    list = out;
    if (!merged) break;
  }
  return list;
}

/** Whether a non-parallel band meets this line inside the gap and is as thick as the gap is wide. */
function junctionIn(
  fam: readonly Family[],
  f: Family,
  centre: number,
  thickness: number,
  a: number,
  b: number,
  bands: readonly Band[],
): boolean {
  const gap = b - a;
  const origin = at(f, 0, centre);
  for (const band of bands) {
    const g = fam[band.family]!;
    const sin = Math.abs(cross(f.d, g.d));
    if (sin < MIN_JOIN_SIN) continue;
    const t = band.hi - band.lo;
    if (Math.abs(gap - t / sin) > Math.max(3, 0.05 * gap)) continue;
    const hit = intersectLines(origin, f.d, at(g, 0, (band.lo + band.hi) / 2), g.d);
    if (!hit) continue;
    const tol = Math.max(5, 0.25 * Math.max(t, thickness));
    if (hit.s < a - tol || hit.s > b + tol) continue;
    const reach = thickness / (2 * sin) + tol;
    if (hit.t >= band.u0 - reach && hit.t <= band.u1 + reach) return true;
  }
  return false;
}

/** A door or window filling a gap in a wall from `a` to `b` along a family's line, if the drawing shows one. */
export function openingInGap(
  f: { d: Vec2; n: Vec2 },
  centre: number,
  thickness: number,
  a: number,
  b: number,
  evidence: WallEvidence,
  options: WallFinding = WALL_FINDING,
): Omit<FoundOpening, "offset" | "width"> | null {
  const gap = b - a;
  if (gap < options.minOpening || gap > options.maxOpening) return null;
  const along = (p: Vec2) => dot(f.d, p);
  const across = (p: Vec2) => dot(f.n, p) - centre;
  // Door swings: arcs about a point by a jamb, about as wide as the gap (or half, for a double door).
  const swings: { hinge: "start" | "end"; side: "left" | "right"; radius: number }[] = [];
  const near = 0.2 * gap + 30;
  for (const arc of evidence.arcs) {
    if (arc.radius < 0.35 * gap || arc.radius > 1.2 * gap) continue;
    const s = along(arc.centre);
    if (Math.abs(across(arc.centre)) > thickness / 2 + near) continue;
    const toA = Math.abs(s - a);
    const toB = Math.abs(s - b);
    if (Math.min(toA, toB) > near) continue;
    const far = Math.abs(across(arc.from)) > Math.abs(across(arc.to)) ? arc.from : arc.to;
    swings.push({
      hinge: toA <= toB ? "start" : "end",
      side: across(far) > 0 ? "left" : "right",
      radius: arc.radius,
    });
  }
  if (swings.length) {
    const first = swings[0]!;
    const double = new Set(swings.map((s) => s.hinge)).size === 2 || first.radius < 0.65 * gap;
    return { category: "door", double, hinge: first.hinge, side: first.side };
  }
  // Linework on door layers inside the gap or in front of it.
  let doorSide = 0;
  let door = false;
  for (const seg of evidence.doors) {
    for (const p of [seg.a, seg.b]) {
      const s = along(p);
      const o = across(p);
      if (s < a - 5 || s > b + 5 || Math.abs(o) > thickness / 2 + gap + 5) continue;
      door = true;
      if (Math.abs(o) > thickness / 2) doorSide += Math.sign(o);
    }
  }
  if (door)
    return { category: "door", double: gap > 1300, hinge: "start", side: doorSide < 0 ? "right" : "left" };
  // Glazing: lines along the wall, inside its thickness, across most of the gap.
  for (const seg of evidence.windows) {
    const v: Vec2 = [seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]];
    const length = Math.hypot(v[0], v[1]);
    if (length < 0.5 * gap || Math.abs(cross(f.d, v)) / length > GLAZING_SIN) continue;
    if (Math.abs(across(seg.a)) > thickness / 2 + 5 || Math.abs(across(seg.b)) > thickness / 2 + 5) continue;
    const s0 = Math.min(along(seg.a), along(seg.b));
    const s1 = Math.max(along(seg.a), along(seg.b));
    if (overlap(s0, s1, a, b) >= 0.5 * gap)
      return { category: "window", double: false, hinge: "start", side: "left" };
  }
  return null;
}

/** Bands along one line joined into runs: across T and X junctions, and across doors and windows. */
function runsOf(
  fam: readonly Family[],
  bands: readonly Band[],
  evidence: WallEvidence,
  options: WallFinding,
): Run[] {
  const runs: Run[] = [];
  const byFamily = new Map<number, Band[]>();
  for (const b of bands) {
    const list = byFamily.get(b.family);
    if (list) list.push(b);
    else byFamily.set(b.family, [b]);
  }
  for (const [family, list] of byFamily) {
    const f = fam[family]!;
    const sorted = [...list].sort((p, q) => p.lo + p.hi - (q.lo + q.hi) || p.hi - p.lo - (q.hi - q.lo));
    // Clusters of the same centreline and thickness.
    const clusters: Band[][] = [];
    for (const b of sorted) {
      const t = b.hi - b.lo;
      const tol = Math.max(1, 0.02 * t);
      const cluster = clusters.find((c) => {
        const r = c[0]!;
        return Math.abs((r.lo + r.hi) / 2 - (b.lo + b.hi) / 2) <= tol && Math.abs(r.hi - r.lo - t) <= tol;
      });
      if (cluster) cluster.push(b);
      else clusters.push([b]);
    }
    for (const cluster of clusters) {
      cluster.sort((p, q) => p.u0 - q.u0);
      const first = cluster[0]!;
      const centre = cluster.reduce((s, b) => s + (b.lo + b.hi) / 2, 0) / cluster.length;
      const thickness = cluster.reduce((s, b) => s + (b.hi - b.lo), 0) / cluster.length;
      let run: Run = { family, centre, thickness, u0: first.u0, u1: first.u1, gaps: [] };
      let faces = new Set(first.faces);
      for (const b of cluster.slice(1)) {
        const a0 = run.u1;
        const b0 = b.u0;
        let joined = b0 <= a0 + JOIN_GAP;
        if (!joined) {
          const opening = openingInGap(f, centre, thickness, a0, b0, evidence, options);
          if (opening) {
            run.gaps.push({ a: a0, b: b0, opening });
            joined = true;
          } else {
            joined =
              faces.has(b.faces[0]) ||
              faces.has(b.faces[1]) ||
              junctionIn(fam, f, centre, thickness, a0, b0, bands);
          }
        }
        if (joined) {
          run.u1 = Math.max(run.u1, b.u1);
          for (const face of b.faces) faces.add(face);
        } else {
          runs.push(run);
          run = { family, centre, thickness, u0: b.u0, u1: b.u1, gaps: [] };
          faces = new Set(b.faces);
        }
      }
      runs.push(run);
    }
  }
  return runs;
}

/**
 * Finds the walls drawn by a set of line segments: pairs of parallel lines between `minThickness` and
 * `maxThickness` apart, joined at corners, T junctions and crossings, with doors and windows where
 * `evidence` shows them in a gap.
 */
export function findWalls(
  segments: readonly Segment[],
  evidence: WallEvidence = NO_EVIDENCE,
  options: WallFinding = WALL_FINDING,
): FoundWalls {
  // Wall faces are long; short pieces (curves, symbols, hatching) only get in the way.
  const fam = families(segments.filter((s) => distance(s.a, s.b) >= 0.75 * options.minThickness));
  const bands = fam
    .flatMap((f, i) => bandsOf(f, i, options))
    .filter((b) => {
      const t = b.hi - b.lo;
      return t >= options.minThickness && t <= options.maxThickness && b.u1 - b.u0 >= 0.75 * t;
    });
  const runs = runsOf(fam, bands, evidence, options);

  // Carry each end to the centreline of the wall it meets: an L corner, or the wall a T ends on.
  const corners: Vec2[] = [];
  const moved = runs.map(() => [false, false]);
  const ends = runs.map((r) => [r.u0, r.u1]);
  runs.forEach((w, wi) => {
    const f = fam[w.family]!;
    const origin = at(f, 0, w.centre);
    for (const which of [0, 1] as const) {
      const u = which === 0 ? w.u0 : w.u1;
      let best: { u: number; delta: number } | null = null;
      runs.forEach((v, vi) => {
        if (vi === wi) return;
        const g = fam[v.family]!;
        const sin = Math.abs(cross(f.d, g.d));
        if (sin < MIN_JOIN_SIN) return;
        const hit = intersectLines(origin, f.d, at(g, 0, v.centre), g.d);
        if (!hit) return;
        const tol = Math.max(5, 0.25 * Math.max(w.thickness, v.thickness));
        // Positive: past the end, outwards.
        const delta = which === 0 ? u - hit.s : hit.s - u;
        if (Math.abs(delta) > v.thickness / (2 * sin) + tol) return;
        const reach = w.thickness / (2 * sin) + tol;
        if (hit.t < v.u0 - reach || hit.t > v.u1 + reach) return;
        // Never across one of its own openings or past its other end.
        const other = which === 0 ? w.u1 : w.u0;
        if (which === 0 ? hit.s >= other : hit.s <= other) return;
        if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { u: hit.s, delta };
      });
      if (best) {
        ends[wi]![which] = (best as { u: number }).u;
        moved[wi]![which] = true;
      }
    }
  });

  const walls: FoundWall[] = [];
  const free: Vec2[] = [];
  runs.forEach((w, wi) => {
    const f = fam[w.family]!;
    const [u0, u1] = ends[wi] as [number, number];
    if (!(u1 - u0 > JOIN_GAP)) return;
    const start = at(f, u0!, w.centre);
    const end = at(f, u1!, w.centre);
    (moved[wi]![0] ? corners : free).push(start);
    (moved[wi]![1] ? corners : free).push(end);
    const openings: FoundOpening[] = [];
    for (const gap of w.gaps) {
      if (gap.a < u0! || gap.b > u1!) continue;
      openings.push({ ...gap.opening, offset: (gap.a + gap.b) / 2 - u0!, width: gap.b - gap.a });
      free.push(at(f, gap.a, w.centre), at(f, gap.b, w.centre));
    }
    walls.push({ start, end, thickness: w.thickness, openings });
  });
  // Walls that cross meet there too.
  for (let i = 0; i < walls.length; i++)
    for (let j = i + 1; j < walls.length; j++) {
      const p = walls[i]!;
      const q = walls[j]!;
      const hit = intersectLines(p.start, sub2(p.end, p.start), q.start, sub2(q.end, q.start));
      if (hit && hit.s > 0 && hit.s < 1 && hit.t > 0 && hit.t < 1) corners.push(hit.point);
    }
  return { walls: snapEnds(walls), corners: dedupe(corners), ends: dedupe(free) };
}

const sub2 = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];

/** Ends within a millimetre of each other made identical, so walls join exactly. */
function snapEnds(walls: FoundWall[]): FoundWall[] {
  const points: Vec2[] = [];
  const snap = (p: Vec2): Vec2 => {
    for (const q of points) if (distance(p, q) <= JOIN_GAP) return q;
    points.push(p);
    return p;
  };
  return walls.map((w) => ({ ...w, start: snap(w.start), end: snap(w.end) }));
}

function dedupe(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) if (!out.some((q) => distance(p, q) <= JOIN_GAP)) out.push(p);
  return out;
}

// ── Snapping to the linework itself ───────────────────────────

/**
 * A spatial index over line segments, for snapping exactly to a drawing: its vertices, where its lines
 * cross, and the nearest point on a line.
 */
export class LineworkIndex {
  private readonly cells = new Map<string, number[]>();
  private readonly cell: number;

  constructor(
    readonly segments: readonly Segment[],
    cell?: number,
  ) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const { a, b } of segments)
      for (const [x, y] of [a, b]) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    const span = Math.max(maxX - minX, maxY - minY, 1);
    this.cell = cell ?? Math.max(span / 256, 1e-6);
    segments.forEach((s, i) => {
      const [x0, x1] = [Math.min(s.a[0], s.b[0]), Math.max(s.a[0], s.b[0])];
      const [y0, y1] = [Math.min(s.a[1], s.b[1]), Math.max(s.a[1], s.b[1])];
      const cx0 = Math.floor(x0 / this.cell);
      const cx1 = Math.floor(x1 / this.cell);
      const cy0 = Math.floor(y0 / this.cell);
      const cy1 = Math.floor(y1 / this.cell);
      // Long diagonals cover many cells; their bounding cells are a fair superset.
      for (let cx = cx0; cx <= cx1; cx++)
        for (let cy = cy0; cy <= cy1; cy++) {
          const key = `${cx},${cy}`;
          const list = this.cells.get(key);
          if (list) list.push(i);
          else this.cells.set(key, [i]);
        }
    });
  }

  /** Indices of segments that may come within `r` of `p`. */
  near(p: Vec2, r: number): number[] {
    const found = new Set<number>();
    const cx0 = Math.floor((p[0] - r) / this.cell);
    const cx1 = Math.floor((p[0] + r) / this.cell);
    const cy0 = Math.floor((p[1] - r) / this.cell);
    const cy1 = Math.floor((p[1] + r) / this.cell);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4096) {
      this.segments.forEach((_, i) => found.add(i));
      return [...found];
    }
    for (let cx = cx0; cx <= cx1; cx++)
      for (let cy = cy0; cy <= cy1; cy++) for (const i of this.cells.get(`${cx},${cy}`) ?? []) found.add(i);
    return [...found];
  }

  /** The nearest vertex within `r`. */
  vertex(p: Vec2, r: number): { point: Vec2; segment: Segment } | null {
    let best: { point: Vec2; segment: Segment; d: number } | null = null;
    for (const i of this.near(p, r)) {
      const s = this.segments[i]!;
      for (const q of [s.a, s.b]) {
        const d = distance(p, q);
        if (d <= r && (!best || d < best.d)) best = { point: q, segment: s, d };
      }
    }
    return best && { point: best.point, segment: best.segment };
  }

  /** The nearest place within `r` where two lines cross, away from their ends. */
  crossing(p: Vec2, r: number): { point: Vec2; segments: readonly [Segment, Segment] } | null {
    const near = this.near(p, r)
      .map((i) => this.segments[i]!)
      .filter((s) => closestPointOnSegment(p, s.a, s.b).distance <= r);
    let best: { point: Vec2; segments: readonly [Segment, Segment]; d: number } | null = null;
    for (let i = 0; i < near.length; i++)
      for (let j = i + 1; j < near.length; j++) {
        const s = near[i]!;
        const t = near[j]!;
        const hit = intersectLines(s.a, sub2(s.b, s.a), t.a, sub2(t.b, t.a));
        if (!hit || hit.s <= 1e-9 || hit.s >= 1 - 1e-9 || hit.t <= 1e-9 || hit.t >= 1 - 1e-9) continue;
        const d = distance(p, hit.point);
        if (d <= r && (!best || d < best.d)) best = { point: hit.point, segments: [s, t], d };
      }
    return best && { point: best.point, segments: best.segments };
  }

  /** The nearest point on a line within `r`. */
  nearest(p: Vec2, r: number): { point: Vec2; segment: Segment } | null {
    let best: { point: Vec2; segment: Segment; d: number } | null = null;
    for (const i of this.near(p, r)) {
      const s = this.segments[i]!;
      const hit = closestPointOnSegment(p, s.a, s.b);
      if (hit.distance <= r && (!best || hit.distance < best.d))
        best = { point: hit.point, segment: s, d: hit.distance };
    }
    return best && { point: best.point, segment: best.segment };
  }
}

/** Polylines broken into their segments. */
export function segmentsOf(paths: Iterable<{ points: readonly Vec2[]; closed: boolean }>): Segment[] {
  const out: Segment[] = [];
  for (const { points, closed } of paths) {
    for (let i = 1; i < points.length; i++) out.push({ a: points[i - 1]!, b: points[i]! });
    if (closed && points.length > 2) out.push({ a: points[points.length - 1]!, b: points[0]! });
  }
  return out;
}
