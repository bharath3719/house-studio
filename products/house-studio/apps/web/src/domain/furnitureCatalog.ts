import type { Vec2 } from "@keystone/geometry";
import type {
  BoxPart,
  FurniturePart,
  FurnitureSlot,
  PartMaterial,
  PlanLinePart,
  RoundPart,
} from "./furnitureModel";
import { GLOW_MATERIAL_ID } from "./materials";
import { modelItem, modelMaterialLabel, modelSlot, modelSlotIndex } from "./models";
import type { ModelEntity, Vec3 } from "./schema";

/** The rooms the catalog is grouped by. */
export type FurnitureCategory =
  "living" | "dining" | "bedroom" | "kitchen" | "bathroom" | "office" | "lighting" | "decor" | "imported";

export const FURNITURE_CATEGORIES: readonly { id: FurnitureCategory; name: string }[] = [
  { id: "living", name: "Living room" },
  { id: "dining", name: "Dining" },
  { id: "bedroom", name: "Bedroom" },
  { id: "kitchen", name: "Kitchen" },
  { id: "bathroom", name: "Bathroom" },
  { id: "office", name: "Office" },
  { id: "lighting", name: "Lighting" },
  { id: "decor", name: "Decor" },
  { id: "imported", name: "Imported" },
];

/** What a finish slot is called on a piece, and the material it shows until one is set. */
export interface SlotSpec {
  readonly label: string;
  readonly material: string;
}

/**
 * A light fitting's lamp (ADR 0009): a bare lamp shining every way, or a spot shining straight down in a
 * cone, where it sits in the piece's frame, and how bright and warm it is until a piece changes that.
 */
export interface LightSpec {
  readonly kind: "point" | "spot";
  /** Where the lamp is in the piece's frame (see `FurniturePart`) for a size, mm. */
  readonly at: (size: Vec3) => Vec3;
  /** Spots: the cone's full angle, radians. */
  readonly cone?: number;
  readonly lumens: number;
  /** Colour temperature, kelvin: 2700 is a warm white, 4000 a cool one. */
  readonly kelvin: number;
}

/**
 * A piece in the catalog: how big it is by default, where it goes, what its finishes are called, and the
 * code that builds its parts for any size (ADR 0008). Ids are permanent: documents refer to them.
 */
export interface FurnitureItem {
  readonly id: string;
  readonly name: string;
  readonly category: FurnitureCategory;
  /** Other words it's found by. */
  readonly keywords: readonly string[];
  /** Default width, depth and height, mm. */
  readonly size: Vec3;
  /** Smallest width, depth and height its parts still make sense at, mm. */
  readonly min: Vec3;
  /**
   * Floor pieces stand on the floor; wall pieces hang on a wall at `elevation`; ceiling pieces hang from
   * the ceiling of the room they're placed in (their `elevation` is for a 2.7 m ceiling).
   */
  readonly mount: "floor" | "wall" | "ceiling";
  /** Default height of its underside above the floor, mm. */
  readonly elevation: number;
  /** Lies flat on the floor (a rug): it never stands against a wall, keeping its turn on the grid. */
  readonly flat?: true;
  /** Light fittings: the lamp it holds. */
  readonly light?: LightSpec;
  /** How far fittings (taps) rise above its height, mm. */
  readonly overhead?: number;
  readonly slots: { readonly main: SlotSpec; readonly trim?: SlotSpec };
  /** For a piece of an imported model (ADR 0012): the model it shows. Its slots are the model's materials. */
  readonly model?: ModelEntity;
  /** Its parts at a size, in its own frame (see `FurniturePart`). */
  readonly parts: (size: Vec3) => FurniturePart[];
}

// ── Part helpers ────────────────────────────────────────────────

const box = (
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  material: PartMaterial = "main",
  radius = 0,
  plan = true,
): BoxPart => ({ shape: "box", min: [x0, y0, z0], max: [x1, y1, z1], material, radius, plan });

const round = (
  center: Vec2,
  bottom: Vec2,
  z0: number,
  z1: number,
  material: PartMaterial = "trim",
  top?: Vec2,
  plan = false,
): RoundPart => ({ shape: "round", center, bottom, ...(top ? { top } : {}), z: [z0, z1], material, plan });

const line = (points: Vec2[], closed = false): PlanLinePart => ({ shape: "line", points, closed });

const fixed = (material: string): PartMaterial => ({ material });

const CHROME = fixed("metal-chrome");
const STEEL = fixed("metal-stainless");
const DARK = fixed("metal-steel");
const LEAVES = fixed("paint-sage");
const GLOW = fixed(GLOW_MATERIAL_ID);
const DEG = Math.PI / 180;

/** The usual plan symbol for a light: a cross over its outline. */
const lightCross = (r: number): PlanLinePart[] => [
  line([
    [-r, -r],
    [r, r],
  ]),
  line([
    [-r, r],
    [r, -r],
  ]),
];

/** Four round legs `inset` in from the corners, hidden in the plan. */
function legs(
  w: number,
  d: number,
  inset: number,
  r: number,
  z0: number,
  z1: number,
  m: PartMaterial = "trim",
) {
  const x = w / 2 - inset;
  const y = d / 2 - inset;
  return [
    round([-x, -y], [r, r], z0, z1, m),
    round([x, -y], [r, r], z0, z1, m),
    round([x, y], [r, r], z0, z1, m),
    round([-x, y], [r, r], z0, z1, m),
  ];
}

/** Four square legs of side `s` at the corners, hidden in the plan. */
function squareLegs(w: number, d: number, s: number, inset: number, z1: number, m: PartMaterial = "trim") {
  const parts: BoxPart[] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const cx = sx * (w / 2 - inset - s / 2);
      const cy = sy * (d / 2 - inset - s / 2);
      parts.push(box(cx - s / 2, cy - s / 2, 0, cx + s / 2, cy + s / 2, z1, m, 0, false));
    }
  return parts;
}

/** A hollow tub: a floor and four sides of thickness t, open at the top (baths, sinks, basins). */
function tub(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z0: number,
  z1: number,
  t: number,
  m: PartMaterial,
) {
  return [
    box(x0, y0, z0, x1, y1, z0 + t, m, 0, false),
    box(x0, y0, z0, x1, y0 + t, z1, m, 0, false),
    box(x0, y1 - t, z0, x1, y1, z1, m, 0, false),
    box(x0, y0 + t, z0, x0 + t, y1 - t, z1, m, 0, false),
    box(x1 - t, y0 + t, z0, x1, y1 - t, z1, m, 0, false),
  ];
}

/** A rectangle as a closed plan line. */
const rect = (x0: number, y0: number, x1: number, y1: number): PlanLinePart =>
  line(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    true,
  );

/** A circle as a closed plan line. */
function circle(c: Vec2, r: number): PlanLinePart {
  const points: Vec2[] = [];
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * Math.PI * 2;
    points.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
  }
  return line(points, true);
}

