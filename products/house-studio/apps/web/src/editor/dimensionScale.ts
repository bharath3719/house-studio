import type { Vec2 } from "@keystone/geometry";
import type { Lettering, ReadDimension } from "./lettering";

/**
 * A plan's scale from its dimensions (M4 slice 5, ADR 0016): each dimension string read in its lettering
 * (`readLettering`) is measured along the dimension line it's lettered on, between the extension lines at
 * its ends, and gives millimetres to a pixel. The scale is the one most dimensions agree on: the ones
 * misread or mismeasured, and those of a drawing at another scale on the same sheet, don't agree with it.
 *
 * Other lines cross dimension lines too (a hatch's outline, a window's centre line), so each side of a
 * dimension offers a few places it may end: the next lines crossing it, and its own end (an arrow's tip).
 * A crossing marked as a dimension's end (an arrowhead, a tick or a dot) counts for more than a bare one.
 * Each dimension agrees with a scale through whichever of its measures is nearest.
 */

/** A dimension string measured on its line, in the ink map's pixels. */
export interface MeasuredDimension extends ReadDimension {
  /** The ends of what it measures, on its line. */
  readonly from: Vec2;
  readonly to: Vec2;
  /** Millimetres to a pixel, by it. */
  readonly mmPerPx: number;
  /** How sure the measure is, 0 to 1: how its ends are marked, and whether they're the nearest. */
  readonly weight: number;
}

/** A plan's scale, read from the dimensions that agree on it. */
export interface ReadScale {
  /** Millimetres to an ink-map pixel. */
  readonly mmPerPx: number;
  /** The dimensions that agree on it, each as it was measured to agree. */
  readonly dimensions: readonly MeasuredDimension[];
}

/** Dimensions within this share of each other's scale agree. */
const AGREE = 0.015;
/** What the dimensions that agree must count for together, with two of them at least. */
const MIN_SUPPORT = 0.6;
/**
 * Lettering is 2 to 6 mm tall on paper, and plans are drawn at 1:20 to 1:250, so at the right scale it's
 * this tall in the building, mm: a scale that makes it shorter or taller is wrong.
 */
const LETTERING_MM = [50, 1500] as const;
/** Places a dimension may end each side: the nearest few crossings, then the line's end. */
const MAX_ENDS = 5;

/** Pixels along a dimension line and across it, for one reading along x or y. */
interface Lines {
  /** Ink at a pixel `a` along and `c` across; false off the picture. */
  at(a: number, c: number): boolean;
  readonly along: number;
  /** Back to a picture point. */
  point(a: number, c: number): Vec2;
}

function linesAlong(ink: Uint8Array, width: number, height: number, along: "x" | "y"): Lines {
  return along === "x"
    ? {
        at: (a, c) => a >= 0 && c >= 0 && a < width && c < height && ink[c * width + a] === 1,
        along: width,
        point: (a, c) => [a, c],
      }
    : {
        at: (a, c) => a >= 0 && c >= 0 && a < height && c < width && ink[a * width + c] === 1,
        along: height,
        point: (a, c) => [c, a],
      };
}

/** Where a dimension line may end, `a` along it at `c` across. */
interface End {
  readonly a: number;
  readonly c: number;
  /** How likely this is the dimension's end: a marked crossing 1, a bare one or the line's end less. */
  readonly weight: number;
  /** What going on past it costs the ends beyond: a dimension seldom runs past a marked end. */
  readonly pass: number;
}

/** What a bare crossing and an unmarked line end count for, against an end marked as one. */
const BARE = 0.55;
/** What going on past a bare crossing, and past a marked one or a wall, costs. */
const PASS_BARE = 0.85;
const PASS_MARKED = 0.6;

/**
 * Every way a dimension string may measure on its dimension line: the thin line beside it (or through it,
 * broken round it) running its way, followed each way from the lettering past up to three lines crossing
 * it to where it ends. Empty when no line runs past the lettering on both sides.
 */
