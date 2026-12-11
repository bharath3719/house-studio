/**
 * A reader for DXF drawings (AutoCAD's open exchange format), ASCII from R12 to 2018.
 *
 * It flattens model space into what a plan needs: polylines in drawing units with their layer (lines,
 * polylines with bulges, arcs, circles, ellipses, splines, solids, multilines, leaders, and the contents of
 * blocks and dimensions, each placed by its insert), arcs kept as arcs too, texts, and the top-level block
 * references. Paper space, hatches, pictures and 3D solids are left out and counted.
 *
 * Coordinates are the drawing's own (WCS x and y; z is dropped), in its units. Pure and framework-free.
 */

export type Point = readonly [number, number];

export interface DxfBounds {
  readonly min: Point;
  readonly max: Point;
}

/** The drawing's declared units (`$INSUNITS`). */
export interface DxfUnits {
  readonly code: number;
  readonly name: string;
  /** Millimetres in one drawing unit. */
  readonly mm: number;
}

export interface DxfLayer {
  readonly name: string;
  /** Its colour, #rrggbb. */
  readonly color: string;
  /** Turned off or frozen in the file. */
  readonly hidden: boolean;
  /** How many paths and texts are drawn on it in model space. */
  readonly count: number;
}

/** A polyline (or a single line), as drawn. */
export interface DxfPath {
  readonly layer: string;
  readonly points: Point[];
  readonly closed: boolean;
  /** For anything drawn by a top-level block reference: its index in {@link DxfDrawing.inserts}. */
  readonly insert?: number;
}

/** A circular arc (from an ARC or a polyline bulge), kept as an arc as well as a path. */
export interface DxfArc {
  readonly layer: string;
  readonly centre: Point;
  readonly radius: number;
  /** Its ends. */
  readonly from: Point;
  readonly to: Point;
  /** How far round it goes, radians (0 to 2π). */
  readonly sweep: number;
  readonly insert?: number;
}

export interface DxfText {
  readonly layer: string;
  /** Where it's anchored. */
  readonly position: Point;
  /** Letter height, drawing units. */
  readonly height: number;
  /** Radians counter-clockwise. */
  readonly rotation: number;
  /** Its lines, with formatting codes removed. */
  readonly lines: string[];
  /** Which part of the text is at `position`, across and up. */
  readonly align: "start" | "middle" | "end";
  readonly valign: "baseline" | "bottom" | "middle" | "top";
  readonly insert?: number;
}

/** A block reference in model space. */
export interface DxfInsert {
  readonly layer: string;
  readonly block: string;
  readonly position: Point;
  /** Radians counter-clockwise. */
  readonly rotation: number;
  readonly scale: Point;
  /** What it draws, or null if nothing. */
  readonly bounds: DxfBounds | null;
}

export interface DxfDrawing {
  /** `$ACADVER`, e.g. "AC1027". */
  readonly version: string | null;
  /** Declared units, or null when the drawing is unitless or doesn't say. */
  readonly units: DxfUnits | null;
  /** `$MEASUREMENT`: true metric, false imperial, null unknown. */
  readonly metric: boolean | null;
  readonly layers: DxfLayer[];
  readonly paths: DxfPath[];
  readonly arcs: DxfArc[];
  readonly texts: DxfText[];
  readonly inserts: DxfInsert[];
  /** Where model space is drawn, leaving out objects far from the rest; null if it's empty. */
  readonly bounds: DxfBounds | null;
  /** Objects left out of `bounds` for lying far from everything else. */
  readonly strays: number;
  /** Entities left out, by type, e.g. `{ HATCH: 12 }`. */
  readonly skipped: Readonly<Record<string, number>>;
  /** Whether the drawing was too big and was cut short. */
  readonly truncated: boolean;
}

export type DxfErrorReason = "binary" | "malformed";

export class DxfError extends Error {
  override name = "DxfError";
  constructor(
    message: string,
    readonly reason: DxfErrorReason,
  ) {
    super(message);
  }
}

export interface DxfOptions {
  /** Stop adding geometry after this many points (default 3 million). */
  readonly maxPoints?: number;
}

// ── Detecting and decoding ─────────────────────────────────────

const BINARY_SENTINEL = "AutoCAD Binary DXF";

/**
 * Whether a file's first bytes (256 are plenty) look like a DXF: "ascii" for the text form (group code 0 and
 * SECTION, after any 999 comments), "binary" for the binary form, else null.
 */
export function sniffDxf(head: Uint8Array): "ascii" | "binary" | null {
  let text = "";
  for (let i = 0; i < Math.min(head.length, 512); i++) text += String.fromCharCode(head[i]!);
  if (text.startsWith(BINARY_SENTINEL)) return "binary";
  if (text.startsWith("ï»¿")) text = text.slice(3);
  // Skip 999 comment pairs.
  const comment = /^\s*999\r?\n[^\n]*\n/;
  for (let guard = 0; guard < 8 && comment.test(text); guard++) text = text.replace(comment, "");
  return /^\s*0\r?\n\s*SECTION\s*(\r?\n|$)/.test(text) ? "ascii" : null;
}