/** `n` equal spans across [a, b] with gaps of `gap` between them. */
function spans(a: number, b: number, n: number, gap: number): [number, number][] {
  const width = (b - a - (n - 1) * gap) / n;
  return Array.from({ length: n }, (_, i) => [a + i * (width + gap), a + i * (width + gap) + width]);
}

// ── Builders ────────────────────────────────────────────────────

/** A sofa or armchair: legs, a frame, arms, a back, and seat and back cushions (one to three). */
function sofa([w, d, h]: Vec3): FurniturePart[] {
  const leg = Math.min(100, h * 0.12);
  const seat = Math.min(440, h * 0.52);
  const arm = Math.min(170, w * 0.12);
  const armTop = Math.min(620, h * 0.74);
  const back = Math.min(200, d * 0.24);
  const inner = w - 2 * arm;
  const n = inner >= 1700 ? 3 : inner >= 1000 ? 2 : 1;
  const parts: FurniturePart[] = [
    ...legs(w, d, 70, 18, 0, leg),
    box(-w / 2, -d / 2, leg, w / 2, d / 2, seat - 130, "main", 30),
    box(-w / 2, -d / 2, leg, -w / 2 + arm, d / 2, armTop, "main", 40),
    box(w / 2 - arm, -d / 2, leg, w / 2, d / 2, armTop, "main", 40),
    box(-w / 2, d / 2 - back, leg, w / 2, d / 2, h, "main", 40),
  ];
  for (const [x0, x1] of spans(-w / 2 + arm, w / 2 - arm, n, 12)) {
    parts.push(box(x0, -d / 2 + 30, seat - 130, x1, d / 2 - back, seat, "main", 50));
    parts.push(box(x0, d / 2 - back - 160, seat, x1, d / 2 - back, h - 70, "main", 60, false));
  }
  return parts;
}

/** A corner sofa: a seat along the back and a chaise along the right, with one arm on the left. */
function cornerSofa([w, d, h]: Vec3): FurniturePart[] {
  const leg = Math.min(100, h * 0.12);
  const seat = Math.min(440, h * 0.52);
  const arm = Math.min(170, w * 0.08);
  const armTop = Math.min(620, h * 0.74);
  const back = Math.min(200, d * 0.14);
  const sd = Math.min(950, d * 0.6);
  const cw = Math.min(900, w * 0.38);
  const r = 18;
  const parts: FurniturePart[] = [
    round([-w / 2 + 60, d / 2 - 60], [r, r], 0, leg),
    round([-w / 2 + 60, d / 2 - sd + 60], [r, r], 0, leg),
    round([w / 2 - 60, d / 2 - 60], [r, r], 0, leg),
    round([w / 2 - 60, -d / 2 + 60], [r, r], 0, leg),
    round([w / 2 - cw + 60, -d / 2 + 60], [r, r], 0, leg),
    box(-w / 2, d / 2 - sd, leg, w / 2, d / 2, seat - 130, "main", 30),
    box(w / 2 - cw, -d / 2, leg, w / 2, d / 2 - sd + 30, seat - 130, "main", 30),
    box(-w / 2, d / 2 - back, leg, w / 2, d / 2, h, "main", 40),
    box(-w / 2, d / 2 - sd, leg, -w / 2 + arm, d / 2, armTop, "main", 40),
  ];
  for (const [x0, x1] of spans(-w / 2 + arm, w / 2 - cw - 6, 2, 12))
    parts.push(box(x0, d / 2 - sd + 30, seat - 130, x1, d / 2 - back, seat, "main", 50));
  parts.push(box(w / 2 - cw + 6, -d / 2 + 30, seat - 130, w / 2 - 30, d / 2 - back, seat, "main", 50));
  for (const [x0, x1] of spans(-w / 2 + arm, w / 2 - 30, 3, 12))
    parts.push(box(x0, d / 2 - back - 160, seat, x1, d / 2 - back, h - 70, "main", 60, false));
  return parts;
}

/** A table: a top on four legs, square or round. */
function table(legShape: "square" | "round", legSize: number, inset: number, topThickness: number) {
  return ([w, d, h]: Vec3): FurniturePart[] => {
    const t = Math.min(topThickness, h * 0.1);
    const s = Math.min(legSize, w * 0.1, d * 0.1);
    return [
      box(-w / 2, -d / 2, h - t, w / 2, d / 2, h, "main", 12),
      ...(legShape === "square"
        ? squareLegs(w, d, s, Math.min(inset, w * 0.1), h - t)
        : legs(w, d, Math.min(inset, w * 0.15) + s / 2, s / 2, 0, h - t)),
    ];
  };
}

/** A round table on one stem: a side table or a round dining table. */
function pedestalTable(stem: number, foot: number) {
  return ([w, d, h]: Vec3): FurniturePart[] => {
    const t = Math.min(32, h * 0.08);
    const r = Math.min(stem, w * 0.1);
    return [
      round([0, 0], [w / 2, d / 2], h - t, h, "main", undefined, true),
      round([0, 0], [r, r], 20, h - t),
      round([0, 0], [w * foot, d * foot], 0, 20),
    ];
  };
}

function coffeeTable(size: Vec3): FurniturePart[] {
  const [w, d] = size;
  return [
    ...table("round", 32, 60, 40)(size),
    box(-w / 2 + 70, -d / 2 + 70, 110, w / 2 - 70, d / 2 - 70, 130, "main", 0, false),
  ];
}

/** A low cabinet on legs: a TV unit or a sideboard, with door handles near its top. */
function cabinetOnLegs(doorWidth: number, handles: boolean) {
  return ([w, d, h]: Vec3): FurniturePart[] => {
    const leg = Math.min(160, h * 0.22);
    const front = handles ? 14 : 0;
    const parts: FurniturePart[] = [
      box(-w / 2, -d / 2 + front, leg, w / 2, d / 2, h, "main", 8),
      ...legs(w, d, 60, 15, 0, leg),
    ];
    if (handles) {
      const doors = Math.max(2, Math.round(w / doorWidth));
      for (const [x0, x1] of spans(-w / 2, w / 2, doors, 0)) {
        const x = (x0 + x1) / 2;
        parts.push(box(x - 45, -d / 2, h - 90, x + 45, -d / 2 + front, h - 75, "trim", 0, false));
      }
    }
    return parts;
  };
}

function wallTv([w, d, h]: Vec3): FurniturePart[] {
  const bezel = Math.min(14, w * 0.02, h * 0.03);
  return [
    box(-w / 2, -d / 2 + 6, 0, w / 2, d / 2, h, "main", 4),
    box(-w / 2 + bezel, -d / 2, bezel, w / 2 - bezel, -d / 2 + 6, h - bezel, DARK, 0, false),
  ];
}

