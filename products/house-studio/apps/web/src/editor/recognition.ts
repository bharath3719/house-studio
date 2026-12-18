import {
  add,
  closestPointOnSegment,
  cross,
  distance,
  dot,
  intersectLines,
  perp,
  scale,
  intersectSegments,
  sub,
  type Vec2,
} from "@keystone/geometry";
import { inkMap, type InkMap } from "./trace";

/**
 * Floor-plan recognition from a picture (M4, ADR 0015): the walls drawn in an ink map, with the doors and
 * windows in their gaps, found without machine learning.
 *
 * 1. Strokes at least a wall thick are kept (a morphological opening by a disc, from distance transforms),
 *    so lines, text, furniture and hatching drop out. Walls drawn hollow, as two lines a wall's thickness
 *    apart, are filled in, so they're kept too.
 * 2. The drawing's main direction is found from the edges of what's left, and the picture is read along it
 *    and across it. A pixel is part of a wall running along a direction when the ink runs on through it that
 *    way much further than it runs across.
 * 3. Those pixels are followed column by column into bands of steady thickness: a wall's centreline is
 *    fitted to their middles and its thickness is their median width.
 * 4. Bands on one line are joined across the gaps a door or a window leaves, when the full ink map shows one
 *    there: a quarter circle swung from a jamb (read from a fainter ink map, since swings are often drawn
 *    light), whose ink fits a circle about the hinge, or lines along the wall across the gap. Wall ends are
 *    carried to the centreline of the wall they meet, so corners and T junctions close.
 * 5. Walls at 45° to the drawing (a bay) are read the same way, and kept only where they close a corner
 *    between walls along its axes. Bands along the picture's edge are a scanner's margin, and dropped.
 * 6. Walls joined to each other make up the plan; the heaviest drawing and the groups within a door leaf of
 *    it are kept, so a page with a perspective, a site plan and a title block still gives just the house.
 *    Free ends of its walls then run on through clearly drawn doors and windows to the next wall, which finds
 *    walls that are nothing but openings (an entrance with a window and a door).
 *
 * Every wall and opening comes with a confidence from 0 to 1, for the review. Pure and framework-free;
 * coordinates are ink-map pixels, x right and y down.
 */

export interface RecognitionOptions {
  /** Thinnest and thickest wall, px. Ink thinner than this is a line. */
  readonly minThickness: number;
  readonly maxThickness: number;
  /** Narrowest and widest door or window, px. */
  readonly minOpening: number;
  readonly maxOpening: number;
  /** Widest door leaf, px: a single door is at most this wide, a double door or a passage twice it. */
  readonly maxLeaf: number;
  /**
   * Thinnest and thickest wall drawn hollow (its faces as lines), px. Narrower than a filled wall's limits:
   * lines closer than this are a tub's rim or a frame, further apart a counter or a stair's treads.
   */
  readonly minHollow?: number;
  readonly maxHollow?: number;
}

export interface RecognizedOpening {
  /** A passage is a gap in a wall with no door or window drawn in it. */
  readonly category: "door" | "window" | "passage";
  /** Its centre, px along the wall from its start, and its width. */
  readonly offset: number;
  readonly width: number;
  /** A door with a leaf hung from each jamb. */
  readonly double: boolean;
  /** The jamb a single door hangs from. */
  readonly hinge: "start" | "end";
  /**
   * The face it opens towards, looking from start to end in the ink map. "left" is towards `perp` of the
   * wall's direction, which with the map's y pointing down is to the right on screen.
   */
  readonly side: "left" | "right";
  readonly confidence: number;
}

export interface RecognizedWall {
  /** Its centreline, px. */
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thickness: number;
  readonly openings: readonly RecognizedOpening[];
  /** 0 to 1: how sure the reading is. Below {@link UNSURE} it's shown for review. */
  readonly confidence: number;
}

export interface Recognition {
  readonly walls: readonly RecognizedWall[];
  /** The drawing's main direction, radians from the map's x axis, −π/4 to π/4: how far it's askew. */
  readonly angle: number;
  /** Where the plan is in the map: the box around the walls kept. */
  readonly bounds: readonly [Vec2, Vec2] | null;
}

/** The narrowest door leaf, as a share of the widest. */
const MIN_LEAF = 0.45;
/** The narrowest pair of doors, as a share of the widest leaf: leaves of 360 mm or more. */
const MIN_PAIR = 0.6;

/** Walls and openings less sure than this are flagged for review. */
export const UNSURE = 0.7;

/** A wall band is at least this many times longer than it is thick. */
const ELONGATION = 3;
/** Collinear pieces this close end to end are one wall, px. */
const JOIN_GAP = 2;
/** Walls meeting at less than this angle don't join. */
const MIN_JOIN_SIN = Math.sin((20 * Math.PI) / 180);
/** Parallel walls closer than this many thicknesses are crowded together, like hatching. */
const CROWDED = 3;
/** Bands within this angle of each other are parallel. */
const PARALLEL_SIN = Math.sin((2 * Math.PI) / 180);

// ── Distance transforms and the thick-ink mask ───────────────

const FAR = 1e20;

/** The lower envelope of parabolas (Felzenszwalb and Huttenlocher): squared distances along one line. */
function envelope(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -FAR;
  z[1] = FAR;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = FAR;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
}

/** Squared distance from each pixel's centre to the nearest pixel where `feature` is set (exact, linear time). */
export function squaredDistance(feature: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  const n = Math.max(width, height);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = feature[y * width + x] ? 0 : FAR;
    envelope(f, height, d, v, z);
    for (let y = 0; y < height; y++) out[y * width + x] = d[y]!;
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) f[x] = out[row + x]!;
    envelope(f, width, d, v, z);
    for (let x = 0; x < width; x++) out[row + x] = d[x]!;
  }
  return out;
}

/**
 * The ink in strokes at least `minThickness` px thick, at their full width (an opening by a disc): pixels
 * at least half that from paper, grown back by as much. Lines, text and hatching thinner than that go.
 */
export function thickInk(map: InkMap, minThickness: number): Uint8Array {
  const { width, height, ink } = map;
  const paper = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) paper[i] = ink[i] ? 0 : 1;
  const toPaper = squaredDistance(paper, width, height);
  // A band T px across has pixels ceil(T / 2) from paper at its middle.
  const r = Math.max(1, Math.ceil(Math.round(minThickness) / 2));
  const core = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) core[i] = ink[i] && toPaper[i]! >= r * r ? 1 : 0;
  const toCore = squaredDistance(core, width, height);
  const reach = (r - 0.5) * (r - 0.5);
  const out = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) out[i] = ink[i] && toCore[i]! <= reach ? 1 : 0;
  return out;
}

// ── The drawing's direction ─────────────────────────────────

/**
 * The direction most of a mask's edges run in, folded into a quarter turn (−π/4 to π/4), so a plan's walls
 * and the walls across them agree. From the mask's gradients, to about half a degree.
 */
export function mainDirection(mask: Uint8Array, width: number, height: number): number {
  const BINS = 180; // half a degree each over a quarter turn
  const hist = new Float64Array(BINS);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      // Only along edges.
      if (
        mask[i] === mask[i + 1] &&
        mask[i] === mask[i + width] &&
        mask[i] === mask[i - 1] &&
        mask[i] === mask[i - width]
      )
        continue;
      const gx =
        mask[i - width + 1]! +
        2 * mask[i + 1]! +
        mask[i + width + 1]! -
        mask[i - width - 1]! -
        2 * mask[i - 1]! -
        mask[i + width - 1]!;
      const gy =
        mask[i + width - 1]! +
        2 * mask[i + width]! +
        mask[i + width + 1]! -
        mask[i - width - 1]! -
        2 * mask[i - width]! -
        mask[i - width + 1]!;
      const m = Math.hypot(gx, gy);
      if (!m) continue;
      let a = Math.atan2(gy, gx) % (Math.PI / 2);
      if (a < 0) a += Math.PI / 2;
      hist[Math.min(BINS - 1, Math.floor((a / (Math.PI / 2)) * BINS))]! += m;
    }
  }
  // Smoothed over ±2°, round the quarter turn.
  let best = 0;
  let bestValue = -1;
  for (let b = 0; b < BINS; b++) {
    let s = 0;
    for (let k = -4; k <= 4; k++) s += hist[(b + k + BINS) % BINS]! * (5 - Math.abs(k));
    if (s > bestValue) {
      bestValue = s;
      best = b;
    }
  }
  let angle = ((best + 0.5) / BINS) * (Math.PI / 2);
  if (angle > Math.PI / 4) angle -= Math.PI / 2;
  return angle;
}

// ── Bands along a direction ─────────────────────────────────

/** A grid laid over the map along a direction: cell (i, j) reads the point `origin + u (i + ½) + v (j + ½)`. */
interface Frame {
  readonly u: Vec2;
  readonly v: Vec2;
  readonly origin: Vec2;
  readonly cols: number;
  readonly rows: number;
}

function frameAlong(angle: number, width: number, height: number): Frame {
  const u: Vec2 = [Math.cos(angle), Math.sin(angle)];
  const v = perp(u);
  let s0 = Infinity;
  let s1 = -Infinity;
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const c of [
    [0, 0],
    [width, 0],
    [0, height],
    [width, height],
  ] as Vec2[]) {
    s0 = Math.min(s0, dot(c, u));
    s1 = Math.max(s1, dot(c, u));
    t0 = Math.min(t0, dot(c, v));
    t1 = Math.max(t1, dot(c, v));
  }
  return {
    u,
    v,
    origin: add(scale(u, s0), scale(v, t0)),
    cols: Math.ceil(s1 - s0),
    rows: Math.ceil(t1 - t0),
  };
}

const framePoint = (f: Frame, i: number, j: number): Vec2 => [
  f.origin[0] + f.u[0] * (i + 0.5) + f.v[0] * (j + 0.5),
  f.origin[1] + f.u[1] * (i + 0.5) + f.v[1] * (j + 0.5),
];

/** The mask read into a frame's grid, nearest pixel. */
function resample(mask: Uint8Array, width: number, height: number, f: Frame): Uint8Array {
  const out = new Uint8Array(f.cols * f.rows);
  for (let j = 0; j < f.rows; j++) {
    const [bx, by] = framePoint(f, 0, j);
    for (let i = 0; i < f.cols; i++) {
      const x = Math.floor(bx + f.u[0] * i);
      const y = Math.floor(by + f.u[1] * i);
      if (x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x]) out[j * f.cols + i] = 1;
    }
  }
  return out;
}

/** A straight band of thick ink: its centreline (ends at its outer edges) and thickness, px. */
export interface Band {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thickness: number;
  /** How steady its thickness is: the share of its columns within a quarter of the median. */
  readonly steady: number;
  /**
   * How far its middles lean from the frame's direction, radians (a least-squares fit). Bands run along the
   * frame; this only measures the drawing's direction.
   */
  readonly lean: number;
}

