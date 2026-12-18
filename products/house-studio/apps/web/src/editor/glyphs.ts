/**
 * Single-stroke letterforms for reading a drawing's lettering (M4 slice 5, ADR 0016): capitals, digits, `&`
 * and `/`, drawn the way a lettering guide or a CAD stroke font draws them, as polylines in a box 10 units
 * tall (y down). A character found in a picture is compared with each one fitted to its own box
 * (`glyphGrid`), so only shape counts there; a glyph's nominal width tells narrow letters from wide ones.
 *
 * Some characters are drawn more than one way (a 4 open or closed, an M whose V reaches the baseline or
 * not, a 1 with a foot), so a class can have several glyphs. A bare stroke (an I or 1 drawn as one line) is
 * told by its narrowness, not by a glyph.
 */

type Point = readonly [number, number];
type Stroke = readonly Point[];

export interface Glyph {
  /** The character it draws. */
  readonly char: string;
  /** Nominal width, in units of a 10-unit cap height. */
  readonly width: number;
  readonly strokes: readonly Stroke[];
}

/** Points along an elliptical arc about (cx, cy), from angle a0 to a1 in degrees (0 right, 90 down). */
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): Point[] {
  const steps = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 15));
  const points: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    points.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return points;
}

const mirror = (strokes: readonly Stroke[], w: number): Stroke[] =>
  strokes.map((s) => s.map(([x, y]): Point => [w - x, 10 - y]));

const SIX: Stroke[] = [
  [
    [5.4, 1.3],
    [4.3, 0.2],
    [3, 0],
    [1.5, 0.4],
    [0.4, 2],
    [0, 4.5],
    [0, 7],
    [0.6, 9],
    [2, 9.9],
    [3.2, 10],
    [5, 9.4],
    [5.9, 8],
    [6, 6.7],
    [5.4, 5.2],
    [4, 4.4],
    [2.6, 4.3],
    [1, 5],
    [0.1, 6.4],
  ],
];

const O_RING = (w: number): Stroke[] => [arc(w / 2, 5, w / 2, 5, 0, 360)];

