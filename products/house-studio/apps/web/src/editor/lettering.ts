import type { Vec2 } from "@keystone/geometry";
import { GLYPH_CHARS, GLYPHS, GRID, glyphGrid } from "./glyphs";
import { PLAN_WORDS, roomPhrases } from "./roomNames";

/**
 * Reading a plan's lettering (M4 slice 5, ADR 0016): the dimension strings and room names drawn in a
 * picture of a floor plan, found in its ink with no model, no server and no text-recognition library.
 *
 * 1. Long straight runs of ink (walls, dimension and extension lines, underlines) are taken out, so letters
 *    touching them stand alone; what's left is split into connected pieces.
 * 2. Pieces the size of a letter are chained into lines of lettering: side by side, about as tall, on one
 *    baseline. Plans letter along the page and up it (dimensions along a vertical line), and sometimes
 *    down it, so lines are read in all three directions.
 * 3. Each piece of a line is a character, a mark (foot or inch marks, a hyphen, a full stop) or a smaller
 *    character (a fraction's digits), told apart by size and place in the line. Characters are compared
 *    with single-stroke letterforms (`glyphs.ts`) fitted to their box: each gets a cost for every letter
 *    and digit.
 * 4. A line is read whole, as a dimension (feet and inches, or millimetres), a room's size (two dimensions
 *    with an x between), or words from a plan's vocabulary (`roomNames.ts`). The grammar and the vocabulary
 *    decide between letters drawn alike (O and 0, B and 8, I and 1, S and 5), so lettering is read only
 *    where it makes sense.
 *
 * Everything is in the ink map's pixels.
 */

/** A dimension string read from a plan. */
export interface ReadDimension {
  /** As lettered, normalised: `12'-6"`, `7'-6 1/2"`, `3600`. */
  readonly text: string;
  /** Its value, mm. */
  readonly mm: number;
  /** Whether it was lettered in feet and inches or in millimetres or metres. */
  readonly units: "imperial" | "metric";
  /** The direction it reads along: its dimension line runs that way. */
  readonly along: "x" | "y";
  /** Its box, px: x0, y0, x1, y1. */
  readonly box: readonly [number, number, number, number];
  /** Cap height of its lettering, px. */
  readonly height: number;
  /** From 0 to 1: how well its characters match. */
  readonly confidence: number;
}

/** A room's name read from a plan. */
export interface ReadRoomName {
  /** The name a room takes from it (`roomNames.ts`): "Living room". */
  readonly name: string;
  /** As lettered: "LIVING ROOM". */
  readonly text: string;
  /** The middle of its lettering, px. */
  readonly at: Vec2;
  readonly box: readonly [number, number, number, number];
  readonly height: number;
  readonly confidence: number;
}

/** What was read in a plan's lettering. */
export interface Lettering {
  readonly dimensions: readonly ReadDimension[];
  readonly rooms: readonly ReadRoomName[];
  /** Boxes of every line of lettering read as something, px: what dimension lines must look past. */
  readonly boxes: readonly (readonly [number, number, number, number])[];
}

// ── Ink for lettering ───────────────────────────────────────

/** Lettering is ink at least this much darker than the paper around it: darker than walls need, so letters a pixel apart stay apart. */
const LETTERING_CONTRAST = 0.45;

/**
 * Ink for reading lettering: like the ink map (a local mean over a window a sixteenth of the picture wide),
 * but darker and with no closing, so a scan's blur doesn't fatten letters into each other.
 */
export function letteringInk(luminance: Uint8Array, width: number, height: number): Uint8Array {
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += luminance[y * width + x]!;
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1]! + row;
    }
  }
  const half = Math.max(8, Math.round(Math.max(width, height) / 16));
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const sum =
        integral[y1 * (width + 1) + x1]! -
        integral[y0 * (width + 1) + x1]! -
        integral[y1 * (width + 1) + x0]! +
        integral[y0 * (width + 1) + x0]!;
      if (luminance[y * width + x]! < (sum / ((x1 - x0) * (y1 - y0))) * (1 - LETTERING_CONTRAST))
        out[y * width + x] = 1;
    }
  }
  return out;
}

// ── Pieces of ink ────────────────────────────────────────────

interface Piece {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  count: number;
  /** Its pixels with paper (or another piece) beside them. */
  edge: number;
}

/** Connected pieces of ink (8-connected): a label per pixel (0 for paper) and each piece's box and size. */
function pieces(ink: Uint8Array, width: number, height: number): { labels: Int32Array; list: Piece[] } {
  const labels = new Int32Array(width * height);
  const parent: number[] = [0];
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]!]!;
      a = parent[a]!;
    }
    return a;
  };
  const union = (a: number, b: number): number => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return ra;
    if (ra < rb) {
      parent[rb] = ra;
      return ra;
    }
    parent[ra] = rb;
    return rb;
  };
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!ink[row + x]) continue;
      let l = 0;
      const join = (n: number) => {
        if (!n) return;
        l = l ? union(l, n) : n;
      };
      if (x > 0) join(labels[row + x - 1]!);
      if (y > 0) {
        const up = row - width + x;
        if (x > 0) join(labels[up - 1]!);
        join(labels[up]!);
        if (x + 1 < width) join(labels[up + 1]!);
      }
      if (!l) {
        l = parent.length;
        parent.push(l);
      }
      labels[row + x] = l;
    }
  }
  const compact = new Int32Array(parent.length);
  const list: Piece[] = [];
  for (let i = 1; i < parent.length; i++) {
    const r = find(i);
    if (!compact[r]) {
      list.push({ x0: Infinity, y0: Infinity, x1: -1, y1: -1, count: 0, edge: 0 });
      compact[r] = list.length;
    }
    compact[i] = compact[r]!;
  }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const l = labels[i]!;
      if (!l) continue;
      const c = compact[l]!;
      labels[i] = c;
      const p = list[c - 1]!;
      if (x < p.x0) p.x0 = x;
      if (x > p.x1) p.x1 = x;
      if (y < p.y0) p.y0 = y;
      if (y > p.y1) p.y1 = y;
      p.count++;
    }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const l = labels[i]!;
      if (!l) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === width - 1 ||
        y === height - 1 ||
        labels[i - 1] !== l ||
        labels[i + 1] !== l ||
        labels[i - width] !== l ||
        labels[i + width] !== l
      )
        list[l - 1]!.edge++;
    }
  return { labels, list };
}