interface Slice {
  readonly i: number;
  readonly j0: number;
  readonly j1: number;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The bands of a mask running along `angle`. In the frame's grid, a cell is along the direction when the
 * ink runs on through it along the grid's rows at least {@link ELONGATION} times as far as across, or when
 * both runs are longer than a wall is thick (where walls cross). Columns of such cells are chained into
 * bands, split where the thickness or the middle jumps.
 */
export function bandsAlong(
  mask: Uint8Array,
  width: number,
  height: number,
  angle: number,
  options: Pick<RecognitionOptions, "minThickness" | "maxThickness">,
): Band[] {
  const f = frameAlong(angle, width, height);
  const { cols, rows } = f;
  const grid = resample(mask, width, height, f);
  const along = new Uint16Array(grid.length);
  const across = new Uint16Array(grid.length);
  for (let j = 0; j < rows; j++) {
    const row = j * cols;
    for (let i = 0; i < cols;) {
      if (!grid[row + i]) {
        i++;
        continue;
      }
      let e = i;
      while (e < cols && grid[row + e]) e++;
      along.fill(Math.min(65535, e - i), row + i, row + e);
      i = e;
    }
  }
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows;) {
      if (!grid[j * cols + i]) {
        j++;
        continue;
      }
      let e = j;
      while (e < rows && grid[e * cols + i]) e++;
      for (let k = j; k < e; k++) across[k * cols + i] = Math.min(65535, e - j);
      j = e;
    }
  }
  const wide = options.maxThickness * 1.25 + 2;
  const keep = new Uint8Array(grid.length);
  for (let k = 0; k < grid.length; k++) {
    if (!grid[k]) continue;
    const a = along[k]!;
    const c = across[k]!;
    if ((c <= wide && a > c) || (c > wide && a > wide)) keep[k] = 1;
  }

  // Columns of kept cells, chained to the run in the next column they overlap most.
  const chains: Slice[][] = [];
  let open: { slice: Slice; chain: Slice[] }[] = [];
  for (let i = 0; i < cols; i++) {
    const here: Slice[] = [];
    for (let j = 0; j < rows;) {
      if (!keep[j * cols + i]) {
        j++;
        continue;
      }
      let e = j;
      while (e < rows && keep[e * cols + i]) e++;
      here.push({ i, j0: j, j1: e - 1 });
      j = e;
    }
    const next: { slice: Slice; chain: Slice[] }[] = [];
    const taken = new Set<Slice[]>();
    for (const slice of here) {
      let best: { chain: Slice[]; overlap: number } | null = null;
      for (const o of open) {
        const overlap = Math.min(o.slice.j1, slice.j1) - Math.max(o.slice.j0, slice.j0) + 1;
        if (overlap > 0 && !taken.has(o.chain) && (!best || overlap > best.overlap))
          best = { chain: o.chain, overlap };
      }
      const chain = best ? best.chain : [];
      if (!best) chains.push(chain);
      taken.add(chain);
      chain.push(slice);
      next.push({ slice, chain });
    }
    open = next;
  }

  const bands: Band[] = [];
  const { minThickness, maxThickness } = options;
  for (const chain of chains) {
    for (const piece of steadyPieces(chain, minThickness, maxThickness)) {
      const widths = piece.map((s) => s.j1 - s.j0 + 1);
      const thickness = median(widths);
      const length = piece[piece.length - 1]!.i - piece[0]!.i + 1;
      if (thickness < minThickness || thickness > maxThickness) continue;
      if (length < Math.max(thickness, 2 * minThickness)) continue;
      const tol = Math.max(1.5, 0.25 * thickness);
      const clean = piece.filter((s) => Math.abs(s.j1 - s.j0 + 1 - thickness) <= tol);
      // Every band runs exactly along the frame, whose direction is the drawing's, measured over all its
      // walls: a band's own columns are too few to give a better one, and a band a degree off would carry
      // its line across the plan. Its middle is the median of its clean columns'.
      const middle = median((clean.length ? clean : piece).map((s) => (s.j0 + s.j1) / 2));
      let n = 0;
      let si = 0;
      let sc = 0;
      let sii = 0;
      let sic = 0;
      for (const s of clean) {
        const c = (s.j0 + s.j1) / 2;
        n++;
        si += s.i;
        sc += c;
        sii += s.i * s.i;
        sic += s.i * c;
      }
      const denom = n * sii - si * si;
      const lean = n > 2 && denom > 0 ? Math.atan((n * sic - si * sc) / denom) : 0;
      const i0 = piece[0]!.i - 0.5;
      const i1 = piece[piece.length - 1]!.i + 0.5;
      bands.push({
        start: framePoint(f, i0, middle),
        end: framePoint(f, i1, middle),
        thickness,
        steady: clean.length / piece.length,
        lean,
      });
    }
  }
  return bands;
}

/**
 * A chain of column slices split into pieces of steady thickness and middle: at columns too thick or too
 * thin to be a wall, and where the thickness or the middle moves for good (three columns in a row).
 */
function steadyPieces(chain: readonly Slice[], minThickness: number, maxThickness: number): Slice[][] {
  const pieces: Slice[][] = [];
  let piece: Slice[] = [];
  const flush = () => {
    if (piece.length) pieces.push(piece);
    piece = [];
  };
  const fits = (s: Slice) => {
    const w = s.j1 - s.j0 + 1;
    return w >= minThickness * 0.7 && w <= maxThickness * 1.25 + 2;
  };
  const WINDOW = 21;
  for (let k = 0; k < chain.length; k++) {
    const s = chain[k]!;
    if (!fits(s) || (piece.length && s.i !== piece[piece.length - 1]!.i + 1)) {
      flush();
      if (!fits(s)) continue;
    }
    if (piece.length >= 3) {
      const recent = piece.slice(-WINDOW);
      const w = median(recent.map((p) => p.j1 - p.j0 + 1));
      const c = median(recent.map((p) => (p.j0 + p.j1) / 2));
      const off = (p: Slice) =>
        Math.abs(p.j1 - p.j0 + 1 - w) > Math.max(2, 0.25 * w) ||
        Math.abs((p.j0 + p.j1) / 2 - c) > Math.max(1.5, 0.25 * w);
      if (off(s)) {
        const ahead = chain.slice(k, k + 3);
        if (ahead.length === 3 && ahead.every((p, n) => p.i === s.i + n && fits(p) && off(p))) flush();
        else continue; // a blip: a mark touching the wall, or a pixel of noise
      }
    }
    piece.push(s);
  }
  flush();
  return pieces;
}

// ── Walls drawn hollow ──────────────────────────────────────

/**
 * A pair of lines across one column of a frame's grid: a hollow wall's faces, from `j0` to `j1`. With
 * `window`, the faces run on with a window drawn between them, which is left open.
 */
interface Faces {
  readonly j0: number;
  readonly j1: number;
  /** The faces' inner edges: the last cell of the near face's line, and the first of the far face's. */
  readonly e0: number;
  readonly e1: number;
  /** Heavier ink drawn against a face outside the wall (a closet's lining): from and to across. */
  readonly lined?: readonly (readonly [number, number])[];
  /** The lines drawn between the faces, where they're a window's: from and to across. */
  readonly window?: readonly (readonly [number, number])[];
  /** Carried across a column the faces were hidden in. */
  readonly bridged?: boolean;
}

/** Heavier ink drawn against a hollow wall's face is a lining up to this share of the wall's thickness. */
const LINING = 0.6;
/** A run of faces is drawn clean along at least this share of it. */
const CLEAN = 0.15;
/** A run of faces bridges up to this many times its thickness. */
const BRIDGE = 2;
/** A run of faces is drawn along at least this share of it. */
const DRAWN = 0.6;

/** How many columns of a run of faces are in gaps the length of a dashed line's or a faint line's: under `t`. */
function dashes(spans: readonly Faces[], t: number): number {
  let total = 0;
  let run = 0;
  for (const s of [...spans, null]) {
    if (s?.bridged) {
      run++;
      continue;
    }
    if (run < t) total += run;
    run = 0;
  }
  return total;
}

/** A run of hollow-wall faces along a frame, column by column. */
interface FacesChain {
  i0: number;
  i1: number;
  readonly spans: Faces[];
}