function bookcase([w, d, h]: Vec3): FurniturePart[] {
  const t = Math.min(20, w * 0.05);
  const plinth = Math.min(80, h * 0.1);
  const parts: FurniturePart[] = [
    box(-w / 2, -d / 2, 0, -w / 2 + t, d / 2, h - t, "main", 0, false),
    box(w / 2 - t, -d / 2, 0, w / 2, d / 2, h - t, "main", 0, false),
    box(-w / 2, -d / 2, h - t, w / 2, d / 2, h, "main"),
    box(-w / 2 + t, -d / 2 + 20, 0, w / 2 - t, d / 2, plinth, "main", 0, false),
    box(-w / 2 + t, d / 2 - 8, plinth, w / 2 - t, d / 2, h - t, "trim", 0, false),
  ];
  const shelves = Math.max(1, Math.floor((h - plinth - t) / 360));
  for (let k = 1; k <= shelves; k++) {
    const z = plinth + ((h - t - plinth) * k) / (shelves + 1);
    parts.push(box(-w / 2 + t, -d / 2 + 10, z - t / 2, w / 2 - t, d / 2 - 8, z + t / 2, "main", 0, false));
  }
  return parts;
}

const rug = ([w, d, h]: Vec3): FurniturePart[] => [box(-w / 2, -d / 2, 0, w / 2, d / 2, h, "main", 20)];

/** How tall a floor lamp's shade is. */
const floorLampShade = (h: number) => Math.min(320, h * 0.22);

function floorLamp([w, d, h]: Vec3): FurniturePart[] {
  const shade = floorLampShade(h);
  return [
    round([0, 0], [w * 0.34, d * 0.34], 0, 25),
    round([0, 0], [12, 12], 25, h - shade),
    round([0, 0], [w / 2, d / 2], h - shade + 3, h - 3, "main", [w * 0.36, d * 0.36], true),
    // The lit inside of the shade, seen from below and above.
    round([0, 0], [w / 2 - 6, d / 2 - 6], h - shade, h - shade + 3, GLOW),
    round([0, 0], [w * 0.36 - 6, d * 0.36 - 6], h - 3, h, GLOW),
  ];
}

// ── Light fittings (ADR 0009) ───────────────────────────────────

/** A flush ceiling light: a shallow drum with an opal diffuser underneath. */
function ceilingLight([w, d, h]: Vec3): FurniturePart[] {
  const lens = Math.min(h * 0.45, 50);
  return [
    round([0, 0], [w * 0.47, d * 0.47], lens, h, "main", [w / 2, d / 2], true),
    round([0, 0], [w / 2 - 10, d / 2 - 10], 0, lens, GLOW, [w * 0.47, d * 0.47]),
    ...lightCross(Math.min(w, d) * 0.25),
  ];
}

/** How tall a pendant's shade is. */
const pendantShade = (h: number) => Math.min(280, h * 0.4);

/** A pendant: a canopy on the ceiling, a cord, and a dome shade lit from inside. */
function pendant([w, d, h]: Vec3): FurniturePart[] {
  const shade = pendantShade(h);
  return [
    round([0, 0], [55, 55], h - 25, h, "trim"),
    round([0, 0], [4, 4], shade, h - 25, "trim"),
    round([0, 0], [w / 2, d / 2], 6, shade, "main", [w * 0.13, d * 0.13], true),
    round([0, 0], [w / 2 - 12, d / 2 - 12], 0, 6, GLOW),
    ...lightCross(Math.min(w, d) * 0.25),
  ];
}

/** A recessed downlight: a trim ring flush with the ceiling round a lens. */
function downlight([w, d, h]: Vec3): FurniturePart[] {
  return [
    round([0, 0], [w / 2, d / 2], h * 0.4, h, "main", undefined, true),
    round([0, 0], [w * 0.36, d * 0.36], 0, h * 0.4, GLOW),
    ...lightCross(Math.min(w, d) * 0.3),
  ];
}

/** A wall light: a plate on the wall, an arm, and a drum shade open top and bottom. */
function wallLight([w, d, h]: Vec3): FurniturePart[] {
  const plate = Math.min(20, d * 0.15);
  const r = Math.min(w / 2, (d - plate) * 0.42);
  // A wide, shallow light gets an oval shade, so it still fills its width.
  const rx = Math.min(w / 2, Math.max(r, w * 0.42));
  const cy = wallLightCentre([w, d, h]);
  return [
    box(-Math.min(50, w / 3), d / 2 - plate, h * 0.3, Math.min(50, w / 3), d / 2, h * 0.7, "trim", 8),
    box(-8, cy, h * 0.46, 8, d / 2 - plate, h * 0.54, "trim", 0, false),
    round([0, cy], [rx, r], h * 0.1 + 3, h - 3, "main", undefined, true),
    round([0, cy], [rx - 5, r - 5], h * 0.1, h * 0.1 + 3, GLOW),
    round([0, cy], [rx - 5, r - 5], h - 3, h, GLOW),
  ];
}

/** How tall a table lamp's shade is. */
const tableLampShade = (h: number) => h * 0.42;

/** Where a wall light's shade is across its depth: in front of its plate and arm. */
function wallLightCentre([w, d]: Vec3): number {
  const plate = Math.min(20, d * 0.15);
  const r = Math.min(w / 2, (d - plate) * 0.42);
  return d / 2 - plate - r - Math.min(30, d * 0.12);
}

/** A table lamp: a round base, a stem and a drum shade. */
function tableLamp([w, d, h]: Vec3): FurniturePart[] {
  const shade = tableLampShade(h);
  return [
    round([0, 0], [w * 0.3, d * 0.3], 0, h * 0.2, "trim", [w * 0.22, d * 0.22]),
    round([0, 0], [10, 10], h * 0.2, h - shade, "trim"),
    round([0, 0], [w / 2, d / 2], h - shade + 3, h - 3, "main", [w * 0.4, d * 0.4], true),
    round([0, 0], [w / 2 - 5, d / 2 - 5], h - shade, h - shade + 3, GLOW),
    round([0, 0], [w * 0.4 - 5, d * 0.4 - 5], h - 3, h, GLOW),
  ];
}

function plant([w, d, h]: Vec3): FurniturePart[] {
  const pot = h * 0.34;
  return [
    round([0, 0], [w * 0.28, d * 0.28], 0, pot, "main", [w * 0.36, d * 0.36]),
    round([0, 0], [w * 0.38, d * 0.38], pot, h * 0.68, LEAVES, [w / 2, d / 2], true),
    round([0, 0], [w / 2, d / 2], h * 0.68, h, LEAVES, [w * 0.12, d * 0.12]),
  ];
}

function diningChair([w, d, h]: Vec3): FurniturePart[] {
  const seat = Math.min(460, h * 0.52);
  const s = Math.min(36, w * 0.1, d * 0.1);
  return [
    box(-w / 2, -d / 2, 0, -w / 2 + s, -d / 2 + s, seat - 30, "main", 0, false),
    box(w / 2 - s, -d / 2, 0, w / 2, -d / 2 + s, seat - 30, "main", 0, false),
    box(-w / 2, d / 2 - s, 0, -w / 2 + s, d / 2, h, "main"),
    box(w / 2 - s, d / 2 - s, 0, w / 2, d / 2, h, "main"),
    box(-w / 2, -d / 2, seat - 30, w / 2, d / 2 - s, seat, "main", 6),
    box(-w / 2 + 20, -d / 2 + 20, seat, w / 2 - 20, d / 2 - s - 10, seat + 30, "trim", 20, false),
    box(-w / 2 + s, d / 2 - s + 6, h - Math.min(220, h * 0.25), w / 2 - s, d / 2 - 6, h - 20, "main"),
  ];
}