/** Ink that's part of a straight run along x or y at least `run` px long. */
export function longRuns(ink: Uint8Array, width: number, height: number, run: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const on = x < width && ink[y * width + x];
      if (on && start < 0) start = x;
      else if (!on && start >= 0) {
        if (x - start >= run) out.fill(1, y * width + start, y * width + x);
        start = -1;
      }
    }
  }
  for (let x = 0; x < width; x++) {
    let start = -1;
    for (let y = 0; y <= height; y++) {
      const on = y < height && ink[y * width + x];
      if (on && start < 0) start = y;
      else if (!on && start >= 0) {
        if (y - start >= run) for (let k = start; k < y; k++) out[k * width + x] = 1;
        start = -1;
      }
    }
  }
  return out;
}

/** Lettering is at least this tall, px; anything smaller is speckle or too small to read. */
const MIN_HEIGHT = 9;
/** And at most this tall, px: bigger is a title, which names no room. */
const MAX_HEIGHT = 90;

/**
 * The usual height of lettering in a picture, px: the median of pieces the size of a letter that have
 * another beside them, about as tall and on the same line. Long lines are taken out at a few times this.
 */
function letteringHeight(list: readonly Piece[], index: PieceIndex): number | null {
  const heights: number[] = [];
  for (const p of list) {
    const h = p.y1 - p.y0 + 1;
    const w = p.x1 - p.x0 + 1;
    if (h < MIN_HEIGHT || h > MAX_HEIGHT || w > 1.5 * h || p.count < 6) continue;
    const near = index.query(p.x1 + 1, p.y0, p.x1 + h, p.y1);
    if (
      near.some((j) => {
        const q = list[j]!;
        const qh = q.y1 - q.y0 + 1;
        return q !== p && q.x0 > p.x1 && Math.abs(qh - h) <= 0.2 * h && Math.abs(q.y1 - p.y1) <= 0.15 * h;
      })
    )
      heights.push(h);
  }
  if (heights.length < 6) return null;
  heights.sort((a, b) => a - b);
  return heights[heights.length >> 1]!;
}

/** Pieces by where they are, for finding their neighbours. */
class PieceIndex {
  private readonly cells = new Map<number, number[]>();
  private static readonly SIZE = 48;
  constructor(private readonly list: readonly Piece[]) {
    list.forEach((p, i) => {
      for (let cy = Math.floor(p.y0 / PieceIndex.SIZE); cy <= Math.floor(p.y1 / PieceIndex.SIZE); cy++)
        for (let cx = Math.floor(p.x0 / PieceIndex.SIZE); cx <= Math.floor(p.x1 / PieceIndex.SIZE); cx++) {
          const key = cy * 100_000 + cx;
          const cell = this.cells.get(key);
          if (cell) cell.push(i);
          else this.cells.set(key, [i]);
        }
    });
  }
  /** Pieces whose box meets the box from (x0, y0) to (x1, y1), each once. */
  query(x0: number, y0: number, x1: number, y1: number): number[] {
    const out = new Set<number>();
    const s = PieceIndex.SIZE;
    for (let cy = Math.floor(Math.min(y0, y1) / s); cy <= Math.floor(Math.max(y0, y1) / s); cy++)
      for (let cx = Math.floor(Math.min(x0, x1) / s); cx <= Math.floor(Math.max(x0, x1) / s); cx++)
        for (const i of this.cells.get(cy * 100_000 + cx) ?? []) {
          const p = this.list[i]!;
          if (p.x1 >= Math.min(x0, x1) && p.x0 <= Math.max(x0, x1) && p.y1 >= Math.min(y0, y1))
            if (p.y0 <= Math.max(y0, y1)) out.add(i);
        }
    return [...out];
  }
}

// ── Reading directions ───────────────────────────────────────

/** Which way a line of lettering reads: along the page, up it (turned a quarter left) or down it. */
type Direction = 0 | 1 | 2;
const DIRECTIONS: readonly Direction[] = [0, 1, 2];

/** A box in a line's own frame: u along the reading direction, v down across it (both inclusive px). */
interface Frame {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

function frameOf(p: Piece, d: Direction): Frame {
  if (d === 0) return { u0: p.x0, u1: p.x1, v0: p.y0, v1: p.y1 };
  if (d === 1) return { u0: -p.y1, u1: -p.y0, v0: p.x0, v1: p.x1 };
  return { u0: p.y0, u1: p.y1, v0: -p.x1, v1: -p.x0 };
}

/** The picture's box covering a box in a frame. */
function pictureBox(f: Frame, d: Direction): [number, number, number, number] {
  if (d === 0) return [f.u0, f.v0, f.u1, f.v1];
  if (d === 1) return [f.v0, -f.u1, f.v1, -f.u0];
  return [-f.v1, f.u0, -f.v0, f.u1];
}

/** The pixel under a point of a frame (continuous coordinates), as an index, or -1 off the picture. */
function pixelAt(u: number, v: number, d: Direction, width: number, height: number): number {
  const fu = Math.floor(u);
  const fv = Math.floor(v);
  const x = d === 0 ? fu : d === 1 ? fv : -fv;
  const y = d === 0 ? fv : d === 1 ? -fu : fu;
  return x < 0 || y < 0 || x >= width || y >= height ? -1 : y * width + x;
}

// ── Characters ──────────────────────────────────────────────

/** What a piece of a line is. */
type TokenKind = "glyph" | "thin" | "small" | "mark";

interface Token {
  /** Pieces, by label (1-based). */
  readonly labels: number[];
  frame: Frame;
  kind: TokenKind;
  /** For a mark: `'`, `"`, `-` or `.`. */
  mark?: string;
  /** For characters: a cost per class in {@link CLASSES}, 0 a perfect match. */
  costs?: Float32Array;
  /** Its stroke width, px, where it's part of a character split apart. */
  stroke?: number;
}

/** A token's stroke width, px: twice its ink's area over its edge. */
function strokeOf(t: Token, list: readonly Piece[]): number {
  if (t.stroke !== undefined) return t.stroke;
  let area = 0;
  let edge = 0;
  for (const l of t.labels) {
    area += list[l - 1]!.count;
    edge += list[l - 1]!.edge;
  }
  return edge ? Math.max(1, (2 * area) / edge) : 1;
}

/** Every character class a token can be: the glyphs' characters. */
const CLASSES: readonly string[] = GLYPH_CHARS;
const CLASS = new Map(CLASSES.map((c, i) => [c, i]));
const LETTERS = CLASSES.map((c, i) => (/[A-Z&]/.test(c) ? i : -1)).filter((i) => i >= 0);

/** The cost of a character that's a bare stroke being a 1 or an I, and of it being anything else. */
const THIN_COST = 0.12;

/** Characters narrower than this share of their height (or not much wider than a stroke) are a bare stroke. */
const THIN = 0.22;

/** How far a character's width may be from a glyph's before it costs, as a ratio. */
const WIDTH_SLACK = 1.3;
/** What a doubling of width beyond that costs. */
const WIDTH_COST = 0.45;

/** A test for a token's own pieces' labels: most tokens are one piece. */
function ownLabels(labels: readonly number[]): (label: number) => boolean {
  if (labels.length === 1) {
    const only = labels[0]!;
    return (l) => l === only;
  }
  const set = new Set(labels);
  return (l) => set.has(l);
}

/** A character's ink sampled on the comparison grid, blurred and of unit length. */
function tokenGrid(t: Token, d: Direction, labels: Int32Array, width: number, height: number): Float32Array {
  const { u0, u1, v0, v1 } = t.frame;
  const fw = u1 - u0 + 1;
  const fh = v1 - v0 + 1;
  const own = ownLabels(t.labels);
  const grid = new Float32Array(GRID * GRID);
  // Each cell sampled at 3 × 3 points: a sample's pixel index is its column's part plus its row's.
  const n = 3 * GRID;
  const along = new Float64Array(n);
  const across = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const u = Math.floor(u0 + ((k + 0.5) / n) * fw);
    const v = Math.floor(v0 + ((k + 0.5) / n) * fh);
    // x and y of the pixel under (u, v): d 0 (u, v), d 1 (v, -u), d 2 (-v, u).
    const [xu, yu] = d === 0 ? [u, 0] : d === 1 ? [0, -u] : [0, u];
    const [xv, yv] = d === 0 ? [0, v] : d === 1 ? [v, 0] : [-v, 0];
    along[k] = d === 0 ? (xu >= 0 && xu < width ? xu : NaN) : yu >= 0 && yu < height ? yu * width : NaN;
    across[k] = d === 0 ? (yv >= 0 && yv < height ? yv * width : NaN) : xv >= 0 && xv < width ? xv : NaN;
  }
  for (let gy = 0; gy < GRID; gy++)
    for (let gx = 0; gx < GRID; gx++) {
      let hits = 0;
      for (let sy = 0; sy < 3; sy++) {
        const row = across[gy * 3 + sy]!;
        for (let sx = 0; sx < 3; sx++) {
          const i = row + along[gx * 3 + sx]!;
          if (i === i && own(labels[i]!)) hits++;
        }
      }
      grid[gy * GRID + gx] = hits / 9;
    }
  return unit(blur(grid));
}

