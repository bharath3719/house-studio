import { parseDocument } from "@keystone/doc-model";
import { describe, expect, it } from "vitest";
import { prepareDocument } from "./document";
import { MATERIAL_LIBRARY } from "./materials";
import {
  createProject,
  createWall,
  createWallType,
  HOUSE_SCHEMA,
  isWall,
  isWallType,
  type HouseEntity,
  type WallEntity,
} from "./schema";
import {
  baseTypeName,
  DEFAULT_WALL_TYPE_ID,
  ensureWallTypes,
  faceMaterials,
  invalidLayers,
  layerBands,
  libraryWallType,
  matchesType,
  variantFor,
  WALL_TYPE_LIBRARY,
  wallMaterial,
  wallTypeThickness,
} from "./wallTypes";

/** A wall as a version 5 document stored it: a thickness, no type. */
function v5Wall(id: string, thickness: number): Omit<WallEntity, "typeId" | "flipped"> {
  const { typeId: _, flipped: __, ...wall } = createWall({ id, start: [0, 0], end: [3000, 0], thickness });
  return wall;
}

let ids = 0;
const newId = () => `t${++ids}`;

describe("wall type library", () => {
  it("has unique ids, known materials and a 200 mm generic default", () => {
    expect(new Set(WALL_TYPE_LIBRARY.map((t) => t.id)).size).toBe(WALL_TYPE_LIBRARY.length);
    const materials = new Set(MATERIAL_LIBRARY.map((m) => m.id));
    for (const type of WALL_TYPE_LIBRARY) {
      expect(type.kind).toBe("WallType");
      expect(type.layers.length).toBeGreaterThan(0);
      for (const layer of type.layers) expect(materials.has(layer.material), layer.material).toBe(true);
      expect(invalidLayers(type.layers, 10)).toBeNull();
    }
    expect(wallTypeThickness(libraryWallType(DEFAULT_WALL_TYPE_ID)!)).toBe(200);
    expect(wallTypeThickness(libraryWallType("walltype-brick-cavity")!)).toBe(315);
    expect(wallMaterial("unknown").id).toBe("generic");
  });

  it("rejects layer lists that can't make a wall", () => {
    expect(invalidLayers([], 10)).toMatch(/at least one layer/);
    expect(invalidLayers([{ material: "brick", thickness: 0 }], 10)).toMatch(/at least 1 mm/);
    expect(invalidLayers([{ material: "brick", thickness: 5 }], 10)).toMatch(/at least 10 mm thick/);
  });
});

describe("layer bands", () => {
  const cavity = libraryWallType("walltype-brick-cavity")!;

  it("runs from the right face to the left, exterior first unless flipped", () => {
    const bands = layerBands({ thickness: 315, flipped: false }, { left: 157.5, right: 157.5 }, cavity);
    expect(bands.map((b) => b.material.id)).toEqual(["brick", "air", "insulation", "block", "plaster"]);
    expect(bands.map((b) => [b.v0, b.v1])).toEqual([
      [-157.5, -57.5],
      [-57.5, -7.5],
      [-7.5, 42.5],
      [42.5, 142.5],
      [142.5, 157.5],
    ]);
    const flipped = layerBands({ thickness: 315, flipped: true }, { left: 315, right: 0 }, cavity);
    expect(flipped.map((b) => b.material.id)).toEqual(["plaster", "block", "insulation", "air", "brick"]);
    expect(flipped.map((b) => b.index)).toEqual([4, 3, 2, 1, 0]);
    expect(flipped[0]!.v0).toBe(0);
    expect(flipped.at(-1)!.v1).toBe(315);
  });

  it("scales layers to the wall if it doesn't match its type, and draws a missing type as generic", () => {
    const bands = layerBands({ thickness: 630, flipped: false }, { left: 315, right: 315 }, cavity);
    expect(bands[0]).toMatchObject({ v0: -315, v1: -115 });
    expect(bands.at(-1)!.v1).toBe(315);
    const generic = layerBands({ thickness: 100, flipped: false }, { left: 50, right: 50 }, undefined);
    expect(generic).toEqual([{ index: 0, material: wallMaterial("generic"), v0: -50, v1: 50 }]);
  });

  it("shows the exterior material on the right face and the interior on the left", () => {
    expect(faceMaterials({ flipped: false }, cavity)).toEqual({
      right: wallMaterial("brick"),
      left: wallMaterial("plaster"),
    });
    expect(faceMaterials({ flipped: true }, cavity).right.id).toBe("plaster");
  });
});