export function measureDimension(
  ink: Uint8Array,
  width: number,
  height: number,
  dim: ReadDimension,
  lettering: readonly (readonly [number, number, number, number])[],
): MeasuredDimension[] {
  const l = linesAlong(ink, width, height, dim.along);
  const [x0, y0, x1, y1] = dim.box;
  const [a0, a1, c0, c1] = dim.along === "x" ? [x0, x1, y0, y1] : [y0, y1, x0, x1];
  const h = dim.height;
  const reach = Math.ceil(2 * h);
  const lead = Math.ceil(1.2 * h);
  // How much of a line runs off one side of the lettering, starting within `lead` of it, along row c.
  const flank = (c: number, dir: 1 | -1): number => {
    let a = dir > 0 ? a1 + 1 : a0 - 1;
    let skipped = 0;
    while (!l.at(a, c) && skipped <= lead) {
      a += dir;
      skipped++;
    }
    if (skipped > lead) return 0;
    let run = 0;
    let gap = 0;
    while (run < reach) {
      if (l.at(a, c)) gap = 0;
      else if (++gap > 1) break;
      run++;
      a += dir;
    }
    return run - gap;
  };
  // Rows with line on both sides; the band of them nearest the lettering, if thin, is the dimension line.
  const span = Math.ceil(1.5 * h);
  const rows: number[] = [];
  for (let c = c0 - span; c <= c1 + span; c++)
    if (Math.min(flank(c, -1), flank(c, 1)) >= Math.min(0.6 * h, 6)) rows.push(c);
  const bands: { from: number; to: number }[] = [];
  for (const c of rows) {
    const b = bands[bands.length - 1];
    if (b && c === b.to + 1) b.to = c;
    else bands.push({ from: c, to: c });
  }
  const middle = (c0 + c1) / 2;
  const band = bands
    .filter((b) => b.to - b.from + 1 <= Math.max(3, 0.35 * h))
    .sort((p, q) => Math.abs((p.from + p.to) / 2 - middle) - Math.abs((q.from + q.to) / 2 - middle))[0];
  if (!band) return [];
  const c = Math.round((band.from + band.to) / 2);
  const thickness = band.to - band.from + 1;
  const inLettering = (a: number, cc: number): boolean => {
    const [px, py] = l.point(a, cc);
    return lettering.some(
      (b) => b !== dim.box && px >= b[0] - 1 && px <= b[2] + 1 && py >= b[1] - 1 && py <= b[3] + 1,
    );
  };
  const ends = (dir: 1 | -1): End[] => {
    let a = dir > 0 ? a1 + 1 : a0 - 1;
    for (let k = 0; k <= lead && !l.at(a, c); k++) a += dir;
    return follow(l, a, c, dir, h, thickness, inLettering);
  };
  // Each end's weight, less what passing the ends before it costs.
  const weighed = (es: End[]) => {
    let passed = 1;
    return es.map((e) => {
      const w = { ...e, weight: e.weight * passed };
      passed *= e.pass;
      return w;
    });
  };
  const left = weighed(ends(-1));
  const right = weighed(ends(1));
  const out: MeasuredDimension[] = [];
  const shortest = Math.max(1.5 * h, 0.6 * (a1 - a0 + 1));
  for (const p of left)
    for (const q of right) {
      const px = q.a - p.a;
      if (px < shortest) continue;
      out.push({
        ...dim,
        from: l.point(p.a, p.c),
        to: l.point(q.a, q.c),
        mmPerPx: dim.mm / px,
        weight: p.weight * q.weight,
      });
    }
  return out;
}

/**
 * Follows a thin line from `start` (on ink) in direction `dir`, keeping to it as it drifts a pixel or two on
 * a scan turned a little, past up to {@link MAX_ENDS} lines crossing it (ink reaching 0.4 of the lettering's
 * height off it: an extension line, a tick, a wall, or a shrub drawn across it) to its end. Returns each
 * crossing (its middle, or a wall's near face) and the end. Crossings marked as a dimension's end (an
 * arrowhead, a tick or a dot) and walls weigh more.
 */
function follow(
  l: Lines,
  start: number,
  c0: number,
  dir: 1 | -1,
  h: number,
  thickness: number,
  ignore: (a: number, c: number) => boolean,
): End[] {
  const out: End[] = [];
  let c = c0;
  let last = start;
  let gap = 0;
  const maxGap = Math.max(3, Math.round(0.25 * h));
  const reach = Math.ceil(1.5 * h);
  const off = 0.4 * h;
  // The run of ink across the line at a, about its middle.
  const across = (a: number): [number, number] | null => {
    const rc = Math.round(c);
    const hit = [0, -1, 1, -2, 2].map((k) => rc + k).find((cc) => l.at(a, cc));
    if (hit === undefined) return null;
    let top = hit;
    let bottom = hit;
    while (top > hit - reach && l.at(a, top - 1)) top--;
    while (bottom < hit + reach && l.at(a, bottom + 1)) bottom++;
    return [top, bottom];
  };
  const crossing = (run: [number, number]) =>
    Math.max(c - thickness / 2 - run[0], run[1] - (c + thickness / 2)) >= off;
  for (let a = start; a >= 0 && a < l.along && out.length < MAX_ENDS; a += dir) {
    const run = across(a);
    if (!run) {
      if (++gap > maxGap) break;
      continue;
    }
    gap = 0;
    last = a;
    if (run[1] - run[0] + 1 <= thickness + 2) {
      c = 0.8 * c + 0.2 * ((run[0] + run[1]) / 2);
      continue;
    }
    if (!crossing(run) || ignore(a, Math.round(c))) continue;
    // A line crossing: find its other side, then go on past it.
    let far = a;
    for (let b = a + dir; b >= 0 && b < l.along && Math.abs(b - a) < 2 * h; b += dir) {
      const r = across(b);
      if (!r || !crossing(r)) break;
      far = b;
    }
    const crossed = Math.abs(far - a) + 1;
    const near = a;
    a = far;
    last = far;
    // A wall: the dimension ends at its near face.
    if (crossed > 0.3 * h) {
      out.push({ a: near, c, weight: 1, pass: PASS_MARKED });
      continue;
    }
    // Lines that cross it askew or curving (a shrub's outline) don't end dimensions.
    const at = (near + far) / 2;
    if (!square(l, at, c, h, thickness, crossed)) continue;
    const m = marked(l, at, c, h, thickness, crossed);
    out.push({ a: at, c, weight: m ? 1 : BARE, pass: m ? PASS_MARKED : PASS_BARE });
  }
  if (out.length < MAX_ENDS)
    out.push({ a: last, c, weight: arrowed(l, last, c, dir, h, thickness) ? 1 : BARE, pass: 0 });
  return out;
}