/** Every glyph, capitals first. */
export const GLYPHS: readonly Glyph[] = [
  {
    char: "A",
    width: 7,
    strokes: [
      [
        [0, 10],
        [3.5, 0],
        [7, 10],
      ],
      [
        [1.3, 6.4],
        [5.7, 6.4],
      ],
    ],
  },
  {
    char: "B",
    width: 6,
    strokes: [
      [[3.6, 5], [0, 5], [0, 0], [3.6, 0], ...arc(3.6, 2.5, 2.4, 2.5, -90, 90)],
      [[0, 5], [0, 10], [3.8, 10], ...arc(3.8, 7.5, 2.2, 2.5, 90, -90), [3.6, 5]],
    ],
  },
  { char: "C", width: 6.5, strokes: [arc(3.5, 5, 3.5, 5, -40, -320)] },
  {
    char: "D",
    width: 6.5,
    strokes: [[[0, 0], [0, 10], [2.5, 10], ...arc(2.5, 5, 4, 5, 90, -90), [0, 0]]],
  },
  {
    char: "E",
    width: 5.5,
    strokes: [
      [
        [5.5, 0],
        [0, 0],
        [0, 10],
        [5.5, 10],
      ],
      [
        [0, 5],
        [4.5, 5],
      ],
    ],
  },
  {
    char: "F",
    width: 5.5,
    strokes: [
      [
        [5.5, 0],
        [0, 0],
        [0, 10],
      ],
      [
        [0, 5],
        [4.5, 5],
      ],
    ],
  },
  {
    char: "G",
    width: 6.5,
    strokes: [
      [...arc(3.5, 5, 3.5, 5, -40, -345), [6.5, 5.6], [3.8, 5.6]],
      [
        [6.5, 5.6],
        [6.5, 10],
      ],
    ],
  },
  {
    char: "H",
    width: 6,
    strokes: [
      [
        [0, 0],
        [0, 10],
      ],
      [
        [6, 0],
        [6, 10],
      ],
      [
        [0, 5],
        [6, 5],
      ],
    ],
  },
  { char: "J", width: 5, strokes: [[[5, 0], [5, 7.5], ...arc(2.5, 7.5, 2.5, 2.5, 0, 180)]] },
  {
    char: "K",
    width: 6,
    strokes: [
      [
        [0, 0],
        [0, 10],
      ],
      [
        [6, 0],
        [0, 6.7],
      ],
      [
        [2.1, 4.4],
        [6, 10],
      ],
    ],
  },
  {
    char: "L",
    width: 5,
    strokes: [
      [
        [0, 0],
        [0, 10],
        [5, 10],
      ],
    ],
  },
  {
    char: "M",
    width: 7.5,
    strokes: [
      [
        [0, 10],
        [0, 0],
        [3.75, 7],
        [7.5, 0],
        [7.5, 10],
      ],
    ],
  },
  {
    char: "M",
    width: 7.5,
    strokes: [
      [
        [0, 10],
        [0, 0],
        [3.75, 10],
        [7.5, 0],
        [7.5, 10],
      ],
    ],
  },
  {
    char: "N",
    width: 6,
    strokes: [
      [
        [0, 10],
        [0, 0],
        [6, 10],
        [6, 0],
      ],
    ],
  },
  { char: "O", width: 7, strokes: O_RING(7) },
  {
    char: "P",
    width: 6,
    strokes: [[[0, 10], [0, 0], [3.3, 0], ...arc(3.3, 2.75, 2.7, 2.75, -90, 90), [0, 5.5]]],
  },
  {
    char: "Q",
    width: 7,
    strokes: [
      ...O_RING(7),
      [
        [4.2, 7.1],
        [7, 10],
      ],
    ],
  },
  {
    char: "R",
    width: 6,
    strokes: [
      [[0, 10], [0, 0], [3.3, 0], ...arc(3.3, 2.75, 2.7, 2.75, -90, 90), [0, 5.5]],
      [
        [3.2, 5.5],
        [6, 10],
      ],
    ],
  },
  {
    char: "S",
    width: 6,
    strokes: [
      [
        [5.8, 1.6],
        [4.8, 0.3],
        [3, 0],
        [1.2, 0.3],
        [0.2, 1.5],
        [0.3, 3.2],
        [1.5, 4.3],
        [3, 4.9],
        [4.5, 5.6],
        [5.7, 6.8],
        [6, 8.3],
        [5.3, 9.5],
        [3, 10],
        [1, 9.7],
        [0, 8.4],
      ],
    ],
  },
  {
    char: "T",
    width: 6,
    strokes: [
      [
        [0, 0],
        [6, 0],
      ],
      [
        [3, 0],
        [3, 10],
      ],
    ],
  },
  { char: "U", width: 6, strokes: [[[0, 0], [0, 7], ...arc(3, 7, 3, 3, 180, 0), [6, 0]]] },
  {
    char: "V",
    width: 7,
    strokes: [
      [
        [0, 0],
        [3.5, 10],
        [7, 0],
      ],
    ],
  },
  {
    char: "W",
    width: 9,
    strokes: [
      [
        [0, 0],
        [2.25, 10],
        [4.5, 2.5],
        [6.75, 10],
        [9, 0],
      ],
    ],
  },
  {
    char: "W",
    width: 9,
    strokes: [
      [
        [0, 0],
        [2.25, 10],
        [4.5, 0],
        [6.75, 10],
        [9, 0],
      ],
    ],
  },
  {
    char: "X",
    width: 6.5,
    strokes: [
      [
        [0, 0],
        [6.5, 10],
      ],
      [
        [6.5, 0],
        [0, 10],
      ],
    ],
  },
  {
    char: "Y",
    width: 7,
    strokes: [
      [
        [0, 0],
        [3.5, 5],
        [7, 0],
      ],
      [
        [3.5, 5],
        [3.5, 10],
      ],
    ],
  },
  {
    char: "Z",
    width: 6,
    strokes: [
      [
        [0, 0],
        [6, 0],
        [0, 10],
        [6, 10],
      ],
    ],
  },
  { char: "0", width: 5.5, strokes: O_RING(5.5) },
  {
    char: "1",
    width: 2.5,
    strokes: [
      [
        [0, 2],
        [2.5, 0],
        [2.5, 10],
      ],
    ],
  },
  {
    char: "1",
    width: 5,
    strokes: [
      [
        [0.6, 2],
        [2.5, 0],
        [2.5, 10],
      ],
      [
        [0, 10],
        [5, 10],
      ],
    ],
  },
  {
    char: "I",
    width: 4,
    strokes: [
      [
        [0, 0],
        [4, 0],
      ],
      [
        [2, 0],
        [2, 10],
      ],
      [
        [0, 10],
        [4, 10],
      ],
    ],
  },
  {
    char: "2",
    width: 6,
    strokes: [
      [
        [0.3, 2.2],
        [1.2, 0.5],
        [3, 0],
        [4.8, 0.5],
        [5.8, 2],
        [5.6, 3.8],
        [4.5, 5.3],
        [0, 10],
        [6, 10],
      ],
    ],
  },
  {
    char: "3",
    width: 6,
    strokes: [
      [
        [0.3, 1.5],
        [1.5, 0.3],
        [3, 0],
        [4.6, 0.4],
        [5.5, 1.6],
        [5.4, 3.1],
        [4.4, 4.3],
        [2.5, 4.8],
        [4.4, 5.2],
        [5.6, 6.3],
        [6, 7.8],
        [5.4, 9.3],
        [3.8, 10],
        [2, 10],
        [0.6, 9.4],
        [0, 8.3],
      ],
    ],
  },
  {
    char: "3",
    width: 6,
    strokes: [
      [
        [0.4, 0],
        [5.6, 0],
        [2.6, 4],
        [4.2, 4.2],
        [5.5, 5.2],
        [6, 7],
        [5.4, 9.2],
        [3.8, 10],
        [2, 10],
        [0.6, 9.4],
        [0, 8.3],
      ],
    ],
  },
  {
    char: "4",
    width: 6.5,
    strokes: [
      [
        [4.8, 10],
        [4.8, 0],
        [0, 7],
        [6.5, 7],
      ],
    ],
  },
  {
    char: "4",
    width: 6.5,
    strokes: [
      [
        [3.2, 0],
        [0, 7],
        [6.5, 7],
      ],
      [
        [4.8, 3.5],
        [4.8, 10],
      ],
    ],
  },
  {
    char: "5",
    width: 6,
    strokes: [
      [
        [5.6, 0],
        [1, 0],
        [0.5, 4.4],
        [2, 3.8],
        [3.6, 3.8],
        [5, 4.5],
        [5.9, 6],
        [6, 7.5],
        [5.3, 9.2],
        [3.5, 10],
        [1.8, 9.9],
        [0.5, 9],
        [0, 8.2],
      ],
    ],
  },
  { char: "6", width: 6, strokes: SIX },
  {
    char: "7",
    width: 6,
    strokes: [
      [
        [0, 0],
        [6, 0],
        [2, 10],
      ],
    ],
  },
  {
    char: "8",
    width: 6,
    strokes: [arc(3, 2.6, 2.6, 2.6, 0, 360), arc(3, 7.35, 3, 2.65, 0, 360)],
  },
  { char: "9", width: 6, strokes: mirror(SIX, 6) },
  {
    char: "&",
    width: 6.5,
    strokes: [
      [
        [6.3, 10],
        [1.4, 3.8],
        [1.1, 2.2],
        [1.7, 0.6],
        [3.1, 0],
        [4.4, 0.6],
        [4.7, 2],
        [4.1, 3.4],
        [0.9, 5.8],
        [0, 7.4],
        [0.4, 9],
        [1.8, 10],
        [3.5, 9.8],
        [5.1, 8.6],
        [6.2, 6.4],
      ],
    ],
  },
  {
    char: "/",
    width: 5,
    strokes: [
      [
        [0, 10],
        [5, 0],
      ],
    ],
  },
];