/** A grid blurred by a 3 × 3 binomial kernel. */
function blur(g: Float32Array): Float32Array {
  const out = new Float32Array(g.length);
  const k = [1, 2, 1];
  for (let y = 0; y < GRID; y++)
    for (let x = 0; x < GRID; x++) {
      let s = 0;
      let w = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy < 0 || xx < 0 || yy >= GRID || xx >= GRID) continue;
          const kw = k[dy + 1]! * k[dx + 1]!;
          s += g[yy * GRID + xx]! * kw;
          w += kw;
        }
      out[y * GRID + x] = s / w;
    }
  return out;
}

function unit(g: Float32Array): Float32Array {
  let n = 0;
  for (const v of g) n += v * v;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < g.length; i++) g[i]! /= n;
  return g;
}

/** Glyph grids by glyph, box shape and stroke, made as they're needed. */
class GlyphCache {
  private readonly grids = new Map<number, Float32Array>();
  get(glyph: number, aspect: number, stroke: number): Float32Array {
    // Shapes within a tenth and strokes within a twenty-fifth of the height look alike on the grid.
    const a = Math.min(40, Math.max(1, Math.round(aspect * 10)));
    const s = Math.min(10, Math.max(1, Math.round(stroke * 25)));
    const key = (glyph * 64 + a) * 16 + s;
    let g = this.grids.get(key);
    if (!g) {
      g = unit(blur(glyphGrid(GLYPHS[glyph]!, a / 10, s / 25)));
      this.grids.set(key, g);
    }
    return g;
  }
}

/** Costs of a character being each class: how unlike each glyph its ink is, and how much wider or narrower. */
function characterCosts(
  t: Token,
  d: Direction,
  labels: Int32Array,
  list: readonly Piece[],
  width: number,
  height: number,
  cache: GlyphCache,
): Float32Array {
  const costs = new Float32Array(CLASSES.length).fill(1);
  const fw = t.frame.u1 - t.frame.u0 + 1;
  const fh = t.frame.v1 - t.frame.v0 + 1;
  const stroke = strokeOf(t, list);
  const grid = tokenGrid(t, d, labels, width, height);
  if (t.kind === "thin" || fw <= Math.max(THIN * fh, 1.6 * stroke + 1)) {
    t.kind = t.kind === "small" ? "small" : "thin";
    costs[CLASS.get("1")!] = THIN_COST;
    costs[CLASS.get("I")!] = THIN_COST;
    return costs;
  }
  const aspect = fw / fh;
  GLYPHS.forEach((glyph, gi) => {
    const g = cache.get(gi, aspect, stroke / fh);
    let dot = 0;
    for (let i = 0; i < grid.length; i++) dot += grid[i]! * g[i]!;
    const expected = (glyph.width * (fh - stroke)) / 10 + stroke;
    const off = Math.abs(Math.log(fw / expected)) - Math.log(WIDTH_SLACK);
    const cost = 1 - dot + (off > 0 ? (WIDTH_COST * off) / Math.LN2 : 0);
    const c = CLASS.get(glyph.char)!;
    if (cost < costs[c]!) costs[c] = cost;
  });
  return costs;
}

/** A character wider than this share of its height may be two or three touching. */
const WIDE = 1.05;
/** How much better the parts of a split character must read than it does whole. */
const SPLIT_GAIN = 0.08;

/**
 * Costs for each character of a line. A character wider than any letter is tried split in two or three at
 * its thinnest columns, and split where the parts read clearly better than the whole: letters a scan's blur
 * has joined (`38` read as one wide character) come apart.
 */
