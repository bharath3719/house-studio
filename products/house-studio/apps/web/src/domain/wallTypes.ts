import { formatLength, parseLength, type UnitSystem } from "../units";
import { wallMaterial, type MaterialLookup } from "./materials";
import type { HouseEntity, MaterialEntity, WallEntity, WallLayer, WallTypeEntity } from "./schema";

export type { LayerHatch } from "./schema";
export { wallMaterial } from "./materials";

/** Thinnest layer a type may have, mm. */
export const MIN_LAYER_THICKNESS = 1;

export const DEFAULT_WALL_TYPE_ID = "walltype-generic";

const libraryType = (
  id: string,
  name: string,
  layers: [material: string, thickness: number][],
): WallTypeEntity => ({
  id,
  kind: "WallType",
  name,
  layers: layers.map(([material, thickness]) => ({ material, thickness })),
});

/**
 * The built-in starter types, listed exterior first. A document gets its own copy of a type the
 * first time a wall uses it, so a saved house never changes when this list does.
 */
export const WALL_TYPE_LIBRARY: readonly WallTypeEntity[] = [
  libraryType(DEFAULT_WALL_TYPE_ID, "Generic wall", [["generic", 200]]),
  libraryType("walltype-brick-cavity", "Brick cavity wall", [
    ["brick", 100],
    ["air", 50],
    ["insulation", 50],
    ["block", 100],
    ["plaster", 15],
  ]),
  libraryType("walltype-block-rendered", "Rendered block wall", [
    ["render", 20],
    ["block", 200],
    ["plaster", 15],
  ]),
  libraryType("walltype-timber-frame", "Timber frame wall", [
    ["cladding", 20],
    ["air", 25],
    ["insulation", 140],
    ["plasterboard", 15],
  ]),
  libraryType("walltype-concrete", "Concrete wall", [["concrete", 200]]),
  libraryType("walltype-stud-partition", "Stud partition", [
    ["plasterboard", 12.5],
    ["timber", 75],
    ["plasterboard", 12.5],
  ]),
  libraryType("walltype-block-partition", "Block partition", [
    ["plaster", 15],
    ["block", 100],
    ["plaster", 15],
  ]),
];

const LIBRARY = new Map(WALL_TYPE_LIBRARY.map((t) => [t.id, t]));

/** A starter-library type by id, if there is one. */
export const libraryWallType = (id: string): WallTypeEntity | undefined => LIBRARY.get(id);

export const isWallType = (e: { kind: string } | undefined): e is WallTypeEntity => e?.kind === "WallType";

/** Total thickness of a type's layers, mm. */
export const wallTypeThickness = (type: Pick<WallTypeEntity, "layers">): number =>
  type.layers.reduce((sum, layer) => sum + layer.thickness, 0);

/** Whether a wall's stored thickness matches its type's layers. */
export const matchesType = (
  wall: Pick<WallEntity, "thickness">,
  type: Pick<WallTypeEntity, "layers">,
): boolean => Math.abs(wall.thickness - wallTypeThickness(type)) < 1e-6;

/** Two layer lists with the same materials and thicknesses, in order. */
export const sameLayers = (a: readonly WallLayer[], b: readonly WallLayer[]): boolean =>
  a.length === b.length &&
  a.every(
    (layer, i) => layer.material === b[i]!.material && Math.abs(layer.thickness - b[i]!.thickness) < 1e-6,
  );

/** Why a list of layers can't make a wall, or null if it can. */
export function invalidLayers(layers: readonly WallLayer[], minTotal: number): string | null {
  if (!layers.length) return "A wall type needs at least one layer.";
  if (layers.some((l) => !(l.thickness >= MIN_LAYER_THICKNESS) || !Number.isFinite(l.thickness)))
    return `Layers must be at least ${MIN_LAYER_THICKNESS} mm thick.`;
  if (wallTypeThickness({ layers }) < minTotal) return `A wall must be at least ${minTotal} mm thick.`;
  return null;
}

/** One layer of a wall across its thickness, in the wall's frame (`v` grows towards its left face). */
export interface LayerBand {
  /** Index of the layer in its type, exterior first. */
  readonly index: number;
  readonly material: MaterialEntity;
  /** From the band's right edge to its left edge, mm, with `v0 < v1`. */
  readonly v0: number;
  readonly v1: number;
}

/**
 * Where each layer sits across a wall: from its right face (`v = -right`) to its left face
 * (`v = left`). The first (exterior) layer is on the right face unless the wall is flipped. If the
 * wall's thickness doesn't match its type (it always should), the layers are scaled to fit. Materials
 * come from `material` (the document's), else the library.
 */
export function layerBands(
  wall: Pick<WallEntity, "thickness" | "flipped">,
  offsets: { readonly left: number; readonly right: number },
  type: Pick<WallTypeEntity, "layers"> | undefined,
  material: MaterialLookup = wallMaterial,
): LayerBand[] {
  const layers = type?.layers.length ? type.layers : [{ material: "generic", thickness: wall.thickness }];
  const total = wallTypeThickness({ layers });
  const k = total > 0 ? (offsets.left + offsets.right) / total : 0;
  const ordered = layers.map((layer, index) => ({ layer, index }));
  if (wall.flipped) ordered.reverse();
  const bands: LayerBand[] = [];
  let v = 0 - offsets.right;
  ordered.forEach(({ layer, index }, i) => {
    const v1 = i === ordered.length - 1 ? offsets.left : v + layer.thickness * k;
    bands.push({ index, material: material(layer.material), v0: v, v1 });
    v = v1;
  });
  return bands;
}