/** The first of some runs in order across (from, to) that ends at or after `j`: their count if none does. */
function endingFrom(runs: readonly (readonly [number, number])[], j: number): number {
  let lo = 0;
  let hi = runs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (runs[m]![1] < j) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/**
 * Chains cut where they're carried across what isn't a window: a stretch wider than an opening, or without a
 * line drawn all along it (a window's glass), such as the text between a table's rules. Windows left at
 * either end are trimmed, with any lining or bridging past them: faces run on past a wall as a sill or a
 * frame, its sash drawn heavy.
 */
function windowsCarried(chains: readonly FacesChain[], maxOpening: number): FacesChain[] {
  const out: FacesChain[] = [];
  const loose = (s: Faces) => s.window || s.lined || s.bridged;
  for (const c of chains) {
    let from = 0;
    const cut = (to: number) => {
      let a = from;
      let b = to;
      let k = a;
      while (k < b && loose(c.spans[k]!)) k++;
      if (c.spans.slice(a, k).some((s) => s.window)) a = k;
      k = b;
      while (k > a && loose(c.spans[k - 1]!)) k--;
      if (c.spans.slice(k, b).some((s) => s.window)) b = k;
      if (b > a) out.push({ i0: c.i0 + a, i1: c.i0 + b - 1, spans: c.spans.slice(a, b) });
    };
    for (let k = 0; k < c.spans.length;) {
      if (!c.spans[k]!.window) {
        k++;
        continue;
      }
      let e = k;
      while (e < c.spans.length && c.spans[e]!.window) e++;
      const drawn = c.spans.slice(k, e).filter((s) => !s.bridged);
      const glass = (j: number) =>
        drawn.filter((s) => s.window!.some(([r0, r1]) => r0 <= j && j <= r1)).length;
      const { j0, j1 } = c.spans[k]!;
      let line = false;
      for (let j = j0 + 1; j < j1 && !line; j++) line = glass(j) >= 0.9 * drawn.length;
      if (e - k > maxOpening || !line) {
        cut(k);
        from = e;
      }
      k = e;
    }
    cut(c.spans.length);
  }
  return out;
}

/**
 * A line is one wall's face. Where two runs of faces share a line along most of their length (a wall, and the
 * closet beside it read up to its rod or a shelf), the one half as wide again as the other is no wall. Unless
 * one run spans both: a wall with a veneer or a cavity, drawn as three lines.
 */
function oneFaceEach(chains: readonly FacesChain[]): FacesChain[] {
  const across = chains.map((c) => ({
    j0: median(c.spans.map((s) => s.j0)),
    j1: median(c.spans.map((s) => s.j1)),
  }));
  const overlap = (a: FacesChain, b: FacesChain) => Math.min(a.i1, b.i1) - Math.max(a.i0, b.i0) + 1;
  const dropped = new Set<number>();
  chains.forEach((a, ai) =>
    chains.forEach((b, bi) => {
      const p = across[ai]!;
      const q = across[bi]!;
      const ta = p.j1 - p.j0 + 1;
      const tb = q.j1 - q.j0 + 1;
      // b's near face is a's far face: it starts within that line's width.
      if (ai === bi || q.j0 > p.j1 || q.j0 < p.j1 - Math.max(2, 0.3 * Math.min(ta, tb))) return;
      if (overlap(a, b) < 0.5 * Math.min(a.i1 - a.i0 + 1, b.i1 - b.i0 + 1)) return;
      const spanned = chains.some(
        (c, ci) =>
          Math.abs(across[ci]!.j0 - p.j0) <= 1 &&
          Math.abs(across[ci]!.j1 - q.j1) <= 1 &&
          overlap(c, a) > 0 &&
          overlap(c, b) > 0,
      );
      if (spanned) return;
      if (tb >= 1.5 * ta) dropped.add(bi);
      else if (ta >= 1.5 * tb) dropped.add(ai);
    }),
  );
  // A run inside another, sharing one of its faces: the outer one is the wall with a line beside it (a
  // closet's shelf, a counter's edge) read as its face, half as wide again. Unless a third run fills the
  // rest of it: a veneer or cavity line.
  chains.forEach((a, ai) =>
    chains.forEach((b, bi) => {
      const p = across[ai]!;
      const q = across[bi]!;
      const ta = p.j1 - p.j0 + 1;
      const tb = q.j1 - q.j0 + 1;
      if (ai === bi || ta < 1.5 * tb || q.j0 < p.j0 - 1 || q.j1 > p.j1 + 1) return;
      if (overlap(a, b) < 0.5 * Math.min(a.i1 - a.i0 + 1, b.i1 - b.i0 + 1)) return;
      const near = Math.abs(q.j0 - p.j0) <= 1;
      if (!near && Math.abs(q.j1 - p.j1) > 1) return;
      // The rest runs from the inner run's face line, a few pixels wide, to the outer run's other face.
      const line = Math.max(2, Math.ceil(0.3 * tb));
      const rest = chains.some((c, ci) => {
        const { j0, j1 } = across[ci]!;
        const from = near ? j0 >= q.j1 - line - 1 && j0 <= q.j1 + 1 : Math.abs(j0 - p.j0) <= 1;
        const to = near ? Math.abs(j1 - p.j1) <= 1 : j1 >= q.j0 - 1 && j1 <= q.j0 + line + 1;
        return ci !== ai && ci !== bi && from && to && overlap(c, a) > 0;
      });
      if (!rest) dropped.add(ai);
    }),
  );
  return chains.filter((_, k) => !dropped.has(k));
}

/**
 * The paper between the faces of walls drawn hollow (two lines a wall's thickness apart, or three with a
 * veneer or cavity line between), filled in, so they read as walls drawn solid. Faces are two thin lines of
 * one weight running together along the drawing's direction or across it, at a steady spacing between
 * `minHollow` and `maxHollow`, for at least {@link ELONGATION} times that. Lines between them must stand
 * clear of each other and of the faces: a window's closely drawn frame and glass, or a tub drawn against a
 * wall, leave the wall unfilled there. Where a line crosses the wall or another wall meets it, the faces
 * are carried across.
 *
 * The faces run on across a window drawn between them, so a wall that's mostly window is still one, but the
 * window is left empty, for the openings to read. Faces run straight along the frame: a wall at another
 * angle crosses its columns aslant, and is read on a frame of its own.
 *
 * A face may have heavier ink drawn against it, outside the wall: a closet's lining or a cupboard's back, so
 * heavy it reads as thick ink. A run of faces carries on along it while the other face is drawn clean, both
 * inner edges stay put and there's paper between; that heavier ink is marked in `lining`, if given, so it
 * isn't read as a wall of its own.
 *
 * Where a pair of lines runs between thick ink across its ends, it's a window drawn in a solid wall, not a
 * hollow wall, and stays empty. `thick` is the map's thick ink ({@link thickInk}). Walls are read along
 * `angle` and across it.
 */
export function hollowWalls(
  map: InkMap,
  thick: Uint8Array,
  angle: number,
  options: RecognitionOptions,
  lining?: Uint8Array,
): Uint8Array {
  const { width, height } = map;
  const out = new Uint8Array(width * height);
  const minT = Math.max(4, options.minHollow ?? options.minThickness);
  const maxT = Math.max(minT + 1, options.maxHollow ?? options.maxThickness * 0.67);
  /** The most columns a run of faces bridges: about its thickness, and less than an opening. */
  const bridge = (c: FacesChain) => {
    const last = c.spans[c.spans.length - 1]!;
    return Math.max(
      2,
      Math.min(Math.round(BRIDGE * (last.j1 - last.j0 + 1)), Math.floor(options.minOpening * 0.75)),
    );
  };
  for (const a of [angle, angle + Math.PI / 2]) {
    const f = frameAlong(a, width, height);
    const { cols, rows } = f;
    const grid = resample(map.ink, width, height, f);
    const solid = resample(thick, width, height, f);
    const chains: FacesChain[] = [];
    let open: FacesChain[] = [];
    const runs: [number, number][] = [];
    /** The runs of ink across column `i` that reach rows `lo` to `hi`, into `out`. */
    const runsOf = (i: number, out: [number, number][], lo = 0, hi = rows - 1) => {
      out.length = 0;
      let j = Math.max(0, lo);
      while (j > 0 && grid[(j - 1) * cols + i]) j--;
      while (j < rows && j <= hi) {
        if (!grid[j * cols + i]) {
          j++;
          continue;
        }
        let e = j;
        while (e < rows && grid[e * cols + i]) e++;
        out.push([j, e - 1]);
        j = e;
      }
      return out;
    };
    /**
     * The faces of `last` carried on across a column where one of them has heavier ink drawn against it,
     * outside the wall: the other face clean where it was, both inner edges where they were, paper between,
     * and the heavier ink well short of the wall's thickness (a wall drawn solid beside a door's leaf isn't
     * a lining).
     */
    const lined = (i: number, column: readonly (readonly [number, number])[], last: Faces): Faces | null => {
      const t = last.j1 - last.j0 + 1;
      const thin = Math.max(2, 0.3 * t);
      let k = endingFrom(column, last.e0 - 1);
      if (column[k] && column[k]![0] > last.e0 + 1) k = -1;
      const near = column[k];
      const far = column[k + 1];
      if (!near || !far || Math.abs(near[1] - last.e0) > 1 || Math.abs(far[0] - last.e1) > 1) return null;
      const cleanNear = Math.abs(near[0] - last.j0) <= 1 && near[1] - near[0] + 1 <= thin;
      const cleanFar = Math.abs(far[1] - last.j1) <= 1 && far[1] - far[0] + 1 <= thin;
      const heavy: [number, number][] = [];
      if (!cleanNear) heavy.push([near[0], last.j0 - 1]);
      if (!cleanFar) heavy.push([last.j1 + 1, far[1]]);
      if (
        heavy.length !== 1 ||
        heavy[0]![1] < heavy[0]![0] + 1 ||
        heavy[0]![1] - heavy[0]![0] + 1 > LINING * t
      )
        return null;
      // Drawn heavy: thick ink, not a thin line beside the face (a window's glass, another wall's face).
      const [h0, h1] = heavy[0]!;
      let n = 0;
      for (let j = h0; j <= h1; j++) if (solid[j * cols + i]) n++;
      if (n < 0.5 * (h1 - h0 + 1)) return null;
      return { j0: last.j0, j1: last.j1, e0: last.e0, e1: last.e1, lined: heavy };
    };
    /** Faces at about the same place as `s` in one of the last few columns a run of faces was seen in. */
    const seenNear = (c: FacesChain, s: Faces): boolean => {
      let seen = 0;
      for (let k = c.spans.length - 1; k >= 0 && seen < 3; k--) {
        const q = c.spans[k]!;
        if (q.bridged) continue;
        if (Math.abs(q.j0 - s.j0) <= 1 && Math.abs(q.j1 - s.j1) <= 1) return true;
        seen++;
      }
      return false;
    };
    for (let i = 0; i < cols; i++) {
      runsOf(i, runs);
      // Faces: two thin lines of one weight (a dimension line drawn fine beside a wall isn't its other
      // face), with only thin lines well apart between them.
      const here: Faces[] = [];
      for (let p = 0; p < runs.length; p++) {
        const [a0, a1] = runs[p]!;
        // Too heavy to be a face of the widest wall.
        if (a1 - a0 + 1 > Math.max(2, 0.3 * maxT)) continue;
        for (let q = p + 1; q < runs.length; q++) {
          const [b0, b1] = runs[q]!;
          const t = b1 - a0 + 1;
          if (t > maxT) break;
          if (t < minT) continue;
          const thin = Math.max(2, 0.3 * t);
          const gap = Math.max(2, 0.2 * t);
          const wa = a1 - a0 + 1;
          const wb = b1 - b0 + 1;
          if (wa > thin) continue;
          if (Math.min(wa, wb) < 2 || Math.abs(wa - wb) > Math.max(1, 0.5 * Math.max(wa, wb))) continue;
          let ok = true;
          // A veneer or cavity line is drawn no heavier than the faces; a window's glass is.
          const line = Math.min(thin, Math.max(wa, wb) + 1);
          for (let k = p + 1; k <= q && ok; k++) {
            const [c0, c1] = runs[k]!;
            if (c1 - c0 + 1 > (k < q ? line : thin) || c0 - runs[k - 1]![1] - 1 < gap) ok = false;
          }
          if (ok) here.push({ j0: a0, j1: b1, e0: a1, e1: b0 });
        }
      }
      // Chained to the faces seen last at about the same place (in one of the last few columns they were
      // seen in: a line crossing the wall can shift a face by a pixel or two), across the columns a line
      // crossing the wall, or a wall meeting it, hides them in. Faces run straight along the frame: faces
      // drifting a pixel a column are a wall at another angle crossing it aslant (or turning into one),
      // where a scan's lines bow far less.
      const next: FacesChain[] = [];
      const taken = new Set<FacesChain>();
      for (const s of here) {
        let chain: FacesChain | null = null;
        for (const c of open) {
          if (taken.has(c)) continue;
          const first = c.spans[0]!;
          const drift = Math.abs(s.j0 + s.j1 - first.j0 - first.j1) / 2;
          const straight = drift <= Math.max(2, 0.5 * (first.j1 - first.j0 + 1)) + 0.03 * (i - c.i0);
          // The longest, where faces a pixel apart were read twice.
          if (straight && seenNear(c, s) && (!chain || c.spans.length > chain.spans.length)) chain = c;
        }
        if (!chain) {
          chain = { i0: i, i1: i, spans: [] };
          chains.push(chain);
        }
        while (chain.i1 < i - 1) {
          chain.spans.push({ ...chain.spans[chain.spans.length - 1]!, bridged: true });
          chain.i1++;
        }
        chain.spans.push(s);
        chain.i1 = i;
        taken.add(chain);
        next.push(chain);
      }
      for (const c of open) {
        if (taken.has(c)) continue;
        // Both faces still there, with lines drawn between them, or the glass drawn against them and run
        // into one: a window.
        const last = c.spans[c.spans.length - 1]!;
        const thin = Math.max(2, 0.3 * (last.j1 - last.j0 + 1));
        // Runs are in order across, so only the first two ending past a face's line can be it.
        const firstOf = (j: number, test: (r: readonly [number, number]) => boolean) => {
          const k = endingFrom(runs, j - 1);
          return [k, k + 1].find((m) => m < runs.length && test(runs[m]!)) ?? -1;
        };
        const near = firstOf(last.j0, ([r0, r1]) => Math.abs(r0 - last.j0) <= 1 && r1 - r0 + 1 <= thin);
        const far = firstOf(last.j1, ([r0, r1]) => Math.abs(r1 - last.j1) <= 1 && r1 - r0 + 1 <= thin);
        const w = firstOf(last.j0, ([r0, r1]) => Math.abs(r0 - last.j0) <= 1 && Math.abs(r1 - last.j1) <= 1);
        const whole = w >= 0 ? runs[w] : undefined;
        // Or one face with heavier ink drawn against it.
        const faces =
          (near >= 0 && far > near + 1) || whole
            ? {
                j0: last.j0,
                j1: last.j1,
                e0: last.e0,
                e1: last.e1,
                window: whole ? [whole] : runs.slice(near + 1, far),
              }
            : lined(i, runs, last);
        if (faces) {
          while (c.i1 < i - 1) {
            c.spans.push({ ...last, bridged: true });
            c.i1++;
          }
          c.spans.push(faces);
          c.i1 = i;
          next.push(c);
        } else if (c.i1 >= i - bridge(c)) next.push(c);
      }
      open = next;
    }
    // Heavier ink drawn against a face where a run of faces starts: carried back along it. Only for runs
    // drawn clean long enough to be kept.
    for (const c of chains) {
      const first = c.spans[0]!;
      if (c.spans.filter((s) => !s.window && !s.lined && !s.bridged).length < first.j1 - first.j0 + 1)
        continue;
      const before: Faces[] = [];
      let misses = 0;
      for (let i = c.i0 - 1; i >= 0; i--) {
        const column = runsOf(i, runs, first.j0 - 1, first.j1 + 1);
        const faces = lined(i, column, first);
        if (!faces) {
          if (++misses > bridge(c)) break;
          continue;
        }
        for (; misses > 0; misses--) before.push({ ...first, bridged: true });
        before.push(faces);
      }
      if (!before.length) continue;
      c.i0 -= before.length;
      c.spans.unshift(...before.reverse());
    }
    /** Thick ink across most of a span, a column or two past an end. */
    const solidPast = (from: number, step: number, s: Faces, reach: number) => {
      for (let k = 1; k <= reach; k++) {
        const i = from + step * k;
        if (i < 0 || i >= cols) return false;
        let n = 0;
        for (let j = s.j0; j <= s.j1; j++) if (solid[j * cols + i]) n++;
        if (n >= 0.6 * (s.j1 - s.j0 + 1)) return true;
      }
      return false;
    };
    const walls = windowsCarried(chains, options.maxOpening).filter((c) => {
      const length = c.i1 - c.i0 + 1;
      const t = median(c.spans.map((s) => s.j1 - s.j0 + 1));
      if (length < ELONGATION * t) return false;
      if (c.spans.filter((s) => !s.window).length < 2 * t) return false;
      // Faces drawn clean along some of it: a window's frame with a heavy sill against it is mostly lined.
      const clean = c.spans.filter((s) => !s.window && !s.lined && !s.bridged).length;
      if (clean < t || clean < CLEAN * length) return false;
      // Drawn whole: a dashed line (wall cupboards overhead, a beam) or a faint one isn't a face. Its gaps are
      // short, or it's mostly gaps; a wall meeting the faces, or a mark drawn on them, hides them for longer.
      const drawn = c.spans.filter((s) => !s.bridged).length;
      if (drawn < DRAWN * length || dashes(c.spans, t) > 0.25 * length) return false;
      const reach = Math.max(2, Math.round(t / 3));
      return !(
        solidPast(c.i0, -1, c.spans[0]!, reach) && solidPast(c.i1, 1, c.spans[c.spans.length - 1]!, reach)
      );
    });
    const filled = new Uint8Array(cols * rows);
    let any = false;
    for (const c of oneFaceEach(walls)) {
      // Windows left open, unless narrower than any opening: lines between the faces where a dimension
      // crosses the wall.
      const open = c.spans.map((s) => !!s.window);
      for (let k = 0; k < open.length;) {
        let e = k;
        while (e < open.length && open[e]) e++;
        if (e - k < options.minOpening) open.fill(false, k, e);
        k = Math.max(e, k + 1);
      }
      c.spans.forEach((s, k) => {
        if (!open[k]) for (let j = s.j0; j <= s.j1; j++) filled[j * cols + c.i0 + k] = 1;
        // Heavier ink against a face: 2 in the grid, kept apart from the wall.
        for (const [h0, h1] of s.lined ?? [])
          for (let j = h0; j <= h1; j++) filled[j * cols + c.i0 + k] ||= 2;
      });
      any = true;
    }
    if (!any) continue;
    // Back into the map's pixels: each pixel takes the cell its centre falls in.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const px = x + 0.5 - f.origin[0];
        const py = y + 0.5 - f.origin[1];
        const i = Math.floor(px * f.u[0] + py * f.u[1]);
        const j = Math.floor(px * f.v[0] + py * f.v[1]);
        if (i < 0 || j < 0 || i >= cols || j >= rows) continue;
        const cell = filled[j * cols + i];
        if (cell === 1) out[y * width + x] = 1;
        else if (cell === 2 && lining) lining[y * width + x] = 1;
      }
    }
  }
  return out;
}