function classifyLine(
  line: Line,
  labels: Int32Array,
  list: readonly Piece[],
  width: number,
  height: number,
  cache: GlyphCache,
): void {
  const out: Token[] = [];
  // Spaces follow tokens by index: where a token is split, the space after it follows its last part.
  const spaces = new Set<number>();
  const settle = (i: number) => {
    if (line.spaces.has(i)) spaces.add(out.length - 1);
  };
  for (const [i, t] of line.tokens.entries()) {
    if (t.kind === "mark") {
      out.push(t);
      settle(i);
      continue;
    }
    t.costs = characterCosts(t, line.d, labels, list, width, height, cache);
    const fw = t.frame.u1 - t.frame.u0 + 1;
    const fh = t.frame.v1 - t.frame.v0 + 1;
    if (t.kind !== "glyph" || fw < WIDE * fh) {
      out.push(t);
      settle(i);
      continue;
    }
    const whole = Math.min(...t.costs);
    let bestParts: Token[] | null = null;
    let bestCost = whole - SPLIT_GAIN;
    for (const n of [2, 3]) {
      const parts = splitToken(t, n, line.d, labels, width, height);
      if (!parts) continue;
      for (const p of parts) {
        p.stroke = strokeOf(t, list);
        p.costs = characterCosts(p, line.d, labels, list, width, height, cache);
      }
      const cost = parts.reduce((sum, p) => sum + Math.min(...p.costs!), 0) / parts.length;
      if (cost < bestCost) {
        bestCost = cost;
        bestParts = parts;
      }
    }
    out.push(...(bestParts ?? [t]));
    settle(i);
  }
  line.tokens.splice(0, line.tokens.length, ...out);
  line.spaces = spaces;
}

/**
 * A character split into `n` at the columns with least ink near each nth of its width, or null when a part
 * would be too narrow to be a character.
 */
function splitToken(
  t: Token,
  n: number,
  d: Direction,
  labels: Int32Array,
  width: number,
  height: number,
): Token[] | null {
  const { u0, u1, v0, v1 } = t.frame;
  const fw = u1 - u0 + 1;
  const own = ownLabels(t.labels);
  const column = new Float64Array(fw);
  for (let u = 0; u < fw; u++)
    for (let v = v0; v <= v1; v++) {
      const i = pixelAt(u0 + u + 0.5, v + 0.5, d, width, height);
      if (i >= 0 && own(labels[i]!)) column[u]!++;
    }
  const cuts: number[] = [];
  for (let k = 1; k < n; k++) {
    const centre = (k * fw) / n;
    const reach = Math.max(1, Math.floor(fw / (3 * n)));
    let cut = Math.round(centre);
    for (let u = Math.round(centre - reach); u <= Math.round(centre + reach); u++)
      if (u > 0 && u < fw - 1 && column[u]! < column[cut]!) cut = u;
    cuts.push(cut);
  }
  const edges = [0, ...cuts, fw];
  const parts: Token[] = [];
  for (let k = 0; k < n; k++) {
    let a = u0 + edges[k]!;
    let b = u0 + edges[k + 1]! - 1;
    // Trim empty columns off each part.
    while (a < b && !column[a - u0]) a++;
    while (b > a && !column[b - u0]) b--;
    if (b - a + 1 < 2) return null;
    // Its own top and bottom.
    let top = v1;
    let bottom = v0;
    for (let u = a; u <= b; u++)
      for (let v = v0; v <= v1; v++) {
        const i = pixelAt(u + 0.5, v + 0.5, d, width, height);
        if (i >= 0 && own(labels[i]!)) {
          if (v < top) top = v;
          if (v > bottom) bottom = v;
        }
      }
    if (bottom - top + 1 < 0.6 * (v1 - v0 + 1)) return null;
    parts.push({ labels: t.labels, frame: { u0: a, u1: b, v0: top, v1: bottom }, kind: "glyph" });
  }
  return parts;
}

// ── Lines of lettering ──────────────────────────────────────

interface Line {
  readonly d: Direction;
  readonly tokens: Token[];
  /** Cap height, px. */
  readonly h: number;
  /** Top of capitals and baseline in the frame. */
  readonly v0: number;
  readonly v1: number;
  /** Gaps after each token that are spaces between words. */
  spaces: Set<number>;
}

/** A piece could be a letter or digit in a line reading `d`. */
function letterLike(p: Piece, d: Direction): boolean {
  const f = frameOf(p, d);
  const fw = f.u1 - f.u0 + 1;
  const fh = f.v1 - f.v0 + 1;
  if (fh < MIN_HEIGHT || fh > MAX_HEIGHT || fw > 1.9 * fh || p.count < 6) return false;
  if (fw <= THIN * fh) return true;
  const density = p.count / (fw * fh);
  return density >= 0.08 && density <= 0.75;
}

/**
 * Lines of lettering reading `d`: letter-like pieces chained to the nearest one after them that's about as
 * tall and on the same line, then the smaller pieces in and beside the line (marks, fractions) added.
 */
