/**
 * A small PDF 1.4 writer for vector sheets (ADR 0013): pages of paths (filled, stroked, dashed, hatched with
 * tiling patterns, see-through) and text in the standard Helvetica fonts, which every PDF reader has, so no
 * font is embedded. Text is WinAnsi encoded; characters it lacks are written as "?". Coordinates are in a
 * page unit of the caller's choosing (millimetres, say), with y up from the bottom-left corner as in PDF.
 */

/** A colour in DeviceRGB, each channel 0 to 1. */
export type PdfColor = readonly [r: number, g: number, b: number];

export type PdfPoint = readonly [x: number, y: number];

/** A hatch tile, in page units: a square with an optional background, lines and dots, turned by `angle`. */
export interface PdfPattern {
  readonly size: number;
  /** Degrees counterclockwise. */
  readonly angle?: number;
  readonly background?: PdfColor;
  readonly ink: PdfColor;
  /** Line width, page units. */
  readonly width?: number;
  /** Lines inside the tile, from (x1, y1) to (x2, y2). */
  readonly lines?: readonly (readonly [x1: number, y1: number, x2: number, y2: number])[];
  /** Filled dots inside the tile, centre and radius. */
  readonly dots?: readonly (readonly [x: number, y: number, r: number])[];
}

export interface PdfRing {
  readonly points: readonly PdfPoint[];
  readonly closed: boolean;
}

export interface PdfPath {
  readonly kind: "path";
  readonly rings: readonly PdfRing[];
  /** A colour, or a pattern by its name in {@link PdfDocument.patterns}. */
  readonly fill?: PdfColor | { readonly pattern: string };
  readonly fillOpacity?: number;
  readonly stroke?: PdfColor;
  readonly strokeOpacity?: number;
  /** Line width, page units (default 0.25 of a point). */
  readonly width?: number;
  /** Dash and gap lengths, page units. */
  readonly dash?: readonly number[];
  readonly cap?: "butt" | "round" | "square";
  readonly join?: "miter" | "round" | "bevel";
  /** Fill by the even-odd rule (holes punched by inner rings whichever way they run). */
  readonly evenOdd?: boolean;
}

export interface PdfText {
  readonly kind: "text";
  readonly x: number;
  readonly y: number;
  readonly text: string;
  /** Font size, page units. */
  readonly size: number;
  readonly bold?: boolean;
  readonly color?: PdfColor;
  /** Degrees counterclockwise. */
  readonly angle?: number;
  /** Where (x, y) is along the text: its start (default), middle or end. */
  readonly anchor?: "start" | "middle" | "end";
  /** Where (x, y) is across it: on the baseline (default), or half way up the capitals. */
  readonly baseline?: "alphabetic" | "middle";
}

export type PdfItem = PdfPath | PdfText;

export interface PdfPage {
  /** Page size, page units. */
  readonly width: number;
  readonly height: number;
  /** Drawn in order, back to front. */
  readonly items: readonly PdfItem[];
}

export interface PdfDocument {
  /** Points in a page unit: {@link PT_PER_MM} for millimetres. Default 1 (points). */
  readonly unit?: number;
  readonly pages: readonly PdfPage[];
  readonly patterns?: Readonly<Record<string, PdfPattern>>;
  readonly title?: string;
  readonly subject?: string;
  readonly creator?: string;
  readonly created?: Date;
}

export interface PdfOptions {
  /** zlib-compresses bytes (RFC 1950): content streams are deflated with it. Streams are stored plain without one. */
  readonly deflate?: (bytes: Uint8Array) => Uint8Array;
}

/** Points in a millimetre. */
export const PT_PER_MM = 72 / 25.4;

// ── Helvetica metrics ──────────────────────────────────────────

/** Advance widths (1/1000 em) of printable ASCII, from space (32) to tilde (126). */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278,
  500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469,
  556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278,
  556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584,
  556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556,
  333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
