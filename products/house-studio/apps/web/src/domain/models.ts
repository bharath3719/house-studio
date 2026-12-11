import { rotate, silhouette, type Vec2 } from "@keystone/geometry";
import type { FurnitureItem } from "./furnitureCatalog";
import type { FurniturePart } from "./furnitureModel";
import {
  isModel,
  isProject,
  isUnderlay,
  MIN_FURNITURE_SIZE,
  type FurnitureEntity,
  type HouseEntity,
  type ModelEntity,
  type ModelFormat,
  type ModelSlot,
  type ModelUp,
  type ModelUse,
  type Vec3,
} from "./schema";

/**
 * Imported 3D models (ADR 0012): what a model's units and up axis mean, measuring it, and the furniture item
 * its pieces are. Pure; the GLB itself is read by the editor's model library.
 */

/** The item a piece of an imported model names. */
export const modelItemId = (modelId: string): string => `model:${modelId}`;
/** The model a piece's item names, or null for a catalog item. */
export const modelIdOf = (item: string): string | null => (item.startsWith("model:") ? item.slice(6) : null);

/** The slot for a model's material i. */
export const modelSlot = (index: number): ModelSlot => `m${index}`;
/** The material index a model slot is for, or null if it isn't one. */
export function modelSlotIndex(slot: string): number | null {
  const m = /^m(\d+)$/.exec(slot);
  return m ? Number(m[1]) : null;
}
export const isModelSlot = (slot: string): slot is ModelSlot => modelSlotIndex(slot) !== null;

/** Units a model's file can be in, mm each. */
export const MODEL_UNITS: readonly { readonly id: string; readonly name: string; readonly mm: number }[] = [
  { id: "mm", name: "Millimetres", mm: 1 },
  { id: "cm", name: "Centimetres", mm: 10 },
  { id: "m", name: "Metres", mm: 1000 },
  { id: "in", name: "Inches", mm: 25.4 },
  { id: "ft", name: "Feet", mm: 304.8 },
];

/** The listed unit nearest a scale, for the panel's choice. */
export function modelUnitName(unit: number): string {
  const listed = MODEL_UNITS.find((u) => Math.abs(u.mm - unit) < 1e-9 * Math.max(1, unit));
  return listed?.name ?? `${+unit.toPrecision(4)} mm`;
}

export const MODEL_UPS: readonly { readonly id: ModelUp; readonly name: string }[] = [
  { id: "+y", name: "Y up (glTF, OBJ, FBX)" },
  { id: "+z", name: "Z up (CAD, STL)" },
  { id: "-y", name: "−Y up" },
  { id: "-z", name: "−Z up" },
  { id: "+x", name: "X up" },
  { id: "-x", name: "−X up" },
];

/**
 * The plan's frame from a file's frame for an up axis, as a row-major 3×3 matrix. The plan has z up and a
 * model's front facing −y; glTF's front faces +z with y up, which lands there, and Z-up CAD files are already
 * in the plan's frame.
 */
export function upMatrix(up: ModelUp): readonly number[] {
  switch (up) {
    case "+y":
      return [1, 0, 0, 0, 0, -1, 0, 1, 0];
    case "-y":
      return [1, 0, 0, 0, 0, 1, 0, -1, 0];
    case "+z":
      return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    case "-z":
      return [1, 0, 0, 0, -1, 0, 0, 0, -1];
    case "+x":
      return [0, 0, -1, 0, 1, 0, 1, 0, 0];
    case "-x":
      return [0, 0, 1, 0, 1, 0, -1, 0, 0];
  }
}

/** The up axis a format usually has: Z for STL (3D printing and CAD), Y for the rest. */
export const defaultUp = (format: ModelFormat): ModelUp => (format === "stl" ? "+z" : "+y");

/** Sizes an imported model is likely to be, mm: from a vase to a large house with its plot. */
const LIKELY = [100, 30_000] as const;

/**
 * Which unit a model's file is in (mm per unit): what the file says (glTF is metres; an FBX's unit scale is
 * in centimetres), else the first of the format's usual units that makes it a likely size (STL is mostly
 * millimetres, OBJ metres), else the one nearest 2 m. `extent` is its largest side in file units. `guessed`
 * says whether it was a guess worth checking.
 */
export function guessModelUnit(
  format: ModelFormat,
  extent: number,
  fbxCentimetres?: number,
): { unit: number; guessed: boolean } {
  if (format === "glb" || format === "gltf") return { unit: 1000, guessed: false };
  if (format === "fbx") return { unit: (fbxCentimetres ?? 1) * 10, guessed: fbxCentimetres === undefined };
  const order = format === "stl" ? [1, 10, 1000, 25.4] : [1000, 10, 1, 25.4];
  if (!(extent > 0)) return { unit: order[0]!, guessed: true };
  const likely = order.find((u) => extent * u >= LIKELY[0] && extent * u <= LIKELY[1]);
  if (likely !== undefined) return { unit: likely, guessed: true };
  const nearest = order.reduce((a, b) =>
    Math.abs(Math.log(extent * b) - Math.log(2000)) < Math.abs(Math.log(extent * a) - Math.log(2000)) ? b : a,
  );
  return { unit: nearest, guessed: true };
}

