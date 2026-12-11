import { furnitureItem, itemSlots, slotSpec } from "./furnitureCatalog";
import type { FurnitureSlot } from "./furnitureModel";
import type {
  FurnitureEntity,
  ModelSlot,
  HouseEntity,
  LayerHatch,
  MaterialCategory,
  MaterialEntity,
  MaterialPattern,
  RoofEntity,
  RoomEntity,
  StairEntity,
  WallEntity,
  WallSide,
  WallTypeEntity,
} from "./schema";

export type { LayerHatch };

// ── The library ─────────────────────────────────────────────────

type Look = Partial<Omit<MaterialEntity, "id" | "kind" | "name" | "category" | "color">>;

const material = (
  id: string,
  name: string,
  category: MaterialCategory,
  color: string,
  look: Look = {},
): MaterialEntity => ({
  id,
  kind: "Material",
  name,
  category,
  color,
  roughness: 0.9,
  metalness: 0,
  pattern: "plain",
  patternSize: [600, 600],
  jointWidth: 0,
  jointColor: "#808080",
  variation: 0.04,
  hatch: "finish",
  ...look,
});

export const GENERIC_MATERIAL_ID = "generic";

/**
 * The built-in starter materials. A document gets its own copy of one the first time a layer or a finish
 * uses it, so a saved house never changes when this list does. The first eleven are the layer materials
 * from before materials existed (ADR 0004), under the same ids, so wall layers keep their references.
 */
/** The diffusers and bulbs of light fittings: they glow while the fitting is lit (ADR 0009). */
export const GLOW_MATERIAL_ID = "glass-opal";

