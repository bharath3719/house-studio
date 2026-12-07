import type { MaterialEntity } from "./schema";

/**
 * One unit of a pattern (a tile, brick, board, stone, roof tile or metal panel) in a repeat, mm, with
 * x along the surface and y up it. The unit's own extent excludes the joint around it. Units may run past
 * the repeat's right or top edge; the repeat wraps, so they continue on the other side.
 */
export interface PatternUnit {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Tone, from -1 (darkest) to 1 (lightest), scaled by the material's variation. */
  readonly tone: number;
  /** A number to seed the unit's own detail (wood grain, speckle). */
  readonly seed: number;
}

/** A repeating tile of a pattern: its size, mm, and the units in it. */
export interface PatternLayout {
  readonly width: number;
  readonly height: number;
  readonly units: readonly PatternUnit[];
  /** Seeds the repeat's overall detail (speckle), so a material always looks the same. */
  readonly seed: number;
}

/** About how big a repeat is made, mm: big enough to hide the repeat, small enough for a sharp texture. */
const TARGET_REPEAT = 1200;
/** Fewest units across a repeat in each direction, for tone variety. */
const MIN_UNITS = 2;
/** Most units in a repeat, so tiny mosaics stay cheap to draw. */
const MAX_UNITS = 2500;

type PatternSource = Pick<MaterialEntity, "id" | "pattern" | "patternSize" | "jointWidth">;

/** A small seeded random generator (mulberry32), returning numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit hash of a string (FNV-1a). */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** How many cells of `size` fit a repeat about TARGET_REPEAT long, at least `min`. */
const countFor = (size: number, min = MIN_UNITS) => Math.max(min, Math.round(TARGET_REPEAT / size));

/**
 * Lays out one repeat of a material's pattern. Deterministic: the same material always gives the same
 * layout. The repeat tiles seamlessly, so a texture painted from it can wrap.
 */
export function patternLayout(material: PatternSource): PatternLayout {
  const [sizeU, sizeV] = material.patternSize;
  const joint = material.pattern === "plain" ? 0 : Math.max(0, material.jointWidth);
  const seed = hashString(`${material.id}|${material.pattern}|${sizeU}|${sizeV}|${joint}`);
  const random = seededRandom(seed);
  const tone = () => random() * 2 - 1;
  const unitSeed = () => Math.floor(random() * 2 ** 31);
  const cellU = sizeU + joint;
  const cellV = sizeV + joint;
  const units: PatternUnit[] = [];
  const push = (x: number, y: number, w: number, h: number) =>
    units.push({ x, y, w, h, tone: tone(), seed: unitSeed() });

  switch (material.pattern) {
    case "plain":
      push(0, 0, sizeU, sizeV);
      return { width: sizeU, height: sizeV, units, seed };

    case "tiles":
    case "brick":
    case "roofTiles": {
      // Bonds offset every other course, so they need an even number of courses.
      const bond = material.pattern !== "tiles";
      const even = (n: number) => (bond && n % 2 ? n + 1 : n);
      let nu = countFor(cellU);
      let nv = even(countFor(cellV));
      while (nu * nv > MAX_UNITS) {
        nu = Math.ceil(nu / 2);
        nv = even(Math.ceil(nv / 2));
      }
      for (let row = 0; row < nv; row++) {
        const shift = bond && row % 2 ? cellU / 2 : 0;
        for (let col = 0; col < nu; col++)
          push(col * cellU + shift + joint / 2, row * cellV + joint / 2, sizeU, sizeV);
      }
      return { width: nu * cellU, height: nv * cellV, units, seed };
    }

    case "planks": {
      // Boards run along u: sizeU long and sizeV wide, each row's ends staggered at random.
      const perRow = Math.max(1, Math.round(TARGET_REPEAT / cellU));
      const width = perRow * cellU;
      const rows = Math.min(countFor(cellV), Math.max(MIN_UNITS, Math.floor(MAX_UNITS / perRow)));
      for (let row = 0; row < rows; row++) {
        const start = random() * cellU;
        for (let k = 0; k < perRow; k++)
          push(start + k * cellU + joint / 2, row * cellV + joint / 2, sizeU, sizeV);
      }
      return { width, height: rows * cellV, units, seed };
    }

    case "stone": {
      // Courses sizeV high of stones from 0.6 to 1.4 times sizeU long, filling the repeat exactly.
      const width = Math.max(3, Math.round(TARGET_REPEAT / cellU)) * cellU;
      const rows = countFor(cellV);
      for (let row = 0; row < rows; row++) {
        const lengths: number[] = [];
        let total = 0;
        while (total < width - 0.6 * cellU) {
          const length = cellU * (0.6 + 0.8 * random());
          lengths.push(length);
          total += length;
        }
        const k = width / total;
        let x = random() * width;
        for (const length of lengths) {
          const l = length * k;
          push(x + joint / 2, row * cellV + joint / 2, Math.max(1, l - joint), sizeV);
          x += l;
        }
      }
      return { width, height: rows * cellV, units, seed };
    }

    case "seams": {
      // Panels sizeU wide between ribs (the joint), running the whole height of the repeat.
      const nu = countFor(cellU);
      const height = Math.max(sizeV, TARGET_REPEAT);
      for (let col = 0; col < nu; col++) push(col * cellU + joint / 2, 0, sizeU, height);
      return { width: nu * cellU, height, units, seed };
    }
  }
}
