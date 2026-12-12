import { add, distance, dot, intersectLines, perp, scale, sub, type Vec2 } from "@keystone/geometry";

/**
 * Tracing walls drawn in an underlay (ADR 0010): the image becomes an ink map (dark ink against paper),
 * and under the pointer the wall band it belongs to is measured: its centreline, thickness and ends, and
 * the corner where it meets another band. Pure and framework-free; coordinates are ink-map pixels, x
 * right and y down.
 */

/** A picture reduced to ink (1) and paper (0). */
export interface InkMap {
  readonly width: number;
  readonly height: number;
  readonly ink: Uint8Array;
}

/** A wall band: a run of ink of steady thickness, or two parallel lines (a hollow wall). */
export interface Band {
  /** A point on its centreline. */
  readonly centre: Vec2;
  /** Unit direction along it. */
  readonly dir: Vec2;
  /** Face to face, px. */
  readonly thickness: number;
  /** Where its centreline stops, both ways. */
  readonly ends: readonly [Vec2, Vec2];
  /** Drawn as two lines rather than filled. */
  readonly hollow: boolean;
}

export type TraceKind = "corner" | "end" | "centre";

export interface TraceHit {
  /** Where the point snaps: the corner where two bands' centrelines cross, a band's end, or its centreline. */
  readonly point: Vec2;
  readonly kind: TraceKind;
  /** The band under the pointer, and for a corner the band it meets. */
  readonly bands: readonly Band[];
}

export interface TraceOptions {
  /** How far from the pointer to look for ink, and to snap to an end or corner, px. */
  readonly radius: number;
  /** Thickest wall to look for, px: a parallel line further than this doesn't make a hollow wall. */
  readonly maxThickness: number;
  /**
   * Thinnest filled wall, px. Ink thinner than this is a line (a dimension, a door leaf, furniture), which
   * is a wall only as one face of a hollow wall.
   */
  readonly minThickness: number;
}

/** Longest the ink map is on either side; bigger pictures are scaled down first. */
export const INK_MAP_MAX = 3000;
/** Ink is at least this much darker than the paper around it. */
const INK_CONTRAST = 0.3;
/** Directions probed for a band, over half a turn. */
const DIRECTIONS = 90;
/** A band is at least this many times longer than it is thick. */
const ELONGATION = 3;
/** Shortest band, px. */
const MIN_BAND = 12;
/** Longest run measured, px. */
const MAX_RUN = 4000;
/** Bands meeting at less than this aren't a corner. */
const MIN_CORNER_ANGLE = (30 * Math.PI) / 180;

/**
 * Separates ink from paper with an adaptive threshold (Bradley and Roth's local mean), so the uneven
 * light of a phone photo doesn't turn shadows into ink: a pixel is ink where it is clearly darker than
 * the mean of a window around it an eighth of the picture wide. A closing (grow, then shrink, by one pixel)
 * fills pinholes and JPEG noise inside bands.
 *
 * `luminance` is one byte per pixel, 0 black to 255 white. `contrast` is how much darker than the paper
 * around it ink is: lower keeps fainter lines (door swings drawn light) along with more of the paper's grain.
 */
export function inkMap(
  luminance: Uint8Array,
  width: number,
  height: number,
  contrast = INK_CONTRAST,
): InkMap {
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += luminance[y * width + x]!;
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1]! + row;
    }
  }
  const half = Math.max(8, Math.round(Math.max(width, height) / 16));
  const raw = new Uint8Array(width * height);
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
      const mean = sum / ((x1 - x0) * (y1 - y0));
      if (luminance[y * width + x]! < mean * (1 - contrast)) raw[y * width + x] = 1;
    }
  }
  return { width, height, ink: erode(dilate(raw, width, height), width, height) };
}

function dilate(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < width && src[yy * width + xx]) {
            on = 1;
            break;
          }
        }
      }
      out[y * width + x] = on;
    }
  }
  return out;
}

function erode(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 1;
      for (let dy = -1; dy <= 1 && on; dy++) {
        const yy = y + dy;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          // Off the edge counts as ink, so bands touching the border keep their width.
          if (yy >= 0 && yy < height && xx >= 0 && xx < width && !src[yy * width + xx]) {
            on = 0;
            break;
          }
        }
      }
      out[y * width + x] = on;
    }
  }
  return out;
}