export const MATERIAL_LIBRARY: readonly MaterialEntity[] = [
  // Building materials, also wall layers.
  material(GENERIC_MATERIAL_ID, "Generic", "core", "#efebe4", { hatch: "solid", variation: 0.02 }),
  material("render", "Render", "plaster", "#ece5d8", {
    roughness: 0.95,
    variation: 0.08,
    patternSize: [400, 400],
  }),
  material("plaster", "Plaster", "plaster", "#f3f0ea", { variation: 0.03 }),
  material("plasterboard", "Plasterboard", "plaster", "#f5f3ef", { variation: 0.02 }),
  material("brick", "Brick", "masonry", "#b3664b", {
    pattern: "brick",
    patternSize: [215, 65],
    jointWidth: 10,
    jointColor: "#d6cdbf",
    variation: 0.22,
    hatch: "brick",
  }),
  material("block", "Blockwork", "masonry", "#b6b3ab", {
    pattern: "brick",
    patternSize: [440, 215],
    jointWidth: 10,
    jointColor: "#a7a39b",
    variation: 0.06,
    hatch: "block",
  }),
  material("concrete", "Concrete", "concrete", "#aeaca6", {
    roughness: 0.85,
    variation: 0.1,
    patternSize: [800, 800],
    hatch: "concrete",
  }),
  material("insulation", "Insulation", "core", "#ecd77c", { hatch: "insulation", variation: 0.08 }),
  material("timber", "Timber studs", "core", "#cfac76", {
    pattern: "planks",
    patternSize: [2400, 75],
    jointWidth: 2,
    jointColor: "#a68655",
    variation: 0.1,
    hatch: "timber",
  }),
  material("cladding", "Timber cladding", "wood", "#a97a4c", {
    pattern: "planks",
    patternSize: [4800, 150],
    jointWidth: 8,
    jointColor: "#5e4129",
    variation: 0.12,
    roughness: 0.8,
    hatch: "timber",
  }),
  material("air", "Air gap", "core", "#57524b", { hatch: "air", variation: 0 }),

  // Paint.
  material("paint-white", "White paint", "paint", "#f4f2ed", { roughness: 0.85 }),
  material("paint-warm-white", "Warm white paint", "paint", "#efe6d6", { roughness: 0.85 }),
  material("paint-grey", "Light grey paint", "paint", "#d3d2ce", { roughness: 0.85 }),
  material("paint-sage", "Sage green paint", "paint", "#a7b398", { roughness: 0.85 }),
  material("paint-blue", "Dusty blue paint", "paint", "#8fa3b6", { roughness: 0.85 }),
  material("paint-terracotta", "Terracotta paint", "paint", "#c47b5b", { roughness: 0.85 }),
  material("paint-charcoal", "Charcoal paint", "paint", "#4b4d51", { roughness: 0.8 }),

  // Tile.
  material("tile-metro-white", "White metro tile", "tile", "#f3f2ee", {
    pattern: "brick",
    patternSize: [200, 100],
    jointWidth: 3,
    jointColor: "#d4d2cc",
    roughness: 0.22,
    variation: 0.03,
  }),
  material("tile-porcelain-grey", "Grey porcelain tile", "tile", "#b7b5b0", {
    pattern: "tiles",
    patternSize: [600, 600],
    jointWidth: 3,
    jointColor: "#97958f",
    roughness: 0.45,
    variation: 0.05,
  }),
  material("tile-ceramic-beige", "Beige ceramic tile", "tile", "#d9ccb4", {
    pattern: "tiles",
    patternSize: [450, 450],
    jointWidth: 4,
    jointColor: "#c3b8a5",
    roughness: 0.35,
    variation: 0.06,
  }),
  material("tile-terracotta", "Terracotta floor tile", "tile", "#b8653f", {
    pattern: "tiles",
    patternSize: [300, 300],
    jointWidth: 6,
    jointColor: "#cbbfae",
    roughness: 0.8,
    variation: 0.2,
  }),
  material("tile-mosaic-blue", "Blue mosaic", "tile", "#4f7c99", {
    pattern: "tiles",
    patternSize: [25, 25],
    jointWidth: 2,
    jointColor: "#e6e6e2",
    roughness: 0.3,
    variation: 0.16,
  }),

  // Wood.
  material("wood-oak", "Oak floorboards", "wood", "#c49a6c", {
    pattern: "planks",
    patternSize: [1500, 180],
    jointWidth: 1,
    jointColor: "#6e5134",
    roughness: 0.6,
    variation: 0.16,
    hatch: "timber",
  }),
  material("wood-ash", "Light ash floorboards", "wood", "#dcc7a4", {
    pattern: "planks",
    patternSize: [1800, 200],
    jointWidth: 1,
    jointColor: "#8c7655",
    roughness: 0.6,
    variation: 0.12,
    hatch: "timber",
  }),
  material("wood-walnut", "Walnut floorboards", "wood", "#7a5436", {
    pattern: "planks",
    patternSize: [1200, 140],
    jointWidth: 1,
    jointColor: "#3e2a1b",
    roughness: 0.55,
    variation: 0.18,
    hatch: "timber",
  }),
  // Solid wood for furniture (ADR 0008): glued-up staves with grain and no joints.
  material("timber-oak", "Oak", "wood", "#c49a6c", {
    pattern: "planks",
    patternSize: [2400, 90],
    roughness: 0.55,
    variation: 0.07,
    hatch: "timber",
  }),
  material("timber-ash", "Ash", "wood", "#dcc7a4", {
    pattern: "planks",
    patternSize: [2400, 90],
    roughness: 0.55,
    variation: 0.06,
    hatch: "timber",
  }),
  material("timber-walnut", "Walnut", "wood", "#7a5436", {
    pattern: "planks",
    patternSize: [2400, 90],
    roughness: 0.5,
    variation: 0.08,
    hatch: "timber",
  }),

  // Stone.
  material("stone-limestone", "Limestone", "stone", "#d8cfbd", {
    pattern: "stone",
    patternSize: [600, 300],
    jointWidth: 5,
    jointColor: "#c2b8a4",
    roughness: 0.8,
    variation: 0.08,
    hatch: "block",
  }),
  material("stone-fieldstone", "Fieldstone", "stone", "#9b9488", {
    pattern: "stone",
    patternSize: [320, 180],
    jointWidth: 14,
    jointColor: "#b8b1a5",
    roughness: 0.95,
    variation: 0.3,
    hatch: "block",
  }),
  material("stone-slate", "Slate floor", "stone", "#53585c", {
    pattern: "tiles",
    patternSize: [400, 400],
    jointWidth: 4,
    jointColor: "#3d4144",
    roughness: 0.75,
    variation: 0.14,
    hatch: "block",
  }),
  material("stone-marble", "White marble", "stone", "#ebe8e3", {
    pattern: "tiles",
    patternSize: [600, 600],
    jointWidth: 1,
    jointColor: "#d6d2cb",
    roughness: 0.18,
    variation: 0.05,
    hatch: "block",
  }),

  // Concrete.
  material("concrete-polished", "Polished concrete", "concrete", "#b3b1ac", {
    roughness: 0.35,
    variation: 0.12,
    patternSize: [1200, 1200],
    hatch: "concrete",
  }),

  // Metal.
  material("metal-zinc", "Zinc standing seam", "metal", "#8e949a", {
    pattern: "seams",
    patternSize: [500, 1000],
    jointWidth: 25,
    jointColor: "#a3a9ae",
    roughness: 0.45,
    metalness: 0.55,
    variation: 0.02,
    hatch: "solid",
  }),
  material("metal-steel", "Dark steel", "metal", "#3e4145", {
    roughness: 0.4,
    metalness: 0.7,
    variation: 0.03,
    hatch: "solid",
  }),
  material("metal-black", "Black metal", "metal", "#2a2c2f", {
    roughness: 0.5,
    metalness: 0.6,
    variation: 0.02,
    hatch: "solid",
  }),
  material("metal-stainless", "Stainless steel", "metal", "#b9bdc1", {
    roughness: 0.32,
    metalness: 0.9,
    variation: 0.02,
    hatch: "solid",
  }),
  material("metal-chrome", "Chrome", "metal", "#d2d5d8", {
    roughness: 0.12,
    metalness: 1,
    variation: 0,
    hatch: "solid",
  }),

  // Fabric and leather, for furniture (ADR 0008).
  material("fabric-grey", "Grey wool", "fabric", "#8f9195", { patternSize: [180, 180], variation: 0.06 }),
  material("fabric-charcoal", "Charcoal wool", "fabric", "#4b4d52", {
    patternSize: [180, 180],
    variation: 0.06,
  }),
  material("fabric-linen", "Natural linen", "fabric", "#cfc2ab", {
    patternSize: [150, 150],
    variation: 0.07,
  }),
  material("fabric-cream", "Cream bouclé", "fabric", "#e9e2d4", { patternSize: [120, 120], variation: 0.08 }),
  material("fabric-white", "White cotton", "fabric", "#f1efea", { patternSize: [200, 200], variation: 0.03 }),
  material("fabric-navy", "Navy velvet", "fabric", "#2f3b57", {
    roughness: 0.75,
    patternSize: [200, 200],
    variation: 0.05,
  }),
  material("fabric-green", "Olive velvet", "fabric", "#6b6e46", {
    roughness: 0.75,
    patternSize: [200, 200],
    variation: 0.05,
  }),
  material("fabric-terracotta", "Rust linen", "fabric", "#b0613f", {
    patternSize: [150, 150],
    variation: 0.07,
  }),
  material("leather-tan", "Tan leather", "fabric", "#9a6440", {
    roughness: 0.55,
    patternSize: [300, 300],
    variation: 0.05,
  }),
  material("leather-black", "Black leather", "fabric", "#26272a", {
    roughness: 0.5,
    patternSize: [300, 300],
    variation: 0.04,
  }),
  material("ceramic-white", "White ceramic", "tile", "#f7f7f4", { roughness: 0.15, variation: 0.01 }),
  // Light fittings: diffusers and bulbs, which glow while the fitting is lit (ADR 0009).
  material(GLOW_MATERIAL_ID, "Opal glass", "tile", "#f4f1ea", { roughness: 0.35, variation: 0 }),

  // Roofing.
  material("roof-clay", "Clay roof tiles", "roofing", "#a65a3f", {
    pattern: "roofTiles",
    patternSize: [300, 250],
    jointWidth: 4,
    jointColor: "#5e3020",
    roughness: 0.85,
    variation: 0.18,
  }),
  material("roof-slate", "Slate roof", "roofing", "#4d5358", {
    pattern: "roofTiles",
    patternSize: [250, 200],
    jointWidth: 3,
    jointColor: "#2b2f32",
    roughness: 0.7,
    variation: 0.12,
  }),
  material("roof-concrete", "Grey concrete roof tiles", "roofing", "#6c6d6e", {
    pattern: "roofTiles",
    patternSize: [330, 250],
    jointWidth: 4,
    jointColor: "#3d3e3f",
    roughness: 0.9,
    variation: 0.08,
  }),
];

