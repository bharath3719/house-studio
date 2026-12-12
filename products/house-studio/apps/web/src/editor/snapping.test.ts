import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { createWall } from "../domain/schema";
import { faceCorners, SNAP_PX, snapPoint, type SnapInput, type TraceSnap } from "./snapping";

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

  describe("tracing an underlay", () => {
    // A wall drawn in an underlay along y = 2000 from x = 1000 to 6000, 230 mm thick, with a corner at its end.
    const traced = (point: Vec2, radius: number): TraceSnap | null => {
      if (Math.abs(point[1] - 2000) > radius + 115) return null;
      const line = [
        [1000, 2000],
        [6000, 2000],
      ] as const;
      if (Math.abs(point[0] - 6000) <= radius + 115)
        return {
          point: [6000, 2000],
          kind: "corner",
          line,
          thickness: 230,
          other: [
            [6000, 2000],
            [6000, 0],
          ],
        };
      return { point: [point[0], 2000], kind: "centre", line, thickness: 230 };
    };
    const calls: number[] = [];
    const trace = (point: Vec2, radius: number) => {
      calls.push(radius);
      return traced(point, radius);
    };

    it("asks within the trace radius in screen pixels", () => {
      calls.length = 0;
      snapPoint(input([3000, 2030], { trace }));
      expect(calls).toEqual([SNAP_PX.trace * MM_PER_PX]);
    });

    it("snaps onto the traced centreline with its thickness and a guide along it", () => {
      const result = snapPoint(input([3010, 2060], { trace }));
      expect(result).toMatchObject({
        point: [3010, 2000],
        kind: "trace",
        label: "Plan wall",
        thickness: 230,
      });
      expect(result!.guides).toContainEqual({ from: [1000, 2000], to: [6000, 2000], kind: "trace" });
    });

    it("prefers a traced corner to the grid and to points on walls", () => {
      expect(snapPoint(input([5950, 2040], { trace, walls }))).toMatchObject({
        point: [6000, 2000],
        kind: "trace",
        label: "Plan corner",
      });
    });

    it("offers the corners of the traced walls' faces for Set scale, where plans are dimensioned", () => {
      // Without faces, the centreline corner; with them, the outside corner under the pointer.
      expect(snapPoint(input([6105, 2110], { trace }))).toMatchObject({
        point: [6000, 2000],
        label: "Plan corner",
      });
      expect(snapPoint(input([6105, 2110], { trace, faces: true }))).toMatchObject({
        point: [6115, 2115],
        kind: "trace",
        label: "Plan face corner",
      });
      // The pointer on the corner itself still gets it.
      expect(snapPoint(input([6000, 2000], { trace, faces: true }))).toMatchObject({ point: [6000, 2000] });
    });

    it("finds where two walls' faces meet, for each wall's own thickness", () => {
      const corners = faceCorners(
        [
          [0, 0],
          [4000, 0],
        ],
        200,
        [
          [4000, 0],
          [4000, 3000],
        ],
        100,
      );
      expect(corners.map(([x, y]) => [Math.round(x), Math.round(y)])).toEqual(
        expect.arrayContaining([
          [3950, 100],
          [4050, 100],
          [3950, -100],
          [4050, -100],
        ]),
      );
      expect(corners).toHaveLength(4);
    });

    it("lets walls already drawn win over the underlay", () => {
      const drawn = [createWall({ id: "c", start: [1000, 2000], end: [3000, 2000] })];
      expect(snapPoint(input([3040, 2030], { trace, walls: drawn }))).toMatchObject({
        point: [3000, 2000],
        kind: "endpoint",
      });
    });

    it("puts a traced corner on a wall already drawn just beside it, so the new wall joins it", () => {
      // A wall drawn 3 mm off the traced centreline, its ends and middle far from the corner.
      const beside = [createWall({ id: "c", start: [4000, 2003], end: [9000, 2003] })];
      expect(snapPoint(input([5950, 2040], { trace, walls: beside }))).toMatchObject({
        point: [6000, 2003],
        kind: "trace",
      });
      // One whose face is further away than half the traced thickness doesn't move it.
      const away = [createWall({ id: "d", start: [4000, 2300], end: [9000, 2300], thickness: 100 })];
      expect(snapPoint(input([5950, 2040], { trace, walls: away }))).toMatchObject({ point: [6000, 2000] });
    });

    it("squares a traced corner up onto the drawing direction within 3° of it", () => {
      // From 50 mm below the traced wall's line, 5 m back: 0.6° off level, as a scan a touch askew gives.
      const result = snapPoint(input([5950, 2040], { trace, anchor: [1000, 1950] }));
      expect(result).toMatchObject({ point: [6000, 1950], kind: "trace", label: "Plan corner" });
      expect(result!.guides).toContainEqual({ from: [1000, 1950], to: [6000, 1950], kind: "ray" });
      // And along it into line with an earlier corner 5 m below that it all but lines up with, so the wall
      // closing a room is square too.
      const lined = snapPoint(input([5950, 2040], { trace, anchor: [1000, 1950], points: [[6030, -3000]] }));
      expect(lined).toMatchObject({ point: [6030, 1950], kind: "trace" });
      expect(lined!.guides).toContainEqual({ from: [6030, -3000], to: [6030, 1950], kind: "align" });
      // 300 mm over 5 m is 3.4°: a wall meant to slope, left where it was traced.
      expect(snapPoint(input([5950, 2040], { trace, anchor: [1000, 1700] }))).toMatchObject({
        point: [6000, 2000],
      });
    });

    it("joins a traced wall onto a wall already drawn that its ink stops short of, along its own line", () => {
      // A wall drawn across the traced one's end, its centreline 60 mm on: the ink stops at its face.
      const across = [createWall({ id: "e", start: [6060, -1000], end: [6060, 5000], thickness: 100 })];
      expect(snapPoint(input([5950, 2040], { trace, walls: across }))).toMatchObject({
        point: [6060, 2000],
        kind: "trace",
      });
    });

    it("offers where a traced wall meets a wall already drawn, under the pointer", () => {
      const across = [createWall({ id: "e", start: [4000, -1000], end: [4000, 4000], thickness: 100 })];
      expect(snapPoint(input([4010, 2030], { trace, walls: across }))).toMatchObject({
        point: [4000, 2000],
        kind: "trace",
        label: "Plan corner",
      });
    });

    it("prefers the locked direction meeting a traced wall to a wall end in the ink just off it", () => {
      // A door's jamb leaves the traced wall ending, or turning, 100 mm short of the line being drawn, 3.8° off it.
      for (const kind of ["end", "corner"] as const) {
        const jamb = (): TraceSnap => ({
          point: [5900, 2000],
          kind,
          line: [
            [1000, 2000],
            [5900, 2000],
          ],
          thickness: 100,
        });
        expect(snapPoint(input([6000, 2010], { trace: jamb, anchor: [6000, 3500] }))).toMatchObject({
          point: [6000, 2000],
          kind: "trace",
        });
      }
    });

    it("meets the traced centreline along the locked direction", () => {
      const result = snapPoint(input([2004, 2080], { trace, anchor: [2000, 0] }));
      expect(result).toMatchObject({ kind: "trace" });
      expect(result!.point[0]).toBeCloseTo(2000);
      expect(result!.point[1]).toBeCloseTo(2000);
    });
  });
});