describe("variant types", () => {
  const cavity = libraryWallType("walltype-brick-cavity")!;

  it("grows or shrinks the thickest layer and names the variant after its base", () => {
    const thicker = variantFor(cavity, 365, [cavity], "metric", newId)!;
    expect(thicker.created).toBe(true);
    expect(thicker.type.name).toBe("Brick cavity wall, 365 mm");
    expect(thicker.type.layers.map((l) => l.thickness)).toEqual([150, 50, 50, 100, 15]);
    // A variant of a variant is named after the original, not "…, 365 mm, 300 mm".
    const thinner = variantFor(thicker.type, 300, [cavity, thicker.type], "metric", newId)!;
    expect(thinner.type.name).toBe("Brick cavity wall, 300 mm");
    expect(baseTypeName("Brick cavity wall, 12' 6\"", "imperial")).toBe("Brick cavity wall");
    expect(baseTypeName("Wall, inside", "metric")).toBe("Wall, inside");
  });

  it("reuses a type with the same layers, keeps the base at its own thickness, and refuses too thin", () => {
    const thicker = variantFor(cavity, 365, [cavity], "metric", newId)!.type;
    expect(variantFor(cavity, 365, [cavity, thicker], "metric", newId)).toEqual({
      type: thicker,
      created: false,
    });
    expect(variantFor(thicker, 315, [cavity, thicker], "metric", newId)).toEqual({
      type: cavity,
      created: false,
    });
    expect(variantFor(cavity, 315, [cavity], "metric", newId)).toEqual({ type: cavity, created: false });
    expect(variantFor(cavity, 200, [cavity], "metric", newId)).toBeNull();
  });
});

describe("wall types in documents", () => {
  it("upgrades version 5 documents: each thickness becomes a generic type and walls keep their shape", () => {
    const project = createProject({ unitSystem: "metric" });
    const walls = [v5Wall("a", 200), v5Wall("b", 150), v5Wall("c", 150), v5Wall("d", 315)];
    const doc = parseDocument<HouseEntity>(
      { format: HOUSE_SCHEMA.format, schemaVersion: 5, entities: [project, ...walls] },
      HOUSE_SCHEMA,
    );
    expect(doc.schemaVersion).toBe(HOUSE_SCHEMA.version);
    const types = doc.entities.filter(isWallType);
    expect(types.map((t) => [t.id, t.name, wallTypeThickness(t)])).toEqual([
      [DEFAULT_WALL_TYPE_ID, "Generic wall", 200],
      ["walltype-generic-150", "Generic wall, 150 mm", 150],
      ["walltype-generic-315", "Generic wall, 315 mm", 315],
    ]);
    const loaded = doc.entities.filter(isWall);
    expect(loaded.map((w) => [w.id, w.typeId, w.thickness, w.flipped])).toEqual([
      ["a", DEFAULT_WALL_TYPE_ID, 200, false],
      ["b", "walltype-generic-150", 150, false],
      ["c", "walltype-generic-150", 150, false],
      ["d", "walltype-generic-315", 315, false],
    ]);
    // Imperial projects name their types in inches.
    const imperial = ensureWallTypes([
      createProject({ unitSystem: "imperial" }),
      v5Wall("e", 152.4) as WallEntity,
    ]);
    expect(imperial.find(isWallType)!.name).toBe('Generic wall, 6"');
  });

  it("repairs walls on load: library types are copied in, missing types and mismatched thicknesses are fixed", () => {
    const own = createWallType({ id: "mine", name: "Mine", layers: [{ material: "brick", thickness: 250 }] });
    const walls = [
      createWall({ id: "lib", start: [0, 0], end: [3000, 0], typeId: "walltype-stud-partition" }),
      createWall({ id: "gone", start: [0, 1000], end: [3000, 1000], typeId: "deleted", thickness: 120 }),
      createWall({ id: "off", start: [0, 2000], end: [3000, 2000], typeId: "mine", thickness: 300 }),
      createWall({ id: "ok", start: [0, 3000], end: [3000, 3000], typeId: "mine", thickness: 250 }),
    ];
    const loaded = prepareDocument([createProject({ unitSystem: "metric" }), own, ...walls]);
    const types = new Map(loaded.filter(isWallType).map((t) => [t.id, t]));
    const byId = new Map(loaded.filter(isWall).map((w) => [w.id, w]));
    expect(types.get("walltype-stud-partition")).toEqual(libraryWallType("walltype-stud-partition"));
    expect(byId.get("lib")!.thickness).toBe(100);
    expect(types.get(byId.get("gone")!.typeId)!.name).toBe("Generic wall, 120 mm");
    // The wall keeps its 300 mm; its type becomes a variant of "Mine".
    const off = byId.get("off")!;
    expect(off.thickness).toBe(300);
    expect(types.get(off.typeId)).toMatchObject({
      name: "Mine, 300 mm",
      layers: [{ material: "brick", thickness: 300 }],
    });
    expect(byId.get("ok")!.typeId).toBe("mine");
    for (const wall of byId.values()) expect(matchesType(wall, types.get(wall.typeId)!)).toBe(true);
    // Loading again changes nothing.
    expect(prepareDocument(loaded)).toEqual(loaded);
  });
});