const LIBRARY = new Map(MATERIAL_LIBRARY.map((m) => [m.id, m]));

/** A starter-library material by id, if there is one. */
export const libraryMaterial = (id: string): MaterialEntity | undefined => LIBRARY.get(id);

/** The library material with this id; unknown ids (from a newer file, say) fall back to generic. */
export function wallMaterial(id: string): MaterialEntity {
  return LIBRARY.get(id) ?? LIBRARY.get(GENERIC_MATERIAL_ID)!;
}

export const isMaterial = (e: { kind: string } | undefined): e is MaterialEntity => e?.kind === "Material";

/** Looks a material up by id: the document's, else the library's, else generic. */
export type MaterialLookup = (id: string) => MaterialEntity;

/** A lookup that tries the document first (`own`), then the library. */
export const materialLookup =
  (own: (id: string) => MaterialEntity | undefined): MaterialLookup =>
  (id) =>
    own(id) ?? wallMaterial(id);

/** The categories in the order the picker lists them, with their headings. */
export const MATERIAL_CATEGORIES: readonly { id: MaterialCategory; name: string }[] = [
  { id: "paint", name: "Paint" },
  { id: "plaster", name: "Plaster and render" },
  { id: "tile", name: "Tile" },
  { id: "wood", name: "Wood" },
  { id: "stone", name: "Stone" },
  { id: "masonry", name: "Brick and block" },
  { id: "concrete", name: "Concrete" },
  { id: "metal", name: "Metal" },
  { id: "fabric", name: "Fabric and leather" },
  { id: "roofing", name: "Roofing" },
  { id: "core", name: "Inside walls" },
];