/** The materials a wall's type puts on its right and left faces (its outer layers). */
export function faceMaterials(
  wall: Pick<WallEntity, "flipped">,
  type: Pick<WallTypeEntity, "layers"> | undefined,
  material: MaterialLookup = wallMaterial,
): { right: MaterialEntity; left: MaterialEntity } {
  const layers = type?.layers ?? [];
  const exterior = material(layers[0]?.material ?? "generic");
  const interior = material(layers.at(-1)?.material ?? "generic");
  return wall.flipped ? { right: interior, left: exterior } : { right: exterior, left: interior };
}

/** "Generic wall" from "Generic wall, 250 mm": the name without a thickness suffix added by a variant. */
export function baseTypeName(name: string, units: UnitSystem): string {
  const match = /^(.*), ([^,]+)$/.exec(name);
  return match && parseLength(match[2]!, units) !== null ? match[1]! : name;
}

/**
 * The type to use for walls of type `base` made `thickness` thick: `base` itself if it already is,
 * else a type among `types` with exactly the resized layers, else a new one. The thickest layer
 * (the first, on a tie) takes up the difference. Returns null if that layer would get too thin.
 */
export function variantFor(
  base: WallTypeEntity,
  thickness: number,
  types: readonly WallTypeEntity[],
  units: UnitSystem,
  newId: () => string,
): { type: WallTypeEntity; created: boolean } | null {
  const delta = thickness - wallTypeThickness(base);
  if (Math.abs(delta) < 1e-6) return { type: base, created: false };
  let thickest = 0;
  base.layers.forEach((layer, i) => {
    if (layer.thickness > base.layers[thickest]!.thickness) thickest = i;
  });
  const resized = base.layers[thickest]!.thickness + delta;
  if (resized < MIN_LAYER_THICKNESS) return null;
  const layers = base.layers.map((layer, i) => (i === thickest ? { ...layer, thickness: resized } : layer));
  const existing = types.find((t) => sameLayers(t.layers, layers));
  if (existing) return { type: existing, created: false };
  return {
    type: {
      id: newId(),
      kind: "WallType",
      name: `${baseTypeName(base.name, units)}, ${formatLength(thickness, units)}`,
      layers,
    },
    created: true,
  };
}

/** A single-layer generic type for walls `thickness` thick: the library's for 200 mm, else a named one. */
export function genericTypeFor(thickness: number, units: UnitSystem): WallTypeEntity {
  const generic = LIBRARY.get(DEFAULT_WALL_TYPE_ID)!;
  if (matchesType({ thickness }, generic)) return generic;
  const key = String(Math.round(thickness * 1000) / 1000).replace(".", "_");
  return {
    id: `${DEFAULT_WALL_TYPE_ID}-${key}`,
    kind: "WallType",
    name: `Generic wall, ${formatLength(thickness, units)}`,
    layers: [{ material: "generic", thickness }],
  };
}

/**
 * Makes every wall's type consistent, keeping each wall's shape: walls without a type (documents
 * from before types) or with one that's missing get a generic type of their thickness, library types
 * walls use are copied in, and a wall whose thickness doesn't match its type gets a variant that does.
 */
export function ensureWallTypes(entities: readonly HouseEntity[]): HouseEntity[] {
  const project = entities.find((e) => e.kind === "Project");
  const units: UnitSystem = project && "unitSystem" in project ? project.unitSystem : "metric";
  const types = new Map<string, WallTypeEntity>();
  for (const e of entities) if (isWallType(e)) types.set(e.id, e);
  const added: WallTypeEntity[] = [];
  const add = (type: WallTypeEntity) => {
    if (types.has(type.id)) return types.get(type.id)!;
    types.set(type.id, type);
    added.push(type);
    return type;
  };
  let serial = 0;
  const newId = () => {
    let id: string;
    do id = `walltype-variant-${++serial}`;
    while (types.has(id));
    return id;
  };
  const result = entities.map((e): HouseEntity => {
    if (e.kind !== "Wall") return e;
    const wall = e as Partial<WallEntity> & WallEntity;
    const flipped = wall.flipped === true;
    let type = wall.typeId ? (types.get(wall.typeId) ?? libraryWallType(wall.typeId)) : undefined;
    type = type ? add(type) : add(genericTypeFor(wall.thickness, units));
    if (!matchesType(wall, type)) {
      const variant = variantFor(type, wall.thickness, [...types.values()], units, newId);
      type = variant ? add(variant.type) : add(genericTypeFor(wall.thickness, units));
    }
    return wall.typeId === type.id && wall.flipped === flipped ? wall : { ...wall, typeId: type.id, flipped };
  });
  return added.length ? [...added, ...result] : result;
}