const CODE_PAGES: Record<string, string> = {
  ANSI_874: "windows-874",
  ANSI_932: "shift_jis",
  ANSI_936: "gbk",
  ANSI_949: "euc-kr",
  ANSI_950: "big5",
  ANSI_1250: "windows-1250",
  ANSI_1251: "windows-1251",
  ANSI_1252: "windows-1252",
  ANSI_1253: "windows-1253",
  ANSI_1254: "windows-1254",
  ANSI_1255: "windows-1255",
  ANSI_1256: "windows-1256",
  ANSI_1257: "windows-1257",
  ANSI_1258: "windows-1258",
};

/**
 * A DXF file's text: UTF-8 if it is (always from AutoCAD 2007 on), else the code page it declares
 * (`$DWGCODEPAGE`), else Windows-1252. Throws {@link DxfError} for a binary DXF.
 */
export function decodeDxf(bytes: Uint8Array): string {
  if (sniffDxf(bytes.subarray(0, 32)) === "binary")
    throw new DxfError("This is a binary DXF. Save it as an ASCII DXF and import that.", "binary");
  try {
    return stripBom(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    // Not UTF-8: an older drawing in a code page.
  }
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 64 * 1024));
  const page = /\$DWGCODEPAGE\s*\r?\n\s*3\r?\n\s*(\w+)/i.exec(head)?.[1]?.toUpperCase();
  const label = (page && CODE_PAGES[page]) || "windows-1252";
  try {
    return stripBom(new TextDecoder(label).decode(bytes));
  } catch {
    return stripBom(new TextDecoder("windows-1252").decode(bytes));
  }
}

const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

// ── Group codes ────────────────────────────────────────────────

/** An entity, table entry or header variable: its type and its group codes and values in order. */
interface Record_ {
  readonly type: string;
  readonly codes: number[];
  readonly values: string[];
}

function get(r: Record_, code: number): string | undefined {
  const i = r.codes.indexOf(code);
  return i < 0 ? undefined : r.values[i];
}

function num(r: Record_, code: number, fallback = 0): number {
  const v = get(r, code);
  if (v === undefined) return fallback;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : fallback;
}

function str(r: Record_, code: number, fallback = ""): string {
  return get(r, code)?.trim() ?? fallback;
}

/** Reads the whole file into sections of records. */
function readSections(text: string): Map<string, Record_[]> {
  const sections = new Map<string, Record_[]>();
  let pos = 0;
  let line = 0;
  const length = text.length;
  let code = 0;
  let value = "";
  const next = (): boolean => {
    if (pos >= length) return false;
    let end = text.indexOf("\n", pos);
    if (end < 0) end = length;
    const codeText = text.slice(pos, end).trim();
    pos = end + 1;
    line++;
    if (codeText === "") {
      if (text.slice(pos).trim() === "") return false;
      throw new DxfError(
        `This DXF is damaged: a blank line where a group code belongs (line ${line}).`,
        "malformed",
      );
    }
    end = text.indexOf("\n", pos);
    if (end < 0) end = length;
    value = text.slice(pos, end);
    if (value.endsWith("\r")) value = value.slice(0, -1);
    pos = end + 1;
    line++;
    const parsed = Number(codeText);
    if (!Number.isInteger(parsed))
      throw new DxfError(`This DXF is damaged: expected a group code at line ${line - 1}.`, "malformed");
    code = parsed;
    return true;
  };

  let pending = next();
  while (pending) {
    if (code === 999) {
      pending = next();
      continue;
    }
    if (code !== 0) {
      pending = next();
      continue;
    }
    const marker = value.trim();
    if (marker === "EOF") break;
    if (marker !== "SECTION") {
      pending = next();
      continue;
    }
    // Section name.
    // `code` changes inside next(), which TypeScript can't see.
    if (!next() || (code as number) !== 2)
      throw new DxfError("This DXF is damaged: a section has no name.", "malformed");
    const name = value.trim().toUpperCase();
    const records: Record_[] = [];
    let current: Record_ | null = null;
    pending = next();
    while (pending) {
      if (code === 0) {
        const type = value.trim();
        if (type === "ENDSEC") {
          pending = next();
          break;
        }
        if (type === "EOF") {
          pending = false;
          break;
        }
        current = { type, codes: [], values: [] };
        records.push(current);
      } else if (name === "HEADER" && code === 9) {
        current = { type: value.trim(), codes: [], values: [] };
        records.push(current);
      } else if (current) {
        current.codes.push(code);
        current.values.push(value);
      }
      pending = next();
    }
    sections.set(name, records);
  }
  return sections;
}

// ── Units and colours ──────────────────────────────────────────

const UNITS: Record<number, [string, number]> = {
  1: ["inches", 25.4],
  2: ["feet", 304.8],
  4: ["millimetres", 1],
  5: ["centimetres", 10],
  6: ["metres", 1000],
  7: ["kilometres", 1_000_000],
  9: ["mils", 0.0254],
  10: ["yards", 914.4],
  13: ["micrometres", 0.001],
  14: ["decimetres", 100],
  21: ["US survey feet", 1200_000 / 3937],
  22: ["US survey inches", 100_000 / 3937],
};

/** The units a `$INSUNITS` code stands for, or null for unitless and the astronomical ones. */
export function dxfUnits(code: number): DxfUnits | null {
  const known = UNITS[code];
  return known ? { code, name: known[0], mm: known[1] } : null;
}

const hex = (r: number, g: number, b: number) =>
  "#" +
  [r, g, b]
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