/** Widths of the WinAnsi characters past ASCII that aren't an accented ASCII letter. */
const SPECIAL_WIDTHS: Readonly<Record<string, readonly [regular: number, bold: number]>> = {
  "€": [556, 556],
  "‚": [222, 278],
  "„": [333, 500],
  "…": [1000, 1000],
  "†": [556, 556],
  "‡": [556, 556],
  "‰": [1000, 1000],
  "‹": [333, 333],
  "›": [333, 333],
  Œ: [1000, 1000],
  œ: [944, 944],
  "‘": [222, 278],
  "’": [222, 278],
  "“": [333, 500],
  "”": [333, 500],
  "•": [350, 350],
  "–": [556, 556],
  "—": [1000, 1000],
  "™": [1000, 1000],
  " ": [278, 278],
  "¡": [333, 333],
  "¢": [556, 556],
  "£": [556, 556],
  "¤": [556, 556],
  "¥": [556, 556],
  "¦": [260, 280],
  "§": [556, 556],
  "¨": [333, 333],
  "©": [737, 737],
  ª: [370, 370],
  "«": [556, 556],
  "¬": [584, 584],
  "­": [333, 333],
  "®": [737, 737],
  "¯": [333, 333],
  "°": [400, 400],
  "±": [584, 584],
  "²": [333, 333],
  "³": [333, 333],
  "´": [333, 333],
  µ: [556, 611],
  "¶": [537, 556],
  "·": [278, 278],
  "¸": [333, 333],
  "¹": [333, 333],
  º: [365, 365],
  "»": [556, 556],
  "¼": [834, 834],
  "½": [834, 834],
  "¾": [834, 834],
  "¿": [611, 611],
  Æ: [1000, 1000],
  Ð: [722, 722],
  "×": [584, 584],
  Ø: [778, 778],
  Þ: [667, 667],
  ß: [611, 611],
  æ: [889, 889],
  ð: [556, 611],
  "÷": [584, 584],
  ø: [611, 611],
  þ: [556, 611],
};

/** Helvetica's capital height, em. */
const CAP_HEIGHT = 0.718;

function charWidth(ch: string, bold: boolean): number {
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  const code = ch.charCodeAt(0);
  if (code >= 32 && code <= 126) return table[code - 32]!;
  const special = SPECIAL_WIDTHS[ch];
  if (special) return special[bold ? 1 : 0];
  // An accented letter is as wide as its letter.
  const base = ch.normalize("NFD")[0]!;
  const baseCode = base.charCodeAt(0);
  if (base !== ch && baseCode >= 32 && baseCode <= 126) return table[baseCode - 32]!;
  return table["?".charCodeAt(0) - 32]!;
}

/** How long `text` is in Helvetica (bold or not) at a font size, in the size's units. */
export function textWidth(text: string, size: number, bold = false): number {
  let width = 0;
  for (const ch of winAnsiText(text)) width += charWidth(ch, bold);
  return (width * size) / 1000;
}

// ── WinAnsi ────────────────────────────────────────────────────

/** WinAnsi codes 0x80 to 0x9F, by character. */
const WIN_ANSI_HIGH: ReadonlyMap<string, number> = new Map(
  (
    [
      ["€", 0x80],
      ["‚", 0x82],
      ["ƒ", 0x83],
      ["„", 0x84],
      ["…", 0x85],
      ["†", 0x86],
      ["‡", 0x87],
      ["ˆ", 0x88],
      ["‰", 0x89],
      ["Š", 0x8a],
      ["‹", 0x8b],
      ["Œ", 0x8c],
      ["Ž", 0x8e],
      ["‘", 0x91],
      ["’", 0x92],
      ["“", 0x93],
      ["”", 0x94],
      ["•", 0x95],
      ["–", 0x96],
      ["—", 0x97],
      ["˜", 0x98],
      ["™", 0x99],
      ["š", 0x9a],
      ["›", 0x9b],
      ["œ", 0x9c],
      ["ž", 0x9e],
      ["Ÿ", 0x9f],
    ] as const
  ).map(([c, code]) => [c, code]),
);

/** The WinAnsi code for a character, or null if it has none. */
function winAnsiCode(ch: string): number | null {
  const code = ch.codePointAt(0)!;
  if ((code >= 32 && code <= 126) || (code >= 0xa0 && code <= 0xff)) return code;
  return WIN_ANSI_HIGH.get(ch) ?? null;
}

/**
 * The text as WinAnsi can write it: characters composed where they can be (e + ◌́ becomes é), tabs and line
 * breaks as spaces, and characters with no WinAnsi code as "?".
 */
export function winAnsiText(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) {
    if (ch === "\t" || ch === "\n" || ch === "\r") out += " ";
    else out += winAnsiCode(ch) === null ? "?" : ch;
  }
  return out;
}

/** A PDF literal string of WinAnsi text: parentheses and backslashes escaped, other bytes past ASCII in octal. */
function literal(text: string): string {
  let out = "(";
  for (const ch of winAnsiText(text)) {
    const code = winAnsiCode(ch)!;
    if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += ch;
  }
  return `${out})`;
}

/** A text string for the document information: literal if plain ASCII, else UTF-16BE in hex. */
function infoString(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return `(${text.replace(/[()\\]/g, (c) => `\\${c}`)})`;
  let hex = "FEFF";
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

// ── Writing ────────────────────────────────────────────────────

/** A number as PDF writes it: at most 3 decimals, no exponent, no "-0". */
export function pdfNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 1000) / 1000;
  if (rounded === 0) return "0";
  let text = rounded.toFixed(3);
  text = text.replace(/\.?0+$/, "");
  return text;
}