// ── Openings: what the full ink map shows in a gap ──────────

const inkAt = (map: InkMap, p: Vec2): boolean => {
  const x = Math.floor(p[0]);
  const y = Math.floor(p[1]);
  return x >= 0 && y >= 0 && x < map.width && y < map.height && map.ink[y * map.width + x] === 1;
};

/** Ink within a pixel of a point. */
const inkNear = (map: InkMap, p: Vec2): boolean =>
  inkAt(map, p) ||
  inkAt(map, [p[0] + 1, p[1]]) ||
  inkAt(map, [p[0] - 1, p[1]]) ||
  inkAt(map, [p[0], p[1] + 1]) ||
  inkAt(map, [p[0], p[1] - 1]);

/** Angles a swing is sampled at, from closed towards open, avoiding the wall's own faces and the leaf. */
const SWING_STEPS = 24;

/** The angle of a swing's `k`th sample from the closed door, radians: 10° to 85°. */
const swingAngle = (k: number) => ((10 + (75 * k) / (SWING_STEPS - 1)) * Math.PI) / 180;

/** A unit vector `phi` radians from `closed` towards `open`. */
const turned = (closed: Vec2, open: Vec2, phi: number): Vec2 =>
  add(scale(closed, Math.cos(phi)), scale(open, Math.sin(phi)));

/** A swing read as drawn wide open, opened part way, or broken: its score, and the angle its ink ends at. */
interface Swing {
  readonly score: number;
  readonly end: number;
}

const NO_SWING: Swing = { score: 0, end: 0 };

/**
 * How well a quarter circle about `hinge`, from `closed` (a unit vector along the wall) to `open` (across
 * it), with a radius near `radius`, is drawn, three ways. `open`: the share of sampled angles with ink at
 * one common radius, and the angle its run of ink ends at (a door drawn opened part way, its leaf at that
 * angle). `part`, a door drawn opened part way: a run from the closed door too short to fix a circle's
 * radius counts, and its score is the share of the arc up to its end that's drawn. `broken` once, by
 * text or a dimension: the share drawn of an arc from the closed door to the open one. With `whole`, only
 * the first is read.
 */
function swingScores(
  map: InkMap,
  hinge: Vec2,
  closed: Vec2,
  open: Vec2,
  radius: number,
  whole = false,
): { open: Swing; part: Swing; broken: Swing } {
  const none = { open: NO_SWING, part: NO_SWING, broken: NO_SWING };
  const lo = radius * 0.8;
  const hi = radius * 1.12;
  const hits: number[][] = [];
  let inked = 0;
  for (let k = 0; k < SWING_STEPS; k++) {
    const ray = turned(closed, open, swingAngle(k));
    const found: number[] = [];
    for (let r = lo; r <= hi; r += 0.5) if (inkAt(map, add(hinge, scale(ray, r)))) found.push(r);
    hits.push(found);
    if (found.length) inked++;
  }
  // Too little ink for any swing worth reading, even bridging every other angle.
  if (inked < MIN_ARC / 2) return none;
  // Swings are drawn by hand as often as with compasses. A swing is one unbroken curve: the score is its
  // longest run of angles at one radius, bridging single misses (a faint stretch, a crossing line), so
  // scattered ink that happens to lie at the radius doesn't add up to one. Broken, it runs from the closed
  // door to the open one in two pieces, with text or a dimension across it.
  const tol = 1.5 + 0.04 * radius;
  let best = { run: 0, r: 0, from: 0, to: 0 };
  let broken = { count: 0, r: 0 };
  for (let r = lo; r <= hi; r += 0.5) {
    let run = 0;
    let misses = 0;
    let count = 0;
    let first = -1;
    let last = -1;
    let runs = 0;
    hits.forEach((found, k) => {
      if (found.some((h) => Math.abs(h - r) <= tol)) {
        if (run === 0) runs++;
        run += 1 + misses;
        misses = 0;
        count++;
        if (first < 0) first = k;
        last = k;
        if (run > best.run) best = { run, r, from: k - run + 1, to: k };
      } else if (++misses > 1) {
        run = 0;
        misses = 0;
      }
    });
    if (runs === 2 && first <= 1 && last >= SWING_STEPS - 2 && count > broken.count) broken = { count, r };
  }
  const rms = Math.max(1, SWING_RMS * radius);
  /** How deep a swing's line is along a ray, at most. */
  const deep = Math.max(5, 0.1 * radius);
  /** The ink nearest radius `r` at the angles from `from` to `to`, if it crosses one line at most of them. */
  const inkAlong = (r: number, from: number, to: number): Vec2[] | null => {
    const points: Vec2[] = [];
    // Crossing one line, a line's width deep: hatching (a chimney's masonry, a fill) crosses every ray two
    // or three times through the band of radii, or runs along it, so it has ink at every radius.
    let busy = 0;
    let drawn = 0;
    for (let k = from; k <= to; k++) {
      const found = hits[k]!;
      if (!found.length) continue;
      drawn++;
      if (found.some((h, n) => n > 0 && h - found[n - 1]! > 1.5) || found.length * 0.5 > deep) busy++;
      let h: number | null = null;
      for (const x of found)
        if (Math.abs(x - r) <= tol && (h === null || Math.abs(x - r) < Math.abs(h - r))) h = x;
      if (h !== null) points.push(add(hinge, scale(turned(closed, open, swingAngle(k)), h)));
    }
    return busy > BUSY * drawn ? null : points;
  };
  // And a circle about the hinge: the corner of a box (a window well, a cupboard) bends through the same
  // band of radii, but the circle through it is smaller, or centred well away from the hinge.
  const round = (points: readonly Vec2[]) => {
    const circle = fitCircle(points);
    return (
      !!circle &&
      circle.radius >= 0.75 * radius &&
      circle.radius <= 1.3 * radius &&
      distance(circle.centre, hinge) <= Math.max(3, SWING_CENTRE * radius) &&
      circle.rms <= rms
    );
  };
  const end = swingAngle(best.to);
  const along = inkAlong(best.r, best.from, best.to);
  const out = { ...none };
  if (along && round(along)) out.open = { score: best.run / SWING_STEPS, end };
  if (whole) return out;
  // A door drawn opened part way, from the closed door to its leaf: an arc too short to fix a circle's
  // radius by its bend, so it must keep one distance from a point within a few pixels of the hinge.
  if (
    along &&
    best.from <= 1 &&
    best.run >= MIN_ARC &&
    best.to - best.from < SHORT_ARC &&
    aboutPoint(along, hinge, Math.max(3, 0.05 * radius)) <= rms
  )
    out.part = { score: best.run / (best.to + 1), end };
  if (broken.count >= BROKEN * SWING_STEPS) {
    const points = inkAlong(broken.r, 0, SWING_STEPS - 1);
    if (points && round(points)) out.broken = { score: broken.count / SWING_STEPS, end: Math.PI / 2 };
  }
  return out;
}