/** Patterns, with names for the material editor. */
export const MATERIAL_PATTERNS: readonly { id: MaterialPattern; name: string }[] = [
  { id: "plain", name: "Plain" },
  { id: "tiles", name: "Tiles" },
  { id: "brick", name: "Brick bond" },
  { id: "planks", name: "Boards" },
  { id: "stone", name: "Coursed stone" },
  { id: "roofTiles", name: "Roof tiles" },
  { id: "seams", name: "Standing seam" },
];

/** Darker colour for where a wall layer is cut: its top, which reads like a section seen from above. */
export function cutColor(color: string): string {
  return shade(color, 0.76);
}

/** A hex colour with each channel multiplied by `k` (clamped), e.g. for darker or lighter tones. */
export function shade(color: string, k: number): string {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1] ?? "808080";
  const channel = (i: number) =>
    Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}

/** Why a material's fields are out of range, or null if they're fine. */
export function invalidMaterial(
  m: Pick<MaterialEntity, "name" | "roughness" | "metalness" | "patternSize" | "jointWidth" | "variation">,
): string | null {
  if (!m.name.trim()) return "A material needs a name.";
  if (!(m.roughness >= 0 && m.roughness <= 1)) return "Roughness runs from 0 to 1.";
  if (!(m.metalness >= 0 && m.metalness <= 1)) return "Metalness runs from 0 to 1.";
  if (!(m.variation >= 0 && m.variation <= 1)) return "Variation runs from 0 to 1.";
  if (!m.patternSize.every((s) => s >= MIN_PATTERN_SIZE && s <= MAX_PATTERN_SIZE))
    return `Pattern units must be ${MIN_PATTERN_SIZE} mm to ${MAX_PATTERN_SIZE / 1000} m.`;
  if (!(m.jointWidth >= 0 && m.jointWidth < Math.min(...m.patternSize)))
    return "Joints must be narrower than a unit.";
  return null;
}

