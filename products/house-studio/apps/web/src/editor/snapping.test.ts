import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { createWall } from "../domain/schema";
import { snapPoint, type SnapInput } from "./snapping";

/** A top-down view at 10 mm per pixel, y up in plan and down on screen. Height is ignored. */
const MM_PER_PX = 10;
function input(cursorMm: Vec2, extra: Partial<SnapInput> = {}): SnapInput {
  const cursor = { x: cursorMm[0] / MM_PER_PX, y: -cursorMm[1] / MM_PER_PX };
  return {
    cursor,
    cursorAt: () => cursorMm,
    toScreen: (p) => ({ x: p[0] / MM_PER_PX, y: -p[1] / MM_PER_PX }),
    walls: [],
    step: 50,
    ...extra,
  };
}

const walls = [
  createWall({ id: "a", start: [0, 0], end: [4000, 0] }),
  createWall({ id: "b", start: [4000, 0], end: [4000, 3000] }),
];

describe("snapPoint", () => {
  it("snaps to the grid by default", () => {
    expect(snapPoint(input([1234, 987]))).toMatchObject({ point: [1250, 1000], kind: "grid" });
  });

  it("is free with Alt", () => {
    expect(snapPoint(input([1234.4, 987.6], { walls, free: true }))).toMatchObject({
      point: [1234, 988],
      kind: "free",
    });
  });

  it("prefers a nearby wall endpoint over everything else", () => {
    const result = snapPoint(input([4060, 2950], { walls }));
    expect(result).toMatchObject({ point: [4000, 3000], kind: "endpoint", label: "Endpoint" });
  });

  it("snaps to midpoints", () => {
    expect(snapPoint(input([2040, 60], { walls }))).toMatchObject({ point: [2000, 0], kind: "midpoint" });
  });

  it("snaps onto a wall's reference line for T joins, a whole step from the nearer end", () => {
    expect(snapPoint(input([2730, 70], { walls }))).toMatchObject({
      point: [2750, 0],
      kind: "onWall",
      from: [4000, 0],
    });
    // Measured from the nearer end, so a wall of any length gives round distances from that end.
    const odd = [createWall({ id: "c", start: [0, 0], end: [3333, 0] })];
    expect(snapPoint(input([1020, 60], { walls: odd }))).toMatchObject({ point: [1000, 0], from: [0, 0] });
    const near = snapPoint(input([2310, 60], { walls: odd }));
    expect(near!.point[0]).toBeCloseTo(2333);
    expect(near!.from).toEqual([3333, 0]);
  });

  it("locks to axis directions from the anchor, with the length on the step", () => {
    const result = snapPoint(input([2480, 3060], { anchor: [0, 3000] }));
    expect(result?.kind).toBe("angle");
    expect(result?.point[0]).toBeCloseTo(2500);
    expect(result?.point[1]).toBeCloseTo(3000);
    expect(result?.guides).toEqual([{ from: [0, 3000], to: result!.point, kind: "ray" }]);
  });

  it("locks 45° diagonals too", () => {
    const result = snapPoint(input([1020, 990], { anchor: [0, 0] }));
    expect(result?.kind).toBe("angle");
    expect(result!.point[0]).toBeCloseTo(result!.point[1]);
  });

  it("does not lock when the pointer is clearly off-axis", () => {
    expect(snapPoint(input([1000, 400], { anchor: [0, 0] }))?.kind).toBe("grid");
  });

  it("ends a locked segment exactly on a wall it crosses", () => {
    const result = snapPoint(input([2030, 1000], { walls, anchor: [-1000, 1000] }));
    expect(result?.kind).not.toBe("onWall");
    const atWall = snapPoint(input([3950, 1030], { walls, anchor: [-1000, 1000] }));
    expect(atWall).toMatchObject({ kind: "onWall" });
    expect(atWall!.point[0]).toBeCloseTo(4000);
    expect(atWall!.point[1]).toBeCloseTo(1000);
  });

  it("closes rectangles: the locked direction meets an alignment with the chain start", () => {
    // Drawing the third side leftwards; the chain started at (0, 0).
    const result = snapPoint(input([30, 3040], { anchor: [4000, 3000], points: [[0, 0]] }));
    expect(result).toMatchObject({ kind: "aligned", label: "Aligned" });
    expect(result!.point[0]).toBeCloseTo(0);
    expect(result!.point[1]).toBeCloseTo(3000);
    expect(result!.guides.map((g) => g.kind)).toEqual(["ray", "align"]);
  });

  it("aligns with existing points on x and y without an anchor", () => {
    const result = snapPoint(input([3960, 5517], { walls }));
    expect(result).toMatchObject({ point: [4000, 5500], kind: "aligned" });
    const both = snapPoint(input([3970, 3040], { walls: [walls[0]!], points: [[0, 3000]] }));
    expect(both).toMatchObject({ point: [4000, 3000], kind: "aligned" });
    expect(both!.guides).toHaveLength(2);
  });

  it("with Shift, constrains to 15° steps and ignores off-direction snaps", () => {
    const result = snapPoint(input([1000, 560], { walls, anchor: [0, 0], constrain: true }));
    expect(result?.kind).toBe("angle");
    const angle = (Math.atan2(result!.point[1], result!.point[0]) * 180) / Math.PI;
    expect(angle).toBeCloseTo(30);
    // Without an anchor, Shift has nothing to constrain.
    expect(snapPoint(input([1234, 987], { constrain: true }))?.kind).toBe("grid");
  });

  it("finds wall points by their top edge as well as their base", () => {
    const raised: SnapInput = {
      ...input([0, 0], { walls }),
      cursor: { x: 400, y: -300 - 270 }, // the top corner of wall b drawn 270 px higher on screen
      cursorAt: (z) => (z === 0 ? [4000, 5700] : [4000, 3000]),
      toScreen: (p, z) => ({ x: p[0] / MM_PER_PX, y: -p[1] / MM_PER_PX - z / MM_PER_PX }),
    };
    expect(snapPoint(raised)).toMatchObject({ point: [4000, 3000], kind: "endpoint", z: 2700 });
  });

  it("returns null when the pointer misses the ground", () => {
    expect(snapPoint({ ...input([0, 0]), cursorAt: () => null })).toBeNull();
  });
});