const num = pdfNumber;
const colour = (c: PdfColor) => c.map((v) => num(Math.min(1, Math.max(0, v)))).join(" ");

/** Bezier control offset for a quarter circle. */
const KAPPA = 0.5522847498;

function circle(x: number, y: number, r: number): string {
  const k = r * KAPPA;
  return [
    `${num(x + r)} ${num(y)} m`,
    `${num(x + r)} ${num(y + k)} ${num(x + k)} ${num(y + r)} ${num(x)} ${num(y + r)} c`,
    `${num(x - k)} ${num(y + r)} ${num(x - r)} ${num(y + k)} ${num(x - r)} ${num(y)} c`,
    `${num(x - r)} ${num(y - k)} ${num(x - k)} ${num(y - r)} ${num(x)} ${num(y - r)} c`,
    `${num(x + k)} ${num(y - r)} ${num(x + r)} ${num(y - k)} ${num(x + r)} ${num(y)} c`,
    "h",
  ].join("\n");
}

/** One page's or pattern's drawing operators, and the graphics states and patterns it uses. */
class ContentBuilder {
  readonly lines: string[] = [];
  constructor(
    private readonly alpha: (fill: number, stroke: number) => string,
    private readonly patternName: (name: string) => string,
  ) {}

  path(p: PdfPath): void {
    const rings = p.rings.filter((r) => r.points.length >= 2);
    if (!rings.length) return;
    const fill = p.fill;
    const stroke = p.stroke;
    if (!fill && !stroke) return;
    const out = this.lines;
    out.push("q");
    const fillOpacity = fill ? (p.fillOpacity ?? 1) : 1;
    const strokeOpacity = stroke ? (p.strokeOpacity ?? 1) : 1;
    if (fillOpacity < 1 || strokeOpacity < 1) out.push(`/${this.alpha(fillOpacity, strokeOpacity)} gs`);
    if (fill) {
      if ("pattern" in fill) out.push(`/Pattern cs /${this.patternName(fill.pattern)} scn`);
      else out.push(`${colour(fill)} rg`);
    }
    if (stroke) {
      out.push(`${colour(stroke)} RG`);
      out.push(`${num(p.width ?? 0.25)} w`);
      if (p.dash?.length) out.push(`[${p.dash.map(num).join(" ")}] 0 d`);
      if (p.cap) out.push(`${p.cap === "butt" ? 0 : p.cap === "round" ? 1 : 2} J`);
      if (p.join) out.push(`${p.join === "miter" ? 0 : p.join === "round" ? 1 : 2} j`);
    }
    for (const ring of rings) {
      const [first, ...rest] = ring.points;
      let d = `${num(first![0])} ${num(first![1])} m`;
      for (const pt of rest) d += `\n${num(pt[0])} ${num(pt[1])} l`;
      if (ring.closed) d += "\nh";
      out.push(d);
    }
    const star = p.evenOdd ? "*" : "";
    out.push(fill && stroke ? `B${star}` : fill ? `f${star}` : "S");
    out.push("Q");
  }