export const MIN_PATTERN_SIZE = 5;
export const MAX_PATTERN_SIZE = 10_000;

// ── Finishes ────────────────────────────────────────────────────

/**
 * A surface that can take a finish: a wall face, a room's floor, ceiling or walls, a roof, a stair, or a
 * piece of furniture's main material or trim.
 */
export type FinishSlot =
  WallSide | "floor" | "ceiling" | "walls" | "covering" | "treads" | "main" | "trim" | ModelSlot;

/** One surface of one entity. */
export interface FinishTarget {
  readonly id: string;
  readonly slot: FinishSlot;
}

type Finished = WallEntity | RoomEntity | RoofEntity | StairEntity | FurnitureEntity;

/** What unset slots show (wall faces and room walls show the wall's own face instead). */
export const FINISH_DEFAULTS = {
  floor: "wood-oak",
  ceiling: "paint-white",
  covering: "roof-clay",
  treads: "wood-oak",
} as const satisfies Partial<Record<FinishSlot, string>>;

/** The slots an entity has, in the order the inspector lists them. */
export function finishSlots(entity: { kind: string }): FinishSlot[] {
  switch (entity.kind) {
    case "Wall":
      return ["left", "right"];
    case "Room":
      return ["floor", "walls", "ceiling"];
    case "Roof":
      return ["covering"];
    case "Stair":
      return ["treads"];
    case "Furniture":
      return itemSlots(furnitureItem((entity as FurnitureEntity).item));
    default:
      return [];
  }
}

export const isFinished = (e: { kind: string } | undefined): e is Finished =>
  e !== undefined && finishSlots(e).length > 0;

/** The material set on a slot, if any. */
export function finishOf(entity: Finished, slot: FinishSlot): string | undefined {
  return (entity.finishes as Partial<Record<FinishSlot, string>> | undefined)?.[slot];
}

/** An entity's finishes with one slot set, or cleared with `null`; undefined if the slot isn't its. */
export function withFinish(
  entity: Finished,
  slot: FinishSlot,
  materialId: string | null,
): Partial<Record<FinishSlot, string>> | undefined {
  if (!finishSlots(entity).includes(slot)) return undefined;
  const next: Partial<Record<FinishSlot, string>> = { ...(entity.finishes ?? {}) };
  if (materialId === null) delete next[slot];
  else next[slot] = materialId;
  return next;
}

/**
 * The material a room, roof, stair or furniture slot shows: its own, else the default (a piece's item
 * says what its slots default to). Undefined for room walls left unset.
 */
export function shownFinish(
  entity: RoomEntity | RoofEntity | StairEntity | FurnitureEntity,
  slot: FinishSlot,
): string | undefined {
  const own = finishOf(entity, slot);
  if (own) return own;
  if (entity.kind === "Furniture") {
    // An imported model's slots show its own material until one is set.
    return slotSpec(furnitureItem(entity.item), slot as FurnitureSlot)?.material ?? undefined;
  }
  return (FINISH_DEFAULTS as Partial<Record<FinishSlot, string>>)[slot];
}

/** The ids of the materials an entity's layers or finishes name. */
export function materialIdsIn(entity: HouseEntity): string[] {
  if (entity.kind === "WallType") return (entity as WallTypeEntity).layers.map((l) => l.material);
  if (!isFinished(entity)) return [];
  return Object.values(entity.finishes ?? {}).filter((id): id is string => typeof id === "string");
}

/**
 * Copies in the library materials that layers and finishes name but the document lacks, so a document
 * carries every material it uses (migration from v8, and repair on load). Unknown ids are left alone:
 * they show as generic, or as the slot's default.
 */