/** How far a swing's circle may stand from its hinge, and how far its ink from that circle, as shares of its radius. */
const SWING_CENTRE = 0.2;
const SWING_RMS = 0.017;
/** A door drawn opened part way has a swing of this many samples or more (about 36°), and fewer than `SHORT_ARC` (about 55°). */
const MIN_ARC = 9;
const SHORT_ARC = 14;
/** A swing broken once still has this share of it drawn. */
const BROKEN = 0.6;
/** A swing's rays cross more than one line at no more than this share of its angles. */
const BUSY = 0.5;

/**
 * How far some points are from keeping one distance from a centre within `reach` of `near` (whole pixels):
 * the least rms spread of their distances.
 */
function aboutPoint(points: readonly Vec2[], near: Vec2, reach: number): number {
  if (points.length < 3) return Infinity;
  let least = Infinity;
  const r = Math.floor(reach);
  for (let dx = -r; dx <= r; dx++)
    for (let dy = -r; dy <= r; dy++) {
      if (dx * dx + dy * dy > reach * reach) continue;
      const c: Vec2 = [near[0] + dx, near[1] + dy];
      const d = points.map((p) => distance(p, c));
      const mean = d.reduce((s, v) => s + v, 0) / d.length;
      least = Math.min(least, Math.sqrt(d.reduce((s, v) => s + (v - mean) ** 2, 0) / d.length));
    }
  return least;
}

/** The circle nearest some points (a least-squares fit of x² + y² + Dx + Ey + F = 0), and their rms distance from it. */
function fitCircle(points: readonly Vec2[]): { centre: Vec2; radius: number; rms: number } | null {
  const n = points.length;
  if (n < 3) return null;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;
  for (const p of points) {
    const x = p[0] - mx;
    const y = p[1] - my;
    const z = x * x + y * y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }
  // Centred, the sums of x and y vanish: F = -sz / n, and D, E from the 2×2 system left.
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-9 * Math.max(1, sxx * syy)) return null;
  const d = (-sxz * syy + syz * sxy) / det;
  const e = (-syz * sxx + sxz * sxy) / det;
  const f = -sz / n;
  const r2 = (d * d + e * e) / 4 - f;
  if (!(r2 > 0)) return null;
  const centre: Vec2 = [mx - d / 2, my - e / 2];
  const radius = Math.sqrt(r2);
  const rms = Math.sqrt(points.reduce((s, p) => s + (distance(p, centre) - radius) ** 2, 0) / n);
  return { centre, radius, rms };
}

/** The share of a door leaf drawn: a line from `hinge` along `open` most of `radius` long. */
function leafScore(map: InkMap, hinge: Vec2, open: Vec2, radius: number): number {
  let count = 0;
  const steps = 16;
  for (let k = 0; k < steps; k++)
    if (inkNear(map, add(hinge, scale(open, radius * (0.15 + (0.75 * k) / (steps - 1)))))) count++;
  return count / steps;
}

/**
 * How well a door is drawn hung from a jamb (on the wall's line): its swing, with its leaf or a swing clear
 * enough on its own. The hinge is drawn on the face the door opens towards, or on the wall's middle, and
 * often a little along it; each is tried. The leaf is drawn wide open, or where the swing ends (a door drawn
 * opened 45° or 60°). Unless `whole`, a swing drawn opened part way or broken by text counts too.
 */
function doorScore(
  map: InkMap,
  jamb: Vec2,
  closed: Vec2,
  open: Vec2,
  radius: number,
  thickness: number,
  whole = false,
): number {
  let best = 0;
  for (const across of [thickness / 2, 0])
    for (const along of [0, thickness / 2, -thickness / 2]) {
      const hinge = add(jamb, add(scale(open, across), scale(closed, along)));
      const leaf = (phi: number) => leafScore(map, hinge, turned(closed, open, phi), radius) >= 0.5;
      const swings = swingScores(map, hinge, closed, open, radius, whole);
      const { score: swing, end } = swings.open;
      if (
        swing > best &&
        (swing >= 0.75 ||
          [Math.PI / 2, end, end + Math.PI / 36, end + Math.PI / 18].some(
            (phi) => phi <= Math.PI / 2 && leaf(phi),
          ))
      )
        best = swing;
      if (whole) continue;
      // Opened part way: the leaf where a short swing from the closed door ends. Its score is the share of
      // that arc drawn, a little less sure than a door drawn wide open.
      const part = swings.part;
      if (
        PART_OPEN * part.score > best &&
        [part.end, part.end + Math.PI / 36, part.end + Math.PI / 18].some(leaf)
      )
        best = PART_OPEN * part.score;
      // Broken by text or a dimension: with its leaf drawn wide open.
      const cut = swings.broken;
      if (cut.score > best && leaf(Math.PI / 2)) best = cut.score;
    }
  return best;
}

/** A door drawn opened part way scores this share of one drawn wide open. */
const PART_OPEN = 0.85;

/** A gap in a wall: the wall's line (a point on it and its direction), its thickness, and the gap along it. */
interface GapAt {
  readonly origin: Vec2;
  readonly dir: Vec2;
  readonly thickness: number;
  readonly a: number;
  readonly b: number;
  /** How long the wall runs solid either side of the gap, px: a passage needs real walls both sides. */
  readonly sides: readonly [number, number];
  /**
   * Only what's clearly drawn: a door's swing, or a window's two lines. For a wall that's nothing but
   * openings, found from the walls either end of it.
   */
  readonly strict?: boolean;
  /** Only swings drawn whole: for a wall that's nothing but openings. */
  readonly whole?: boolean;
}

/**
 * What a gap in a wall holds, from the full ink map: a door (a quarter circle swung from a jamb), a window
 * (a line along the wall across the gap), or, if it's no wider than a door and has a real length of wall
 * either side, a passage with nothing drawn in it. Null where the gap holds none of them.
 */
export function openingIn(
  map: InkMap,
  gap: GapAt,
  options: Pick<RecognitionOptions, "minOpening" | "maxOpening" | "maxLeaf">,
  faint: InkMap = map,
): Omit<RecognizedOpening, "offset" | "width"> | null {
  const { origin, dir, thickness, a, b } = gap;
  const w = b - a;
  if (w < options.minOpening || w > options.maxOpening) return null;
  const n = perp(dir);
  const on = (s: number, o = 0): Vec2 => add(origin, add(scale(dir, s), scale(n, o)));
  // Doors: a quarter circle about a jamb on the face it opens towards, as wide as the gap, or two of half
  // that for a double door.
  let door: { score: number; double: boolean; hinge: "start" | "end"; side: "left" | "right" } | null = null;
  for (const side of [1, -1] as const) {
    const open = scale(n, side);
    for (const hinge of ["start", "end"] as const) {
      if (w > options.maxLeaf * 1.1 || w < options.maxLeaf * MIN_LEAF) break;
      const s = hinge === "start" ? a : b;
      const closed = scale(dir, hinge === "start" ? 1 : -1);
      const score = doorScore(faint, on(s), closed, open, w, thickness, gap.whole);
      if (!door || score > door.score)
        door = { score, double: false, hinge, side: side > 0 ? "left" : "right" };
    }
    // A pair's leaves are narrower than the widest single door, and wider than a cupboard's.
    if (w > options.maxLeaf * 1.8 || w < options.maxLeaf * MIN_PAIR) continue;
    const left = doorScore(faint, on(a), dir, open, w / 2, thickness, gap.whole);
    const right = doorScore(faint, on(b), scale(dir, -1), open, w / 2, thickness, gap.whole);
    // Both leaves drawn, though one may be half hidden by a dimension line or a label.
    const pair = Math.min(left, right) >= 0.4 ? (left + right) / 2 : 0;
    if (pair >= 0.6 && (!door || pair >= door.score - 0.05))
      door = { score: pair, double: true, hinge: "start", side: side > 0 ? "left" : "right" };
  }
  // Windows: lines along the wall, within its thickness, across the gap. Two of them (a frame, glazing),
  // or one unbroken: a dashed line marks a change of floor or an open side, not a window.
  const lines = linesAcross(map, on, a, b, thickness);
  const twoLines = lines.filter((l) => l.share >= 0.75).length >= 2;
  const solidLine = lines.some((l) => l.share >= 0.9 && l.breaks <= 2);
  // A door's gap is clear: a window's lines in it win over a swing nearby, unless the swing is plain (a
  // casement window drawn with its swing is still a window).
  if (door && door.score >= 0.55 && !(twoLines && door.score < 0.8)) {
    const { score, ...rest } = door;
    return { category: "door", ...rest, confidence: Math.min(1, 0.4 + score * 0.6) };
  }
  if (twoLines || (solidLine && !gap.strict))
    return {
      category: "window",
      double: false,
      hinge: "start",
      side: "left",
      confidence: twoLines ? 0.9 : 0.7,
    };
  if (!gap.strict && w <= options.maxLeaf * 1.1 && Math.min(...gap.sides) >= ELONGATION * thickness)
    return { category: "passage", double: false, hinge: "start", side: "left", confidence: 0.5 };
  return null;
}

/** Two lines along a stretch, each drawn along most of it, and nothing between: a wall's faces, not a window. */
const facesOnly = (lines: readonly { share: number }[]) =>
  lines.length === 2 && lines.every((l) => l.share >= 0.75);

/**
 * Lines of ink along a gap from `a` to `b`, within a wall's thickness of its line: each with the share of
 * the gap it covers and how often it breaks (stretches of two or more pixels of paper).
 */