const BASE_COLOURS: Record<number, string> = {
  1: "#ff0000",
  2: "#ffff00",
  3: "#00ff00",
  4: "#00ffff",
  5: "#0000ff",
  6: "#ff00ff",
  7: "#ffffff",
  8: "#808080",
  9: "#c0c0c0",
  250: "#333333",
  251: "#505050",
  252: "#696969",
  253: "#828282",
  254: "#bebebe",
  255: "#ffffff",
};

/** An AutoCAD Color Index (1 to 255) as #rrggbb. Colour 7 is white (it shows black on a light background). */
export function aciColour(index: number): string {
  const i = Math.abs(Math.round(index));
  if (BASE_COLOURS[i]) return BASE_COLOURS[i]!;
  if (i < 10 || i > 249) return "#ffffff";
  // 10 to 249: 24 hues 15° apart, each in five shades, full and half saturated.
  const hue = Math.floor((i - 10) / 10) * 15;
  const k = (i - 10) % 10;
  const v = [255, 204, 153, 127, 76][k >> 1]!;
  const s = k % 2 ? 0.5 : 1;
  const c = v * s;
  const h = hue / 60;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    h < 1
      ? [c, x, 0]
      : h < 2
        ? [x, c, 0]
        : h < 3
          ? [0, c, x]
          : h < 4
            ? [0, x, c]
            : h < 5
              ? [x, 0, c]
              : [c, 0, x];
  return hex(r + m, g + m, b + m);
}

// ── Transforms ─────────────────────────────────────────────────

/** A 2D affine map: (x, y) → (a·x + c·y + e, b·x + d·y + f). */
type Affine = readonly [number, number, number, number, number, number];

const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

const apply = (m: Affine, x: number, y: number): Point => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

/** `m` after `n`: applies n first. */
const compose = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const determinant = (m: Affine) => m[0] * m[3] - m[1] * m[2];

/**
 * From an entity's object coordinate system to the world's x and y, by the Arbitrary Axis Algorithm.
 * `z` is the entity's elevation in its OCS. Extrusion (0, 0, -1), common for mirrored objects, flips x.
 */
function ocs(r: Record_, z = 0): Affine {
  let nx = num(r, 210, 0);
  let ny = num(r, 220, 0);
  let nz = num(r, 230, 1);
  const n = Math.hypot(nx, ny, nz);
  if (n < 1e-12) return IDENTITY;
  nx /= n;
  ny /= n;
  nz /= n;
  if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9) {
    return nz > 0 ? IDENTITY : [-1, 0, 0, 1, 0, 0];
  }
  // Ax = (Wy or Wz) × N, Ay = N × Ax.
  let ax: [number, number, number];
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) ax = [nz, 0, -nx];
  else ax = [-ny, nx, 0];
  const al = Math.hypot(...ax);
  ax = [ax[0] / al, ax[1] / al, ax[2] / al];
  const ay: [number, number, number] = [
    ny * ax[2] - nz * ax[1],
    nz * ax[0] - nx * ax[2],
    nx * ax[1] - ny * ax[0],
  ];
  return [ax[0], ax[1], ay[0], ay[1], nx * z, ny * z];
}

// ── Curves ─────────────────────────────────────────────────────

/** Arcs are drawn with a point at least every this many radians. */
const ARC_STEP = (5 * Math.PI) / 180;

function arcPoints(cx: number, cy: number, r: number, start: number, sweep: number): Point[] {
  const n = Math.max(2, Math.min(512, Math.ceil(Math.abs(sweep) / ARC_STEP)));
  const points: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = start + (sweep * i) / n;
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return points;
}

/** The arc a polyline bulge makes from `a` to `b` (bulge = tan of a quarter of the included angle). */
function bulgeArc(
  a: Point,
  b: Point,
  bulge: number,
): { centre: Point; radius: number; start: number; sweep: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const chord = Math.hypot(dx, dy);
  const sweep = 4 * Math.atan(bulge);
  const d = chord / 2 / Math.tan(sweep / 2);
  const centre: Point = [(a[0] + b[0]) / 2 - (dy / chord) * d, (a[1] + b[1]) / 2 + (dx / chord) * d];
  const radius = Math.hypot(a[0] - centre[0], a[1] - centre[1]);
  return { centre, radius, start: Math.atan2(a[1] - centre[1], a[0] - centre[0]), sweep };
}

/** Points along a B-spline (rational when weighted) by de Boor's algorithm, or null if its data don't fit. */
function splinePoints(
  degree: number,
  knots: number[],
  control: Point[],
  weights: number[],
  closed: boolean,
): Point[] | null {
  const n = control.length;
  if (degree < 1 || n <= degree || knots.length !== n + degree + 1) return null;
  const w = weights.length === n ? weights : control.map(() => 1);
  const t0 = knots[degree]!;
  const t1 = knots[n]!;
  if (!(t1 > t0)) return null;
  const samples = Math.min(1024, Math.max(16, n * 10));
  const points: Point[] = [];
  for (let s = 0; s <= samples; s++) {
    const t = s === samples ? t1 : t0 + ((t1 - t0) * s) / samples;
    // The knot span holding t.
    let k = degree;
    while (k < n - 1 && t >= knots[k + 1]!) k++;
    const d: [number, number, number][] = [];
    for (let j = 0; j <= degree; j++) {
      const i = k - degree + j;
      const p = control[i]!;
      const wi = w[i]!;
      d.push([p[0] * wi, p[1] * wi, wi]);
    }
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = k - degree + j;
        const denom = knots[i + degree - r + 1]! - knots[i]!;
        const alpha = denom === 0 ? 0 : (t - knots[i]!) / denom;
        const a = d[j - 1]!;
        const b = d[j]!;
        d[j] = [
          (1 - alpha) * a[0] + alpha * b[0],
          (1 - alpha) * a[1] + alpha * b[1],
          (1 - alpha) * a[2] + alpha * b[2],
        ];
      }
    }
    const p = d[degree]!;
    if (!(Math.abs(p[2]) > 1e-12)) return null;
    points.push([p[0] / p[2], p[1] / p[2]]);
  }
  if (closed && points.length) points.push(points[0]!);
  return points;
}