/** Over this on any side, mm, a new model is reference geometry (a building, a site) rather than furniture. */
export const REFERENCE_SIZE = 5000;

export const defaultUse = (bounds: ModelEntity["bounds"]): ModelUse =>
  [0, 1, 2].some((i) => bounds.max[i]! - bounds.min[i]! > REFERENCE_SIZE) ? "reference" : "furniture";

/** A model's size at its own scale: width, depth and height, mm (never under the smallest furniture size). */
export function modelSize(model: Pick<ModelEntity, "bounds">): Vec3 {
  const { min, max } = model.bounds;
  return [0, 1, 2].map((i) => Math.max(MIN_FURNITURE_SIZE, max[i]! - min[i]!)) as unknown as Vec3;
}

/** The middle of a model's footprint, and its underside, in its own frame: where a piece's position and floor are. */
export function modelBase(model: Pick<ModelEntity, "bounds">): Vec3 {
  const { min, max } = model.bounds;
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** What measuring a model's triangles gives: its box and its outline from above (see `ModelEntity`). */
export interface ModelMeasure {
  readonly bounds: ModelEntity["bounds"];
  readonly outline: Vec2[][];
}

/**
 * Measures a model from its triangle corners in the file's frame (x, y, z per corner, three corners a
 * triangle), with an up axis and unit: its box in the plan's frame (mm) and its outline seen from above,
 * traced from its triangles and centred on its footprint. Null if it has no triangles.
 */
export function measureModel(
  positions: readonly Float32Array[],
  up: ModelUp,
  unit: number,
): ModelMeasure | null {
  const m = upMatrix(up);
  let corners = 0;
  for (const p of positions) corners += Math.floor(p.length / 3);
  if (!corners) return null;
  const plan = new Float32Array(Math.floor(corners / 3) * 6);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let k = 0;
  let c = 0;
  for (const p of positions) {
    for (let i = 0; i + 2 < p.length; i += 3) {
      const x = p[i]!;
      const y = p[i + 1]!;
      const z = p[i + 2]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const px = (m[0]! * x + m[1]! * y + m[2]! * z) * unit;
      const py = (m[3]! * x + m[4]! * y + m[5]! * z) * unit;
      const pz = (m[6]! * x + m[7]! * y + m[8]! * z) * unit;
      if (px < min[0]!) min[0] = px;
      if (py < min[1]!) min[1] = py;
      if (pz < min[2]!) min[2] = pz;
      if (px > max[0]!) max[0] = px;
      if (py > max[1]!) max[1] = py;
      if (pz > max[2]!) max[2] = pz;
      if (k + 1 < plan.length) {
        plan[k++] = px;
        plan[k++] = py;
      }
      c++;
    }
  }
  if (!c || !Number.isFinite(min[0]!)) return null;
  const cx = (min[0]! + max[0]!) / 2;
  const cy = (min[1]! + max[1]!) / 2;
  const outline = silhouette(plan.subarray(0, k - (k % 6)), { cells: 160 }).map((ring) =>
    ring.map(([x, y]): Vec2 => [round1(x - cx), round1(y - cy)]),
  );
  return {
    bounds: {
      min: min.map(round1) as unknown as Vec3,
      max: max.map(round1) as unknown as Vec3,
    },
    outline,
  };
}

/** Keeps a scaled length to a ten-thousandth of a millimetre, so scaling down and back up loses nothing. */
const roundFine = (v: number) => Math.round(v * 1e4) / 1e4;

/** A model measured again with a new unit: everything scales by the ratio. */
export function rescaledMeasure(
  model: Pick<ModelEntity, "bounds" | "outline" | "unit">,
  unit: number,
): ModelMeasure {
  const k = unit / model.unit;
  const scale = (v: Vec3) => v.map((x) => roundFine(x * k)) as unknown as Vec3;
  return {
    bounds: { min: scale(model.bounds.min), max: scale(model.bounds.max) },
    outline: model.outline.map((ring) => ring.map(([x, y]): Vec2 => [roundFine(x * k), roundFine(y * k)])),
  };
}

/**
 * The column-major 4×4 matrix that shows a model's file at a piece's `size` in the piece's own frame: up
 * axis and unit into the plan's frame, then its footprint's middle and underside to the origin, then
 * stretched to the size.
 */
export function modelFitMatrix(model: Pick<ModelEntity, "bounds" | "unit" | "up">, size: Vec3): number[] {
  const m = upMatrix(model.up);
  const own = modelSize(model);
  const k = [0, 1, 2].map((i) => size[i]! / own[i]!);
  const base = modelBase(model);
  // Row-major 3×4 first: row i is k_i · unit · m_i, with translation −k_i · base_i.
  const out = new Array<number>(16).fill(0);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out[j * 4 + i] = k[i]! * model.unit * m[i * 3 + j]!;
    out[12 + i] = -k[i]! * base[i]!;
  }
  out[15] = 1;
  return out;
}

