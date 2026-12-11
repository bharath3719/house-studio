import { parseDocument } from "@keystone/doc-model";
import { describe, expect, it } from "vitest";
import { OPENING_TYPES, openingType } from "./openingTypes";
import { prepareDocument } from "./document";
import { libraryMaterial } from "./materials";
import { DEFAULT_WALL_TYPE_ID, libraryWallType } from "./wallTypes";
import {
  createBlock,
  createLevel,
  createOpening,
  createProject,
  createRoof,
  createRoom,
  createStair,
  createWall,
  ensureProject,
  GROUND_LEVEL_ID,
  HOUSE_SCHEMA,
  isElement,
  isLevel,
  isRoof,
  isRoom,
  isStair,
  isWall,
  nextName,
  ROOF_DEFAULTS,
  STAIR_DEFAULTS,
  type HouseEntity,
} from "./schema";

describe("house schema", () => {
  it("upgrades older documents: everything goes on a new ground level", () => {
    const project = createProject({ unitSystem: "metric" });
    const { level: _, ...block } = createBlock({ id: "b1" });
    const {
      level: __,
      typeId: ___,
      flipped: ____,
      ...wall
    } = createWall({ id: "w1", start: [0, 0], end: [3000, 0] });
    for (const [schemaVersion, entities] of [
      [1, [project, block]],
      [2, [project, block, wall]],
      [3, [project, block, wall]],
    ] as const) {
      const doc = parseDocument<HouseEntity>(
        { format: HOUSE_SCHEMA.format, schemaVersion, entities },
        HOUSE_SCHEMA,
      );
      expect(doc.schemaVersion).toBe(HOUSE_SCHEMA.version);
      expect(doc.entities.find(isLevel)).toMatchObject({
        id: GROUND_LEVEL_ID,
        name: "Ground floor",
        elevation: 0,
      });
      for (const e of doc.entities) {
        if (e.kind === "Wall" || e.kind === "Block") expect(e.level).toBe(GROUND_LEVEL_ID);
      }
    }
  });

  it("loads version 4 documents with only a wall type added: dimensions are new in version 5", () => {
    const project = createProject({ unitSystem: "metric" });
    const level = createLevel({ id: GROUND_LEVEL_ID, name: "Ground floor" });
    const wall = createWall({ id: "w1", start: [0, 0], end: [3000, 0] });
    const { typeId: _, flipped: __, ...v4Wall } = wall;
    const doc = parseDocument<HouseEntity>(
      { format: HOUSE_SCHEMA.format, schemaVersion: 4, entities: [project, level, v4Wall] },
      HOUSE_SCHEMA,
    );
    expect(doc.schemaVersion).toBe(HOUSE_SCHEMA.version);
    expect(doc.entities).toEqual([
      libraryMaterial("generic"),
      libraryWallType(DEFAULT_WALL_TYPE_ID),
      project,
      level,
      wall,
    ]);
  });

  it("gives a loaded document a level and rooms for the areas its walls enclose", () => {
    const corners = [
      [0, 0],
      [5000, 0],
      [5000, 4000],
      [0, 4000],
    ] as const;
    const walls = corners.map((start, i) => createWall({ start, end: corners[(i + 1) % 4]!, level: "gone" }));
    const loaded = prepareDocument(walls);
    const level = loaded.find(isLevel)!;
    expect(loaded.filter(isWall).every((w) => w.level === level.id)).toBe(true);
    const rooms = loaded.filter(isRoom);
    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({
      name: "Room 1",
      level: level.id,
      point: [2500, 2000],
      ceilingHeight: 2700,
    });
    // Loading again changes nothing.
    expect(prepareDocument(loaded)).toEqual(loaded);
    // A stray room with no walls around it goes.
    const stray = createRoom({ id: "stray", level: level.id, point: [9000, 9000] });
    expect(prepareDocument([...loaded, stray]).some((e) => e.id === "stray")).toBe(false);
  });

  it("creates walls with defaults and counts them as elements", () => {
    const wall = createWall({ start: [0, 0], end: [3000, 0] });
    expect(wall).toMatchObject({
      kind: "Wall",
      typeId: DEFAULT_WALL_TYPE_ID,
      thickness: 200,
      height: 2700,
      justify: "center",
      flipped: false,
    });
    // A library type sets the thickness.
    expect(createWall({ start: [0, 0], end: [1, 0], typeId: "walltype-brick-cavity" }).thickness).toBe(315);
    expect(wall.id).toMatch(/^wall/);
    expect(isElement(wall)).toBe(true);
    expect(isElement(createProject())).toBe(false);
  });

  it("creates openings hosted by a wall and counts them as elements", () => {
    const o = createOpening({
      host: "w1",
      typeId: "door-single",
      offset: 1000,
      width: 900,
      height: 2100,
      sill: 0,
    });
    expect(o).toMatchObject({ kind: "Opening", host: "w1", hinge: "start", side: "right" });
    expect(o.id).toMatch(/^opening/);
    expect(isElement(o)).toBe(true);
  });

  it("drops openings whose wall is missing when a document loads", () => {
    const wall = createWall({ id: "w1", start: [0, 0], end: [3000, 0] });
    const hosted = createOpening({
      host: "w1",
      typeId: "door-single",
      offset: 1000,
      width: 900,
      height: 2100,
      sill: 0,
    });
    const orphan = { ...hosted, id: "orphan", host: "gone" };
    const loaded = ensureProject([wall, hosted, orphan]);
    expect(loaded.map((e) => e.kind)).toEqual([
      "Material",
      "WallType",
      "Project",
      "Level",
      "Wall",
      "Opening",
    ]);
    expect(loaded.some((e) => e.id === "orphan")).toBe(false);
  });

  it("creates roofs with defaults, counts them as elements, and drops ones that don't add up", () => {
    const outline: [number, number][] = [
      [0, 0],
      [6000, 0],
      [6000, 4000],
      [0, 4000],
    ];
    const roof = createRoof({
      id: "r1",
      outline,
      edges: ["slope", "gable", "slope", "gable"],
      level: "nowhere",
    });
    expect(roof).toMatchObject({ kind: "Roof", ...ROOF_DEFAULTS, baseHeight: 2700 });
    expect(isElement(roof)).toBe(true);
    const broken = { ...roof, id: "r2", edges: ["slope"] as const };
    const loaded = ensureProject([roof, broken]);
    expect(loaded.filter(isRoof).map((r) => [r.id, r.level])).toEqual([["r1", GROUND_LEVEL_ID]]);
  });

  it("creates stairs with defaults, counts them as elements, and moves ones off a missing level", () => {
    const stair = createStair({ id: "s1", start: [1000, 500], level: "nowhere", risers: 17 });
    expect(stair).toMatchObject({
      kind: "Stair",
      ...STAIR_DEFAULTS,
      angle: Math.PI / 2,
      side: "left",
      split: 9,
    });
    expect(isElement(stair)).toBe(true);
    const loaded = ensureProject([stair]);
    expect(loaded.filter(isStair).map((s) => [s.id, s.level])).toEqual([["s1", GROUND_LEVEL_ID]]);
  });
});

describe("opening types", () => {
  it("has a door and window library with sensible sizes and unique ids", () => {
    expect(new Set(OPENING_TYPES.map((t) => t.id)).size).toBe(OPENING_TYPES.length);
    for (const t of OPENING_TYPES) {
      expect(t.width).toBeGreaterThanOrEqual(600);
      expect(t.sill + t.height).toBeLessThanOrEqual(2400);
      expect(t.category === "door" ? t.sill : t.sill > 0).toBe(t.category === "door" ? 0 : true);
    }
  });

  it("falls back to a single door for unknown types", () => {
    expect(openingType("from-the-future").id).toBe("door-single");
  });
});

describe("names", () => {
  it("numbers names after the highest so far, even for names with brackets and dots from files", () => {
    expect(nextName("Wall", ["Wall 1", "Wall 3", "Window 7"])).toBe("Wall 4");
    expect(nextName("chair (v2).final", ["chair (v2).final 2", "chairXv2Yfinal 9"])).toBe(
      "chair (v2).final 3",
    );
    expect(nextName("[odd", [])).toBe("[odd 1");
  });
});
