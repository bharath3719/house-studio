import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import {
  anchorContext,
  cornerAnchor,
  dimensionGeometry,
  faceAnchor,
  followDimensions,
  offsetThrough,
  resolveAnchor,
  resolveDimension,
} from "./dimensions";
import { createDimension, createOpening, createWall, type OpeningEntity, type WallEntity } from "./schema";
import { solveWalls } from "./walls";

function box(): WallEntity[] {
  const corners: Vec2[] = [
    [0, 0],
    [5000, 0],
    [5000, 4000],
    [0, 4000],
  ];
  return corners.map((start, i) =>
    createWall({ id: `w${i + 1}`, start, end: corners[(i + 1) % 4]!, thickness: 200, height: 2700 }),
  );
}

const ctxOf = (walls: WallEntity[], openings: OpeningEntity[] = []) =>
  anchorContext(walls, solveWalls(walls), openings);

const door = createOpening({
  id: "o1",
  host: "w1",
  typeId: "door-single",
  offset: 1500,
  width: 900,
  height: 2100,
  sill: 0,
});

describe("dimension anchors", () => {
  const ctx = ctxOf(box(), [door]);

  it("resolves outline corners, wall ends, faces and jambs", () => {
    // w1 runs along +x; its right face is outside (y = -100), its left face inside (y = 100).
    expect(resolveAnchor(cornerAnchor("w1", "rightStart"), ctx)).toEqual([-100, -100]);
    expect(resolveAnchor(cornerAnchor("w1", "leftEnd"), ctx)).toEqual([4900, 100]);
    expect(resolveAnchor({ kind: "end", wall: "w2", end: "end" }, ctx)).toEqual([5000, 4000]);
    const face = resolveAnchor({ kind: "face", wall: "w1", side: "left", from: "end", distance: 1000 }, ctx)!;
    expect(face[0]).toBeCloseTo(4000);
    expect(face[1]).toBeCloseTo(100);
    const jamb = resolveAnchor({ kind: "jamb", opening: "o1", edge: "end", side: "right" }, ctx)!;
    expect(jamb[0]).toBeCloseTo(1950);
    expect(jamb[1]).toBeCloseTo(-100);
  });

  it("can't resolve anchors on missing walls or openings", () => {
    expect(resolveAnchor(cornerAnchor("nope", "rightStart"), ctx)).toBeNull();
    expect(resolveAnchor({ kind: "jamb", opening: "nope", edge: "end", side: "right" }, ctx)).toBeNull();
  });

  it("measures a face point from the nearer end of its wall", () => {
    const [w1] = box();
    expect(faceAnchor(w1!, "left", [1000, 100])).toMatchObject({ from: "start", distance: 1000 });
    expect(faceAnchor(w1!, "left", [4500, 100])).toMatchObject({ from: "end", distance: 500 });
  });
});

describe("dimensionGeometry", () => {
  it("measures along the dimension's direction and offsets its line to the left", () => {
    const g = dimensionGeometry({ angle: 0, offset: 500 }, [0, 0], [5000, 300]);
    expect(g.value).toBeCloseTo(5000);
    expect(g.lineStart).toEqual([0, 500]);
    expect(g.lineEnd[0]).toBeCloseTo(5000);
    expect(g.lineEnd[1]).toBeCloseTo(500);
  });

  it("measures the full distance when aligned with the points", () => {
    const angle = Math.atan2(4000, 3000);
    expect(dimensionGeometry({ angle, offset: 0 }, [0, 0], [3000, 4000]).value).toBeCloseTo(5000);
  });

  it("finds the offset that puts the line through a point", () => {
    expect(offsetThrough([0, 0], 0, [2500, -800])).toBeCloseTo(-800);
    expect(offsetThrough([0, 0], Math.PI / 2, [-300, 900])).toBeCloseTo(300);
  });
});

describe("followDimensions", () => {
  const corners = (walls: WallEntity[]) =>
    createDimension({
      id: "d1",
      level: walls[0]!.level,
      start: [-100, -100],
      end: [5100, -100],
      offset: -700,
      startAnchor: cornerAnchor("w1", "rightStart"),
      endAnchor: cornerAnchor("w1", "rightEnd"),
    });

  it("leaves dimensions alone while their walls stay put", () => {
    const walls = box();
    const edits = followDimensions([corners(walls)], ctxOf(walls));
    expect(edits.update.size).toBe(0);
    expect(edits.remove).toEqual([]);
  });

  it("moves attached ends with their walls", () => {
    const walls = box();
    const dim = corners(walls);
    // Push the right-hand wall out by 1 m, taking the ends of the walls joined to it along.
    const moved = walls.map((w) => {
      if (w.id === "w2") return { ...w, start: [6000, 0] as Vec2, end: [6000, 4000] as Vec2 };
      if (w.id === "w1") return { ...w, end: [6000, 0] as Vec2 };
      if (w.id === "w3") return { ...w, start: [6000, 4000] as Vec2 };
      return w;
    });
    const edits = followDimensions([dim], ctxOf(moved));
    expect(edits.update.get("d1")).toEqual({ end: [6100, -100] });
    const next = { ...dim, ...edits.update.get("d1") };
    const { start, end } = resolveDimension(next, ctxOf(moved));
    expect(dimensionGeometry(next, start, end).value).toBeCloseTo(6200);
  });

  it("deletes dimensions attached to a wall or opening that is gone", () => {
    const walls = box();
    const toDoor = createDimension({
      id: "d2",
      level: walls[0]!.level,
      start: [-100, -100],
      end: [1050, -100],
      startAnchor: cornerAnchor("w1", "rightStart"),
      endAnchor: { kind: "jamb", opening: "o1", edge: "start", side: "right" },
    });
    const free = createDimension({ id: "d3", level: walls[0]!.level, start: [0, 0], end: [100, 0] });
    expect(followDimensions([toDoor], ctxOf(walls, [door])).remove).toEqual([]);
    expect(followDimensions([toDoor, free], ctxOf(walls)).remove).toEqual(["d2"]);
    expect(followDimensions([corners(walls), free], ctxOf(walls.slice(1))).remove).toEqual(["d1"]);
  });
});
