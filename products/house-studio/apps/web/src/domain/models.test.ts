import { afterEach, describe, expect, it } from "vitest";
import { furnitureItem, itemSlots, searchCatalog, setImportedModels, slotSpec } from "./furnitureCatalog";
import { finishSlots, shownFinish, withFinish } from "./materials";
import {
  documentAssets,
  guessModelUnit,
  measureModel,
  modelFitMatrix,
  modelItem,
  modelItemId,
  modelMaterialLabel,
  modelOrigin,
  modelPlacement,
  modelSize,
  MODEL_UPS,
  placeAtOrigin,
  rescaledMeasure,
  upMatrix,
} from "./models";
import {
  createFurniture,
  createModel,
  createProject,
  createUnderlay,
  type ModelEntity,
  type Vec3,
} from "./schema";

/** The triangles of a box from `min` to `max`, as glTF-style corner positions (x, y, z each). */
function box(min: Vec3, max: Vec3): Float32Array {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const c = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const quads = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [1, 2, 6, 5],
    [0, 4, 7, 3],
  ];
  return new Float32Array(quads.flatMap(([a, b, d, e]) => [a, b, d, a, d, e].flatMap((i) => c[i!]!)));
}

/** Applies a row-major 3×3 matrix. */
const apply = (m: readonly number[], [x, y, z]: readonly number[]) => [
  m[0]! * x! + m[1]! * y! + m[2]! * z!,
  m[3]! * x! + m[4]! * y! + m[5]! * z!,
  m[6]! * x! + m[7]! * y! + m[8]! * z!,
];

/** Applies a column-major 4×4 matrix to a point. */
const transform = (m: readonly number[], [x, y, z]: readonly number[]) =>
  [0, 1, 2].map((i) => m[i]! * x! + m[4 + i]! * y! + m[8 + i]! * z! + m[12 + i]!);

function chair(init: Partial<ModelEntity> = {}): ModelEntity {
  return createModel({
    name: "Chair",
    asset: "asset-chair",
    format: "glb",
    unit: 1000,
    up: "+y",
    bounds: { min: [-250, -300, 0], max: [250, 300, 900] },
    outline: [
      [
        [-250, -300],
        [250, -300],
        [250, 300],
        [-250, 300],
      ],
    ],
    materials: ["Oak", "Linen"],
    triangles: 1200,
    ...init,
  });
}

afterEach(() => setImportedModels([]));

describe("model axes and units", () => {
  it("turns each up axis to the plan's z without mirroring", () => {
    const ups: Record<string, number[]> = {
      "+y": [0, 1, 0],
      "-y": [0, -1, 0],
      "+z": [0, 0, 1],
      "-z": [0, 0, -1],
      "+x": [1, 0, 0],
      "-x": [-1, 0, 0],
    };
    for (const { id } of MODEL_UPS) {
      const m = upMatrix(id);
      expect(apply(m, ups[id]!).map((v) => v + 0)).toEqual([0, 0, 1]);
      const det =
        m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) -
        m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) +
        m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!);
      expect(det).toBe(1);
    }
    // A glTF model faces +z; in the plan a piece's front faces −y.
    expect(apply(upMatrix("+y"), [0, 0, 1]).map((v) => v + 0)).toEqual([0, -1, 0]);
  });

  it("reads glTF in metres and FBX in its own unit, and guesses the rest from the size", () => {
    expect(guessModelUnit("glb", 2, undefined)).toEqual({ unit: 1000, guessed: false });
    expect(guessModelUnit("fbx", 200, 1)).toEqual({ unit: 10, guessed: false });
    expect(guessModelUnit("fbx", 200, undefined)).toEqual({ unit: 10, guessed: true });
    // OBJ is tried in metres, then centimetres, then millimetres: two units across is a metre-scale piece,
    // 150 a piece in centimetres, and 50 000 is nothing in any of them, so it's taken nearest to 2 m.
    expect(guessModelUnit("obj", 2, undefined)).toEqual({ unit: 1000, guessed: true });
    expect(guessModelUnit("obj", 150, undefined)).toEqual({ unit: 10, guessed: true });
    expect(guessModelUnit("obj", 50_000, undefined)).toEqual({ unit: 1, guessed: true });
    // STL is usually millimetres; a 50-unit part is more likely in centimetres for a house.
    expect(guessModelUnit("stl", 900, undefined)).toEqual({ unit: 1, guessed: true });
    expect(guessModelUnit("stl", 50, undefined)).toEqual({ unit: 10, guessed: true });
  });
});