  text(t: PdfText): void {
    const text = winAnsiText(t.text);
    if (!text.trim()) return;
    const bold = !!t.bold;
    const width = textWidth(text, t.size, bold);
    const along = t.anchor === "middle" ? -width / 2 : t.anchor === "end" ? -width : 0;
    const across = t.baseline === "middle" ? (-CAP_HEIGHT * t.size) / 2 : 0;
    const angle = ((t.angle ?? 0) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = t.x + along * cos - across * sin;
    const y = t.y + along * sin + across * cos;
    this.lines.push(
      "BT",
      `/${bold ? "F2" : "F1"} ${num(t.size)} Tf`,
      `${colour(t.color ?? [0, 0, 0])} rg`,
      `${num(cos)} ${num(sin)} ${num(-sin)} ${num(cos)} ${num(x)} ${num(y)} Tm`,
      `${literal(text)} Tj`,
      "ET",
    );
  }
}

const encoder = new TextEncoder();

/** Latin-1 bytes of a string whose characters are all below 256. */
function latin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function pdfDate(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `D:${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

/** Writes a PDF of the pages. */
export function writePdf(doc: PdfDocument, options: PdfOptions = {}): Uint8Array {
  const unit = doc.unit ?? 1;
  const chunks: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    length += bytes.length;
  };
  const write = (text: string) => push(latin1(text));

  // Object numbers: 1 catalog, 2 page tree, 3 and 4 fonts, 5 resources, 6 info, then patterns, then pages.
  const patternNames = Object.keys(doc.patterns ?? {});
  const patternIds = new Map(patternNames.map((name, i) => [name, `P${i}`]));
  const firstPattern = 7;
  const firstPage = firstPattern + patternNames.length;
  const pageObject = (i: number) => firstPage + i * 2;
  const total = firstPage + doc.pages.length * 2;

  const alphas = new Map<string, string>();
  const alpha = (fill: number, stroke: number) => {
    const key = `${num(fill)} ${num(stroke)}`;
    let name = alphas.get(key);
    if (!name) alphas.set(key, (name = `A${alphas.size}`));
    return name;
  };
  const usedPattern = (name: string) => {
    const id = patternIds.get(name);
    if (!id) throw new Error(`No pattern named ${name}.`);
    return id;
  };

  const stream = (dict: string, content: string) => {
    let data: Uint8Array = encoder.encode(content);
    let filter = "";
    if (options.deflate) {
      data = options.deflate(data);
      filter = " /Filter /FlateDecode";
    }
    return { head: `<< ${dict}${dict ? " " : ""}/Length ${data.length}${filter} >>\nstream\n`, data };
  };

  // Page contents first, so the resources know every graphics state used.
  const contents = doc.pages.map((page) => {
    const builder = new ContentBuilder(alpha, usedPattern);
    // The unit to six places, so scaled drawings measure true across the page.
    const scale = String(Math.round(unit * 1e6) / 1e6);
    if (unit !== 1) builder.lines.push(`${scale} 0 0 ${scale} 0 0 cm`);
    for (const item of page.items) {
      if (item.kind === "path") builder.path(item);
      else builder.text(item);
    }
    return builder.lines.join("\n");
  });

  write("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const object = (id: number, body: string | { head: string; data: Uint8Array }) => {
    offsets[id] = length;
    if (typeof body === "string") {
      write(`${id} 0 obj\n${body}\nendobj\n`);
      return;
    }
    write(`${id} 0 obj\n${body.head}`);
    push(body.data);
    write("\nendstream\nendobj\n");
  };

  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  const kids = doc.pages.map((_, i) => `${pageObject(i)} 0 R`).join(" ");
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${doc.pages.length} >>`);
  object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  object(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const states = [...alphas].map(
    ([key, name]) => `/${name} << /Type /ExtGState /ca ${key.split(" ")[0]} /CA ${key.split(" ")[1]} >>`,
  );
  const patternRefs = patternNames.map((name, i) => `/${patternIds.get(name)} ${firstPattern + i} 0 R`);
  object(
    5,
    `<< /ProcSet [/PDF /Text] /Font << /F1 3 0 R /F2 4 0 R >>` +
      (states.length ? ` /ExtGState << ${states.join(" ")} >>` : "") +
      (patternRefs.length ? ` /Pattern << ${patternRefs.join(" ")} >>` : "") +
      " >>",
  );
  const info = [
    doc.title ? `/Title ${infoString(doc.title)}` : "",
    doc.subject ? `/Subject ${infoString(doc.subject)}` : "",
    doc.creator ? `/Creator ${infoString(doc.creator)}` : "",
    "/Producer (Keystone file-io)",
    `/CreationDate (${pdfDate(doc.created ?? new Date())})`,
  ].filter(Boolean);
  object(6, `<< ${info.join(" ")} >>`);

  patternNames.forEach((name, i) => {
    const p = doc.patterns![name]!;
    const angle = ((p.angle ?? 0) * Math.PI) / 180;
    const a = unit * Math.cos(angle);
    const b = unit * Math.sin(angle);
    const ops: string[] = [];
    if (p.background) ops.push(`${colour(p.background)} rg`, `0 0 ${num(p.size)} ${num(p.size)} re f`);
    if (p.lines?.length) {
      ops.push(`${colour(p.ink)} RG`, `${num(p.width ?? p.size / 10)} w`);
      for (const [x1, y1, x2, y2] of p.lines) ops.push(`${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l`);
      ops.push("S");
    }
    if (p.dots?.length) {
      ops.push(`${colour(p.ink)} rg`);
      for (const [x, y, r] of p.dots) ops.push(circle(x, y, r));
      ops.push("f");
    }
    object(
      firstPattern + i,
      stream(
        `/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 ${num(p.size)} ${num(p.size)}] /XStep ${num(p.size)} /YStep ${num(p.size)} /Matrix [${num(a)} ${num(b)} ${num(-b)} ${num(a)} 0 0] /Resources << >>`,
        ops.join("\n"),
      ),
    );
  });

  doc.pages.forEach((page, i) => {
    const id = pageObject(i);
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width * unit)} ${num(page.height * unit)}] /Resources 5 0 R /Contents ${id + 1} 0 R >>`,
    );
    object(id + 1, stream("", contents[i]!));
  });

  const xref = length;
  let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let id = 1; id < total; id++) table += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  write(table);
  write(`trailer\n<< /Size ${total} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