/** Luminance (0 black to 255 white) of RGBA pixels, with transparent pixels as white paper. */
export function luminanceOf(rgba: Uint8ClampedArray | Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    const l = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
    out[i] = Math.round(l * a + 255 * (1 - a));
  }
  return out;
}

const isInk = (map: InkMap, p: Vec2): boolean => {
  const x = Math.floor(p[0]);
  const y = Math.floor(p[1]);
  return x >= 0 && y >= 0 && x < map.width && y < map.height && map.ink[y * map.width + x] === 1;
};

/** The ink pixel nearest a point within `radius`, as its pixel centre, or null. */
function nearestInk(map: InkMap, p: Vec2, radius: number): Vec2 | null {
  if (isInk(map, p)) return [Math.floor(p[0]) + 0.5, Math.floor(p[1]) + 0.5];
  let best: Vec2 | null = null;
  let bestD = radius * radius;
  const r = Math.ceil(radius);
  const cx = Math.floor(p[0]);
  const cy = Math.floor(p[1]);
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= map.width || y >= map.height || !map.ink[y * map.width + x]) continue;
      const d = (x + 0.5 - p[0]) ** 2 + (y + 0.5 - p[1]) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = [x + 0.5, y + 0.5];
      }
    }
  }
  return best;
}

/**
 * How far ink runs from `p` along `dir` (a unit vector), px, stepping a pixel at a time and bridging
 * gaps of up to `gap` pixels. The distance is to the edge of the last ink pixel.
 */
function runLength(map: InkMap, p: Vec2, dir: Vec2, max = MAX_RUN, gap = 1): number {
  let last = 0;
  let misses = 0;
  for (let t = 1; t <= max; t++) {
    if (isInk(map, [p[0] + dir[0] * t, p[1] + dir[1] * t])) {
      last = t;
      misses = 0;
    } else if (++misses > gap) break;
  }
  return last + 0.5;
}

/** Ink both ways from `p` along a direction: how far it runs forward and back. */
const runBoth = (map: InkMap, p: Vec2, dir: Vec2, max = MAX_RUN, gap = 1): [number, number] => [
  runLength(map, p, dir, max, gap),
  runLength(map, p, scale(dir, -1), max, gap),
];

const unit = (angle: number): Vec2 => [Math.cos(angle), Math.sin(angle)];

/** The angle between two undirected lines, 0 to π/2. */
function lineAngle(a: number, b: number): number {
  const d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
}

/** Ink run through `p` in each probed direction over half a turn. */
function runsAround(map: InkMap, p: Vec2): number[] {
  const runs: number[] = [];
  for (let k = 0; k < DIRECTIONS; k++) {
    const [f, b] = runBoth(map, p, unit((k * Math.PI) / DIRECTIONS));
    runs.push(f + b);
  }
  return runs;
}

/** The probed direction with the longest run, among those `allowed`. */
function longest(runs: readonly number[], allowed: (angle: number) => boolean = () => true) {
  let best: { angle: number; run: number } | null = null;
  runs.forEach((run, k) => {
    const angle = (k * Math.PI) / DIRECTIONS;
    if (allowed(angle) && (!best || run > best.run)) best = { angle, run };
  });
  return best as { angle: number; run: number } | null;
}