function linesAcross(
  map: InkMap,
  on: (s: number, o?: number) => Vec2,
  a: number,
  b: number,
  thickness: number,
): { share: number; breaks: number }[] {
  const w = b - a;
  const steps = Math.max(2, Math.floor(w - 4));
  const profile: { o: number; share: number; breaks: number }[] = [];
  for (let o = -thickness / 2 - 1.5; o <= thickness / 2 + 1.5; o += 0.5) {
    let count = 0;
    let breaks = 0;
    let paper = 0;
    for (let k = 0; k <= steps; k++) {
      if (inkAt(map, on(a + 2 + ((w - 4) * k) / steps, o))) {
        count++;
        if (paper >= 2) breaks++;
        paper = 0;
      } else paper++;
    }
    profile.push({ o, share: count / (steps + 1), breaks });
  }
  // A line is a run of offsets that cover over half the gap; it's as good as its best offset.
  const lines: { share: number; breaks: number }[] = [];
  let run: { share: number; breaks: number } | null = null;
  for (const p of profile) {
    if (p.share >= 0.5) {
      if (!run || p.share > run.share) run = { share: p.share, breaks: p.breaks };
    } else if (run) {
      lines.push(run);
      run = null;
    }
  }
  if (run) lines.push(run);
  return lines;
}

// ── Walls from bands ────────────────────────────────────────

interface Piece {
  /** Unit direction and a point on its centreline. */
  readonly dir: Vec2;
  readonly origin: Vec2;
  /** Offset across, and where it runs along, in a frame shared by its line. */
  readonly thickness: number;
  u0: number;
  u1: number;
  readonly openings: (Omit<RecognizedOpening, "offset" | "width"> & { a: number; b: number })[];
  steady: number;
  /** Pieces on one line share this. */
  readonly line: number;
}

/**
 * The parts of a gap from `a` to `b` along a line (`at` gives a point along it and across it) between
 * solid bits of thick ink across most of a band `thickness` wide: a mullion, a jamb's nib too short to be
 * a band, a corner. Parts narrower than an opening count as solid.
 *
 * A window in a wall drawn hollow has its frame and glass drawn close, so they read as a bar of thick ink
 * thinner than the wall, and its mullions drawn in outline. Where a bar runs along most of a part, the
 * windows are its runs: a mullion breaks it. (A wall drawn solid has solid mullions, and its glass is often
 * drawn broken.)
 */
function gapParts(
  map: InkMap,
  mask: Uint8Array,
  thick: Uint8Array,
  at: (s: number, o?: number) => Vec2,
  a: number,
  b: number,
  thickness: number,
  minOpening: number,
): [number, number][] {
  const inside = (m: Uint8Array, p: Vec2): boolean => {
    const x = Math.floor(p[0]);
    const y = Math.floor(p[1]);
    return x >= 0 && y >= 0 && x < map.width && y < map.height && m[y * map.width + x] === 1;
  };
  const solidAt = (p: Vec2) => inside(mask, p);
  // Drawn hollow: the wall either side is paper filled in, not thick ink.
  const hollow = [a - 1.5, b + 1.5].some((s) => inside(mask, at(s)) && !inside(thick, at(s)));
  const solids: [number, number][] = [];
  let from: number | null = null;
  for (let s = a + 0.5; s < b; s += 1) {
    const solid = solidAt(at(s)) && solidAt(at(s, thickness * 0.4)) && solidAt(at(s, -thickness * 0.4));
    if (solid && from === null) from = s - 0.5;
    if (!solid && from !== null) {
      if (s - 0.5 - from >= 2) solids.push([from, s - 0.5]);
      from = null;
    }
  }
  if (from !== null && b - from >= 2) solids.push([from, b]);
  let edge = a;
  const parts: [number, number][] = [];
  for (const [s0, s1] of [...solids, [b, b] as [number, number]]) {
    if (s0 - edge >= minOpening)
      parts.push(...(hollow ? barRuns(edge, s0) : [[edge, s0] as [number, number]]));
    edge = s1;
  }
  return parts;

  function barRuns(p0: number, p1: number): [number, number][] {
    const barAt = (s: number) => {
      for (let o = -thickness / 2 + 1; o <= thickness / 2 - 1; o += 1) if (solidAt(at(s, o))) return true;
      return false;
    };
    const runs: [number, number][] = [];
    const brk = 2;
    let from: number | null = null;
    let last = p0;
    for (let s = p0 + 0.5; s < p1; s += 1) {
      if (!barAt(s)) continue;
      if (from !== null && s - 0.5 - last >= brk) {
        runs.push([from, last]);
        from = null;
      }
      if (from === null) from = s - 0.5;
      last = s + 0.5;
    }
    if (from !== null) runs.push([from, last]);
    const covered = runs.reduce((sum, [r0, r1]) => sum + r1 - r0, 0);
    if (covered < 0.6 * (p1 - p0)) return [[p0, p1]];
    return runs.filter(([r0, r1]) => r1 - r0 >= minOpening);
  }
}

/**
 * Bands on one line joined into walls: across a pixel or two of nothing, and across doors, windows and
 * passages. A gap is first split at bits of thick ink along the line (a mullion, a jamb's nib too short to
 * be a band), and each part is read on its own; a part that holds nothing readable ends the wall there.
 * Walls shorter than {@link ELONGATION} times their thickness are dropped: short bands count only as parts
 * of a longer wall.
 */
function joinAlong(
  map: InkMap,
  faint: InkMap,
  mask: Uint8Array,
  thick: Uint8Array,
  bands: readonly Band[],
  options: RecognitionOptions,
): Piece[] {
  const items = bands.map((b) => {
    const length = distance(b.start, b.end);
    const dir: Vec2 = [(b.end[0] - b.start[0]) / length, (b.end[1] - b.start[1]) / length];
    return { band: b, dir, length };
  });
  const used = new Set<number>();
  const pieces: Piece[] = [];
  let lines = 0;
  // Longest first, so each line takes its frame from its longest band.
  const order = items.map((_, k) => k).sort((p, q) => items[q]!.length - items[p]!.length);
  for (const k of order) {
    if (used.has(k)) continue;
    const lineId = lines++;
    const { band, dir } = items[k]!;
    const n = perp(dir);
    const origin = band.start;
    const on = (p: Vec2) => dot(sub(p, origin), dir);
    const off = (p: Vec2) => dot(sub(p, origin), n);
    const at = (s: number, o = 0): Vec2 => add(origin, add(scale(dir, s), scale(n, o)));
    const line: { u0: number; u1: number; band: Band }[] = [];
    items.forEach((it, m) => {
      if (used.has(m)) return;
      if (Math.abs(cross(dir, it.dir)) > PARALLEL_SIN) return;
      const t = Math.max(band.thickness, it.band.thickness);
      if (Math.abs(it.band.thickness - band.thickness) > Math.max(2, 0.3 * t)) return;
      const mid: Vec2 = [(it.band.start[0] + it.band.end[0]) / 2, (it.band.start[1] + it.band.end[1]) / 2];
      if (Math.abs(off(mid)) > Math.max(1.5, 0.25 * t)) return;
      const s0 = on(it.band.start);
      const s1 = on(it.band.end);
      line.push({ u0: Math.min(s0, s1), u1: Math.max(s0, s1), band: it.band });
      used.add(m);
    });
    line.sort((p, q) => p.u0 - q.u0);
    const thickness = band.thickness;
    let current: Piece | null = null;
    let steadySum = 0;
    let steadyWeight = 0;
    /** Where the wall last started running solid: its start, or the end of its last opening. */
    let solidFrom = 0;
    const startAt = (u0: number, u1: number) => {
      solidFrom = u0;
      current = { dir, origin, thickness, u0, u1, openings: [], steady: 1, line: lineId };
      steadySum = 0;
      steadyWeight = 0;
    };
    const close = () => {
      const c = current as Piece | null;
      if (c && c.u1 - c.u0 >= ELONGATION * c.thickness) {
        c.steady = steadyWeight ? steadySum / steadyWeight : 1;
        pieces.push(c);
      }
      current = null;
    };
    for (const l of line) {
      const c = current as Piece | null;
      if (c && l.u0 <= c.u1 + JOIN_GAP) {
        c.u1 = Math.max(c.u1, l.u1);
      } else if (c) {
        const parts = gapParts(map, mask, thick, at, c.u1, l.u0, thickness, options.minOpening);
        const read = parts.map(([a, b], k) => {
          const before = k ? a - parts[k - 1]![1] : a - solidFrom;
          const after = k < parts.length - 1 ? parts[k + 1]![0] - b : l.u1 - b;
          const gap = { origin, dir, thickness, a, b, sides: [before, after] as const };
          return { a, b, opening: openingIn(map, gap, options, faint) };
        });
        casements(read, thickness).forEach(({ a, b, opening }) => {
          const cur = current as Piece | null;
          if (opening && cur) {
            cur.openings.push({ ...opening, a, b });
            cur.u1 = b;
          } else {
            if (cur) cur.u1 = a;
            close();
            startAt(b, b);
          }
          solidFrom = b;
        });
        (current as Piece | null)!.u1 = Math.max((current as Piece | null)!.u1, l.u1);
      }
      if (!current) startAt(l.u0, l.u1);
      steadySum += l.band.steady * (l.u1 - l.u0);
      steadyWeight += l.u1 - l.u0;
    }
    close();
  }
  return pieces;
}

/** What a gap's parts hold, in order along it. */
type PartRead = { a: number; b: number; opening: Omit<RecognizedOpening, "offset" | "width"> | null };

/**
 * Casement windows: a run of a gap's parts between mullions thinner than the wall, each a window or a door
 * of one leaf, with two or more of those swings, is one window whose sashes are drawn swung open. (A door
 * with a sidelight has one swing.)
 */
function casements(parts: readonly PartRead[], thickness: number): PartRead[] {
  const out: PartRead[] = [];
  const kind = (p: PartRead) => p.opening?.category;
  const sash = (p: PartRead) => kind(p) === "door" && !p.opening!.double;
  for (let k = 0; k < parts.length; k++) {
    let e = k;
    while (
      e + 1 < parts.length &&
      parts[e + 1]!.a - parts[e]!.b < thickness &&
      [parts[e]!, parts[e + 1]!].every((p) => sash(p) || kind(p) === "window")
    )
      e++;
    const run = parts.slice(k, e + 1);
    if (run.filter(sash).length >= 2)
      out.push({
        a: run[0]!.a,
        b: run[run.length - 1]!.b,
        opening: { category: "window", double: false, hinge: "start", side: "left", confidence: 0.8 },
      });
    else out.push(...run);
    k = e;
  }
  return out;
}

const pointOn = (p: Piece, u: number): Vec2 => add(p.origin, scale(p.dir, u));

/**
 * Pieces lying inside a thicker wall for most of their length, dropped: a window's sill or a heavy line drawn
 * within a wall drawn hollow reads as a thinner band inside it, on a line of its own.
 */