/** A bed: legs, a frame and headboard (trim), a mattress, a duvet folded back and pillows (main). */
function bed([w, d, h]: Vec3): FurniturePart[] {
  const leg = Math.min(120, h * 0.12);
  const frame = Math.min(320, h * 0.32);
  const top = Math.min(560, h * 0.56);
  const head = Math.min(70, d * 0.04);
  const inner = d / 2 - head - 10;
  const pillows = w >= 1200 ? 2 : 1;
  const parts: FurniturePart[] = [
    ...legs(w, d - head, 60, 25, 0, leg),
    box(-w / 2, -d / 2, leg, w / 2, d / 2 - head, frame, "trim", 20),
    box(-w / 2, d / 2 - head, 0, w / 2, d / 2, h, "trim", 15),
    box(-w / 2 + 15, -d / 2 + 15, frame, w / 2 - 15, inner, top, "main", 50),
    box(-w / 2 + 8, -d / 2 + 8, top - 30, w / 2 - 8, -d / 2 + (d - head) * 0.66, top + 30, "main", 60),
  ];
  const depth = Math.min(420, (d - head) * 0.22);
  for (const [x0, x1] of spans(-w / 2 + 40, w / 2 - 40, pillows, 40))
    parts.push(box(x0, inner - depth - 20, top, x1, inner - 20, top + Math.min(110, h - top), "main", 80));
  return parts;
}

/** A cabinet with drawers: a bedside table (one) or a chest (two or three), on legs, with handles. */
function drawers(rows: (h: number) => number) {
  return ([w, d, h]: Vec3): FurniturePart[] => {
    const leg = Math.min(110, h * 0.18);
    const parts: FurniturePart[] = [
      box(-w / 2, -d / 2 + 24, leg, w / 2, d / 2, h, "main", 6),
      ...legs(w, d, 40, 14, 0, leg),
    ];
    const n = rows(h);
    for (const [z0, z1] of spans(leg + 10, h - 10, n, 10)) {
      parts.push(box(-w / 2 + 10, -d / 2 + 10, z0, w / 2 - 10, -d / 2 + 24, z1, "main", 0, false));
      const z = (z0 + z1) / 2;
      const half = Math.min(80, w * 0.15);
      parts.push(box(-half, -d / 2, z - 6, half, -d / 2 + 10, z + 6, "trim", 0, false));
    }
    return parts;
  };
}

function wardrobe([w, d, h]: Vec3): FurniturePart[] {
  const plinth = Math.min(80, h * 0.05);
  const parts: FurniturePart[] = [
    box(-w / 2 + 20, -d / 2 + 50, 0, w / 2 - 20, d / 2, plinth, "main", 0, false),
    box(-w / 2, -d / 2 + 30, plinth, w / 2, d / 2, h, "main"),
    line([
      [-w / 2 + 40, (d / 2 + (-d / 2 + 30)) / 2],
      [w / 2 - 40, (d / 2 + (-d / 2 + 30)) / 2],
    ]),
  ];
  const doors = Math.max(1, Math.round(w / 550));
  spans(-w / 2, w / 2, doors, 3).forEach(([x0, x1], i) => {
    parts.push(box(x0, -d / 2 + 12, plinth + 8, x1, -d / 2 + 30, h - 8, "main", 0, false));
    const x = doors === 1 || i % 2 === 1 ? x0 + 40 : x1 - 40;
    const z = Math.min(1050, h * 0.5);
    parts.push(box(x - 8, -d / 2, z - 200, x + 8, -d / 2 + 12, z + 200, "trim", 0, false));
  });
  return parts;
}

function desk([w, d, h]: Vec3): FurniturePart[] {
  const t = Math.min(30, h * 0.06);
  return [
    box(-w / 2, -d / 2, h - t, w / 2, d / 2, h, "main", 10),
    ...squareLegs(w, d, Math.min(40, w * 0.08), 30, h - t),
    box(
      -w / 2 + 80,
      d / 2 - 70,
      h - t - Math.min(300, h * 0.4),
      w / 2 - 80,
      d / 2 - 52,
      h - t,
      "trim",
      0,
      false,
    ),
  ];
}

function officeChair([w, d, h]: Vec3): FurniturePart[] {
  const seat = Math.min(480, h * 0.46);
  return [
    round([0, 0], [w * 0.46, d * 0.46], 30, 70, "trim", [w * 0.4, d * 0.4]),
    round([0, 0], [26, 26], 70, seat - 60),
    box(-w / 2 + 40, -d / 2 + 20, seat - 60, w / 2 - 40, d / 2 - 90, seat, "main", 60),
    box(-w / 2 + 70, d / 2 - 90, seat + 40, w / 2 - 70, d / 2 - 20, h, "main", 60),
    box(-20, d / 2 - 70, seat - 60, 20, d / 2 - 40, seat + 60, "trim", 0, false),
  ];
}

// Kitchen units share a 100 mm plinth, a carcass, fronts 20 mm deep and a 40 mm worktop.
const PLINTH = 100;
const WORKTOP = 40;
const FRONT = 20;

/** Doors across a front, 2 mm apart, from z0 to z1. */
function fronts(w: number, d: number, z0: number, z1: number, n: number, m: PartMaterial = "main") {
  return spans(-w / 2 + 1, w / 2 - 1, n, 3).map(([x0, x1]) =>
    box(x0, -d / 2, z0, x1, -d / 2 + FRONT, z1, m, 0, false),
  );
}

/** A base unit: plinth, carcass, doors and (unless `top` is false) a worktop. */
function baseUnit([w, d, h]: Vec3, top = true): FurniturePart[] {
  const worktop = top ? Math.min(WORKTOP, h * 0.06) : 0;
  const plinth = Math.min(PLINTH, h * 0.12);
  return [
    box(-w / 2, -d / 2 + 60, 0, w / 2, d / 2, plinth, "main", 0, false),
    box(-w / 2, -d / 2 + FRONT, plinth, w / 2, d / 2, h - worktop, "main", 0, !top),
    ...fronts(w, d, plinth + 2, h - worktop - 2, w > 700 ? 2 : 1),
    ...(top ? [box(-w / 2, -d / 2, h - worktop, w / 2, d / 2, h, "trim")] : []),
  ];
}