function linesReading(d: Direction, list: readonly Piece[], index: PieceIndex): Line[] {
  const frames = list.map((p) => frameOf(p, d));
  const seeds = list.map((p) => letterLike(p, d));
  const next = new Int32Array(list.length).fill(-1);
  const gapTo = new Float64Array(list.length).fill(Infinity);
  const prev = new Int32Array(list.length).fill(-1);
  list.forEach((_, a) => {
    if (!seeds[a]) return;
    const fa = frames[a]!;
    const ha = fa.v1 - fa.v0 + 1;
    // Look ahead along the line for 1.5 heights.
    const search = pictureBox(
      { u0: fa.u1, u1: fa.u1 + Math.ceil(1.6 * ha), v0: fa.v0 - (ha >> 1), v1: fa.v1 + (ha >> 1) },
      d,
    );
    let best = -1;
    let bestGap = Infinity;
    for (const b of index.query(...search)) {
      if (b === a || !seeds[b]) continue;
      const fb = frames[b]!;
      const hb = fb.v1 - fb.v0 + 1;
      const hi = Math.max(ha, hb);
      const lo = Math.min(ha, hb);
      if (hi > 1.4 * lo) continue;
      if (fb.u0 <= fa.u0 + 0.3 * (fa.u1 - fa.u0 + 1)) continue;
      const gap = fb.u0 - fa.u1 - 1;
      if (gap < -0.25 * hi || gap > 1.5 * hi) continue;
      const overlap = Math.min(fa.v1, fb.v1) - Math.max(fa.v0, fb.v0) + 1;
      if (overlap < 0.6 * lo || Math.abs(fa.v1 - fb.v1) > 0.3 * hi) continue;
      if (gap < bestGap) {
        bestGap = gap;
        best = b;
      }
    }
    if (best < 0) return;
    // Each piece follows at most one: the nearest.
    if (prev[best]! >= 0) {
      if (gapTo[prev[best]!]! <= bestGap) return;
      next[prev[best]!] = -1;
    }
    next[a] = best;
    gapTo[a] = bestGap;
    prev[best] = a;
  });

  const lines: Line[] = [];
  const inLine = new Int32Array(list.length).fill(-1);
  list.forEach((_, a) => {
    if (!seeds[a] || prev[a]! >= 0) return;
    const chain: number[] = [];
    for (let i = a; i >= 0 && chain.length < 200; i = next[i]!) chain.push(i);
    const hs = chain.map((i) => frames[i]!.v1 - frames[i]!.v0 + 1).sort((x, y) => x - y);
    const v0s = chain.map((i) => frames[i]!.v0).sort((x, y) => x - y);
    const v1s = chain.map((i) => frames[i]!.v1).sort((x, y) => x - y);
    const line: Line = {
      d,
      tokens: chain.map((i) => ({ labels: [i + 1], frame: { ...frames[i]! }, kind: "glyph" })),
      h: hs[hs.length >> 1]!,
      v0: v0s[v0s.length >> 1]!,
      v1: v1s[v1s.length >> 1]!,
      spaces: new Set(),
    };
    for (const i of chain) inLine[i] = lines.length;
    lines.push(line);
  });

  // Smaller pieces join the longest line they sit in; lone letters beside a line join it too.
  const order = lines.map((_, i) => i).sort((a, b) => lines[b]!.tokens.length - lines[a]!.tokens.length);
  const absorbed = new Set<number>();
  for (const li of order) {
    if (absorbed.has(li)) continue;
    const line = lines[li]!;
    const { h } = line;
    // Again while pieces join: a letter-spaced `12' - 0"` joins a mark at a time.
    for (let added = true; added;) {
      added = false;
      const first = Math.min(...line.tokens.map((t) => t.frame.u0));
      const last = Math.max(...line.tokens.map((t) => t.frame.u1));
      const band = {
        u0: first - Math.ceil(1.2 * h),
        u1: last + Math.ceil(1.2 * h),
        v0: line.v0 - 0.4 * h,
        v1: line.v1 + 0.3 * h,
      };
      for (const j of index.query(...pictureBox(band, d))) {
        const own = inLine[j]!;
        if (own === li) continue;
        if (own >= 0 && (lines[own]!.tokens.length > 1 || absorbed.has(own))) continue;
        const f = frames[j]!;
        const fh = f.v1 - f.v0 + 1;
        if (f.v0 < band.v0 || f.v1 > band.v1 || fh > 1.15 * h || f.u0 < band.u0 || f.u1 > band.u1) continue;
        if (list[j]!.count < 2) continue;
        // Near a token of the line.
        const gap = Math.min(...line.tokens.map((t) => Math.max(t.frame.u0 - f.u1, f.u0 - t.frame.u1)));
        if (gap > 1.2 * h) continue;
        if (own >= 0) absorbed.add(own);
        inLine[j] = li;
        line.tokens.push({ labels: [j + 1], frame: { ...f }, kind: "glyph" });
        added = true;
      }
    }
  }
  return lines.filter((_, i) => !absorbed.has(i)).map(settleLine);
}

/**
 * A line's tokens in reading order, pieces of one character put together, each token told apart by size
 * and place (`kind`), and the spaces between words found.
 */
function settleLine(line: Line): Line {
  const { h } = line;
  const tokens = line.tokens.sort((a, b) => a.frame.u0 + a.frame.u1 - b.frame.u0 - b.frame.u1);
  // Pieces stacked in one character's width (a letter broken in the scan) are one character.
  const merged: Token[] = [];
  for (const t of tokens) {
    const p = merged[merged.length - 1];
    if (p) {
      const overlap = Math.min(p.frame.u1, t.frame.u1) - Math.max(p.frame.u0, t.frame.u0) + 1;
      const narrow = Math.min(p.frame.u1 - p.frame.u0, t.frame.u1 - t.frame.u0) + 1;
      const tall = Math.max(p.frame.v1, t.frame.v1) - Math.min(p.frame.v0, t.frame.v0) + 1;
      const pTall = p.frame.v1 - p.frame.v0 + 1 >= 0.7 * h;
      const tTall = t.frame.v1 - t.frame.v0 + 1 >= 0.7 * h;
      if (overlap >= 0.6 * narrow && tall <= 1.15 * h && !(pTall && tTall)) {
        p.labels.push(...t.labels);
        p.frame = {
          u0: Math.min(p.frame.u0, t.frame.u0),
          u1: Math.max(p.frame.u1, t.frame.u1),
          v0: Math.min(p.frame.v0, t.frame.v0),
          v1: Math.max(p.frame.v1, t.frame.v1),
        };
        continue;
      }
    }
    merged.push(t);
  }
  // Kinds, by size and place in the line (0 at the capitals' top, 1 on the baseline).
  for (const t of merged) {
    const fw = t.frame.u1 - t.frame.u0 + 1;
    const fh = t.frame.v1 - t.frame.v0 + 1;
    const top = (t.frame.v0 - line.v0) / h;
    const bottom = (t.frame.v1 + 1 - line.v0) / h;
    const middle = (top + bottom) / 2;
    if (fh >= 0.7 * h) t.kind = "glyph";
    else if (
      fh <= 0.35 * h &&
      fw >= Math.max(1.4 * fh, 0.2 * h) &&
      fw <= h &&
      middle > 0.25 &&
      middle < 0.8
    ) {
      t.kind = "mark";
      t.mark = "-";
    } else if (fh <= 0.3 * h && fw <= 0.35 * h && bottom >= 0.75) {
      t.kind = "mark";
      t.mark = ".";
    } else if (bottom <= 0.62 && fh <= 0.6 * h && fh >= 0.2 * h && fw <= 0.45 * h && fh >= 1.1 * fw) {
      t.kind = "mark";
      t.mark = "'";
    } else if (fh >= 0.35 * h) t.kind = "small";
    else {
      t.kind = "mark";
      t.mark = "?";
    }
  }
  // Two foot marks close together are an inch mark.
  const out: Token[] = [];
  for (const t of merged) {
    const p = out[out.length - 1];
    if (p?.mark === "'" && t.mark === "'" && t.frame.u0 - p.frame.u1 <= 0.4 * h) {
      p.mark = '"';
      p.labels.push(...t.labels);
      p.frame = {
        u0: p.frame.u0,
        u1: t.frame.u1,
        v0: Math.min(p.frame.v0, t.frame.v0),
        v1: Math.max(p.frame.v1, t.frame.v1),
      };
      continue;
    }
    if (t.mark !== "?") out.push(t);
  }
  // Spaces: gaps well over the usual gap between letters.
  const gaps: number[] = [];
  for (let i = 1; i < out.length; i++) gaps.push(out[i]!.frame.u0 - out[i - 1]!.frame.u1 - 1);
  const letterGaps = gaps.filter((_, i) => out[i]!.kind !== "mark" && out[i + 1]!.kind !== "mark");
  letterGaps.sort((a, b) => a - b);
  const usual = letterGaps.length ? letterGaps[letterGaps.length >> 1]! : 0.2 * h;
  const space = Math.max(0.5 * h, 2 * usual);
  const spaces = new Set<number>();
  gaps.forEach((g, i) => {
    if (g > space) spaces.add(i);
  });
  return { ...line, tokens: out, spaces };
}