/** Ink across a band at `p`: its width and the middle of the cross-section. */
function crossSection(map: InkMap, p: Vec2, normal: Vec2, max: number): { width: number; middle: Vec2 } {
  // From the middle of p's pixel: runs count whole pixels, so from anywhere else in it the middle would
  // come out up to half a pixel off, by where in the pixel p fell.
  const c: Vec2 = [Math.floor(p[0]) + 0.5, Math.floor(p[1]) + 0.5];
  const [a, b] = runBoth(map, c, normal, max, 0);
  return { width: a + b, middle: add(c, scale(normal, (a - b) / 2)) };
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The line through points that fits them best (total least squares): its mean point and direction. */
function fitLine(points: readonly Vec2[], fallback: Vec2): { point: Vec2; dir: Vec2 } {
  const n = points.length;
  const mean: Vec2 = [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    const dx = p[0] - mean[0];
    const dy = p[1] - mean[1];
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (n < 2 || sxx + syy < 1e-9) return { point: mean, dir: fallback };
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let dir = unit(angle);
  if (dot(dir, fallback) < 0) dir = scale(dir, -1);
  return { point: mean, dir };
}

/**
 * Measures the filled band through ink point `seed` running roughly along `angle`. The middles of
 * cross-sections along it are fitted with a line, so the centreline is exact even when the probe
 * directions are a degree off. Cross-sections where another band joins or crosses (much wider than the
 * typical one) are left out, so the seed may stand where two bands overlap.
 */
function fitBand(map: InkMap, seed: Vec2, angle: number, maxThickness: number): Band | null {
  let dir = unit(angle);
  const normal = perp(dir);
  const start = bandMiddle(map, seed, dir, maxThickness);
  const [ahead, behind] = runBoth(map, start, dir, MAX_RUN, 2);
  const span = ahead + behind;
  if (span < MIN_BAND) return null;
  // Cross-sections about every two pixels, at most 80 of them, short of the ends.
  const count = Math.min(80, Math.max(4, Math.floor(span / 2)));
  const samples: { middle: Vec2; width: number }[] = [];
  for (let i = 0; i <= count; i++) {
    const q = add(start, scale(dir, -behind + 1 + ((span - 2) * i) / count));
    if (!isInk(map, q)) continue;
    const cs = crossSection(map, q, normal, maxThickness * 2);
    if (cs.width <= maxThickness * 1.5) samples.push(cs);
  }
  if (samples.length < 3) return null;
  const typical = median(samples.map((c) => c.width));
  const kept = samples.filter((c) => Math.abs(c.width - typical) <= Math.max(2, typical * 0.35));
  if (kept.length < 3) return null;
  const thickness = median(kept.map((c) => c.width));
  if (span < Math.max(MIN_BAND, ELONGATION * thickness)) return null;
  const line = fitLine(
    kept.map((c) => c.middle),
    dir,
  );
  dir = line.dir;
  // The centre is the seed's place on the fitted line.
  const centre = add(line.point, scale(dir, dot(sub(seed, line.point), dir)));
  const [fwd, back] = runBoth(map, centre, dir, MAX_RUN, 2);
  return {
    centre,
    dir,
    thickness,
    ends: [add(centre, scale(dir, -back)), add(centre, scale(dir, fwd))],
    hollow: false,
  };
}

/** How far along a band, each way, {@link bandMiddle} looks for a clean cross-section, px. */
const MIDDLE_OFFSETS = [0, 3, -3, 6, -6, 12, -12, 24, -24];

/**
 * Where to run along a band from: the middle of the narrowest cross-section at or near the seed along
 * `dir`, not along the band's ragged edge. Where the seed stands in a corner or a junction, its own
 * cross-section runs on into the other wall, and its middle would be in that wall; a little way along,
 * the band is only as wide as itself. The seed itself when no cross-section is a band's.
 */
function bandMiddle(map: InkMap, seed: Vec2, dir: Vec2, maxThickness: number): Vec2 {
  const normal = perp(dir);
  let best: { width: number; middle: Vec2 } | null = null;
  for (const t of MIDDLE_OFFSETS) {
    const q = add(seed, scale(dir, t));
    if (!isInk(map, q)) continue;
    const cs = crossSection(map, q, normal, maxThickness * 2);
    if (cs.width > maxThickness * 1.5) continue;
    if (!best || cs.width < best.width) best = cs;
  }
  if (!best) return seed;
  // Back across from the seed's place along the band, so the run starts beside it.
  return add(seed, scale(normal, dot(sub(best.middle, seed), normal)));
}

/** How far a point is from a band's centreline, across it. */
const offCentre = (band: Band, p: Vec2) => Math.abs(dot(sub(p, band.centre), perp(band.dir)));

/**
 * A hollow wall drawn as two parallel lines: from a thin line through `seed` along `angle`, the
 * parallel line within `maxThickness` on the side `towards` points to (or the nearer side).
 */
function fitHollow(map: InkMap, seed: Vec2, angle: number, towards: Vec2, maxThickness: number): Band | null {
  const dir = unit(angle);
  const normal = perp(dir);
  const line = crossSection(map, seed, normal, maxThickness);
  const length = runBoth(map, line.middle, dir, MAX_RUN, 2);
  const side = dot(sub(towards, line.middle), normal);
  const sides = Math.abs(side) > line.width / 2 ? [Math.sign(side)] : [1, -1];
  let best: { other: Vec2; gap: number } | null = null;
  for (const s of sides) {
    const n = scale(normal, s);
    // Step off this line, across paper, to the next ink.
    let t = line.width / 2 + 0.5;
    while (t < maxThickness && isInk(map, add(line.middle, scale(n, t)))) t++;
    while (t < maxThickness && !isInk(map, add(line.middle, scale(n, t)))) t++;
    if (t >= maxThickness) continue;
    const hit = add(line.middle, scale(n, t));
    const other = crossSection(map, hit, normal, maxThickness);
    // The other line must be thin and run alongside for a good part of this one.
    if (other.width > line.width * 3 + 2) continue;
    const [f, b] = runBoth(map, other.middle, dir, MAX_RUN, 2);
    if (f + b < Math.max(MIN_BAND, 0.4 * (length[0] + length[1]))) continue;
    const gap = Math.abs(dot(sub(other.middle, line.middle), normal));
    if (!best || gap < best.gap) best = { other: other.middle, gap };
  }
  if (!best) return null;
  const centre = add(line.middle, scale(sub(best.other, line.middle), 0.5));
  const centreOnDir = (p: Vec2) => add(centre, scale(dir, dot(sub(p, centre), dir)));
  return {
    centre,
    dir,
    thickness: best.gap,
    ends: [
      centreOnDir(add(line.middle, scale(dir, -length[1]))),
      centreOnDir(add(line.middle, scale(dir, length[0]))),
    ],
    hollow: true,
  };
}

/** Where two bands' centrelines cross. */
function crossing(a: Band, b: Band): Vec2 | null {
  return intersectLines(a.centre, a.dir, b.centre, b.dir)?.point ?? null;
}

/** The band through an ink point whose longest run isn't within 30° of `except` (radians). */
function bandAcross(map: InkMap, p: Vec2, except: number, maxThickness: number): Band | null {
  const runs = runsAround(map, p);
  const other = longest(runs, (a) => lineAngle(a, except) >= MIN_CORNER_ANGLE);
  if (!other || other.run < MIN_BAND) return null;
  const band = fitBand(map, p, other.angle, maxThickness);
  return band && lineAngle(Math.atan2(band.dir[1], band.dir[0]), except) >= MIN_CORNER_ANGLE ? band : null;
}

/**
 * The corner at one end of a band, if another band runs across it there. A band's run stops at the far
 * face of a band it meets, so the other band is looked for just inside that end.
 */
function cornerAt(
  map: InkMap,
  band: Band,
  end: Vec2,
  maxThickness: number,
): { point: Vec2; other: Band } | null {
  const angle = Math.atan2(band.dir[1], band.dir[0]);
  const inward = scale(band.dir, dot(sub(band.centre, end), band.dir) > 0 ? 1 : -1);
  for (const depth of [Math.min(band.thickness, maxThickness) / 2, 3]) {
    const probe = add(end, scale(inward, depth));
    if (!isInk(map, probe)) continue;
    const other = bandAcross(map, probe, angle, maxThickness);
    const point = other && crossing(band, other);
    if (other && point && distance(point, end) <= Math.max(band.thickness, other.thickness) + 1) {
      return { point, other };
    }
  }
  return null;
}

/**
 * The wall drawn in the ink map under a point, and where the point should snap: to the corner where it
 * meets another wall when the point is near one, to the end of the wall when near that, else onto its
 * centreline. Null where there's no band within `radius`: text, symbols, lone lines and paper.
 */
export function traceAt(map: InkMap, p: Vec2, options: TraceOptions): TraceHit | null {
  const { radius, maxThickness, minThickness } = options;
  const seed = nearestInk(map, p, radius);
  if (!seed) return null;
  const runs = runsAround(map, seed);
  const main = longest(runs);
  if (!main || main.run < MIN_BAND) return null;
  const across = crossSection(map, seed, perp(unit(main.angle)), maxThickness * 2);
  // A thin line: one face of a hollow wall, if it has a partner.
  const thin = across.width < minThickness;
  let band = thin ? fitHollow(map, seed, main.angle, p, maxThickness) : null;
  band ??= fitBand(map, seed, main.angle, maxThickness);
  if (!band || (!band.hollow && band.thickness < minThickness)) return null;
  const angle = Math.atan2(band.dir[1], band.dir[0]);

  if (!band.hollow) {
    // Standing where two bands overlap: another band runs long through the seed too.
    const second = longest(runs, (a) => lineAngle(a, angle) >= MIN_CORNER_ANGLE);
    if (second && second.run >= Math.max(MIN_BAND, ELONGATION * band.thickness)) {
      const other = bandAcross(map, seed, angle, maxThickness);
      const point = other && crossing(band, other);
      if (other && point && offCentre(other, seed) <= other.thickness / 2 + 1) {
        return { point, kind: "corner", bands: [band, other] };
      }
    }
  }

  // Near an end: the corner there if another band runs across it, else the end itself.
  const ends = [...band.ends].sort((a, b) => distance(a, p) - distance(b, p));
  for (const end of ends) {
    if (!band.hollow && distance(end, p) <= radius + band.thickness + maxThickness) {
      const corner = cornerAt(map, band, end, maxThickness);
      if (corner && distance(corner.point, p) <= radius + Math.max(band.thickness, corner.other.thickness)) {
        return { point: corner.point, kind: "corner", bands: [band, corner.other] };
      }
    }
    if (distance(end, p) <= radius + band.thickness / 2) return { point: end, kind: "end", bands: [band] };
  }

  // On the band beside a wall that ends against its face: the T junction, seen from its top.
  if (!band.hollow) {
    const branch = branchAt(map, band, p, radius, maxThickness, minThickness);
    if (branch) return { point: branch.point, kind: "corner", bands: [band, branch.other] };
  }

  const point = add(band.centre, scale(band.dir, dot(sub(p, band.centre), band.dir)));
  return { point, kind: "centre", bands: [band] };
}

/** How many separate marks along each face {@link branchAt} tries before giving up. */
const BRANCH_TRIES = 3;

/**
 * A band that ends against one of this band's faces within `radius` of the point beside `p`, and where
 * their centrelines meet. Each face is scanned just outside it, outwards from beside `p`, trying the first
 * few marks met; thin lines (door leaves, dimension lines) don't count.
 */
function branchAt(
  map: InkMap,
  band: Band,
  p: Vec2,
  radius: number,
  maxThickness: number,
  minThickness: number,
): { point: Vec2; other: Band } | null {
  const angle = Math.atan2(band.dir[1], band.dir[0]);
  const normal = perp(band.dir);
  const foot = add(band.centre, scale(band.dir, dot(sub(p, band.centre), band.dir)));
  let best: { point: Vec2; other: Band } | null = null;
  for (const side of [1, -1]) {
    const face = add(foot, scale(normal, side * (band.thickness / 2 + 2)));
    for (const way of [1, -1]) {
      let tries = 0;
      let inMark = false;
      for (let t = way > 0 ? 0 : 1; t <= radius && tries < BRANCH_TRIES; t++) {
        const probe = add(face, scale(band.dir, way * t));
        const ink = isInk(map, probe);
        if (!ink || inMark) {
          inMark = ink;
          continue;
        }
        inMark = true;
        tries++;
        const other = bandAcross(map, probe, angle, maxThickness);
        const point = other && other.thickness >= minThickness ? crossing(band, other) : null;
        if (!other || !point || distance(point, p) > radius + (band.thickness + other.thickness) / 2)
          continue;
        if (!best || distance(point, p) < distance(best.point, p)) best = { point, other };
        break;
      }
    }
  }
  return best;
}
