import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { createOpening, createWall, type WallEntity } from "../domain/schema";
import { solveWalls } from "../domain/walls";
import { dimensionTargets, snapDimension, type DimensionSnapInput } from "./dimensionSnap";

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

const walls = box();
const door = createOpening({
  id: "o1",
  host: "w1",
  typeId: "door-single",
  offset: 1500,
  width: 900,
  height: 2100,
  sill: 0,
});
const targets = dimensionTargets(walls, solveWalls(walls), [door]);

/** A plan view at 0.1 px/mm, y up: 1 px is 10 mm. */
const SCALE = 0.1;
const toScreen = (p: Vec2) => ({ x: p[0] * SCALE, y: -p[1] * SCALE });

function snapAt(at: Vec2, extra: Partial<DimensionSnapInput> = {}) {
  return snapDimension({
    cursor: toScreen(at),
    cursorAt: () => at,
    toScreen,
    targets,
    step: 50,
    ...extra,
  });
}

describe("dimensionTargets", () => {
  it("finds corners, wall ends, door edges on both faces, and faces", () => {
    expect(targets.points.filter((p) => p.label === "Corner")).toHaveLength(16);
    expect(targets.points.filter((p) => p.label === "Wall end")).toHaveLength(8);
    expect(targets.points.filter((p) => p.label === "Door edge")).toHaveLength(4);
    expect(targets.faces).toHaveLength(8);
  });
});

describe("snapDimension", () => {
  it("snaps to a nearby wall corner and attaches to it", () => {
    const s = snapAt([-150, -60])!;
    expect(s.point).toEqual([-100, -100]);
    expect(s.label).toBe("Corner");
    expect(s.anchor).toMatchObject({ kind: "corner", wall: expect.any(String) });
  });

  it("snaps to a door edge", () => {
    const s = snapAt([1960, -120])!;
    expect(s.label).toBe("Door edge");
    expect(s.anchor).toMatchObject({ kind: "jamb", opening: "o1", edge: "end", side: "right" });
  });

  it("snaps onto a wall face and attaches to the point on it", () => {
    const s = snapAt([3020, 4140])!;
    expect(s.kind).toBe("onWall");
    expect(s.point[1]).toBeCloseTo(4100);
    expect(s.anchor).toMatchObject({ kind: "face", wall: "w3", side: "right" });
  });

  it("follows a straight line from the first point to the face it meets", () => {
    // From the inside of the left wall, straight across to the inside of the right wall.
    const s = snapAt([4850, 1530], { from: [100, 1500] })!;
    expect(s.point[0]).toBeCloseTo(4900);
    expect(s.point[1]).toBeCloseTo(1500);
    expect(s.anchor).toMatchObject({ kind: "face", wall: "w2", side: "left" });
    expect(s.guides).toHaveLength(1);
  });

  it("falls back to the grid, and to nothing with Alt", () => {
    expect(snapAt([2230, 2270])).toMatchObject({ point: [2250, 2250], anchor: null, kind: "grid" });
    expect(snapAt([-150, -60], { free: true })).toMatchObject({
      point: [-150, -60],
      anchor: null,
      kind: "free",
    });
  });

  it("locks to 15° steps from the first point with Shift, on whole steps of length", () => {
    const s = snapAt([2020, 1180], { from: [0, 0], constrain: true })!;
    expect(s.kind).toBe("angle");
    const angle = (Math.atan2(s.point[1], s.point[0]) * 180) / Math.PI;
    expect(angle).toBeCloseTo(30);
    expect(Math.hypot(s.point[0], s.point[1]) % 50).toBeCloseTo(0);
  });
});