function dropNested(pieces: readonly Piece[]): Piece[] {
  return pieces.filter(
    (p, pi) =>
      !pieces.some((q, qi) => {
        if (qi === pi || Math.abs(cross(p.dir, q.dir)) > PARALLEL_SIN) return false;
        const longer = q.u1 - q.u0 > p.u1 - p.u0;
        if (q.thickness < p.thickness || (q.thickness === p.thickness && !longer)) return false;
        const across = Math.abs(dot(sub(pointOn(p, (p.u0 + p.u1) / 2), q.origin), perp(q.dir)));
        if (across + p.thickness / 2 > q.thickness / 2 + Math.max(2, 0.25 * q.thickness)) return false;
        const a = dot(sub(pointOn(p, p.u0), q.origin), q.dir);
        const b = dot(sub(pointOn(p, p.u1), q.origin), q.dir);
        const overlap = Math.min(Math.max(a, b), q.u1) - Math.max(Math.min(a, b), q.u0);
        return overlap >= 0.8 * (p.u1 - p.u0);
      }),
  );
}

/**
 * Free ends that run on to another wall through nothing but doors and windows, clearly drawn: a door at the
 * end of a wall, up to the wall across it; or, turning the corner, a wall that's only openings between the
 * walls either end of it (an entrance with a window and a door), which gets a piece of its own. Extends
 * `pieces`, `ends`, `joined` and `links` in place.
 */
function runOnThroughOpenings(
  map: InkMap,
  faint: InkMap,
  mask: Uint8Array,
  thick: Uint8Array,
  pieces: Piece[],
  ends: [number, number][],
  joined: [boolean, boolean][],
  links: Set<number>[],
  allowed: ReadonlySet<number>,
  aslant: (p: Piece) => boolean,
  options: RecognitionOptions,
): number[] {
  const added: number[] = [];
  /** The nearest wall a ray meets: its index, the distance to its centreline and to its near face. */
  const meet = (from: Vec2, dir: Vec2, skip: number) => {
    let best: { vi: number; s: number; face: number } | null = null;
    pieces.forEach((v, vi) => {
      if (vi === skip || (!allowed.has(vi) && !added.includes(vi))) return;
      const sin = Math.abs(cross(dir, v.dir));
      if (sin < MIN_JOIN_SIN) return;
      const hit = intersectLines(from, dir, v.origin, v.dir);
      if (!hit || hit.s <= 0) return;
      const [v0, v1] = ends[vi]!;
      if (hit.t < v0 - v.thickness / 2 || hit.t > v1 + v.thickness / 2) return;
      if (!best || hit.s < best.s) best = { vi, s: hit.s, face: hit.s - v.thickness / (2 * sin) };
    });
    return best as { vi: number; s: number; face: number } | null;
  };
  const base = pieces.length;
  for (let wi = 0; wi < base; wi++) {
    // Walls at 45° don't: they only close corners.
    if (!allowed.has(wi) || aslant(pieces[wi]!)) continue;
    const w = pieces[wi]!;
    for (const which of [0, 1] as const) {
      if (joined[wi]![which]) continue;
      const out = which === 0 ? -1 : 1;
      const end = pointOn(w, ends[wi]![which]);
      // The band runs on to its outer face; a wall turning the corner starts from the corner's middle.
      const corner = sub(end, scale(w.dir, (out * w.thickness) / 2));
      const rays = [
        { from: end, dir: scale(w.dir, out), straight: true },
        { from: corner, dir: perp(w.dir), straight: false },
        { from: corner, dir: scale(perp(w.dir), -1), straight: false },
      ];
      for (const ray of rays) {
        const hit = meet(ray.from, ray.dir, wi);
        if (!hit || hit.face < options.minOpening || hit.face > options.maxOpening) continue;
        const at = (s: number, o = 0): Vec2 => add(ray.from, add(scale(ray.dir, s), scale(perp(ray.dir), o)));
        const first = ray.straight ? 0 : w.thickness / 2;
        const parts = gapParts(map, mask, thick, at, first, hit.face, w.thickness, options.minOpening);
        if (!parts.length) continue;
        const openings: Piece["openings"] = [];
        const read = (a: number, b: number) => {
          const gap = {
            origin: ray.from,
            dir: ray.dir,
            thickness: w.thickness,
            a,
            b,
            sides: [0, 0] as const,
          };
          const o = openingIn(map, { ...gap, strict: true, whole: !ray.straight }, options, faint);
          return o && o.category !== "passage" ? { ...o, a, b } : null;
        };
        for (const [a, b] of parts) {
          const o = read(a, b);
          if (!o) break;
          openings.push(o);
        }
        // A door hung short of the wall the ray meets, with wall between that wasn't read as one: a stub too
        // short (a jamb drawn in outline), or a wall with its faces drawn along it but something drawn
        // against them.
        const [a, b] = parts[parts.length - 1]!;
        if (ray.straight && openings.length === parts.length - 1)
          for (let d = 2; b - d - a >= options.minOpening; d++) {
            // Where the stub's end is drawn across the wall.
            let ink = 0;
            for (let o = -w.thickness / 2; o <= w.thickness / 2; o++) if (inkAt(map, at(b - d, o))) ink++;
            if (ink < 0.6 * (w.thickness + 1)) continue;
            if (d > ELONGATION * w.thickness && !facesOnly(linesAcross(map, at, b - d, b, w.thickness)))
              continue;
            const o = read(a, b - d);
            if (o?.category !== "door") continue;
            openings.push(o);
            break;
          }
        if (openings.length < parts.length) continue;
        if (ray.straight) {
          const u = ends[wi]![which];
          for (const o of openings)
            w.openings.push(
              out > 0
                ? { ...o, a: u + o.a, b: u + o.b }
                : {
                    ...o,
                    a: u - o.b,
                    b: u - o.a,
                    hinge: o.hinge === "start" ? "end" : "start",
                    side: o.side === "left" ? "right" : "left",
                  },
            );
          ends[wi]![which] = u + out * hit.s;
        } else {
          // Found from both its ends: keep the first.
          const twin = pieces.slice(base).some((p, k) => {
            const [p0, p1] = ends[base + k]!;
            return (
              Math.abs(cross(p.dir, ray.dir)) <= PARALLEL_SIN &&
              closestPointOnSegment(ray.from, pointOn(p, p0), pointOn(p, p1)).distance <= w.thickness
            );
          });
          if (!twin) {
            const k = pieces.length;
            pieces.push({
              dir: ray.dir,
              origin: ray.from,
              thickness: w.thickness,
              u0: 0,
              u1: hit.s,
              openings,
              steady: 1,
              line: -1 - k,
            });
            ends.push([0, hit.s]);
            joined.push([true, true]);
            links.push(new Set([wi, hit.vi]));
            links[wi]!.add(k);
            links[hit.vi]!.add(k);
            added.push(k);
          }
          ends[wi]![which] -= (out * w.thickness) / 2;
        }
        joined[wi]![which] = true;
        if (ray.straight) {
          links[wi]!.add(hit.vi);
          links[hit.vi]!.add(wi);
        }
        break;
      }
    }
  }
  return added;
}

/**
 * Each end carried to the centreline of the wall it meets: an L corner, or the wall a T ends on. Gives the
 * pieces' new ends, which ends joined, the pieces each touches, and the piece each end joined.
 */
function joinEnds(
  pieces: readonly Piece[],
  minOpening: number,
): {
  ends: [number, number][];
  joined: [boolean, boolean][];
  links: Set<number>[];
  onto: [number | null, number | null][];
} {
  const ends = pieces.map((p) => [p.u0, p.u1] as [number, number]);
  const joined = pieces.map(() => [false, false] as [boolean, boolean]);
  const links = pieces.map(() => new Set<number>());
  const onto = pieces.map(() => [null, null] as [number | null, number | null]);
  // Hatching packs bands close and runs them short of each other: only walls clear of it run on.
  const packed = crowdedOf(
    pieces,
    pieces.map((p) => [p.u0, p.u1]),
  );
  pieces.forEach((w, wi) => {
    for (const which of [0, 1] as const) {
      const u = which === 0 ? w.u0 : w.u1;
      let best: { u: number; delta: number; vi: number } | null = null;
      pieces.forEach((v, vi) => {
        if (vi === wi) return;
        const sin = Math.abs(cross(w.dir, v.dir));
        if (sin < MIN_JOIN_SIN) return;
        const hit = intersectLines(w.origin, w.dir, v.origin, v.dir);
        if (!hit) return;
        const tol = Math.max(2, 0.5 * Math.max(w.thickness, v.thickness));
        // Positive: past the end, outwards. An end short of a wall by less than an opening runs on to it.
        const delta = which === 0 ? u - hit.s : hit.s - u;
        const short = delta > 0 && !packed[wi] && !packed[vi] ? Math.max(tol, 0.75 * minOpening) : tol;
        if (Math.abs(delta) > v.thickness / (2 * sin) + short) return;
        const reach = w.thickness / (2 * sin) + tol;
        if (hit.t < v.u0 - reach || hit.t > v.u1 + reach) return;
        const other = which === 0 ? w.u1 : w.u0;
        if (which === 0 ? hit.s >= other : hit.s <= other) return;
        if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { u: hit.s, delta, vi };
      });
      if (best) {
        const found = best as { u: number; vi: number };
        ends[wi]![which] = found.u;
        joined[wi]![which] = true;
        onto[wi]![which] = found.vi;
        links[wi]!.add(found.vi);
        links[found.vi]!.add(wi);
      }
    }
  });
  return { ends, joined, links, onto };
}

/**
 * Crowded walls: another parallel wall runs alongside within a few thicknesses. Plans space parallel walls a
 * room or a closet apart; hatching and shading pack bands together.
 */
function crowdedOf(pieces: readonly Piece[], ends: readonly (readonly [number, number])[]): boolean[] {
  const crowded = pieces.map(() => false);
  pieces.forEach((w, wi) =>
    pieces.forEach((v, vi) => {
      if (vi <= wi || Math.abs(cross(w.dir, v.dir)) > PARALLEL_SIN) return;
      // With paper between them: a band against a wall's face is part of the same mass.
      const gap = Math.abs(dot(sub(v.origin, w.origin), perp(w.dir)));
      if (gap > CROWDED * Math.max(w.thickness, v.thickness) || gap < (w.thickness + v.thickness) / 2 + 2)
        return;
      const [a0, a1] = ends[wi]!;
      const along = (u: number) => dot(sub(pointOn(v, u), w.origin), w.dir);
      const b0 = Math.min(along(ends[vi]![0]), along(ends[vi]![1]));
      const b1 = Math.max(along(ends[vi]![0]), along(ends[vi]![1]));
      if (Math.min(a1, b1) - Math.max(a0, b0) < 0.5 * Math.min(a1 - a0, b1 - b0)) return;
      // By lines of about its weight: a shelf drawn fine beside a wall doesn't crowd it.
      if (v.thickness >= 0.5 * w.thickness) crowded[wi] = true;
      if (w.thickness >= 0.5 * v.thickness) crowded[vi] = true;
    }),
  );
  return crowded;
}

/** Door swings are read from an ink map this sensitive (tracing uses 0.3): they're often drawn light. */
export const FAINT_INK = 0.15;

/**
 * Finds the walls drawn in a picture, given its luminance (0 black to 255 white, one byte a pixel): its
 * ink map and a fainter one for door swings, then {@link recognizePlan}.
 */
