import { rotate, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import {
  findWalls,
  LineworkIndex,
  NO_EVIDENCE,
  openingInGap,
  segmentsOf,
  type FoundWall,
  type Segment,
} from "./linework";

const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: [x0, y0], b: [x1, y1] });

/** The four sides of a rectangle. */
const rect = (x0: number, y0: number, x1: number, y1: number): Segment[] => [
  seg(x0, y0, x1, y0),
  seg(x1, y0, x1, y1),
  seg(x1, y1, x0, y1),
  seg(x0, y1, x0, y0),
];

const near = (a: Vec2, b: Vec2, tolerance = 1e-6) =>
  Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;

/** A wall's centreline either way round. */
function hasWall(walls: readonly FoundWall[], a: Vec2, b: Vec2, thickness?: number, tolerance = 1e-6) {
  return walls.some(
    (w) =>
      ((near(w.start, a, tolerance) && near(w.end, b, tolerance)) ||
        (near(w.start, b, tolerance) && near(w.end, a, tolerance))) &&
      (thickness === undefined || Math.abs(w.thickness - thickness) < 1e-6),
  );
}

/** A 6 × 4 m room drawn CAD-style: 200 mm walls whose centrelines run round (0, 0) to (6000, 4000). */
const room = (): Segment[] => [...rect(-100, -100, 6100, 4100), ...rect(100, 100, 5900, 3900)];