// ── Reading a line ──────────────────────────────────────────

interface Reading {
  readonly kind: "dimension" | "size" | "word";
  readonly text: string;
  /** Mean cost of its characters. */
  readonly cost: number;
  readonly mm?: number;
  readonly units?: "imperial" | "metric";
  /** For words: whether it can be part of a room's name. */
  readonly room?: boolean;
  /** Its tokens in the line, from and to (inclusive). */
  readonly from: number;
  readonly to: number;
}

const best = (costs: Float32Array, classes: readonly number[]): [number, number] => {
  let c = -1;
  let v = Infinity;
  for (const k of classes)
    if (costs[k]! < v) {
      v = costs[k]!;
      c = k;
    }
  return [c, v];
};

/** How much more like a letter than a digit a character may be and still be read as a digit. */
const LETTER_NOT_DIGIT = 0.12;

/**
 * Whether characters are mostly apart: at least half as many pieces of ink as characters. One piece split
 * into several characters is touching letters only now and then; a symbol read in pieces is more often.
 */
function apart(characters: readonly Token[]): boolean {
  return 2 * new Set(characters.map((t) => t.labels[0])).size >= characters.length;
}

/** What dropping a token at either end of a line costs a reading, per token. */
const TRIM_COST = 0.08;

/** The most a dimension's characters may cost on average. */
const DIMENSION_COST = 0.34;

/**
 * A run of tokens read as a dimension: feet and inches (`28'`, `12'-0"`, `7'-6 1/2"`, `8"`) or metric
 * (`3600` mm, `3.60` m). Digits are each token's best digit that the grammar allows (inches under 12, a
 * fraction's denominator 2, 4, 8 or 16). Null when they don't make one.
 */
function readDimension(
  tokens: readonly Token[],
): { text: string; mm: number; units: "imperial" | "metric"; cost: number } | null {
  const glyphs = tokens.map((t, i) => (t.kind === "mark" ? -1 : i)).filter((i) => i >= 0);
  // Two characters or more, one of them more than a bare stroke: a stray stroke and a speck aren't 1'.
  if (glyphs.length < 2 || glyphs.length > 9 || glyphs.every((i) => tokens[i]!.kind === "thin")) return null;
  if (!apart(glyphs.map((i) => tokens[i]!))) return null;
  if (
    tokens.some(
      (t) => t.kind === "mark" && t.mark !== "'" && t.mark !== '"' && t.mark !== "-" && t.mark !== ".",
    )
  )
    return null;
  let out: { text: string; mm: number; units: "imperial" | "metric"; cost: number } | null = null;
  // The fraction's slash may be any character, or none.
  for (const slash of [-1, ...glyphs]) {
    const symbols = tokens.map((t, i) => (t.kind === "mark" ? t.mark! : i === slash ? "/" : "D")).join("");
    const r = parseDimension(symbols, tokens, slash);
    if (r && (!out || r.cost < out.cost)) out = r;
  }
  return out;
}

const IMPERIAL = /^(D{1,3})'(?:-?(D{0,2})(?:(D)\/(D{1,2}))?")?$/;
const INCHES = /^(D{1,2})?(?:(D)\/(D{1,2}))?"$/;
const MILLIMETRES = /^D{3,5}$/;
const METRES = /^(D{1,2})\.(D{2})$/;

function parseDimension(
  symbols: string,
  tokens: readonly Token[],
  slash: number,
): { text: string; mm: number; units: "imperial" | "metric"; cost: number } | null {
  // Digits in order, each with the classes it may be.
  const glyphAt = tokens.map((t, i) => (t.kind === "mark" ? -1 : i)).filter((i) => i >= 0 && i !== slash);
  let costs = 0;
  let n = 0;
  let letter = false;
  const digit = (k: number, allowed: string): number => {
    const t = tokens[glyphAt[k]!]!;
    const [c, v] = best(
      t.costs!,
      allowed.split("").map((ch) => CLASS.get(ch)!),
    );
    // A character much more like a letter than any digit it may be makes this no number.
    if (best(t.costs!, LETTERS)[1] < v - LETTER_NOT_DIGIT) letter = true;
    costs += v;
    n++;
    return Number(CLASSES[c]);
  };
  const number = (from: number, count: number, first = "0123456789", rest = "0123456789"): number => {
    let v = 0;
    for (let i = 0; i < count; i++) v = v * 10 + digit(from + i, i === 0 ? first : rest);
    return v;
  };
  const fraction = (from: number, num?: string, den?: string): number | null => {
    if (num === undefined || den === undefined) return 0;
    const a = digit(from, "1357");
    const b = den.length === 1 ? digit(from + 1, "248") : number(from + 1, 2, "1", "6");
    if (slash >= 0) {
      costs += tokens[slash]!.costs![CLASS.get("/")!]!;
      n++;
    }
    return a < b ? a / b : null;
  };
  let mm: number;
  let text: string;
  let units: "imperial" | "metric" = "imperial";
  let m: RegExpExecArray | null;
  if ((m = IMPERIAL.exec(symbols))) {
    const [, feetD, inchD = "", num, den] = m;
    const feet = number(0, feetD!.length, feetD!.length > 1 ? "123456789" : "0123456789");
    const inches =
      inchD.length === 2 ? number(feetD!.length, 2, "1", "01") : inchD.length ? number(feetD!.length, 1) : 0;
    const frac = fraction(feetD!.length + inchD.length, num, den);
    if (frac === null) return null;
    if (symbols.includes('"') && !inchD.length && !num) return null;
    mm = feet * 304.8 + (inches + frac) * 25.4;
    text = `${feet}'${symbols.includes('"') ? `-${inches}${frac ? ` ${fractionText(frac)}` : ""}"` : ""}`;
  } else if ((m = INCHES.exec(symbols))) {
    const [, inchD = "", num, den] = m;
    if (!inchD.length && !num) return null;
    const inches = inchD.length ? number(0, inchD.length, inchD.length > 1 ? "123456789" : "0123456789") : 0;
    const frac = fraction(inchD.length, num, den);
    if (frac === null) return null;
    mm = (inches + frac) * 25.4;
    text = `${inches}${frac ? ` ${fractionText(frac)}` : ""}"`;
  } else if (slash < 0 && MILLIMETRES.test(symbols) && tokens.filter((t) => t.kind === "glyph").length >= 2) {
    mm = number(0, symbols.length, "123456789");
    text = `${mm}`;
    units = "metric";
  } else if (
    slash < 0 &&
    (m = METRES.exec(symbols)) &&
    tokens.filter((t) => t.kind === "glyph").length >= 2
  ) {
    const whole = number(0, m[1]!.length, m[1]!.length > 1 ? "123456789" : "0123456789");
    const cents = number(m[1]!.length, 2);
    mm = whole * 1000 + cents * 10;
    text = `${whole}.${String(cents).padStart(2, "0")}`;
    units = "metric";
  } else return null;
  if (!(mm > 0) || letter) return null;
  return { text, mm, units, cost: n ? costs / n : 1 };
}