function sinkUnit(size: Vec3): FurniturePart[] {
  const [w, d, h] = size;
  const parts = baseUnit(size, false);
  const t = Math.min(WORKTOP, h * 0.06);
  // The worktop goes round the sink: a hollow steel bowl with its rim flush with the top.
  const sx0 = -w / 2 + Math.min(90, w * 0.12);
  const sx1 = w / 2 - Math.min(90, w * 0.12);
  const sy0 = -d / 2 + Math.min(80, d * 0.14);
  const sy1 = d / 2 - Math.min(120, d * 0.2);
  parts.push(
    box(-w / 2, -d / 2, h - t, w / 2, sy0, h, "trim", 0, false),
    box(-w / 2, sy1, h - t, w / 2, d / 2, h, "trim", 0, false),
    box(-w / 2, sy0, h - t, sx0, sy1, h, "trim", 0, false),
    box(sx1, sy0, h - t, w / 2, sy1, h, "trim", 0, false),
    rect(-w / 2, -d / 2, w / 2, d / 2),
    rect(sx0, sy0, sx1, sy1),
    ...tub(sx0, sy0, sx1, sy1, h - Math.min(200, h * 0.25), h, 2, STEEL),
    round([0, (sy1 + d / 2) / 2], [16, 16], h, h + 260, CHROME),
    box(-12, sy1 - 140, h + 230, 12, (sy1 + d / 2) / 2, h + 255, CHROME, 0, false),
  );
  return parts;
}

function cooker(size: Vec3): FurniturePart[] {
  const [w, d, h] = size;
  const t = Math.min(WORKTOP, h * 0.06);
  const plinth = Math.min(PLINTH, h * 0.12);
  const parts: FurniturePart[] = [
    box(-w / 2, -d / 2 + 60, 0, w / 2, d / 2, plinth, "main", 0, false),
    box(-w / 2, -d / 2 + FRONT, plinth, w / 2, d / 2, h - t, "main", 0, false),
    box(-w / 2 + 1, -d / 2, plinth + 2, w / 2 - 1, -d / 2 + FRONT, h - t - 110, DARK, 0, false),
    box(-w / 2 + 1, -d / 2, h - t - 100, w / 2 - 1, -d / 2 + FRONT, h - t - 2, "main", 0, false),
    box(-w / 2, -d / 2, h - t, w / 2, d / 2, h - 8, "trim"),
    box(-w / 2 + 30, -d / 2 + 40, h - 8, w / 2 - 30, d / 2 - 40, h - 2, DARK),
  ];
  const bx = Math.max(60, (w - 60) / 4);
  const by = Math.max(60, (d - 80) / 4);
  for (const [cx, cy, r] of [
    [-bx, -by, 95],
    [bx, -by, 75],
    [-bx, by, 75],
    [bx, by, 95],
  ] as const) {
    const radius = Math.min(r, (w - 60) / 4 - 5, (d - 80) / 4 - 5);
    if (radius > 5)
      parts.push(round([cx, cy], [radius, radius], h - 2, h, fixed("metal-black"), undefined, true));
  }
  return parts;
}

function wallUnit([w, d, h]: Vec3): FurniturePart[] {
  return [
    box(-w / 2, -d / 2 + FRONT, 0, w / 2, d / 2, h, "main"),
    ...fronts(w, d, 2, h - 2, w > 700 ? 2 : 1),
  ];
}

function fridge([w, d, h]: Vec3): FurniturePart[] {
  const split = h * 0.38;
  return [
    box(-w / 2, -d / 2 + 30, 0, w / 2, d / 2, h, "main", 10),
    box(-w / 2 + 2, -d / 2 + 10, 10, w / 2 - 2, -d / 2 + 30, split - 5, "main", 6, false),
    box(-w / 2 + 2, -d / 2 + 10, split + 5, w / 2 - 2, -d / 2 + 30, h - 5, "main", 6, false),
    box(w / 2 - 55, -d / 2, Math.max(20, split - 260), w / 2 - 40, -d / 2 + 10, split - 40, "trim", 0, false),
    box(
      w / 2 - 55,
      -d / 2,
      split + 40,
      w / 2 - 40,
      -d / 2 + 10,
      Math.min(split + 500, h - 40),
      "trim",
      0,
      false,
    ),
  ];
}

function island([w, d, h]: Vec3): FurniturePart[] {
  const t = Math.min(WORKTOP, h * 0.06);
  const plinth = Math.min(PLINTH, h * 0.12);
  const back = Math.min(260, d * 0.3);
  return [
    box(-w / 2 + 20, -d / 2 + 60, 0, w / 2 - 20, d / 2 - back, plinth, "main", 0, false),
    box(-w / 2 + 20, -d / 2 + FRONT, plinth, w / 2 - 20, d / 2 - back, h - t, "main", 0, false),
    ...fronts(w - 40, d, plinth + 2, h - t - 2, Math.max(1, Math.round(w / 600))),
    box(-w / 2, -d / 2, h - t, w / 2, d / 2, h, "trim"),
  ];
}

function toilet([w, d, h]: Vec3): FurniturePart[] {
  const seat = Math.min(400, h * 0.52);
  const cistern = Math.min(180, d * 0.26);
  const reach = d - cistern + 40;
  const cy = -d / 2 + reach / 2;
  const rx = w / 2;
  const ry = reach / 2;
  return [
    round([0, cy], [rx * 0.55, ry * 0.6], 0, seat - 20, "main", [rx * 0.92, ry * 0.92]),
    round([0, cy], [rx, ry], seat - 20, seat, "trim", undefined, true),
    box(-w / 2, d / 2 - cistern, Math.max(0, seat - 120), w / 2, d / 2, h, "main", 20),
  ];
}

function basin([w, d, h]: Vec3): FurniturePart[] {
  const t = 20;
  const x0 = -w / 2 + Math.min(70, w * 0.12);
  const x1 = w / 2 - Math.min(70, w * 0.12);
  const y0 = -d / 2 + Math.min(50, d * 0.12);
  const y1 = d / 2 - Math.min(100, d * 0.24);
  return [
    box(-w / 2, -d / 2 + 18, 0, w / 2, d / 2, h - t, "main", 0, false),
    ...spans(-w / 2 + 1, w / 2 - 1, w > 700 ? 2 : 1, 3).map(([a, b]) =>
      box(a, -d / 2, 2, b, -d / 2 + 18, h - t - 2, "main", 0, false),
    ),
    box(-w / 2, -d / 2, h - t, w / 2, y0, h, "trim", 0, false),
    box(-w / 2, y1, h - t, w / 2, d / 2, h, "trim", 0, false),
    box(-w / 2, y0, h - t, x0, y1, h, "trim", 0, false),
    box(x1, y0, h - t, w / 2, y1, h, "trim", 0, false),
    ...tub(x0, y0, x1, y1, h - Math.min(150, h * 0.2), h, 12, "trim"),
    rect(-w / 2, -d / 2, w / 2, d / 2),
    rect(x0, y0, x1, y1),
    round([0, (y1 + d / 2) / 2], [14, 14], h, h + 190, CHROME),
    box(-11, y1 - 90, h + 165, 11, (y1 + d / 2) / 2, h + 188, CHROME, 0, false),
  ];
}

function bathtub([w, d, h]: Vec3): FurniturePart[] {
  const t = Math.min(80, w * 0.06, d * 0.12);
  return [
    ...tub(-w / 2, -d / 2, w / 2, d / 2, 0, h, t, "main"),
    rect(-w / 2, -d / 2, w / 2, d / 2),
    rect(-w / 2 + t, -d / 2 + t, w / 2 - t, d / 2 - t),
    circle([w / 2 - t - 100, 0], 25),
    round([w / 2 - t / 2, -60], [12, 12], h, h + 140, CHROME),
    round([w / 2 - t / 2, 60], [12, 12], h, h + 140, CHROME),
  ];
}