/** What to call a model's material i in the finishes: its own name, or a number if it has none. */
export function modelMaterialLabel(model: Pick<ModelEntity, "materials">, index: number): string {
  const name = model.materials[index]?.trim();
  if (name) return name;
  return model.materials.length > 1 ? `Material ${index + 1}` : "Body";
}

/** What to call a model from its file: the name without its extension. */
export const modelName = (fileName: string): string =>
  fileName.replace(/\.[a-z0-9]{1,5}$/i, "").trim() || "Model";

/** The furniture item a model's pieces are: its size, its outline as the plan symbol, its materials as slots. */
export function modelItem(model: ModelEntity): FurnitureItem {
  const size = modelSize(model);
  const reference = model.use === "reference";
  return {
    id: modelItemId(model.id),
    name: model.name,
    category: "imported",
    keywords: ["imported", "model", model.format, ...(reference ? ["reference"] : [])],
    size,
    min: [MIN_FURNITURE_SIZE, MIN_FURNITURE_SIZE, MIN_FURNITURE_SIZE],
    mount: "floor",
    elevation: 0,
    ...(reference ? { flat: true as const } : {}),
    slots: { main: { label: modelMaterialLabel(model, 0), material: "" } },
    model,
    parts: (s) => modelPlanParts(model, size, s),
  };
}

/** A model's outline as plan lines at a size; its footprint's rectangle if it has none. */
function modelPlanParts(model: ModelEntity, own: Vec3, size: Vec3): FurniturePart[] {
  const kx = size[0] / own[0];
  const ky = size[1] / own[1];
  if (!model.outline.length) {
    const w = size[0] / 2;
    const d = size[1] / 2;
    return [
      {
        shape: "line",
        closed: true,
        points: [
          [-w, -d],
          [w, -d],
          [w, d],
          [-w, d],
        ],
      },
    ];
  }
  return model.outline.map((ring) => ({
    shape: "line" as const,
    closed: true,
    points: ring.map(([x, y]): Vec2 => [x * kx, y * ky]),
  }));
}

/**
 * Where a new piece of a model goes: reference geometry where its file puts it (the file's origin on the
 * plan's origin, at the file's height), furniture with its footprint's middle at `at` on the floor.
 */
export function modelPlacement(
  model: Pick<ModelEntity, "bounds" | "use">,
  at: Vec2,
): { position: Vec2; elevation: number } {
  if (model.use !== "reference") return { position: at, elevation: 0 };
  const base = modelBase(model);
  return { position: [base[0], base[1]], elevation: base[2] };
}

/** A piece's stretch along each axis: its size over its model's own size. */
const stretch = (model: Pick<ModelEntity, "bounds">, size: Vec3): Vec3 => {
  const own = modelSize(model);
  return [size[0] / own[0], size[1] / own[1], size[2] / own[2]];
};

/** Where a piece puts its model file's origin, in the plan (x, y) and above the level's floor (z), mm. */
export function modelOrigin(
  model: Pick<ModelEntity, "bounds">,
  piece: Pick<FurnitureEntity, "position" | "elevation" | "rotation" | "size">,
): Vec3 {
  const k = stretch(model, piece.size);
  const base = modelBase(model);
  const [x, y] = rotate([-k[0] * base[0], -k[1] * base[1]], piece.rotation);
  return [piece.position[0] + x, piece.position[1] + y, piece.elevation - k[2] * base[2]];
}

/**
 * Where a piece of a model at `size` and `rotation` stands so that its file's origin is at `origin` (see
 * {@link modelOrigin}): used to keep reference geometry in place when its units or up axis change.
 */
export function placeAtOrigin(
  model: Pick<ModelEntity, "bounds">,
  origin: Vec3,
  size: Vec3,
  rotation: number,
): { position: Vec2; elevation: number } {
  const k = stretch(model, size);
  const base = modelBase(model);
  const [x, y] = rotate([k[0] * base[0], k[1] * base[1]], rotation);
  return { position: [origin[0] + x, origin[1] + y], elevation: origin[2] + k[2] * base[2] };
}

/** Every asset a document refers to: underlay pictures and drawings, models and the HDRI sky. */
export function documentAssets(entities: Iterable<HouseEntity>): Set<string> {
  const ids = new Set<string>();
  for (const e of entities) {
    if (isUnderlay(e) || isModel(e)) ids.add(e.asset);
    else if (isProject(e) && e.lighting?.hdri) ids.add(e.lighting.hdri.asset);
  }
  return ids;
}