function fractionText(f: number): string {
  for (const den of [2, 4, 8, 16]) {
    const num = Math.round(f * den);
    if (Math.abs(num / den - f) < 1e-9) return `${num}/${den}`;
  }
  return f.toFixed(3);
}

/** The most a word's letters may cost on average, and more for words of one or two letters. */
const WORD_COST = 0.3;
const SHORT_WORD_COST = 0.2;
/** How much a word's letters may cost over the best letter for each. */
const WORD_SLACK = 0.14;

/** Vocabulary words by length. */
const WORDS_BY_LENGTH: ReadonlyMap<number, readonly string[]> = (() => {
  const m = new Map<number, string[]>();
  for (const w of PLAN_WORDS.keys()) {
    const list = m.get(w.length) ?? [];
    list.push(w);
    m.set(w.length, list);
  }
  return m;
})();

/** A run of tokens read as a word of the plan's vocabulary, or null. Full stops in it (`CLO.`) are ignored. */
function readWord(tokens: readonly Token[]): { text: string; cost: number } | null {
  const letters = tokens.filter((t) => t.kind !== "mark");
  if (tokens.some((t) => t.kind === "mark" && t.mark !== ".")) return null;
  if (!letters.length || letters.some((t) => t.kind === "small") || !apart(letters)) return null;
  const candidates = WORDS_BY_LENGTH.get(letters.length);
  if (!candidates) return null;
  let first: { text: string; cost: number } | null = null;
  let second = Infinity;
  for (const w of candidates) {
    let c = 0;
    for (let i = 0; i < w.length; i++) c += letters[i]!.costs![CLASS.get(w[i]!)!]!;
    c /= w.length;
    if (!first || c < first.cost) {
      if (first) second = first.cost;
      first = { text: w, cost: c };
    } else if (c < second) second = c;
  }
  if (!first) return null;
  const free = letters.reduce((s, t) => s + best(t.costs!, LETTERS)[1], 0) / letters.length;
  const short = letters.length <= 2;
  if (first.cost > (short ? SHORT_WORD_COST : WORD_COST) || first.cost - free > WORD_SLACK) return null;
  if (second - first.cost < (short ? 0.05 : letters.length < 5 ? 0.02 : 0)) return null;
  return first;
}

/** Readings of a line: dimensions and sizes where it makes them, else its words. */
function readLine(line: Line): Reading[] {
  const { tokens } = line;
  // A dimension or a size takes the whole line, give or take stray marks or strokes at its ends.
  let dim: Reading | null = null;
  for (let a = 0; a <= Math.min(2, tokens.length - 1); a++)
    for (let b = tokens.length - 1; b >= Math.max(a, tokens.length - 3); b--) {
      const run = tokens.slice(a, b + 1);
      const trimmed = run === tokens ? 0 : a + (tokens.length - 1 - b);
      const penalty = TRIM_COST * trimmed;
      const r = readDimension(run);
      if (r && r.cost + penalty <= DIMENSION_COST && (!dim || r.cost + penalty < dim.cost))
        dim = {
          kind: "dimension",
          text: r.text,
          mm: r.mm,
          units: r.units,
          cost: r.cost + penalty,
          from: a,
          to: b,
        };
      // A room's size: two dimensions with an x between.
      for (let x = 1; x < run.length - 1; x++) {
        const t = run[x]!;
        if (t.kind === "mark" || !t.costs) continue;
        const left = readDimension(run.slice(0, x));
        const right = readDimension(run.slice(x + 1));
        if (!left || !right || left.units !== "imperial" || right.units !== "imperial") continue;
        const cost = (left.cost + right.cost) / 2 + 0.5 * t.costs[CLASS.get("X")!]! + penalty;
        if (cost <= DIMENSION_COST && (!dim || cost < dim.cost))
          dim = { kind: "size", text: `${left.text} x ${right.text}`, cost, from: a, to: b };
      }
    }
  // Words: runs between spaces.
  const out: Reading[] = [];
  let start = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (i < tokens.length - 1 && !line.spaces.has(i)) continue;
    const w = readWord(tokens.slice(start, i + 1));
    if (w)
      out.push({
        kind: "word",
        text: w.text,
        cost: w.cost,
        room: PLAN_WORDS.get(w.text),
        from: start,
        to: i,
      });
    start = i + 1;
  }
  if (!dim) return out;
  // Words that read the line about as well take it from a dimension.
  const glyphs = tokens.filter((t) => t.kind !== "mark").length;
  const read = out.reduce(
    (n, w) => n + tokens.slice(w.from, w.to + 1).filter((t) => t.kind !== "mark").length,
    0,
  );
  const wordCost = out.reduce((s, w) => s + w.cost, 0) / (out.length || 1);
  return out.length && read >= glyphs / 2 && wordCost <= dim.cost ? out : [dim];
}

// ── Reading a plan ──────────────────────────────────────────

/** A reading with the line it's in. */
interface Placed {
  readonly line: Line;
  readonly reading: Reading;
  /** Its picture box. */
  readonly box: [number, number, number, number];
  readonly labels: readonly number[];
}

const confidenceOf = (cost: number, limit: number): number =>
  Math.round(Math.max(0, Math.min(1, 1 - (cost - 0.08) / (limit - 0.08) / 2)) * 100) / 100;

/**
 * Reads the lettering in a picture's ink map: the dimension strings and the room names in it. A piece of ink
 * is read once, in the direction and as the thing that reads best.
 */