function shower([w, d, h]: Vec3): FurniturePart[] {
  const arm = Math.min(260, w * 0.3, d * 0.3);
  return [
    box(-w / 2, -d / 2, 0, w / 2, d / 2, Math.min(40, h * 0.05), "main", 0, false),
    rect(-w / 2, -d / 2, w / 2, d / 2),
    line([
      [-w / 2, -d / 2],
      [w / 2, d / 2],
    ]),
    line([
      [-w / 2, d / 2],
      [w / 2, -d / 2],
    ]),
    circle([0, 0], 45),
    round([w / 2 - 60, d / 2 - 60], [12, 12], 40, h - 40, CHROME),
    box(w / 2 - 60 - arm, d / 2 - 72, h - 40, w / 2 - 60, d / 2 - 48, h - 25, CHROME, 0, false),
    round(
      [w / 2 - 60 - arm, d / 2 - 60 - arm * 0.2],
      [Math.min(100, w * 0.12), Math.min(100, d * 0.12)],
      h - 20,
      h,
      CHROME,
    ),
  ];
}

// ── The catalog ─────────────────────────────────────────────────

type ItemInit = Omit<FurnitureItem, "mount" | "elevation" | "keywords"> &
  Partial<Pick<FurnitureItem, "mount" | "elevation" | "keywords">>;

const item = (init: ItemInit): FurnitureItem => ({ mount: "floor", elevation: 0, keywords: [], ...init });

const UPHOLSTERY = (material = "fabric-grey"): SlotSpec => ({ label: "Upholstery", material });
const LEGS = (material = "timber-walnut"): SlotSpec => ({ label: "Legs", material });

/**
 * The built-in pieces. Pieces refer to them by id, so ids never change; a piece whose id is missing here
 * shows as a plain box (see `furnitureItem`).
 */