export function recognizePicture(
  luminance: Uint8Array,
  width: number,
  height: number,
  options: RecognitionOptions,
): Recognition {
  const map = inkMap(luminance, width, height);
  const faint = inkMap(luminance, width, height, FAINT_INK);
  return recognizePlan(map, options, { faint });
}

/**
 * Finds the walls drawn in an ink map, with their doors and windows: see the module comment. `angle`, if
 * given, is the drawing's direction (radians); otherwise it's found from the walls' edges.
 */
export function recognizePlan(
  map: InkMap,
  options: RecognitionOptions,
  { angle, faint = map }: { angle?: number; faint?: InkMap } = {},
): Recognition {
  const { width, height } = map;
  const thick = thickInk(map, options.minThickness);
  let theta = angle ?? mainDirection(thick, width, height);
  // Walls drawn hollow are filled in, so from here on they read like walls drawn solid.
  // Heavier ink drawn against a hollow wall's face (a closet's lining) isn't a wall of its own.
  const lining = new Uint8Array(width * height);
  const mask = hollowWalls(map, thick, theta, options, lining);
  const aslant = hollowWalls(map, thick, theta + Math.PI / 4, options, lining);
  for (let i = 0; i < mask.length; i++) if (!mask[i] && ((thick[i] && !lining[i]) || aslant[i])) mask[i] = 1;
  let bands = [
    ...bandsAlong(mask, width, height, theta, options),
    ...bandsAlong(mask, width, height, theta + Math.PI / 2, options),
  ];
  // The direction to a hundredth of a degree from how the long bands found lean, then once more along it.
  if (angle === undefined) {
    const leans = bands
      .filter((b) => distance(b.start, b.end) >= 10 * b.thickness)
      .map((b) => ({ lean: b.lean, weight: distance(b.start, b.end) }))
      .sort((p, q) => p.lean - q.lean);
    const total = leans.reduce((sum, l) => sum + l.weight, 0);
    let acc = 0;
    let delta = 0;
    for (const l of leans) {
      acc += l.weight;
      if (acc >= total / 2) {
        delta = l.lean;
        break;
      }
    }
    if (Math.abs(delta) > (0.02 * Math.PI) / 180 && Math.abs(delta) < (2 * Math.PI) / 180) {
      theta += delta;
      bands = [
        ...bandsAlong(mask, width, height, theta, options),
        ...bandsAlong(mask, width, height, theta + Math.PI / 2, options),
      ];
    }
  }
  bands.push(
    ...bandsAlong(mask, width, height, theta + Math.PI / 4, options),
    ...bandsAlong(mask, width, height, theta - Math.PI / 4, options),
  );
  // A band along the picture's edge is the scanner's dark margin, not a wall.
  const atEdge = (p: Vec2, t: number) => Math.min(p[0], p[1], width - p[0], height - p[1]) <= t / 2 + 2;
  bands = bands.filter((b) => !(atEdge(b.start, b.thickness) && atEdge(b.end, b.thickness)));
  const found = dropNested(joinAlong(map, faint, mask, thick, bands, options));

  // Walls at 45° (a bay, a corner cut off) are kept only where they close a corner between walls along the
  // drawing's axes, aren't crowded, and are drawn: mostly solid, and twice as long as a wall must be. Hatching,
  // a perspective's shading and stair breaks run at 45° too, and corners read aslant leave short blobs.
  const axis: Vec2 = [Math.cos(theta), Math.sin(theta)];
  const diagonal = (p: Piece) => Math.abs(Math.abs(dot(p.dir, axis)) - Math.SQRT1_2) < 0.2;
  const read = joinEnds(found, options.minOpening);
  const readCrowded = crowdedOf(found, read.ends);
  const pieces = found.filter((p, k) => {
    if (!diagonal(p)) return true;
    const length = p.u1 - p.u0;
    const open = p.openings.reduce((sum, o) => sum + (o.b - o.a), 0);
    return (
      length >= 2 * ELONGATION * p.thickness &&
      open <= 0.5 * length &&
      !readCrowded[k] &&
      read.onto[k]!.every((m) => m !== null && !diagonal(found[m]!))
    );
  });
  const { ends, joined, links } = joinEnds(pieces, options.minOpening);
  const crowded = crowdedOf(pieces, ends);

  // The plan: the drawing of walls joined at corners and T junctions that looks most like one, and other
  // groups within its box. A group weighs its solid wall of steady thickness that isn't crowded, by length
  // and by thickness twice over: by area, and by how surely it's a wall (a frame's rules and a shelf are
  // long and thin). Walls that cross don't link groups: hatching crosses itself, plans rarely do.
  const group = new Int32Array(pieces.length).fill(-1);
  const groups: { members: number[]; length: number }[] = [];
  pieces.forEach((_, start) => {
    if (group[start] !== -1) return;
    const members: number[] = [];
    const stack = [start];
    group[start] = groups.length;
    while (stack.length) {
      const k = stack.pop()!;
      members.push(k);
      for (const m of links[k]!)
        if (group[m] === -1) {
          group[m] = groups.length;
          stack.push(m);
        }
    }
    // Solid wall only: what's read as openings in it is a guess.
    const solid = (k: number) =>
      ends[k]![1] - ends[k]![0] - pieces[k]!.openings.reduce((sum, o) => sum + (o.b - o.a), 0);
    const length = members.reduce(
      (s, k) => s + (crowded[k] ? 0 : solid(k) * pieces[k]!.steady * pieces[k]!.thickness ** 2),
      0,
    );
    groups.push({ members, length });
  });
  // Groups with walls within a door leaf of each other are one drawing: a plan's walls come apart into
  // groups where a fireplace, a stair or a doubtful junction breaks them. The plan is the drawing weighing
  // most, by the share of its walls that aren't crowded (a perspective's hatching adds up, but crowds itself),
  // and its biggest group the main one.
  const margin = options.maxLeaf;
  const segment = (k: number) =>
    [pointOn(pieces[k]!, ends[k]![0]), pointOn(pieces[k]!, ends[k]![1])] as const;
  const near = (k: number, m: number) => {
    const [a0, a1] = segment(k);
    const [b0, b1] = segment(m);
    if (intersectSegments(a0, a1, b0, b1)) return true;
    return (
      Math.min(
        closestPointOnSegment(a0, b0, b1).distance,
        closestPointOnSegment(a1, b0, b1).distance,
        closestPointOnSegment(b0, a0, a1).distance,
        closestPointOnSegment(b1, a0, a1).distance,
      ) <= margin
    );
  };
  const drawingOf = groups.map((_, g) => g);
  const rootOf = (g: number): number => (drawingOf[g] === g ? g : (drawingOf[g] = rootOf(drawingOf[g]!)));
  for (let k = 0; k < pieces.length; k++)
    for (let m = k + 1; m < pieces.length; m++) {
      const gk = rootOf(group[k]!);
      const gm = rootOf(group[m]!);
      if (gk !== gm && near(k, m)) drawingOf[gk] = gm;
    }
  const totals = new Map<number, number>();
  const counts = new Map<number, [number, number]>();
  groups.forEach((g, gi) => {
    const r = rootOf(gi);
    totals.set(r, (totals.get(r) ?? 0) + g.length);
    const [n, packed] = counts.get(r) ?? [0, 0];
    counts.set(r, [n + g.members.length, packed + g.members.filter((k) => crowded[k]).length]);
  });
  for (const [r, [n, packed]] of counts) totals.set(r, totals.get(r)! * (1 - packed / n));
  let mainIndex = -1;
  groups.forEach((g, gi) => {
    if (mainIndex < 0) return void (mainIndex = gi);
    const [a, b] = [totals.get(rootOf(gi))!, totals.get(rootOf(mainIndex))!];
    if (a > b || (a === b && g.length > groups[mainIndex]!.length)) mainIndex = gi;
  });
  if (mainIndex < 0) return { walls: [], angle: theta, bounds: null };
  const main = groups[mainIndex]!;
  const plan = rootOf(mainIndex);
  const box = (members: readonly number[]) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const k of members)
      for (const p of [pointOn(pieces[k]!, ends[k]![0]), pointOn(pieces[k]!, ends[k]![1])]) {
        x0 = Math.min(x0, p[0]);
        y0 = Math.min(y0, p[1]);
        x1 = Math.max(x1, p[0]);
        y1 = Math.max(y1, p[1]);
      }
    return [x0, y0, x1, y1] as const;
  };
  // The plan, and other groups within its box (a kitchen island, a closet standing free).
  const [mx0, my0, mx1, my1] = box(groups.flatMap((g, gi) => (rootOf(gi) === plan ? g.members : [])));
  const kept = groups.filter((g, gi) => {
    if (rootOf(gi) === plan) return true;
    const [x0, y0, x1, y1] = box(g.members);
    const inside = x0 >= mx0 - margin && y0 >= my0 - margin && x1 <= mx1 + margin && y1 <= my1 + margin;
    return inside;
  });
  // Walls of the plan that run on through openings, found only among its own walls, so nothing joins
  // the plan to what's around it on the page.
  const allowed = new Set(kept.flatMap((g) => g.members));
  main.members.push(
    ...runOnThroughOpenings(map, faint, mask, thick, pieces, ends, joined, links, allowed, diagonal, options),
  );

  const walls: RecognizedWall[] = [];
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (const g of kept) {
    for (const k of g.members) {
      const p = pieces[k]!;
      const [u0, u1] = ends[k]!;
      if (u1 - u0 < 2 * JOIN_GAP) continue;
      const start = pointOn(p, u0);
      const end = pointOn(p, u1);
      for (const q of [start, end]) {
        bx0 = Math.min(bx0, q[0]);
        by0 = Math.min(by0, q[1]);
        bx1 = Math.max(bx1, q[0]);
        by1 = Math.max(by1, q[1]);
      }
      const free = (joined[k]![0] ? 0 : 1) + (joined[k]![1] ? 0 : 1);
      let confidence = [1, 0.85, 0.6][free]!;
      if (p.steady < 0.75) confidence *= 0.8;
      if (u1 - u0 < 4 * p.thickness) confidence *= 0.8;
      if (g !== main) confidence *= 0.75;
      if (crowded[k]) confidence *= 0.6;
      walls.push({
        start,
        end,
        thickness: p.thickness,
        confidence,
        openings: p.openings
          .filter((o) => o.a >= u0 && o.b <= u1)
          .map(({ a, b, ...o }) => ({ ...o, offset: (a + b) / 2 - u0, width: b - a })),
      });
    }
  }
  return {
    walls: snapEnds(walls),
    angle: theta,
    bounds: walls.length
      ? [
          [bx0, by0],
          [bx1, by1],
        ]
      : null,
  };
}

/** Ends within half a pixel of each other made identical, so walls join exactly. */
function snapEnds(walls: RecognizedWall[]): RecognizedWall[] {
  const points: Vec2[] = [];
  const snap = (p: Vec2): Vec2 => {
    for (const q of points) if (distance(p, q) <= 0.5) return q;
    points.push(p);
    return p;
  };
  return walls.map((w) => ({ ...w, start: snap(w.start), end: snap(w.end) }));
}