export function readLettering(luminance: Uint8Array, width: number, height: number): Lettering {
  const ink = letteringInk(luminance, width, height);
  // Long lines out, at a few times the usual lettering's height.
  const first = pieces(ink, width, height);
  const lettering = letteringHeight(first.list, new PieceIndex(first.list)) ?? 16;
  const lines = longRuns(ink, width, height, Math.max(12, Math.round(2.5 * lettering)));
  const text = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) text[i] = ink[i]! && !lines[i] ? 1 : 0;
  const { labels, list } = pieces(text, width, height);
  const index = new PieceIndex(list);
  const cache = new GlyphCache();

  const placed: Placed[] = [];
  for (const d of DIRECTIONS)
    for (const line of linesReading(d, list, index)) {
      // Dimensions and words have two characters at least (a wide one may be two touching).
      const characters = line.tokens.filter((t) => t.kind !== "mark");
      if (characters.length < 2 && !characters.some((t) => t.frame.u1 - t.frame.u0 + 1 >= WIDE * line.h))
        continue;
      classifyLine(line, labels, list, width, height, cache);
      for (const reading of readLine(line)) {
        const run = line.tokens.slice(reading.from, reading.to + 1);
        const frame = {
          u0: Math.min(...run.map((t) => t.frame.u0)),
          u1: Math.max(...run.map((t) => t.frame.u1)),
          v0: Math.min(...run.map((t) => t.frame.v0)),
          v1: Math.max(...run.map((t) => t.frame.v1)),
        };
        placed.push({ line, reading, box: pictureBox(frame, d), labels: run.flatMap((t) => t.labels) });
      }
    }

  // Each piece read once: dimensions before words, the best reading first.
  // Feet and inches, with their marks, are surer than a bare number.
  const rank = (p: Placed) =>
    p.reading.cost -
    (p.reading.kind === "word" ? 0 : p.reading.units === "metric" ? -0.05 : 0.05) -
    0.01 * p.labels.length;
  placed.sort((a, b) => rank(a) - rank(b));
  const taken = new Set<number>();
  const kept = placed.filter((p) => {
    if (p.labels.some((l) => taken.has(l))) return false;
    for (const l of p.labels) taken.add(l);
    return true;
  });

  const dimensions: ReadDimension[] = kept
    .filter((p) => p.reading.kind === "dimension")
    .map((p) => ({
      text: p.reading.text,
      mm: p.reading.mm!,
      units: p.reading.units!,
      along: p.line.d === 0 ? "x" : "y",
      box: p.box,
      height: p.line.h,
      confidence: confidenceOf(p.reading.cost, DIMENSION_COST),
    }));
  return {
    dimensions,
    rooms: roomNamesIn(kept.filter((p) => p.reading.kind === "word")),
    boxes: kept.map((p) => p.box),
  };
}

/**
 * Room names from words read: phrases in a line ("LIVING ROOM"), and phrases lettered over two lines, one
 * above the other ("DINING" over "ROOM").
 */
function roomNamesIn(words: readonly Placed[]): ReadRoomName[] {
  // Words by line, in reading order.
  const byLine = new Map<Line, Placed[]>();
  for (const w of words) {
    const list = byLine.get(w.line) ?? [];
    list.push(w);
    byLine.set(w.line, list);
  }
  const lines = [...byLine.entries()].map(([line, ws]) => ({
    line,
    words: ws.sort((a, b) => a.reading.from - b.reading.from),
  }));
  // A line's runs of words with nothing unread between them.
  const runs: Placed[][] = [];
  for (const { words: ws } of lines) {
    let run: Placed[] = [];
    for (const w of ws) {
      const p = run[run.length - 1];
      if (p && w.reading.from !== p.reading.to + 1) {
        runs.push(run);
        run = [];
      }
      run.push(w);
    }
    if (run.length) runs.push(run);
  }
  // Runs one over the other, close and lined up, may be one name.
  const frameOfRun = (run: Placed[]) => {
    const f = run.map((w) => {
      const tokens = w.line.tokens.slice(w.reading.from, w.reading.to + 1);
      return {
        u0: Math.min(...tokens.map((t) => t.frame.u0)),
        u1: Math.max(...tokens.map((t) => t.frame.u1)),
      };
    });
    return { u0: Math.min(...f.map((x) => x.u0)), u1: Math.max(...f.map((x) => x.u1)) };
  };
  const below = new Map<Placed[], Placed[]>();
  for (const a of runs)
    for (const b of runs) {
      const la = a[0]!.line;
      const lb = b[0]!.line;
      if (a === b || la.d !== lb.d || Math.max(la.h, lb.h) > 1.3 * Math.min(la.h, lb.h)) continue;
      const gap = lb.v0 - la.v1 - 1;
      if (gap < 0 || gap > 1.1 * la.h) continue;
      const fa = frameOfRun(a);
      const fb = frameOfRun(b);
      const overlap = Math.min(fa.u1, fb.u1) - Math.max(fa.u0, fb.u0);
      if (overlap < 0.3 * Math.min(fa.u1 - fa.u0, fb.u1 - fb.u0)) continue;
      const was = below.get(a);
      if (!was || was[0]!.line.v0 > lb.v0) below.set(a, b);
    }

  const out: ReadRoomName[] = [];
  const used = new Set<Placed[]>();
  const nameFrom = (ws: readonly Placed[], name: string) => {
    const box: [number, number, number, number] = [
      Math.min(...ws.map((w) => w.box[0])),
      Math.min(...ws.map((w) => w.box[1])),
      Math.max(...ws.map((w) => w.box[2])),
      Math.max(...ws.map((w) => w.box[3])),
    ];
    const cost = ws.reduce((s, w) => s + w.reading.cost, 0) / ws.length;
    out.push({
      name,
      text: ws.map((w) => w.reading.text).join(" "),
      at: [(box[0] + box[2] + 1) / 2, (box[1] + box[3] + 1) / 2],
      box,
      height: ws[0]!.line.h,
      confidence: confidenceOf(cost, WORD_COST),
    });
  };
  // Two-line names first, where the lines together make a longer phrase than either alone.
  for (const a of runs) {
    const b = below.get(a);
    if (!b || used.has(a) || used.has(b)) continue;
    const both = [...a, ...b];
    const phrases = roomPhrases(both.map((w) => w.reading.text));
    const spanning = phrases.find((p) => p.from < a.length && p.to >= a.length);
    if (!spanning) continue;
    const alone = Math.max(
      0,
      ...roomPhrases(a.map((w) => w.reading.text)).map((p) => p.to - p.from + 1),
      ...roomPhrases(b.map((w) => w.reading.text)).map((p) => p.to - p.from + 1),
    );
    if (spanning.to - spanning.from + 1 <= alone) continue;
    used.add(a);
    used.add(b);
    nameFrom(both.slice(spanning.from, spanning.to + 1), spanning.name);
  }
  for (const run of runs) {
    if (used.has(run)) continue;
    for (const p of roomPhrases(run.map((w) => w.reading.text)))
      nameFrom(run.slice(p.from, p.to + 1), p.name);
  }
  return out;
}