export const FURNITURE_CATALOG: readonly FurnitureItem[] = [
  // Living room
  item({
    id: "sofa-3",
    name: "Three-seat sofa",
    category: "living",
    keywords: ["couch", "settee", "lounge"],
    size: [2100, 920, 850],
    min: [1200, 600, 500],
    slots: { main: UPHOLSTERY(), trim: LEGS() },
    parts: sofa,
  }),
  item({
    id: "sofa-2",
    name: "Two-seat sofa",
    category: "living",
    keywords: ["couch", "settee", "loveseat"],
    size: [1600, 900, 850],
    min: [1000, 600, 500],
    slots: { main: UPHOLSTERY("fabric-navy"), trim: LEGS() },
    parts: sofa,
  }),
  item({
    id: "sofa-corner",
    name: "Corner sofa",
    category: "living",
    keywords: ["couch", "chaise", "sectional", "l-shaped"],
    size: [2700, 1700, 850],
    min: [1800, 1200, 500],
    slots: { main: UPHOLSTERY("fabric-charcoal"), trim: LEGS("metal-black") },
    parts: cornerSofa,
  }),
  item({
    id: "armchair",
    name: "Armchair",
    category: "living",
    keywords: ["chair", "lounge chair", "seat"],
    size: [850, 850, 850],
    min: [500, 500, 500],
    slots: { main: UPHOLSTERY("fabric-green"), trim: LEGS() },
    parts: sofa,
  }),
  item({
    id: "coffee-table",
    name: "Coffee table",
    category: "living",
    keywords: ["table", "low table"],
    size: [1100, 600, 420],
    min: [400, 300, 200],
    slots: { main: { label: "Top", material: "timber-oak" }, trim: LEGS("metal-black") },
    parts: coffeeTable,
  }),
  item({
    id: "side-table",
    name: "Side table",
    category: "living",
    keywords: ["table", "end table", "round"],
    size: [500, 500, 550],
    min: [250, 250, 250],
    slots: {
      main: { label: "Top", material: "stone-marble" },
      trim: { label: "Base", material: "metal-black" },
    },
    parts: pedestalTable(25, 0.3),
  }),
  item({
    id: "tv-unit",
    name: "TV unit",
    category: "living",
    keywords: ["media", "console", "cabinet", "television"],
    size: [1600, 420, 480],
    min: [600, 250, 250],
    slots: { main: { label: "Body", material: "timber-walnut" }, trim: LEGS("metal-black") },
    parts: cabinetOnLegs(800, false),
  }),
  item({
    id: "tv-wall",
    name: "Wall TV",
    category: "living",
    keywords: ["television", "screen", "tv"],
    size: [1250, 60, 730],
    min: [400, 30, 250],
    mount: "wall",
    elevation: 900,
    slots: { main: { label: "Frame", material: "metal-black" } },
    parts: wallTv,
  }),
  item({
    id: "bookcase",
    name: "Bookcase",
    category: "living",
    keywords: ["shelves", "shelving", "books", "storage"],
    size: [900, 350, 1900],
    min: [300, 200, 400],
    slots: {
      main: { label: "Body", material: "timber-oak" },
      trim: { label: "Back", material: "paint-white" },
    },
    parts: bookcase,
  }),
  // Dining
  item({
    id: "dining-table",
    name: "Dining table",
    category: "dining",
    keywords: ["table", "kitchen table", "rectangular"],
    size: [1800, 900, 750],
    min: [600, 500, 400],
    slots: { main: { label: "Top", material: "timber-oak" }, trim: LEGS("timber-oak") },
    parts: table("square", 70, 50, 40),
  }),
  item({
    id: "dining-table-round",
    name: "Round dining table",
    category: "dining",
    keywords: ["table", "kitchen table", "circular"],
    size: [1100, 1100, 750],
    min: [500, 500, 400],
    slots: {
      main: { label: "Top", material: "timber-ash" },
      trim: { label: "Base", material: "metal-black" },
    },
    parts: pedestalTable(60, 0.32),
  }),
  item({
    id: "dining-chair",
    name: "Dining chair",
    category: "dining",
    keywords: ["chair", "seat", "kitchen chair"],
    size: [450, 520, 880],
    min: [300, 300, 500],
    slots: {
      main: { label: "Frame", material: "timber-oak" },
      trim: { label: "Seat pad", material: "fabric-linen" },
    },
    parts: diningChair,
  }),
  item({
    id: "sideboard",
    name: "Sideboard",
    category: "dining",
    keywords: ["buffet", "cabinet", "credenza", "storage"],
    size: [1600, 450, 800],
    min: [600, 250, 300],
    slots: {
      main: { label: "Body", material: "timber-walnut" },
      trim: { label: "Legs and handles", material: "metal-black" },
    },
    parts: cabinetOnLegs(450, true),
  }),
  // Bedroom
  item({
    id: "bed-double",
    name: "Double bed",
    category: "bedroom",
    keywords: ["bed", "queen"],
    size: [1600, 2100, 1000],
    min: [1000, 1500, 400],
    slots: {
      main: { label: "Bedding", material: "fabric-white" },
      trim: { label: "Frame", material: "timber-oak" },
    },
    parts: bed,
  }),
  item({
    id: "bed-king",
    name: "King bed",
    category: "bedroom",
    keywords: ["bed", "large"],
    size: [1900, 2150, 1100],
    min: [1000, 1500, 400],
    slots: {
      main: { label: "Bedding", material: "fabric-cream" },
      trim: { label: "Frame", material: "timber-walnut" },
    },
    parts: bed,
  }),
  item({
    id: "bed-single",
    name: "Single bed",
    category: "bedroom",
    keywords: ["bed", "twin", "kids"],
    size: [950, 2050, 900],
    min: [600, 1200, 400],
    slots: {
      main: { label: "Bedding", material: "fabric-white" },
      trim: { label: "Frame", material: "timber-ash" },
    },
    parts: bed,
  }),
  item({
    id: "bedside-table",
    name: "Bedside table",
    category: "bedroom",
    keywords: ["nightstand", "night table", "drawer"],
    size: [450, 400, 550],
    min: [250, 250, 250],
    slots: {
      main: { label: "Body", material: "timber-oak" },
      trim: { label: "Legs and handle", material: "metal-black" },
    },
    parts: drawers(() => 1),
  }),
  item({
    id: "chest-of-drawers",
    name: "Chest of drawers",
    category: "bedroom",
    keywords: ["dresser", "drawers", "storage"],
    size: [1000, 480, 850],
    min: [400, 300, 400],
    slots: {
      main: { label: "Body", material: "timber-ash" },
      trim: { label: "Legs and handles", material: "metal-black" },
    },
    parts: drawers((h) => (h < 600 ? 2 : 3)),
  }),
  item({
    id: "wardrobe",
    name: "Wardrobe",
    category: "bedroom",
    keywords: ["closet", "armoire", "storage", "cupboard"],
    size: [1200, 600, 2200],
    min: [400, 350, 900],
    slots: {
      main: { label: "Body", material: "paint-white" },
      trim: { label: "Handles", material: "metal-black" },
    },
    parts: wardrobe,
  }),
  // Kitchen
  item({
    id: "kitchen-base",
    name: "Base unit",
    category: "kitchen",
    keywords: ["cabinet", "cupboard", "counter", "worktop"],
    size: [600, 600, 900],
    min: [150, 300, 500],
    slots: {
      main: { label: "Fronts", material: "paint-white" },
      trim: { label: "Worktop", material: "stone-marble" },
    },
    parts: (size) => baseUnit(size),
  }),
  item({
    id: "kitchen-sink",
    name: "Sink unit",
    category: "kitchen",
    keywords: ["sink", "basin", "tap", "cabinet"],
    size: [800, 600, 900],
    min: [450, 450, 600],
    overhead: 260,
    slots: {
      main: { label: "Fronts", material: "paint-white" },
      trim: { label: "Worktop", material: "stone-marble" },
    },
    parts: sinkUnit,
  }),
  item({
    id: "kitchen-cooker",
    name: "Cooker",
    category: "kitchen",
    keywords: ["oven", "hob", "stove", "range"],
    size: [600, 600, 900],
    min: [450, 450, 600],
    slots: {
      main: { label: "Fronts", material: "paint-white" },
      trim: { label: "Worktop", material: "stone-marble" },
    },
    parts: cooker,
  }),
  item({
    id: "kitchen-wall",
    name: "Wall unit",
    category: "kitchen",
    keywords: ["cabinet", "cupboard", "upper"],
    size: [600, 350, 700],
    min: [150, 200, 200],
    mount: "wall",
    elevation: 1450,
    slots: { main: { label: "Fronts", material: "paint-white" } },
    parts: wallUnit,
  }),
  item({
    id: "fridge",
    name: "Fridge freezer",
    category: "kitchen",
    keywords: ["refrigerator", "freezer", "appliance"],
    size: [600, 650, 1850],
    min: [450, 450, 800],
    slots: {
      main: { label: "Body", material: "metal-stainless" },
      trim: { label: "Handles", material: "metal-black" },
    },
    parts: fridge,
  }),
  item({
    id: "kitchen-island",
    name: "Kitchen island",
    category: "kitchen",
    keywords: ["island", "breakfast bar", "counter", "worktop"],
    size: [1800, 1000, 900],
    min: [800, 600, 600],
    slots: {
      main: { label: "Fronts", material: "paint-charcoal" },
      trim: { label: "Worktop", material: "stone-marble" },
    },
    parts: island,
  }),
  // Bathroom
  item({
    id: "toilet",
    name: "Toilet",
    category: "bathroom",
    keywords: ["wc", "loo", "lavatory"],
    size: [380, 680, 780],
    min: [300, 450, 450],
    slots: {
      main: { label: "Ceramic", material: "ceramic-white" },
      trim: { label: "Seat", material: "paint-white" },
    },
    parts: toilet,
  }),
  item({
    id: "basin",
    name: "Basin and vanity",
    category: "bathroom",
    keywords: ["sink", "washbasin", "vanity", "tap"],
    size: [600, 460, 850],
    min: [350, 300, 400],
    overhead: 190,
    slots: {
      main: { label: "Cabinet", material: "timber-oak" },
      trim: { label: "Basin", material: "ceramic-white" },
    },
    parts: basin,
  }),
  item({
    id: "bathtub",
    name: "Bath",
    category: "bathroom",
    keywords: ["bathtub", "tub"],
    size: [1700, 750, 580],
    min: [1000, 500, 300],
    overhead: 140,
    slots: { main: { label: "Bath", material: "ceramic-white" } },
    parts: bathtub,
  }),
  item({
    id: "shower",
    name: "Shower",
    category: "bathroom",
    keywords: ["shower tray", "cubicle", "wet room"],
    size: [900, 900, 2100],
    min: [600, 600, 1500],
    slots: { main: { label: "Tray", material: "ceramic-white" } },
    parts: shower,
  }),
  // Office
  item({
    id: "desk",
    name: "Desk",
    category: "office",
    keywords: ["table", "workstation", "study"],
    size: [1200, 600, 750],
    min: [600, 400, 500],
    slots: { main: { label: "Top", material: "timber-oak" }, trim: LEGS("metal-black") },
    parts: desk,
  }),
  item({
    id: "office-chair",
    name: "Office chair",
    category: "office",
    keywords: ["chair", "desk chair", "swivel"],
    size: [620, 620, 1050],
    min: [450, 450, 700],
    slots: { main: UPHOLSTERY("fabric-charcoal"), trim: { label: "Frame", material: "metal-black" } },
    parts: officeChair,
  }),
  // Lighting (ADR 0009)
  item({
    id: "ceiling-light",
    name: "Ceiling light",
    category: "lighting",
    keywords: ["lamp", "flush", "light fitting"],
    size: [400, 400, 110],
    min: [150, 150, 40],
    mount: "ceiling",
    elevation: 2590,
    slots: { main: { label: "Body", material: "paint-white" } },
    light: { kind: "spot", cone: 160 * DEG, at: () => [0, 0, 0], lumens: 1600, kelvin: 3000 },
    parts: ceilingLight,
  }),
  item({
    id: "pendant",
    name: "Pendant light",
    category: "lighting",
    keywords: ["lamp", "hanging", "light fitting"],
    size: [380, 380, 800],
    min: [150, 150, 250],
    mount: "ceiling",
    elevation: 1900,
    slots: {
      main: { label: "Shade", material: "metal-black" },
      trim: { label: "Cord", material: "metal-black" },
    },
    light: { kind: "spot", cone: 130 * DEG, at: () => [0, 0, 10], lumens: 900, kelvin: 2700 },
    parts: pendant,
  }),
  item({
    id: "downlight",
    name: "Downlight",
    category: "lighting",
    keywords: ["spot", "recessed", "can light", "light fitting"],
    size: [100, 100, 25],
    min: [50, 50, 10],
    mount: "ceiling",
    elevation: 2675,
    slots: { main: { label: "Trim", material: "paint-white" } },
    light: { kind: "spot", cone: 70 * DEG, at: () => [0, 0, 0], lumens: 650, kelvin: 3000 },
    parts: downlight,
  }),
  item({
    id: "wall-light",
    name: "Wall light",
    category: "lighting",
    keywords: ["lamp", "sconce", "light fitting"],
    size: [180, 200, 260],
    min: [80, 80, 100],
    mount: "wall",
    elevation: 1700,
    slots: {
      main: { label: "Shade", material: "fabric-linen" },
      trim: { label: "Bracket", material: "metal-black" },
    },
    light: {
      kind: "point",
      at: ([w, d, h]) => [0, wallLightCentre([w, d, h]), h * 0.55],
      lumens: 450,
      kelvin: 2700,
    },
    parts: wallLight,
  }),
  item({
    id: "table-lamp",
    name: "Table lamp",
    category: "lighting",
    keywords: ["lamp", "bedside lamp", "desk lamp"],
    size: [320, 320, 520],
    min: [120, 120, 200],
    elevation: 550,
    slots: {
      main: { label: "Shade", material: "fabric-linen" },
      trim: { label: "Base", material: "ceramic-white" },
    },
    light: {
      kind: "point",
      at: ([, , h]) => [0, 0, h - tableLampShade(h) * 0.55],
      lumens: 450,
      kelvin: 2700,
    },
    parts: tableLamp,
  }),
  item({
    id: "floor-lamp",
    name: "Floor lamp",
    category: "lighting",
    keywords: ["lamp", "standard lamp"],
    size: [450, 450, 1600],
    min: [200, 200, 600],
    slots: {
      main: { label: "Shade", material: "fabric-linen" },
      trim: { label: "Stand", material: "metal-black" },
    },
    light: {
      kind: "point",
      at: ([, , h]) => [0, 0, h - floorLampShade(h) * 0.55],
      lumens: 1200,
      kelvin: 2700,
    },
    parts: floorLamp,
  }),
  // Decor
  item({
    id: "rug",
    name: "Rug",
    category: "decor",
    keywords: ["carpet", "mat"],
    size: [2000, 1400, 12],
    min: [300, 300, 2],
    flat: true,
    slots: { main: { label: "Rug", material: "fabric-grey" } },
    parts: rug,
  }),

  item({
    id: "plant",
    name: "Plant",
    category: "decor",
    keywords: ["pot", "tree", "greenery"],
    size: [500, 500, 1100],
    min: [150, 150, 200],
    slots: { main: { label: "Pot", material: "tile-terracotta" } },
    parts: plant,
  }),
];