// ── Text ───────────────────────────────────────────────────────

const SPECIALS: Record<string, string> = { c: "⌀", d: "°", p: "±", "%": "%" };

/** `%%c` diameter, `%%d` degree, `%%p` plus-minus, and `\U+00B2` escapes. */
function decodeSpecials(text: string): string {
  return text
    .replace(/%%([cdp%])/gi, (_, c: string) => SPECIALS[c.toLowerCase()] ?? "")
    .replace(/%%[ou]/gi, "")
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** MTEXT's formatting codes removed: paragraphs become lines, stacked fractions become a/b. */
export function plainMText(raw: string): string[] {
  // Escaped backslashes and braces stand aside first, so they aren't read as codes or groups.
  let text = raw.replace(/\\\\/g, "\u0003").replace(/\\\{/g, "\u0001").replace(/\\\}/g, "\u0002");
  text = text.replace(/\\[Pp]/g, "\n").replace(/\\~/g, " ");
  text = text.replace(/\\S([^;]*?)[\^/#]([^;]*?);/g, "$1/$2");
  text = text.replace(/\\[ACFfHQTWcp][^;\\]*;/g, "");
  text = text.replace(/\\[LlOoKkNX]/g, "");
  text = text.replace(/[{}]/g, "");
  text = text.replaceAll("\u0001", "{").replaceAll("\u0002", "}").replaceAll("\u0003", "\\");
  return decodeSpecials(text)
    .split("\n")
    .map((l) => l.trimEnd());
}

const TEXT_ALIGN: readonly DxfText["align"][] = ["start", "middle", "end", "start", "middle", "start"];
const TEXT_VALIGN: readonly DxfText["valign"][] = ["baseline", "bottom", "middle", "top"];

// ── Model space ────────────────────────────────────────────────

interface Block {
  readonly name: string;
  readonly base: Point;
  readonly entities: Record_[];
  readonly xref: boolean;
}

/** Blocks nest at most this deep. */
const MAX_DEPTH = 16;
/** A MINSERT array places at most this many copies. */
const MAX_COPIES = 10_000;

class Flattener {
  readonly paths: DxfPath[] = [];
  readonly arcs: DxfArc[] = [];
  readonly texts: DxfText[] = [];
  readonly inserts: DxfInsert[] = [];
  readonly skipped: Record<string, number> = {};
  readonly usedLayers = new Map<string, number>();
  points = 0;
  truncated = false;
  private readonly stack = new Set<string>();

  constructor(
    private readonly blocks: Map<string, Block>,
    private readonly maxPoints: number,
  ) {}

  private skip(type: string): void {
    this.skipped[type] = (this.skipped[type] ?? 0) + 1;
  }

  private count(layer: string): void {
    this.usedLayers.set(layer, (this.usedLayers.get(layer) ?? 0) + 1);
  }

  private addPath(layer: string, points: Point[], closed: boolean, insert: number | undefined): void {
    if (points.length < 2 || this.truncated) return;
    if (this.points + points.length > this.maxPoints) {
      this.truncated = true;
      return;
    }
    for (const [x, y] of points) if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.points += points.length;
    this.count(layer);
    this.paths.push(insert === undefined ? { layer, points, closed } : { layer, points, closed, insert });
  }

  private addArc(
    layer: string,
    m: Affine,
    centre: Point,
    radius: number,
    start: number,
    sweep: number,
    insert: number | undefined,
  ): void {
    const scale = Math.sqrt(Math.abs(determinant(m)));
    const from = apply(m, centre[0] + radius * Math.cos(start), centre[1] + radius * Math.sin(start));
    const end = start + sweep;
    const to = apply(m, centre[0] + radius * Math.cos(end), centre[1] + radius * Math.sin(end));
    const arc: DxfArc = {
      layer,
      centre: apply(m, centre[0], centre[1]),
      radius: radius * scale,
      from,
      to,
      sweep: Math.abs(sweep),
    };
    this.arcs.push(insert === undefined ? arc : { ...arc, insert });
  }

  /** Draws a list of entities (model space or a block's) through `m`, on `layer` for those on layer 0. */
  draw(
    entities: readonly Record_[],
    m: Affine,
    inherited: string | null,
    insert: number | undefined,
    depth: number,
  ): void {
    for (let i = 0; i < entities.length; i++) {
      const r = entities[i]!;
      if (r.type === "POLYLINE") {
        const vertices: Record_[] = [];
        while (i + 1 < entities.length && entities[i + 1]!.type === "VERTEX") vertices.push(entities[++i]!);
        if (i + 1 < entities.length && entities[i + 1]!.type === "SEQEND") i++;
        if (this.visible(r)) this.polyline(r, vertices, m, this.layerOf(r, inherited), insert);
        continue;
      }
      if (r.type === "INSERT") {
        const attribs: Record_[] = [];
        if (num(r, 66) === 1) {
          while (i + 1 < entities.length && entities[i + 1]!.type === "ATTRIB") attribs.push(entities[++i]!);
          if (i + 1 < entities.length && entities[i + 1]!.type === "SEQEND") i++;
        }
        if (!this.visible(r)) continue;
        const layer = this.layerOf(r, inherited);
        this.insert(r, m, layer, insert, depth);
        for (const a of attribs)
          if (this.visible(a) && !(num(a, 70) & 1)) this.text(a, m, this.layerOf(a, inherited), insert);
        continue;
      }
      if (r.type === "VERTEX" || r.type === "SEQEND" || r.type === "ATTRIB") continue;
      if (!this.visible(r)) continue;
      this.entity(r, m, this.layerOf(r, inherited), insert, depth);
    }
  }

  /** Paper space and invisible entities aren't drawn. */
  private visible(r: Record_): boolean {
    return num(r, 67) !== 1 && num(r, 60) !== 1;
  }

  private layerOf(r: Record_, inherited: string | null): string {
    const layer = str(r, 8, "0") || "0";
    return layer === "0" && inherited !== null ? inherited : layer;
  }

  private entity(r: Record_, m: Affine, layer: string, insert: number | undefined, depth: number): void {
    switch (r.type) {
      case "LINE": {
        this.addPath(
          layer,
          [apply(m, num(r, 10), num(r, 20)), apply(m, num(r, 11), num(r, 21))],
          false,
          insert,
        );
        return;
      }
      case "CIRCLE": {
        const o = compose(m, ocs(r, num(r, 30)));
        const radius = num(r, 40);
        if (!(radius > 0)) return;
        const points = arcPoints(num(r, 10), num(r, 20), radius, 0, Math.PI * 2).map((p) =>
          apply(o, p[0], p[1]),
        );
        points[points.length - 1] = points[0]!;
        this.addPath(layer, points, true, insert);
        return;
      }
      case "ARC": {
        const o = compose(m, ocs(r, num(r, 30)));
        const radius = num(r, 40);
        if (!(radius > 0)) return;
        const start = (num(r, 50) * Math.PI) / 180;
        let end = (num(r, 51, 360) * Math.PI) / 180;
        while (end <= start) end += Math.PI * 2;
        const sweep = end - start;
        const centre: Point = [num(r, 10), num(r, 20)];
        this.addPath(
          layer,
          arcPoints(centre[0], centre[1], radius, start, sweep).map((p) => apply(o, p[0], p[1])),
          false,
          insert,
        );
        this.addArc(layer, o, centre, radius, start, sweep, insert);
        return;
      }
      case "ELLIPSE": {
        const c: Point = [num(r, 10), num(r, 20)];
        const major: Point = [num(r, 11), num(r, 21)];
        const ratio = num(r, 40, 1);
        const flip = num(r, 230, 1) < 0 ? -1 : 1;
        const minor: Point = [-major[1] * ratio * flip, major[0] * ratio * flip];
        const t0 = num(r, 41, 0);
        let t1 = num(r, 42, Math.PI * 2);
        while (t1 <= t0) t1 += Math.PI * 2;
        const n = Math.max(8, Math.min(512, Math.ceil((t1 - t0) / ARC_STEP)));
        const points: Point[] = [];
        for (let k = 0; k <= n; k++) {
          const t = t0 + ((t1 - t0) * k) / n;
          const x = c[0] + major[0] * Math.cos(t) + minor[0] * Math.sin(t);
          const y = c[1] + major[1] * Math.cos(t) + minor[1] * Math.sin(t);
          points.push(apply(m, x, y));
        }
        const full = t1 - t0 >= Math.PI * 2 - 1e-9;
        if (full) points[points.length - 1] = points[0]!;
        this.addPath(layer, points, full, insert);
        return;
      }
      case "LWPOLYLINE": {
        const o = compose(m, ocs(r, num(r, 38)));
        const vertices: { x: number; y: number; bulge: number }[] = [];
        let current: { x: number; y: number; bulge: number } | null = null;
        r.codes.forEach((code, k) => {
          const v = Number(r.values[k]!.trim());
          if (code === 10) {
            current = { x: v, y: 0, bulge: 0 };
            vertices.push(current);
          } else if (current && code === 20) current.y = v;
          else if (current && code === 42) current.bulge = Number.isFinite(v) ? v : 0;
        });
        this.vertices(layer, vertices, (num(r, 70) & 1) === 1, o, insert);
        return;
      }
      case "SPLINE": {
        const flags = num(r, 70);
        const degree = num(r, 71, 3);
        const knots: number[] = [];
        const weights: number[] = [];
        const control: Point[] = [];
        const fit: Point[] = [];
        let pending: "control" | "fit" | null = null;
        r.codes.forEach((code, k) => {
          const v = Number(r.values[k]!.trim());
          if (code === 40) knots.push(v);
          else if (code === 41) weights.push(v);
          else if (code === 10) {
            control.push([v, 0]);
            pending = "control";
          } else if (code === 20 && pending === "control")
            control[control.length - 1] = [control[control.length - 1]![0], v];
          else if (code === 11) {
            fit.push([v, 0]);
            pending = "fit";
          } else if (code === 21 && pending === "fit") fit[fit.length - 1] = [fit[fit.length - 1]![0], v];
        });
        const closed = (flags & 1) === 1;
        const points =
          splinePoints(degree, knots, control, weights, false) ??
          (fit.length >= 2 ? fit : control.length >= 2 ? control : null);
        if (points)
          this.addPath(
            layer,
            points.map((p) => apply(m, p[0], p[1])),
            closed,
            insert,
          );
        return;
      }
      case "SOLID":
      case "TRACE": {
        const o = compose(m, ocs(r, num(r, 30)));
        const corners = [10, 11, 13, 12].map((c) => apply(o, num(r, c), num(r, c + 10)));
        this.addPath(layer, dedupe(corners), true, insert);
        return;
      }
      case "3DFACE": {
        const corners = [10, 11, 12, 13].map((c) => apply(m, num(r, c), num(r, c + 10)));
        this.addPath(layer, dedupe(corners), true, insert);
        return;
      }
      case "MLINE": {
        this.mline(r, m, layer, insert);
        return;
      }
      case "LEADER": {
        const points: Point[] = [];
        r.codes.forEach((code, k) => {
          if (code === 10) points.push([Number(r.values[k]!.trim()), 0]);
          else if (code === 20 && points.length)
            points[points.length - 1] = [points[points.length - 1]![0], Number(r.values[k]!.trim())];
        });
        this.addPath(
          layer,
          points.map((p) => apply(m, p[0], p[1])),
          false,
          insert,
        );
        return;
      }
      case "TEXT":
      case "MTEXT": {
        this.text(r, m, layer, insert);
        return;
      }
      case "DIMENSION": {
        // A dimension draws itself as an anonymous block, already in place.
        const block = this.blocks.get(str(r, 2));
        if (block && depth < MAX_DEPTH && !this.stack.has(block.name)) {
          this.stack.add(block.name);
          this.draw(block.entities, m, layer, insert, depth + 1);
          this.stack.delete(block.name);
        } else this.skip("DIMENSION");
        return;
      }
      default:
        // Hatches, pictures, 3D solids, points, tables and the like.
        this.skip(r.type || "UNKNOWN");
    }
  }

  private vertices(
    layer: string,
    vertices: readonly { x: number; y: number; bulge: number }[],
    closed: boolean,
    o: Affine,
    insert: number | undefined,
  ): void {
    if (vertices.length < 2) return;
    const points: Point[] = [];
    const count = closed ? vertices.length : vertices.length - 1;
    points.push([vertices[0]!.x, vertices[0]!.y]);
    for (let k = 0; k < count; k++) {
      const a = vertices[k]!;
      const b = vertices[(k + 1) % vertices.length]!;
      const pa: Point = [a.x, a.y];
      const pb: Point = [b.x, b.y];
      if (Math.abs(a.bulge) > 1e-9 && Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) > 1e-12) {
        const arc = bulgeArc(pa, pb, a.bulge);
        const pts = arcPoints(arc.centre[0], arc.centre[1], arc.radius, arc.start, arc.sweep);
        pts[pts.length - 1] = pb;
        points.push(...pts.slice(1));
        this.addArc(layer, o, arc.centre, arc.radius, arc.start, arc.sweep, insert);
      } else points.push(pb);
    }
    const placed = points.map((p) => apply(o, p[0], p[1]));
    this.addPath(layer, placed, closed, insert);
  }

  private polyline(
    r: Record_,
    vertices: readonly Record_[],
    m: Affine,
    layer: string,
    insert: number | undefined,
  ): void {
    const flags = num(r, 70);
    if (flags & (16 | 64)) {
      this.skip("POLYLINE MESH");
      return;
    }
    const is3d = (flags & 8) !== 0;
    const o = is3d ? m : compose(m, ocs(r, num(r, 30)));
    const list = vertices
      .filter((v) => !(num(v, 70) & 16)) // spline frame control points
      .map((v) => ({ x: num(v, 10), y: num(v, 20), bulge: is3d ? 0 : num(v, 42) }));
    this.vertices(layer, list, (flags & 1) === 1, o, insert);
  }

  private mline(r: Record_, m: Affine, layer: string, insert: number | undefined): void {
    const elements = num(r, 73, 0);
    const closed = (num(r, 71) & 2) === 2;
    // Per vertex: its position (11), its miter direction (13), and per element a list of parameters (41)
    // whose first is the offset along the miter.
    const vertices: { p: [number, number]; miter: [number, number]; offsets: number[] }[] = [];
    let cur: (typeof vertices)[number] | null = null;
    let element = -1;
    let paramIndex = 0;
    r.codes.forEach((code, k) => {
      const v = Number(r.values[k]!.trim());
      if (code === 11) {
        cur = { p: [v, 0], miter: [0, 0], offsets: [] };
        vertices.push(cur);
        element = -1;
      } else if (!cur) return;
      else if (code === 21) cur.p[1] = v;
      else if (code === 13) cur.miter[0] = v;
      else if (code === 23) cur.miter[1] = v;
      else if (code === 74) {
        element++;
        paramIndex = 0;
      } else if (code === 41 && element >= 0) {
        if (paramIndex === 0) cur.offsets[element] = v;
        paramIndex++;
      }
    });
    if (vertices.length < 2) return;
    if (elements < 1 || vertices.some((v) => v.offsets.length < elements)) {
      this.addPath(
        layer,
        vertices.map((v) => apply(m, v.p[0], v.p[1])),
        closed,
        insert,
      );
      return;
    }
    for (let e = 0; e < elements; e++) {
      const points = vertices.map((v) =>
        apply(m, v.p[0] + v.miter[0] * v.offsets[e]!, v.p[1] + v.miter[1] * v.offsets[e]!),
      );
      this.addPath(layer, points, closed, insert);
    }
  }

  private text(r: Record_, m: Affine, layer: string, insert: number | undefined): void {
    const mtext = r.type === "MTEXT";
    let lines: string[];
    let align: DxfText["align"];
    let valign: DxfText["valign"];
    let rotation: number;
    let position: Point;
    let place: Affine;
    if (mtext) {
      let raw = "";
      r.codes.forEach((code, k) => {
        if (code === 3) raw += r.values[k];
      });
      raw += get(r, 1) ?? "";
      lines = plainMText(raw);
      const attach = Math.min(9, Math.max(1, num(r, 71, 1)));
      align = (["start", "middle", "end"] as const)[(attach - 1) % 3]!;
      valign = (["top", "middle", "bottom"] as const)[Math.floor((attach - 1) / 3)]!;
      place = m;
      position = [num(r, 10), num(r, 20)];
      rotation = r.codes.includes(11) ? Math.atan2(num(r, 21), num(r, 11)) : (num(r, 50) * Math.PI) / 180;
    } else {
      lines = [decodeSpecials(get(r, 1) ?? "")];
      const h = num(r, 72);
      const v = r.type === "ATTRIB" ? num(r, 74) : num(r, 73);
      align = TEXT_ALIGN[h] ?? "start";
      valign = TEXT_VALIGN[v] ?? "baseline";
      place = compose(m, ocs(r, num(r, 30)));
      const justified = (h !== 0 || v !== 0) && r.codes.includes(11);
      position = justified ? [num(r, 11), num(r, 21)] : [num(r, 10), num(r, 20)];
      rotation = (num(r, 50) * Math.PI) / 180;
    }
    lines = lines.filter((l, i, all) => l.trim() || i < all.length - 1);
    if (!lines.some((l) => l.trim())) return;
    const at = apply(place, position[0], position[1]);
    const dir = apply(place, position[0] + Math.cos(rotation), position[1] + Math.sin(rotation));
    const scale = Math.sqrt(Math.abs(determinant(place)));
    const height = num(r, 40, 1) * (scale || 1);
    const text: DxfText = {
      layer,
      position: at,
      height,
      rotation: Math.atan2(dir[1] - at[1], dir[0] - at[0]),
      lines,
      align,
      valign,
    };
    if (!Number.isFinite(at[0]) || !Number.isFinite(at[1]) || !(height > 0)) return;
    this.count(layer);
    this.texts.push(insert === undefined ? text : { ...text, insert });
  }

  private insert(r: Record_, m: Affine, layer: string, parent: number | undefined, depth: number): void {
    const name = str(r, 2);
    const block = this.blocks.get(name);
    if (!block) {
      this.skip("INSERT (missing block)");
      return;
    }
    if (block.xref) {
      this.skip("XREF");
      return;
    }
    if (depth >= MAX_DEPTH || this.stack.has(name)) {
      this.skip("INSERT (nested too deep)");
      return;
    }
    const sx = num(r, 41, 1) || 1;
    const sy = num(r, 42, 1) || 1;
    const rot = (num(r, 50) * Math.PI) / 180;
    const cols = Math.max(1, Math.round(num(r, 70, 1)));
    const rows = Math.max(1, Math.round(num(r, 71, 1)));
    const dx = num(r, 44);
    const dy = num(r, 45);
    const o = compose(m, ocs(r, num(r, 30)));
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const local: Affine = [cos * sx, sin * sx, -sin * sy, cos * sy, 0, 0];
    const base = block.base;
    // A top-level insert gets an entry; what it draws, however deep, points at it.
    const top = parent === undefined;
    const index = top ? this.inserts.length : parent;
    const before = { paths: this.paths.length, texts: this.texts.length };
    let copies = 0;
    this.stack.add(name);
    for (let c = 0; c < cols && copies < MAX_COPIES; c++) {
      for (let rr = 0; rr < rows && copies < MAX_COPIES; rr++, copies++) {
        const ox = num(r, 10) + cos * c * dx - sin * rr * dy;
        const oy = num(r, 20) + sin * c * dx + cos * rr * dy;
        const t = compose(o, [local[0], local[1], local[2], local[3], ox, oy]);
        this.draw(block.entities, compose(t, [1, 0, 0, 1, -base[0], -base[1]]), layer, index, depth + 1);
      }
    }
    this.stack.delete(name);
    if (!top) return;
    let bounds: DxfBounds | null = null;
    for (let k = before.paths; k < this.paths.length; k++) bounds = growBounds(bounds, this.paths[k]!.points);
    for (let k = before.texts; k < this.texts.length; k++)
      bounds = growBounds(bounds, [this.texts[k]!.position]);
    this.inserts.push({
      layer,
      block: name,
      position: apply(o, num(r, 10), num(r, 20)),
      rotation: Math.atan2(o[1] * cos + o[3] * sin, o[0] * cos + o[2] * sin),
      scale: [sx, sy],
      bounds,
    });
  }
}

function dedupe(points: Point[]): Point[] {
  return points.filter((p, i) => i === 0 || p[0] !== points[i - 1]![0] || p[1] !== points[i - 1]![1]);
}

function growBounds(bounds: DxfBounds | null, points: readonly Point[]): DxfBounds | null {
  let minX = bounds ? bounds.min[0] : Infinity;
  let minY = bounds ? bounds.min[1] : Infinity;
  let maxX = bounds ? bounds.max[0] : -Infinity;
  let maxY = bounds ? bounds.max[1] : -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return minX <= maxX ? { min: [minX, minY], max: [maxX, maxY] } : bounds;
}

/**
 * The drawing's bounds, leaving out objects far from the rest: CAD files often hold a stray line or block
 * kilometres away, which would make the drawing look empty. Only drawings of 20 objects or more are judged.
 */
function robustBounds(boxes: readonly DxfBounds[]): { bounds: DxfBounds | null; strays: number } {
  if (boxes.length < 20) {
    let all: DxfBounds | null = null;
    for (const b of boxes) all = growBounds(all, [b.min, b.max]);
    return { bounds: all, strays: 0 };
  }
  const xs = boxes.map((b) => (b.min[0] + b.max[0]) / 2).sort((a, b) => a - b);
  const ys = boxes.map((b) => (b.min[1] + b.max[1]) / 2).sort((a, b) => a - b);
  const q = (list: number[], f: number) =>
    list[Math.min(list.length - 1, Math.max(0, Math.floor(f * (list.length - 1))))]!;
  const x0 = q(xs, 0.02);
  const x1 = q(xs, 0.98);
  const y0 = q(ys, 0.02);
  const y1 = q(ys, 0.98);
  const margin = Math.max(x1 - x0, y1 - y0, 1e-9);
  let bounds: DxfBounds | null = null;
  let strays = 0;
  for (const b of boxes) {
    const far =
      b.max[0] < x0 - margin || b.min[0] > x1 + margin || b.max[1] < y0 - margin || b.min[1] > y1 + margin;
    if (far) strays++;
    else bounds = growBounds(bounds, [b.min, b.max]);
  }
  return { bounds, strays };
}

/**
 * Reads a DXF drawing (text or bytes). Throws {@link DxfError} for a binary DXF or a damaged file; a file
 * with nothing in model space reads as a drawing with no paths.
 */
export function parseDxf(input: string | Uint8Array, options: DxfOptions = {}): DxfDrawing {
  const text = typeof input === "string" ? stripBom(input) : decodeDxf(input);
  if (text.startsWith(BINARY_SENTINEL))
    throw new DxfError("This is a binary DXF. Save it as an ASCII DXF and import that.", "binary");
  const sections = readSections(text);
  if (!sections.size) throw new DxfError("This file has no DXF sections.", "malformed");

  // Header.
  const header = new Map<string, Record_>();
  for (const r of sections.get("HEADER") ?? []) header.set(r.type.toUpperCase(), r);
  const version = header.get("$ACADVER") ? str(header.get("$ACADVER")!, 1) || null : null;
  const units = header.get("$INSUNITS") ? dxfUnits(num(header.get("$INSUNITS")!, 70)) : null;
  const measurement = header.get("$MEASUREMENT");
  const metric = measurement ? num(measurement, 70) === 1 : null;

  // Layers.
  const tableLayers = new Map<string, { color: string; hidden: boolean }>();
  for (const r of sections.get("TABLES") ?? []) {
    if (r.type !== "LAYER") continue;
    const name = str(r, 2);
    if (!name) continue;
    const aci = num(r, 62, 7);
    const trueColour = get(r, 420);
    const rgb = trueColour !== undefined ? Number(trueColour.trim()) : NaN;
    const color = Number.isFinite(rgb)
      ? hex((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255)
      : aciColour(aci || 7);
    tableLayers.set(name, { color, hidden: aci < 0 || (num(r, 70) & 1) === 1 });
  }

  // Blocks.
  const blocks = new Map<string, Block>();
  let block: { name: string; base: Point; entities: Record_[]; xref: boolean } | null = null;
  for (const r of sections.get("BLOCKS") ?? []) {
    if (r.type === "BLOCK") {
      block = { name: str(r, 2), base: [num(r, 10), num(r, 20)], entities: [], xref: (num(r, 70) & 4) === 4 };
    } else if (r.type === "ENDBLK") {
      if (block && block.name && !/^\*paper_space/i.test(block.name)) blocks.set(block.name, block);
      block = null;
    } else if (block) block.entities.push(r);
  }

  const flat = new Flattener(blocks, options.maxPoints ?? 3_000_000);
  flat.draw(sections.get("ENTITIES") ?? [], IDENTITY, null, undefined, 0);

  const layers: DxfLayer[] = [];
  const seen = new Set<string>();
  for (const [name, info] of tableLayers) {
    seen.add(name);
    layers.push({ name, ...info, count: flat.usedLayers.get(name) ?? 0 });
  }
  for (const [name, count] of flat.usedLayers)
    if (!seen.has(name)) layers.push({ name, color: "#ffffff", hidden: false, count });

  const boxes: DxfBounds[] = [];
  for (const p of flat.paths) boxes.push(growBounds(null, p.points)!);
  for (const t of flat.texts) boxes.push({ min: t.position, max: t.position });
  const { bounds, strays } = robustBounds(boxes);

  return {
    version,
    units,
    metric,
    layers,
    paths: flat.paths,
    arcs: flat.arcs,
    texts: flat.texts,
    inserts: flat.inserts,
    bounds,
    strays,
    skipped: flat.skipped,
    truncated: flat.truncated,
  };
}
