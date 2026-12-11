import { describe, expect, it } from "vitest";
import {
  createFurniture,
  createLevel,
  createOpening,
  createProject,
  createRoof,
  createRoom,
  createWall,
  type HouseEntity,
} from "../domain/schema";
import { firstSteps } from "./firstSteps";

const done = (entities: readonly HouseEntity[], exported = false) =>
  firstSteps(entities, exported)
    .filter((s) => s.done)
    .map((s) => s.id);

describe("first steps", () => {
  const base = [createProject(), createLevel({ id: "level-ground" })];
  const wall = createWall({ start: [0, 0], end: [4000, 0] });

  it("lists six steps, none done in an empty project, each with a tool or the export", () => {
    const steps = firstSteps(base, false);
    expect(steps.map((s) => s.id)).toEqual(["walls", "room", "openings", "roof", "furniture", "export"]);
    expect(done(base)).toEqual([]);
    expect(steps.map((s) => s.tool)).toEqual(["wall", "wall", "door", "roof", "furniture", null]);
  });

  it("ticks each step from what the document has", () => {
    expect(done([...base, wall])).toEqual(["walls"]);
    const size = { width: 900, height: 2100, sill: 0 };
    const door = createOpening({ host: wall.id, typeId: "door-single", offset: 2000, ...size });
    const window = createOpening({
      host: wall.id,
      typeId: "window-casement",
      offset: 1000,
      ...size,
      sill: 900,
    });
    expect(done([...base, wall, door])).toEqual(["walls"]);
    // With the door in, the step's button goes on to windows.
    expect(firstSteps([...base, wall, door], false)[2]!.tool).toBe("window");
    expect(done([...base, wall, door, window])).toEqual(["walls", "openings"]);
    const all = [
      ...base,
      wall,
      door,
      window,
      createRoom({ level: "level-ground", point: [1000, 1000] }),
      createRoof({
        level: "level-ground",
        outline: [
          [0, 0],
          [4000, 0],
          [4000, 3000],
          [0, 3000],
        ],
        edges: ["slope", "slope", "slope", "slope"],
      }),
      createFurniture({ item: "sofa-3", position: [1000, 1000], size: [2100, 900, 850] }),
    ];
    expect(done(all)).toEqual(["walls", "room", "openings", "roof", "furniture"]);
    expect(done(all, true)).toHaveLength(6);
  });
});