const CATALOG = new Map(FURNITURE_CATALOG.map((i) => [i.id, i]));

/** A catalog item by id, or undefined if the app doesn't know it. */
export const catalogItem = (id: string): FurnitureItem | undefined => CATALOG.get(id);

/** Stands in for an item the app doesn't know: a plain box of the piece's size. */
export const UNKNOWN_ITEM: FurnitureItem = item({
  id: "unknown",
  name: "Furniture",
  category: "decor",
  size: [600, 600, 600],
  min: [10, 10, 10],
  slots: { main: { label: "Body", material: "generic" } },
  parts: ([w, d, h]) => [box(-w / 2, -d / 2, 0, w / 2, d / 2, h, "main")],
});

/** Stands in for a piece whose imported model isn't in the document: a plain box of its size. */
const MISSING_MODEL: FurnitureItem = { ...UNKNOWN_ITEM, id: "model:missing", name: "Missing model" };

/**
 * The document's imported models as items (ADR 0012), by item id. The editor refreshes this whenever Model
 * entities change, so every lookup treats pieces of imported models like catalog pieces.
 */
let imported = new Map<string, FurnitureItem>();

/** Makes the document's models the imported items lookups find. */
export function setImportedModels(models: Iterable<ModelEntity>): void {
  const next = new Map<string, FurnitureItem>();
  for (const model of models) {
    const item = modelItem(model);
    next.set(item.id, item);
  }
  imported = next;
}

/** The imported models' items, by name. */
export const importedItems = (): FurnitureItem[] =>
  [...imported.values()].sort((a, b) => a.name.localeCompare(b.name));

/** A piece's item: its catalog entry or imported model, or a plain box for one the app doesn't know. */
export const furnitureItem = (id: string): FurnitureItem =>
  CATALOG.get(id) ?? imported.get(id) ?? (id.startsWith("model:") ? MISSING_MODEL : UNKNOWN_ITEM);

/**
 * The slots a piece has, in the order the inspector lists them: main and trim, or one per material of an
 * imported model.
 */
export function itemSlots(item: FurnitureItem): FurnitureSlot[] {
  if (item.model)
    return Array.from({ length: Math.max(1, item.model.materials.length) }, (_, i) => modelSlot(i));
  return item.slots.trim ? ["main", "trim"] : ["main"];
}

/**
 * What a slot is called on an item and the material it shows until one is set; an imported model's slots
 * show the model's own material (`material` null). Null for a slot the item doesn't have.
 */
export function slotSpec(
  item: FurnitureItem,
  slot: FurnitureSlot,
): { label: string; material: string | null } | null {
  if (item.model) {
    const index = modelSlotIndex(slot);
    if (index === null || index >= Math.max(1, item.model.materials.length)) return null;
    return { label: modelMaterialLabel(item.model, index), material: null };
  }
  if (slot === "main") return item.slots.main;
  if (slot === "trim") return item.slots.trim ?? null;
  return null;
}

/**
 * Catalog items matching a search, in catalog order: every word must start a word of the item's name,
 * category or keywords. An empty search matches everything.
 */
export function searchCatalog(query: string, category?: FurnitureCategory | null): FurnitureItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return [...FURNITURE_CATALOG, ...importedItems()].filter((i) => {
    if (category && i.category !== category) return false;
    const categoryName = FURNITURE_CATEGORIES.find((c) => c.id === i.category)?.name ?? "";
    const haystack = [i.name, categoryName, ...i.keywords]
      .join(" ")
      .toLowerCase()
      .split(/[\s-]+/);
    return words.every((w) => haystack.some((h) => h.startsWith(w)));
  });
}