export function ensureMaterials(entities: readonly HouseEntity[]): HouseEntity[] {
  const own = new Set(entities.filter(isMaterial).map((m) => m.id));
  const added: MaterialEntity[] = [];
  for (const entity of entities) {
    for (const id of materialIdsIn(entity)) {
      if (own.has(id)) continue;
      const library = libraryMaterial(id);
      if (!library) continue;
      own.add(id);
      added.push(library);
    }
  }
  return added.length ? [...added, ...entities] : [...entities];
}

/** How much of a document a material is on: surfaces it finishes (set or by default) and walls built with it. */
export interface MaterialUsage {
  readonly surfaces: number;
  readonly walls: number;
}

/** Counts the surfaces showing a material (wall faces set to it, room, roof and stair slots, defaults included) and the walls whose type has a layer of it. */
export function materialUsage(entities: readonly HouseEntity[], id: string): MaterialUsage {
  const layered = new Set(
    entities
      .filter((e): e is WallTypeEntity => e.kind === "WallType")
      .filter((t) => t.layers.some((l) => l.material === id))
      .map((t) => t.id),
  );
  let surfaces = 0;
  let walls = 0;
  for (const e of entities) {
    if (e.kind === "Wall") {
      const wall = e as WallEntity;
      if (layered.has(wall.typeId)) walls++;
      for (const side of ["left", "right"] as const) if (wall.finishes?.[side] === id) surfaces++;
    } else if (e.kind === "Room" || e.kind === "Roof" || e.kind === "Stair" || e.kind === "Furniture") {
      const finished = e as RoomEntity | RoofEntity | StairEntity | FurnitureEntity;
      for (const slot of finishSlots(e)) if (shownFinish(finished, slot) === id) surfaces++;
    }
  }
  return { surfaces, walls };
}

// ── Wall faces split by room ────────────────────────────────────

/** A stretch of a wall face, along the wall's reference line from its start, mm, and the room it faces (null: outside). */
export interface FaceStretch {
  readonly from: number;
  readonly to: number;
  readonly room: string | null;
}

/** A wall face cut into parts that each show one material: `splits` are the cuts along the wall, mm. */
export interface FaceParts {
  readonly splits: readonly number[];
  /** One material id per part, in order along the wall: one more than `splits`. */
  readonly materials: readonly string[];
}

/**
 * The parts of a wall face and the material each shows. `stretches` are where rooms touch the face (any
 * order; where none touches, the face is outside), along a wall `length` long; `materialFor` gives the
 * material for a room (or null for outside). A stretch reaching the wall's end also takes the bit of face
 * past it (out to the corner of a join). Neighbouring parts with the same material merge, so a face in one
 * finish has no splits. Splits fall where one stretch meets the next, which is where another wall meets
 * this face.
 */
export function faceParts(
  stretches: readonly FaceStretch[],
  length: number,
  materialFor: (room: string | null) => string,
): FaceParts {
  const sorted = stretches.filter((s) => s.to > s.from + 1e-9).sort((a, b) => a.from - b.from);
  const pieces: { from: number; material: string }[] = [];
  let cursor = -Infinity;
  for (const s of sorted) {
    const from = s.from <= 1e-6 ? -Infinity : s.from;
    const to = s.to >= length - 1e-6 ? Infinity : s.to;
    let start = Math.max(from, cursor);
    if (to <= start) continue;
    if (start > cursor + 1e-6) pieces.push({ from: cursor, material: materialFor(null) });
    else start = cursor;
    pieces.push({ from: start, material: materialFor(s.room) });
    cursor = to;
  }
  if (cursor < Infinity) pieces.push({ from: cursor, material: materialFor(null) });
  const splits: number[] = [];
  const materials: string[] = [];
  for (const piece of pieces) {
    if (materials.at(-1) === piece.material) continue;
    if (materials.length) splits.push(piece.from);
    materials.push(piece.material);
  }
  return { splits, materials };
}
