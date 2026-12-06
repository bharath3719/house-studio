import { isClosedMesh, meshVolume, signedArea, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import {
  arrangeRoof,
  canBeGable,
  followFootprint,
  gableInfillMesh,
  gableProfile,
  offsetOutline,
  remapEdges,
  roofEdgesFor,
  roofGeometry,
  roofMesh,
  roofShapeOf,
  sameOutline,
  turnRoof,
  turnedEdges,
  wallUnderEdge,
  type RoofParams,
} from "./roofs";
import { planRooms } from "./rooms";
import { createWall, type RoofEdge } from "./schema";

const rect = (w: number, h: number, x = 0, y = 0): Vec2[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

/** An L: 10 × 10 m less a 6 × 6 m corner. */
const lShape: Vec2[] = [
  [0, 0],
  [10_000, 0],
  [10_000, 4000],
  [4000, 4000],
  [4000, 10_000],
  [0, 10_000],
];

const deg = (d: number) => (d * Math.PI) / 180;

function params(outline: Vec2[], edges: RoofEdge[], extra: Partial<RoofParams> = {}): RoofParams {
  return { outline, edges, pitch: deg(45), overhang: 400, thickness: 200, baseHeight: 2700, ...extra };
}

/** Builds the geometry and checks the mesh is a closed solid of the expected volume. */
function solid(roof: RoofParams) {
  const geometry = roofGeometry(roof);
  expect(geometry, "roof geometry").not.toBeNull();
  const mesh = roofMesh(geometry!);
  expect(isClosedMesh(mesh.positions)).toBe(true);
  // The top is the underside lifted by the plumb depth everywhere, so volume = eave area × rise.
  const volume = signedArea(geometry!.eaves) * geometry!.rise;
  expect(Math.abs(meshVolume(mesh.positions) - volume) / volume).toBeLessThan(1e-5);
  return geometry!;
}

describe("roof shapes", () => {
  it("names shapes from their edges", () => {
    expect(roofShapeOf(["slope", "slope", "slope", "slope"])).toBe("hip");
    expect(roofShapeOf(["slope", "gable", "slope", "gable"])).toBe("gable");
    expect(roofShapeOf(["slope", "gable", "gable", "gable"])).toBe("shed");
    expect(roofShapeOf(["gable", "gable", "gable", "gable"])).toBe("flat");
  });

  it("puts gables on a rectangle's short ends, and on the long sides when turned", () => {
    expect(roofEdgesFor(rect(10_000, 8000), "gable")).toEqual(["slope", "gable", "slope", "gable"]);
    expect(roofEdgesFor(rect(10_000, 8000), "gable", 1)).toEqual(["gable", "slope", "gable", "slope"]);
    expect(roofEdgesFor(rect(8000, 8000), "gable")).toEqual(["gable", "slope", "gable", "slope"]);
  });

  it("puts an L's gables at the ends of its wings", () => {
    expect(roofEdgesFor(lShape, "gable")).toEqual(["slope", "gable", "slope", "slope", "gable", "slope"]);
    expect(canBeGable(lShape, 2)).toBe(false);
    // The other wing-end edges are the two long outside ones, side by side: no other way round.
    expect(roofEdgesFor(lShape, "gable", 1)).toEqual(roofEdgesFor(lShape, "gable"));
    expect(turnedEdges(lShape, roofEdgesFor(lShape, "gable"))).toBeNull();
  });

  it("starts a shed low on the longest edge and turns it round the outline", () => {
    const outline = rect(10_000, 8000);
    const shed = roofEdgesFor(outline, "shed");
    expect(shed).toEqual(["slope", "gable", "gable", "gable"]);
    const turns = [shed];
    for (let i = 0; i < 4; i++) turns.push(turnedEdges(outline, turns.at(-1)!)!);
    expect(turns.map((edges) => edges.indexOf("slope"))).toEqual([0, 2, 1, 3, 0]);
  });

  it("turns a gable roof between its two arrangements, and hips not at all", () => {
    const outline = rect(10_000, 8000);
    const gable = roofEdgesFor(outline, "gable");
    const turned = turnedEdges(outline, gable)!;
    expect(turned).toEqual(["gable", "slope", "gable", "slope"]);
    expect(turnedEdges(outline, turned)).toEqual(gable);
    expect(turnedEdges(outline, roofEdgesFor(outline, "hip"))).toBeNull();
  });
});

describe("offsetOutline", () => {
  it("pushes every edge out square to itself", () => {
    expect(offsetOutline(rect(10_000, 8000), 400)).toEqual(rect(10_800, 8800, -400, -400));
    const l = offsetOutline(lShape, 500)!;
    expect(l[3]).toEqual([4500, 4500]);
    expect(signedArea(l)).toBeGreaterThan(signedArea(lShape));
  });

  it("refuses an overhang that would close a narrow slot", () => {
    const u: Vec2[] = [
      [0, 0],
      [5000, 0],
      [5000, 6000],
      [3000, 6000],
      [3000, 2000],
      [2000, 2000],
      [2000, 6000],
      [0, 6000],
    ];
    expect(offsetOutline(u, 400)).not.toBeNull();
    expect(offsetOutline(u, 600)).toBeNull();
  });
});

describe("roofGeometry", () => {
  it("rises a hip roof to a ridge half the width in", () => {
    const g = solid(params(rect(10_000, 8000), roofEdgesFor(rect(10_000, 8000), "hip")));
    // At 45°, half of 8 m plus the overhang up from the eaves, which are an overhang below the plate.
    expect(g.eaveHeight).toBeCloseTo(2300);
    expect(g.top).toBeCloseTo(2700 + 4000 + 200 * Math.SQRT2);
    expect(g.lines).toHaveLength(5); // a ridge and four hips
    expect(g.area).toBeCloseTo(10_800 * 8800 * Math.SQRT2, -3);
  });

  it("makes a gable roof with a ridge from end to end and triangles to fill under the gables", () => {
    const outline = rect(10_000, 8000);
    const roof = params(outline, roofEdgesFor(outline, "gable"), { pitch: deg(30) });
    const g = solid(roof);
    expect(g.lines).toHaveLength(1);
    const [a, b] = g.lines[0]!;
    expect(Math.abs(a[0] - b[0])).toBeCloseTo(10_800);
    const profile = gableProfile(roof, g, 1)!;
    const apex = 2700 + 4000 * Math.tan(deg(30));
    expect(profile).toHaveLength(3);
    expect(Math.max(...profile.map((p) => p[1]))).toBeCloseTo(apex);
    expect(signedArea(profile)).toBeCloseTo((8000 * (apex - 2700)) / 2, -2);
    expect(gableProfile(roof, g, 0)).toBeNull();
    const infill = gableInfillMesh(roof, 1, profile, 300);
    expect(isClosedMesh(infill.positions)).toBe(true);
    expect(meshVolume(infill.positions)).toBeCloseTo(signedArea(profile) * 300, -3);
  });

  it("slopes a shed from its low edge up to an upright wall of roof at the far side", () => {
    const outline = rect(10_000, 8000);
    const roof = params(outline, roofEdgesFor(outline, "shed"), { pitch: deg(15), overhang: 0 });
    const g = solid(roof);
    expect(g.top).toBeCloseTo(2700 + 8000 * Math.tan(deg(15)) + 200 / Math.cos(deg(15)));
    // The two side gables are right triangles; the high side is a rectangle of infill.
    expect(gableProfile(roof, g, 1)).toHaveLength(3);
    expect(gableProfile(roof, g, 2)).toHaveLength(4);
  });

  it("makes a flat roof a slab over the eave line", () => {
    const outline = rect(10_000, 8000);
    const g = solid(params(outline, roofEdgesFor(outline, "flat")));
    expect(g.flat).toBe(true);
    expect(g.top).toBe(2900);
    expect(g.area).toBe(10_800 * 8800);
  });

  it("builds hips, valleys and gables over an L", () => {
    for (const shape of ["hip", "gable", "shed"] as const) solid(params(lShape, roofEdgesFor(lShape, shape)));
    const g = solid(params(lShape, roofEdgesFor(lShape, "hip")));
    // The two wings are 4 m wide: their ridges are 2 m in, at the same height.
    expect(g.top).toBeCloseTo(2700 + 2000 + 200 * Math.SQRT2);
  });

  it("stays a closed solid over random footprints, in every shape", () => {
    let seed = 3;
    const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let trial = 0; trial < 60; trial++) {
      // A row of rooms of random widths and depths: a stepped footprint.
      const top: Vec2[] = [];
      let x = 0;
      const n = 1 + Math.floor(rand() * 4);
      for (let i = 0; i < n; i++) {
        const w = 2000 + Math.floor(rand() * 4) * 1000;
        const h = 3000 + Math.floor(rand() * 5) * 1000;
        top.push([x, h], [x + w, h]);
        x += w;
      }
      const ring: Vec2[] = [[0, 0], [x, 0], ...top.reverse()];
      const outline = ring.filter((p, i) => {
        const a = ring[(i + ring.length - 1) % ring.length]!;
        const b = ring[(i + 1) % ring.length]!;
        return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
      });
      for (const shape of ["hip", "gable", "shed", "flat"] as const)
        for (const turn of [0, 1]) {
          const roof = params(outline, roofEdgesFor(outline, shape, turn), { pitch: deg(20 + rand() * 30) });
          // A shed turned to a shorter edge may leave part of the footprint unreached: refused, not wrong.
          if (shape === "shed" && turn > 0 && !roofGeometry(roof)) continue;
          solid(roof);
        }
    }
  });

  it("refuses edges that leave part of the outline unreached by any slope", () => {
    const step: Vec2[] = [
      [0, 0],
      [13_000, 0],
      [13_000, 3000],
      [8000, 3000],
      [8000, 4000],
      [0, 4000],
    ];
    const edges: RoofEdge[] = ["gable", "gable", "slope", "gable", "gable", "gable"];
    expect(roofGeometry(params(step, edges))).toBeNull();
  });

  it("refuses an overhang the outline can't take", () => {
    const u: Vec2[] = [
      [0, 0],
      [5000, 0],
      [5000, 6000],
      [3000, 6000],
      [3000, 2000],
      [2000, 2000],
      [2000, 6000],
      [0, 6000],
    ];
    expect(roofGeometry(params(u, roofEdgesFor(u, "hip"), { overhang: 800 }))).toBeNull();
  });
});

describe("arranging roofs", () => {
  /** A long bar with a lower, narrower part at one end: some sheds can't cover it. */
  const step: Vec2[] = [
    [0, 0],
    [13_000, 0],
    [13_000, 3000],
    [8000, 3000],
    [8000, 4000],
    [0, 4000],
  ];

  it("takes the first arrangement of a shape that can be built", () => {
    const { edges: _, ...base } = params(step, []);
    const shed = arrangeRoof(base, "shed")!;
    expect(shed.indexOf("slope")).toBe(0);
    expect(roofGeometry({ ...base, edges: shed })).not.toBeNull();
    expect(arrangeRoof(base, "hip")).toEqual(step.map(() => "slope"));
  });

  it("finds nothing when no arrangement fits, e.g. an overhang too big", () => {
    const u: Vec2[] = [
      [0, 0],
      [5000, 0],
      [5000, 6000],
      [3000, 6000],
      [3000, 2000],
      [2000, 2000],
      [2000, 6000],
      [0, 6000],
    ];
    const { edges: _, ...base } = params(u, [], { overhang: 800 });
    expect(arrangeRoof(base, "hip")).toBeNull();
    expect(arrangeRoof(base, "gable")).toBeNull();
  });

  it("turns a shed to the next edge it can slope up from, skipping ones that leave part uncovered", () => {
    const shed = roofEdgesFor(step, "shed");
    // By length: the bottom (13 m), the top-left (8 m), the step (5 m), then the left end (4 m). The
    // top-left one covers the narrow end too (it takes over from the step as it sweeps down), but the
    // step alone can't reach the wide end, so a turn from the top-left skips it.
    const once = turnRoof(params(step, shed))!;
    expect(once.indexOf("slope")).toBe(4);
    const twice = turnRoof(params(step, once))!;
    expect(roofGeometry(params(step, roofEdgesFor(step, "shed", 2)))).toBeNull();
    expect(twice.indexOf("slope")).toBe(5);
    expect(roofGeometry(params(step, twice))).not.toBeNull();
    expect(turnRoof(params(step, roofEdgesFor(step, "hip")))).toBeNull();
  });

  it("turns a gable roof's ridge and back", () => {
    const outline = rect(10_000, 8000);
    const gable = roofEdgesFor(outline, "gable");
    const turned = turnRoof(params(outline, gable))!;
    expect(turned).toEqual(["gable", "slope", "gable", "slope"]);
    expect(turnRoof(params(outline, turned))).toEqual(gable);
  });
});

describe("roofs and walls", () => {
  /** A 10 × 8 m room of 300 mm walls, drawn counter-clockwise on its centrelines. */
  const walls = [
    createWall({ id: "s", start: [0, 0], end: [10_000, 0], thickness: 300 }),
    createWall({ id: "e", start: [10_000, 0], end: [10_000, 8000], thickness: 300 }),
    createWall({ id: "n", start: [10_000, 8000], end: [0, 8000], thickness: 300 }),
    createWall({ id: "w", start: [0, 8000], end: [0, 0], thickness: 300 }),
  ];

  it("finds the wall under a gable end and its outer face", () => {
    const [footprint] = planRooms(walls).footprints;
    expect(sameOutline(footprint!, rect(10_300, 8300, -150, -150))).toBe(true);
    const start = footprint!.findIndex((p) => p[0] === 10_150 && p[1] === -150);
    const east = wallUnderEdge(footprint!, start, walls)!;
    expect(east.wall.id).toBe("e");
    expect(east.side).toBe("right");
  });

  it("follows its footprint when a wall moves, keeping its gables where they were", () => {
    const outline = rect(10_000, 8000);
    const roof = { outline, edges: roofEdgesFor(outline, "gable") };
    const moved = rect(12_000, 8000);
    const next = followFootprint(roof, [rect(3000, 3000, 20_000, 0), moved])!;
    expect(next.outline).toEqual(moved);
    expect(next.edges).toEqual(["slope", "gable", "slope", "gable"]);
    expect(followFootprint(roof, [rect(10_000, 8000)])).toBeNull();
    expect(followFootprint(roof, [rect(3000, 3000, 20_000, 0)])).toBeNull();
  });

  it("keeps gables on edges that carry on from gables, but slopes new edges at inside corners", () => {
    const outline = rect(10_000, 4000);
    const edges = remapEdges(outline, roofEdgesFor(outline, "gable"), lShape);
    // The east gable stays; the edge into the inside corner runs the same way but slopes.
    expect(edges).toEqual(["slope", "gable", "slope", "slope", "slope", "gable"]);
  });

  it("starts from any point when comparing outlines", () => {
    const a = rect(10, 8);
    expect(sameOutline(a, [a[2]!, a[3]!, a[0]!, a[1]!])).toBe(true);
    expect(sameOutline(a, rect(10, 9))).toBe(false);
  });
});