describe("measuring a model", () => {
  it("measures a y-up box in metres in the plan's frame, with its outline from above", () => {
    const m = measureModel([box([0, 0, 0], [1, 2, 0.5])], "+y", 1000)!;
    expect(m.bounds).toEqual({ min: [0, -500, 0], max: [1000, 0, 2000] });
    expect(m.outline).toHaveLength(1);
    const xs = m.outline[0]!.map(([x]) => x);
    const ys = m.outline[0]!.map(([, y]) => y);
    // Centred on the footprint, within two grid cells (160 across the longer side) of the box's edges.
    const near = (v: number, to: number) => expect(Math.abs(v - to)).toBeLessThan((2 * 1000) / 160);
    near(Math.min(...xs), -500);
    near(Math.max(...xs), 500);
    near(Math.min(...ys), -250);
    near(Math.max(...ys), 250);
  });

  it("gives nothing for a model with no triangles, and scales with a new unit", () => {
    expect(measureModel([new Float32Array(0)], "+y", 1)).toBeNull();
    const model = chair();
    const centimetres = rescaledMeasure(model, 10);
    expect(centimetres.bounds.max).toEqual([2.5, 3, 9]);
    expect(centimetres.outline[0]![0]).toEqual([-2.5, -3]);
  });

  it("fits a model's box to a piece's size, footprint centred on the origin and underside on the floor", () => {
    const model = chair({ bounds: { min: [100, 200, 50], max: [600, 800, 950] } });
    // Bounds are already in the plan's frame and mm, so a z-up file in mm shows them as they are.
    const fit = modelFitMatrix({ ...model, unit: 1, up: "+z" }, [1000, 600, 450]);
    expect(transform(fit, [100, 200, 50])).toEqual([-500, -300, 0]);
    expect(transform(fit, [600, 800, 950])).toEqual([500, 300, 450]);
    expect(modelSize(model)).toEqual([500, 600, 900]);
  });

  it("places furniture where it's dropped and reference geometry where its file puts it", () => {
    const model = chair({ bounds: { min: [1000, 2000, -300], max: [9000, 8000, 6000] } });
    expect(modelPlacement(model, [5, 6])).toEqual({ position: [5, 6], elevation: 0 });
    expect(modelPlacement({ ...model, use: "reference" }, [5, 6])).toEqual({
      position: [5000, 5000],
      elevation: -300,
    });
  });

  it("keeps the file's origin in place when a turned piece is measured again", () => {
    const was = chair({ bounds: { min: [1000, 2000, -300], max: [3000, 4000, 700] } });
    const piece = {
      position: [400, 900] as const,
      elevation: 50,
      rotation: Math.PI / 3,
      size: [4000, 2000, 1000],
    };
    const origin = modelOrigin(was, piece as never);
    const back = placeAtOrigin(was, origin, piece.size as never, piece.rotation);
    expect(back.position[0]).toBeCloseTo(400);
    expect(back.position[1]).toBeCloseTo(900);
    expect(back.elevation).toBeCloseTo(50);
    // Twice the unit: the box doubles about the origin, so the piece's middle moves away from it.
    const now = rescaledMeasure(was, was.unit * 2);
    const moved = placeAtOrigin(now, origin, [8000, 4000, 2000], piece.rotation);
    expect(Math.hypot(moved.position[0] - origin[0], moved.position[1] - origin[1])).toBeCloseTo(
      2 * Math.hypot(400 - origin[0], 900 - origin[1]),
    );
  });
});

describe("models as furniture items", () => {
  it("makes an item from a model: its size, its outline as the plan symbol, its materials as slots", () => {
    const model = chair();
    const item = modelItem(model);
    expect(item.id).toBe(modelItemId(model.id));
    expect(item.category).toBe("imported");
    expect(item.size).toEqual([500, 600, 900]);
    expect(item.flat).toBeUndefined();
    expect(modelItem({ ...model, use: "reference" }).flat).toBe(true);
    const parts = item.parts([1000, 600, 900]);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ shape: "line", closed: true });
    // Twice as wide: the outline stretches with it.
    expect((parts[0] as { points: readonly (readonly number[])[] }).points[1]).toEqual([500, -300]);
  });

  it("finds imported items once the document's models are registered", () => {
    const model = chair();
    expect(furnitureItem(modelItemId(model.id)).name).toBe("Missing model");
    setImportedModels([model]);
    const item = furnitureItem(modelItemId(model.id));
    expect(item.model).toBe(model);
    expect(searchCatalog("chair", "imported").map((i) => i.id)).toEqual([item.id]);
    expect(itemSlots(item)).toEqual(["m0", "m1"]);
    expect(slotSpec(item, "m1")).toEqual({ label: "Linen", material: null });
    expect(slotSpec(item, "m2")).toBeNull();
    expect(slotSpec(item, "main")).toBeNull();
  });

  it("names unnamed materials by number, or Body when there's only one", () => {
    expect(modelMaterialLabel({ materials: ["", "Glass"] }, 0)).toBe("Material 1");
    expect(modelMaterialLabel({ materials: [] }, 0)).toBe("Body");
    expect(modelMaterialLabel({ materials: ["  "] }, 0)).toBe("Body");
  });

  it("shows a model's own materials until a slot is finished, and has no main or trim slots", () => {
    const model = chair();
    setImportedModels([model]);
    const piece = createFurniture({
      item: modelItemId(model.id),
      level: "level-ground",
      position: [0, 0],
      size: [500, 600, 900],
    });
    expect(finishSlots(piece)).toEqual(["m0", "m1"]);
    expect(shownFinish(piece, "m0")).toBeUndefined();
    expect(withFinish(piece, "main", "oak")).toBeUndefined();
    const finishes = withFinish(piece, "m1", "fabric-wool")!;
    expect(shownFinish({ ...piece, finishes }, "m1")).toBe("fabric-wool");
  });

  it("lists every asset a document needs: underlays, models and the sky picture", () => {
    const project = createProject({ lighting: { hdri: { asset: "sky", name: "Sky", turn: 0 } } });
    const underlay = createUnderlay({ name: "Plan", level: "l", asset: "plan", pixels: [10, 10], scale: 1 });
    expect(documentAssets([project, underlay, chair()])).toEqual(new Set(["sky", "plan", "asset-chair"]));
  });
});