describe("findWalls", () => {
  it("finds a room's four walls, with their corners on the centrelines", () => {
    const found = findWalls(room());
    expect(found.walls).toHaveLength(4);
    expect(hasWall(found.walls, [0, 0], [6000, 0], 200)).toBe(true);
    expect(hasWall(found.walls, [6000, 0], [6000, 4000], 200)).toBe(true);
    expect(hasWall(found.walls, [6000, 4000], [0, 4000], 200)).toBe(true);
    expect(hasWall(found.walls, [0, 4000], [0, 0], 200)).toBe(true);
    expect(found.corners).toHaveLength(4);
    expect(found.ends).toHaveLength(0);
  });

  it("joins walls end to end exactly, so they share their corner points", () => {
    const { walls } = findWalls(room());
    for (const w of walls)
      for (const end of [w.start, w.end])
        expect(walls.filter((v) => v.start === end || v.end === end)).toHaveLength(2);
  });

  it("ends a partition on the wall it meets, which stays one wall (a T junction)", () => {
    // A 100 mm partition at x = 3000; the room's inner faces break where it meets them.
    const lines = [
      ...rect(-100, -100, 6100, 4100),
      seg(100, 100, 2950, 100),
      seg(3050, 100, 5900, 100),
      seg(5900, 100, 5900, 3900),
      seg(5900, 3900, 3050, 3900),
      seg(2950, 3900, 100, 3900),
      seg(100, 3900, 100, 100),
      seg(2950, 100, 2950, 3900),
      seg(3050, 100, 3050, 3900),
    ];
    const found = findWalls(lines);
    expect(found.walls).toHaveLength(5);
    expect(hasWall(found.walls, [0, 0], [6000, 0], 200)).toBe(true);
    expect(hasWall(found.walls, [6000, 4000], [0, 4000], 200)).toBe(true);
    expect(hasWall(found.walls, [3000, 0], [3000, 4000], 100)).toBe(true);
    expect(found.corners).toHaveLength(6);
  });

  it("carries walls through a crossing where all four faces break", () => {
    const lines = [
      seg(-3000, -100, -50, -100),
      seg(50, -100, 3000, -100),
      seg(-3000, 100, -50, 100),
      seg(50, 100, 3000, 100),
      seg(-50, -3000, -50, -100),
      seg(-50, 100, -50, 3000),
      seg(50, -3000, 50, -100),
      seg(50, 100, 50, 3000),
    ];
    const found = findWalls(lines);
    expect(found.walls).toHaveLength(2);
    expect(hasWall(found.walls, [-3000, 0], [3000, 0], 200)).toBe(true);
    expect(hasWall(found.walls, [0, -3000], [0, 3000], 100)).toBe(true);
    expect(found.corners.some((p) => near(p, [0, 0]))).toBe(true);
  });

  it("puts a door in a gap with a swing, hung from the jamb the arc turns about", () => {
    const lines = [
      seg(0, -100, 2000, -100),
      seg(0, 100, 2000, 100),
      seg(2000, -100, 2000, 100),
      seg(2900, -100, 6000, -100),
      seg(2900, 100, 6000, 100),
      seg(2900, -100, 2900, 100),
    ];
    // The leaf hangs at (2000, 100) and swings up, into the left of a wall drawn left to right.
    const evidence = {
      ...NO_EVIDENCE,
      arcs: [
        { centre: [2000, 100] as Vec2, radius: 900, from: [2900, 100] as Vec2, to: [2000, 1000] as Vec2 },
      ],
    };
    const { walls, ends } = findWalls(lines, evidence);
    expect(walls).toHaveLength(1);
    const wall = walls[0]!;
    expect(wall.thickness).toBe(200);
    expect(wall.openings).toHaveLength(1);
    const door = wall.openings[0]!;
    expect(door.category).toBe("door");
    expect(door.width).toBeCloseTo(900);
    expect(door.double).toBe(false);
    const forwards = wall.start[0] < wall.end[0];
    expect(door.offset).toBeCloseTo(forwards ? 2450 : 3550);
    expect(door.hinge).toBe(forwards ? "start" : "end");
    expect(door.side).toBe(forwards ? "left" : "right");
    // The wall's two free ends and the door's jambs.
    expect(ends).toHaveLength(4);
  });

  it("puts a window in a gap with glazing lines across it", () => {
    const lines = [
      seg(0, -100, 3000, -100),
      seg(0, 100, 3000, 100),
      seg(4200, -100, 6000, -100),
      seg(4200, 100, 6000, 100),
    ];
    const evidence = { ...NO_EVIDENCE, windows: [seg(3000, -20, 4200, -20), seg(3000, 20, 4200, 20)] };
    const { walls } = findWalls(lines, evidence);
    expect(walls).toHaveLength(1);
    expect(walls[0]!.openings).toEqual([expect.objectContaining({ category: "window", width: 1200 })]);
  });

  it("calls a door with arcs from both jambs, or one half its width, double", () => {
    const f = { d: [1, 0] as Vec2, n: [0, 1] as Vec2 };
    const arcs = [
      { centre: [0, 100] as Vec2, radius: 800, from: [800, 100] as Vec2, to: [0, 900] as Vec2 },
      { centre: [1600, 100] as Vec2, radius: 800, from: [800, 100] as Vec2, to: [1600, 900] as Vec2 },
    ];
    expect(openingInGap(f, 0, 200, 0, 1600, { ...NO_EVIDENCE, arcs })?.double).toBe(true);
    expect(openingInGap(f, 0, 200, 0, 1600, { ...NO_EVIDENCE, arcs: arcs.slice(0, 1) })?.double).toBe(true);
    // Too small, or too far from the jambs, to be this door's swing.
    const small = [{ centre: [0, 100] as Vec2, radius: 300, from: [300, 100] as Vec2, to: [0, 400] as Vec2 }];
    expect(openingInGap(f, 0, 200, 0, 1600, { ...NO_EVIDENCE, arcs: small })).toBeNull();
    const away = [
      { centre: [800, 2000] as Vec2, radius: 800, from: [0, 2000] as Vec2, to: [1600, 2000] as Vec2 },
    ];
    expect(openingInGap(f, 0, 200, 0, 1600, { ...NO_EVIDENCE, arcs: away })).toBeNull();
  });

  it("leaves a gap with nothing in it as two walls", () => {
    const lines = [
      seg(0, -100, 2000, -100),
      seg(0, 100, 2000, 100),
      seg(3000, -100, 6000, -100),
      seg(3000, 100, 6000, 100),
    ];
    const { walls, ends } = findWalls(lines);
    expect(walls).toHaveLength(2);
    expect(hasWall(walls, [0, 0], [2000, 0])).toBe(true);
    expect(hasWall(walls, [3000, 0], [6000, 0])).toBe(true);
    expect(ends).toHaveLength(4);
  });

  it("takes a cavity wall's four lines, or a wall with plaster lines, as one wall", () => {
    const cavity = [0, 102.5, 177.5, 277.5].map((y) => seg(0, y, 5000, y));
    const one = findWalls(cavity).walls;
    expect(one).toHaveLength(1);
    expect(one[0]!.thickness).toBeCloseTo(277.5);
    expect(one[0]!.start[1]).toBeCloseTo(138.75);
    const plastered = [0, 15, 215, 230].map((y) => seg(0, y, 5000, y));
    expect(findWalls(plastered).walls.map((w) => w.thickness)).toEqual([230]);
  });

  it("ignores lone lines, short pairs and lines too far apart", () => {
    expect(findWalls([seg(0, 0, 5000, 0)]).walls).toHaveLength(0);
    expect(findWalls([seg(0, 0, 5000, 0), seg(0, 1200, 5000, 1200)]).walls).toHaveLength(0);
    expect(findWalls([seg(0, 0, 5000, 0), seg(0, 30, 5000, 30)]).walls).toHaveLength(0);
    // Door jambs: 200 long and 900 apart.
    expect(findWalls([seg(0, -100, 0, 100), seg(900, -100, 900, 100)]).walls).toHaveLength(0);
  });

  it("finds walls at any angle", () => {
    const turn = (s: Segment): Segment => ({ a: rotate(s.a, 0.3), b: rotate(s.b, 0.3) });
    const { walls } = findWalls(room().map(turn));
    expect(walls).toHaveLength(4);
    expect(hasWall(walls, rotate([0, 0], 0.3), rotate([6000, 0], 0.3), 200, 1e-6)).toBe(true);
    expect(hasWall(walls, rotate([6000, 4000], 0.3), rotate([0, 4000], 0.3), 200, 1e-6)).toBe(true);
  });

  it("takes pieces of one face drawn separately as one line", () => {
    const lines = [
      ...rect(100, 100, 5900, 3900),
      seg(-100, -100, 3000, -100),
      seg(3000, -100, 6100, -100),
      seg(6100, -100, 6100, 4100),
      seg(6100, 4100, -100, 4100),
      seg(-100, 4100, -100, -100),
    ];
    expect(findWalls(lines).walls).toHaveLength(4);
  });
});

describe("LineworkIndex", () => {
  const index = new LineworkIndex([seg(0, 0, 1000, 0), seg(500, -500, 500, 500), seg(2000, 0, 3000, 1000)]);
  it("finds the nearest vertex, crossing and point on a line within a radius", () => {
    expect(index.vertex([990, 8], 20)?.point).toEqual([1000, 0]);
    expect(index.vertex([800, 8], 20)).toBeNull();
    expect(index.crossing([505, 6], 20)?.point).toEqual([500, 0]);
    expect(index.crossing([2000, 0], 20)).toBeNull();
    expect(index.nearest([700, 9], 20)?.point).toEqual([700, 0]);
    expect(index.nearest([700, 30], 20)).toBeNull();
  });
});

describe("segmentsOf", () => {
  it("breaks polylines into segments, closing closed ones", () => {
    const square: Vec2[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    expect(segmentsOf([{ points: square, closed: true }])).toHaveLength(4);
    expect(segmentsOf([{ points: square, closed: false }])).toHaveLength(3);
  });
});