/**
 * Whether the line crossing a dimension line at `a` crosses it square and straight, as extension lines
 * do, on one side of it at least: it stays over the crossing for 0.4 of the lettering's height.
 */
function square(l: Lines, a: number, c: number, h: number, thickness: number, crossed: number): boolean {
  const from = Math.ceil(thickness / 2) + 1;
  const to = Math.ceil(0.4 * h) + from;
  const half = crossed / 2 + 1;
  return ([-1, 1] as const).some((side) => {
    let hits = 0;
    for (let d = from; d <= to; d++) {
      const cc = Math.round(c + side * d);
      for (let k = Math.floor(a - half); k <= Math.ceil(a + half); k++)
        if (l.at(k, cc)) {
          hits++;
          break;
        }
    }
    return hits >= 0.9 * (to - from + 1);
  });
}

/** Whether a dimension line ends at `a` in an arrowhead or a dot: ink round its tip beyond the line. */
function arrowed(l: Lines, a: number, c: number, dir: 1 | -1, h: number, thickness: number): boolean {
  const back = Math.ceil(0.8 * h);
  const across = Math.ceil(0.35 * h);
  let ink = 0;
  for (let k = 0; k <= back; k++)
    for (let dc = -across; dc <= across; dc++) if (l.at(a - dir * k, Math.round(c + dc))) ink++;
  return ink - thickness * (back + 1) >= 0.05 * h * h;
}

/**
 * Whether a line crossing a dimension line at `a` is marked as the dimension's end: an arrowhead, a tick or
 * a dot there puts ink round the crossing off the two lines themselves.
 */
function marked(
  l: Lines,
  a: number,
  c: number,
  h: number,
  thickness: number,
  crossingWidth: number,
): boolean {
  const along = Math.ceil(0.6 * h);
  const across = Math.ceil(0.35 * h);
  const onLine = thickness / 2 + 1;
  const onCrossing = crossingWidth / 2 + 1;
  let ink = 0;
  for (let da = -along; da <= along; da++)
    for (let dc = -across; dc <= across; dc++)
      if (Math.abs(dc) > onLine && Math.abs(da) > onCrossing && l.at(Math.round(a + da), Math.round(c + dc)))
        ink++;
  return ink >= MARK * h * h;
}

/** Ink off the lines round a crossing, as a share of the lettering's height squared, that marks an end. */
const MARK = 0.03;

/**
 * The scale most of a plan's dimensions agree on, within 1.5%: each dimension counts for its confidence and
 * the weight of its best measure at that scale, and the scale is their total length in millimetres over
 * their total in pixels. Feet and inches where two or more are read, else metric. A scale at which the
 * lettering wouldn't be lettering-sized is no scale. Null unless two or more agree.
 */
export function scaleFromDimensions(
  ink: Uint8Array,
  width: number,
  height: number,
  lettering: Lettering,
): ReadScale | null {
  const measured = lettering.dimensions
    .map((d) => measureDimension(ink, width, height, d, lettering.boxes))
    .filter((ms) => ms.length);
  // Feet and inches are lettered with their marks; bare numbers are metric only on a plan with none.
  const imperial = measured.filter((ms) => ms[0]!.units === "imperial");
  const pool = imperial.length >= 2 ? imperial : measured.filter((ms) => ms[0]!.units === "metric");
  // Each dimension's best measure agreeing with a scale, if any.
  const agreeing = (s: number): MeasuredDimension[] =>
    pool.flatMap((ms) => {
      const tall = ms[0]!.height * s;
      if (tall < LETTERING_MM[0] || tall > LETTERING_MM[1]) return [];
      const near = ms.filter((m) => Math.abs(m.mmPerPx / s - 1) <= AGREE);
      if (!near.length) return [];
      return [near.reduce((p, q) => (q.weight > p.weight ? q : p))];
    });
  const support = (ds: readonly MeasuredDimension[]) => ds.reduce((s, d) => s + d.confidence * d.weight, 0);
  let bestScale = 0;
  let bestSupport = 0;
  for (const ms of pool)
    for (const m of ms) {
      const s = support(agreeing(m.mmPerPx));
      if (s > bestSupport) {
        bestSupport = s;
        bestScale = m.mmPerPx;
      }
    }
  if (!bestScale) return null;
  const total = (ds: readonly MeasuredDimension[]) =>
    ds.reduce((s, d) => s + d.mm, 0) / ds.reduce((s, d) => s + d.mm / d.mmPerPx, 0);
  const agree = agreeing(total(agreeing(bestScale)));
  if (agree.length < 2 || support(agree) < MIN_SUPPORT) return null;
  return { mmPerPx: total(agree), dimensions: agree };
}