/** The characters glyphs draw, in a fixed order: costs are indexed by it. */
export const GLYPH_CHARS: readonly string[] = [...new Set(GLYPHS.map((g) => g.char))];

/** Side of the square grid a character is compared on. */
export const GRID = 16;

/**
 * A glyph fitted to a box `aspect` times as wide as it's tall, its strokes `stroke` of the box's height
 * thick, sampled on a {@link GRID}-square grid: each cell how much of it the strokes cover (0 to 1).
 */
export function glyphGrid(glyph: Glyph, aspect: number, stroke: number): Float32Array {
  // Work in units of the box's height: the box is aspect × 1, and the stroke's centreline keeps half a
  // stroke inside it.
  const half = stroke / 2;
  const sx = glyph.width > 0 ? Math.max(0, aspect - stroke) / glyph.width : 0;
  const sy = (1 - stroke) / 10;
  const segments: [number, number, number, number][] = [];
  for (const s of glyph.strokes)
    for (let i = 1; i < s.length; i++)
      segments.push([
        half + s[i - 1]![0] * sx,
        half + s[i - 1]![1] * sy,
        half + s[i]![0] * sx,
        half + s[i]![1] * sy,
      ]);
  // Each cell (aspect/GRID wide, 1/GRID tall) is sampled at 2 × 2 points, covered within half a stroke
  // (and a quarter cell) of a segment; each segment visits only the samples near it.
  const n = 2 * GRID;
  const sw = aspect / n;
  const sh = 1 / n;
  const r = half + 0.5 * sh;
  const covered = new Uint8Array(n * n);
  for (const [ax, ay, bx, by] of segments) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const ix0 = Math.max(0, Math.floor((Math.min(ax, bx) - r) / sw - 0.5));
    const ix1 = Math.min(n - 1, Math.ceil((Math.max(ax, bx) + r) / sw - 0.5));
    const iy0 = Math.max(0, Math.floor((Math.min(ay, by) - r) / sh - 0.5));
    const iy1 = Math.min(n - 1, Math.ceil((Math.max(ay, by) + r) / sh - 0.5));
    for (let iy = iy0; iy <= iy1; iy++)
      for (let ix = ix0; ix <= ix1; ix++) {
        if (covered[iy * n + ix]) continue;
        const x = (ix + 0.5) * sw;
        const y = (iy + 0.5) * sh;
        const t = len > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
        const ex = ax + dx * t - x;
        const ey = ay + dy * t - y;
        if (ex * ex + ey * ey <= r * r) covered[iy * n + ix] = 1;
      }
  }
  const out = new Float32Array(GRID * GRID);
  for (let iy = 0; iy < n; iy++)
    for (let ix = 0; ix < n; ix++) if (covered[iy * n + ix]) out[(iy >> 1) * GRID + (ix >> 1)]! += 0.25;
  return out;
}
