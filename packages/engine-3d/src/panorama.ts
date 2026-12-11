/**
 * What an HDRI panorama's light is like (ADR 0012), worked out from its pixels: where its sun is, the level
 * to clip the sun at so environment light doesn't count it twice, and how much light its sky gives. Pure and
 * Three-free. Panoramas are equirectangular, top row first, in Three's mapping: the direction at (u, v) has
 * `atan2(z, x) = (u − ½)·2π` and `asin(y) = (v − ½)·π`, with y up and v = 1 at the top.
 */

/** Linear RGB, three floats per pixel, top row first. */
export interface PanoramaPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

export interface PanoramaLight {
  /** Unit vector towards the sun in the panorama's own frame (Three's axes: y up), or null if it has none. */
  readonly sun: readonly [number, number, number] | null;
  /** Luminance above which pixels are the sun; Infinity when there's no sun to clip. */
  readonly clip: number;
  /** Light the sky (sun clipped) gives a level surface facing up, ∫ L cos θ dω, in the panorama's units. */
  readonly irradiance: number;
}

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The direction a panorama point faces, in its own frame (y up). */
export function panoramaDirection(u: number, v: number): [number, number, number] {
  const phi = (u - 0.5) * 2 * Math.PI;
  const altitude = (v - 0.5) * Math.PI;
  const flat = Math.cos(altitude);
  return [flat * Math.cos(phi), Math.sin(altitude), flat * Math.sin(phi)];
}

/** A direction turned about the vertical (y) by `turn` radians, as Three's Euler (0, turn, 0) turns it. */
export function turnDirection(d: readonly [number, number, number], turn: number): [number, number, number] {
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  return [d[0] * c + d[2] * s, d[1], -d[0] * s + d[2] * c];
}

/** The sun must outshine the sky's median brightness by this much to count. */
const SUN_CONTRAST = 40;
/** Pixels brighter than this many times the sky's median are clipped to it in the environment. */
const CLIP_CONTRAST = 24;
/** Cells across the coarse grid the sun is searched in. */
const SEARCH_WIDTH = 256;

/**
 * Finds a panorama's sun, the level to clip it at, and its sky's light on the ground. The sun is the
 * brightest spot above the horizon if it outshines the sky's median many times over; its direction is the
 * brightness-weighted middle of the pixels around it above the clip level.
 */
export function analysePanorama(image: PanoramaPixels): PanoramaLight {
  const { width, height, data } = image;
  const upper = Math.max(1, Math.floor(height / 2));
  // A coarse grid of the upper half's mean luminance: cheap to search, and the averaging smooths noise.
  const cw = Math.min(width, SEARCH_WIDTH);
  const ch = Math.max(1, Math.round((cw / width) * upper));
  const sums = new Float64Array(cw * ch);
  const counts = new Uint32Array(cw * ch);
  for (let y = 0; y < upper; y++) {
    const gy = Math.min(ch - 1, Math.floor((y / upper) * ch));
    for (let x = 0; x < width; x++) {
      const gx = Math.min(cw - 1, Math.floor((x / width) * cw));
      const k = (y * width + x) * 3;
      sums[gy * cw + gx]! += luminance(data[k]!, data[k + 1]!, data[k + 2]!);
      counts[gy * cw + gx]!++;
    }
  }
  const cells = Array.from(sums, (s, i) => s / Math.max(1, counts[i]!));
  const sorted = [...cells].sort((a, b) => a - b);
  const median = Math.max(sorted[Math.floor(sorted.length / 2)] ?? 0, 1e-9);
  let best = 0;
  for (let i = 1; i < cells.length; i++) if (cells[i]! > cells[best]!) best = i;

  let sun: [number, number, number] | null = null;
  let clip = Infinity;
  if (cells[best]! > SUN_CONTRAST * median) {
    clip = CLIP_CONTRAST * median;
    // The sun's middle: brightness-weighted over full-resolution pixels near the brightest cell.
    const gx = best % cw;
    const gy = Math.floor(best / cw);
    const x0 = Math.floor(((gx - 1) / cw) * width);
    const x1 = Math.ceil(((gx + 2) / cw) * width);
    const y0 = Math.max(0, Math.floor(((gy - 1) / ch) * upper));
    const y1 = Math.min(upper, Math.ceil(((gy + 2) / ch) * upper));
    let wx = 0;
    let wy = 0;
    let wz = 0;
    for (let y = y0; y < y1; y++) {
      for (let xx = x0; xx < x1; xx++) {
        const x = ((xx % width) + width) % width;
        const k = (y * width + x) * 3;
        const l = luminance(data[k]!, data[k + 1]!, data[k + 2]!);
        if (l <= clip) continue;
        const d = panoramaDirection((x + 0.5) / width, 1 - (y + 0.5) / height);
        wx += d[0] * l;
        wy += d[1] * l;
        wz += d[2] * l;
      }
    }
    const len = Math.hypot(wx, wy, wz);
    if (len > 0) sun = [wx / len, wy / len, wz / len];
    if (sun && sun[1] <= 0) sun = null;
  }

  // The sky's light on a level surface: radiance times the cosine from the zenith over the upper half.
  let irradiance = 0;
  const dPhi = (2 * Math.PI) / width;
  const dTheta = Math.PI / height;
  for (let y = 0; y < upper; y++) {
    const altitude = (0.5 - (y + 0.5) / height) * Math.PI;
    if (altitude <= 0) continue;
    const weight = Math.sin(altitude) * Math.cos(altitude) * dPhi * dTheta;
    let row = 0;
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 3;
      const l = luminance(data[k]!, data[k + 1]!, data[k + 2]!);
      row += Math.min(l, clip);
    }
    irradiance += row * weight;
  }
  return { sun, clip, irradiance };
}

/**
 * The panorama with every pixel brighter than `clip` scaled down to it, keeping its colour: what the
 * environment is lit by, the sun being a light of its own. RGBA, so it can go straight into a texture, bottom
 * row first as textures want.
 */
export function clippedRgba(image: PanoramaPixels, clip: number): Float32Array {
  const { width, height, data } = image;
  const out = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const to = (height - 1 - y) * width;
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 3;
      const r = data[k]!;
      const g = data[k + 1]!;
      const b = data[k + 2]!;
      const l = luminance(r, g, b);
      const s = l > clip ? clip / l : 1;
      const o = (to + x) * 4;
      out[o] = r * s;
      out[o + 1] = g * s;
      out[o + 2] = b * s;
      out[o + 3] = 1;
    }
  }
  return out;
}
