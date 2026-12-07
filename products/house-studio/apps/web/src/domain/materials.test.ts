import { describe, expect, it } from "vitest";
import {
  faceParts,
  FINISH_DEFAULTS,
  finishSlots,
  ensureMaterials,
  invalidMaterial,
  libraryMaterial,
  MATERIAL_CATEGORIES,
  MATERIAL_LIBRARY,
  MATERIAL_PATTERNS,
  materialUsage,
  shownFinish,
  wallMaterial,
  withFinish,
} from "./materials";
import {
  createLevel,
  createRoom,
  createWall,
  createWallType,
  type HouseEntity,
  type MaterialEntity,
} from "./schema";
import { libraryWallType } from "./wallTypes";

const room = (init: Parameters<typeof createRoom>[0]) => createRoom(init);

describe("material library", () => {
  it("has unique ids and valid, categorised materials", () => {
    expect(new Set(MATERIAL_LIBRARY.map((m) => m.id)).size).toBe(MATERIAL_LIBRARY.length);
    const categories = new Set(MATERIAL_CATEGORIES.map((c) => c.id));
    const patterns = new Set(MATERIAL_PATTERNS.map((p) => p.id));
    for (const m of MATERIAL_LIBRARY) {
      expect(m.kind).toBe("Material");
      expect(invalidMaterial(m), m.id).toBeNull();
      expect(categories.has(m.category), m.id).toBe(true);
      expect(patterns.has(m.pattern), m.id).toBe(true);
      expect(m.color).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("keeps the wall layer materials from before materials were entities, under the same ids", () => {
    for (const id of ["generic", "render", "plaster", "plasterboard", "brick", "block", "concrete"])
      expect(libraryMaterial(id), id).toBeDefined();
    for (const id of ["insulation", "timber", "cladding", "air"])
      expect(libraryMaterial(id), id).toBeDefined();
  });

  it("has every default finish, and falls back to generic for unknown ids", () => {
    for (const id of Object.values(FINISH_DEFAULTS)) expect(libraryMaterial(id), id).toBeDefined();
    expect(wallMaterial("nope").id).toBe("generic");
    expect(wallMaterial("tile-metro-white").name).toBe("White metro tile");
  });

  it("rejects looks that can't be drawn", () => {
    const paint = libraryMaterial("paint-white")!;
    expect(invalidMaterial({ ...paint, name: "  " })).toMatch(/name/i);
    expect(invalidMaterial({ ...paint, roughness: 1.5 })).not.toBeNull();
    expect(invalidMaterial({ ...paint, patternSize: [2, 600] })).not.toBeNull();
    expect(invalidMaterial({ ...paint, jointWidth: -1 })).not.toBeNull();
  });
});

describe("finish slots", () => {
  const wall = createWall({ id: "w", start: [0, 0], end: [3000, 0] });
  const kitchen = room({ id: "r", point: [0, 0], level: "l" });

  it("lists each kind's surfaces", () => {
    expect(finishSlots(wall)).toEqual(["left", "right"]);
    expect(finishSlots(kitchen)).toEqual(["floor", "walls", "ceiling"]);
    expect(finishSlots(createLevel({ id: "l" }))).toEqual([]);
  });

  it("sets and clears one slot, keeping the others", () => {
    const tiled = { ...kitchen, finishes: withFinish(kitchen, "floor", "tile-porcelain-grey") };
    expect(tiled.finishes).toEqual({ floor: "tile-porcelain-grey" });
    const painted = { ...tiled, finishes: withFinish(tiled, "walls", "paint-sage") };
    expect(painted.finishes).toEqual({ floor: "tile-porcelain-grey", walls: "paint-sage" });
    expect(withFinish(painted, "floor", null)).toEqual({ walls: "paint-sage" });
    expect(withFinish(kitchen, "covering", "roof-slate")).toBeUndefined();
  });

  it("shows a slot's default until it's set; room walls have none", () => {
    expect(shownFinish(kitchen, "floor")).toBe(FINISH_DEFAULTS.floor);
    expect(shownFinish(kitchen, "ceiling")).toBe(FINISH_DEFAULTS.ceiling);
    expect(shownFinish(kitchen, "walls")).toBeUndefined();
    expect(shownFinish({ ...kitchen, finishes: { floor: "stone-slate" } }, "floor")).toBe("stone-slate");
  });
});

describe("ensureMaterials", () => {
  it("copies in library materials that layers and finishes name, once each", () => {
    const type = libraryWallType("walltype-brick-cavity")!;
    const wall = createWall({
      id: "w",
      start: [0, 0],
      end: [3000, 0],
      typeId: type.id,
      finishes: { left: "brick" },
    });
    const kitchen = room({ id: "r", point: [0, 0], level: "l", finishes: { floor: "wood-walnut" } });
    const out = ensureMaterials([type, wall, kitchen]);
    const ids = out.filter((e): e is MaterialEntity => e.kind === "Material").map((m) => m.id);
    expect(ids.sort()).toEqual(["air", "block", "brick", "insulation", "plaster", "wood-walnut"]);
    expect(out.slice(-3)).toEqual([type, wall, kitchen]);
    expect(ensureMaterials(out)).toEqual(out);
  });

  it("keeps the document's own copy and leaves unknown ids alone", () => {
    const own: MaterialEntity = { ...libraryMaterial("paint-sage")!, color: "#00ff00" };
    const kitchen = room({
      id: "r",
      point: [0, 0],
      level: "l",
      finishes: { walls: "paint-sage", floor: "lost" },
    });
    expect(ensureMaterials([own, kitchen])).toEqual([own, kitchen]);
  });
});

describe("materialUsage", () => {
  it("counts surfaces set to a material or showing it by default, and walls built with it", () => {
    const type = createWallType({ id: "t", name: "Oak", layers: [{ material: "wood-oak", thickness: 100 }] });
    const entities: HouseEntity[] = [
      type,
      createWall({ id: "a", start: [0, 0], end: [3000, 0], typeId: "t", thickness: 100 }),
      createWall({
        id: "b",
        start: [0, 0],
        end: [0, 3000],
        finishes: { left: "wood-oak", right: "wood-oak" },
      }),
      room({ id: "r1", point: [0, 0], level: "l" }),
      room({ id: "r2", point: [0, 0], level: "l", finishes: { floor: "tile-terracotta" } }),
    ];
    // Wall b's two faces and room r1's default floor.
    expect(materialUsage(entities, "wood-oak")).toEqual({ surfaces: 3, walls: 1 });
    expect(materialUsage(entities, "tile-terracotta")).toEqual({ surfaces: 1, walls: 0 });
    expect(materialUsage(entities, "paint-white")).toEqual({ surfaces: 2, walls: 0 });
  });
});

describe("faceParts", () => {
  const finish = (room: string | null) => (room ? `m-${room}` : "outside");

  it("is one part when no room touches the face", () => {
    expect(faceParts([], 4000, finish)).toEqual({ splits: [], materials: ["outside"] });
  });

  it("runs a room's stretch at a wall end on past the end, round the corner", () => {
    const parts = faceParts(
      [
        { from: 0, to: 2000, room: "a" },
        { from: 2000, to: 6000, room: "b" },
      ],
      6000,
      finish,
    );
    expect(parts).toEqual({ splits: [2000], materials: ["m-a", "m-b"] });
  });

  it("finishes gaps between rooms like the outside, and merges equal neighbours", () => {
    const parts = faceParts(
      [
        { from: 1000, to: 2000, room: "a" },
        { from: 2000, to: 3000, room: "a2" },
        { from: 4000, to: 5000, room: "b" },
      ],
      6000,
      (room) => (room === "a2" ? "m-a" : finish(room)),
    );
    expect(parts).toEqual({
      splits: [1000, 3000, 4000, 5000],
      materials: ["outside", "m-a", "outside", "m-b", "outside"],
    });
  });

  it("ignores empty stretches and lets the first of two overlapping ones win", () => {
    const parts = faceParts(
      [
        { from: 500, to: 500, room: "x" },
        { from: 0, to: 3000, room: "a" },
        { from: 2500, to: 6000, room: "b" },
      ],
      6000,
      finish,
    );
    expect(parts).toEqual({ splits: [3000], materials: ["m-a", "m-b"] });
  });
});
