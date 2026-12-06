import { describe, expect, it } from "vitest";
import {
  extrudeRegion,
  intersectPolygons,
  isClosedMesh,
  meshVolume,
  regionArea,
  signedArea,
  subtractPolygons,
  triangulateRegion,
  unionPolygons,
  type Polygon,
  type Region,
  type Vec2,
} from "./index";

const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

/** Area covered by a triangulation. */
function triangulatedArea({ points, triangles }: { points: Vec2[]; triangles: number[] }): number {
  let sum = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const tri = [points[triangles[t]!]!, points[triangles[t + 1]!]!, points[triangles[t + 2]!]!];
    const a = signedArea(tri);
    expect(a).toBeGreaterThanOrEqual(-1e-9);
    sum += a;
  }
  return sum;
}

describe("polygon booleans", () => {
  it("cuts a hole out of a slab when the opening is inside it", () => {
    const [region, ...rest] = subtractPolygons([rect(0, 0, 10000, 8000)], [rect(2000, 2000, 3000, 6000)]);
    expect(rest).toHaveLength(0);
    expect(region!.holes).toHaveLength(1);
    expect(signedArea(region!.outer)).toBeGreaterThan(0);
    expect(signedArea(region!.holes[0]!)).toBeLessThan(0);
    expect(regionArea(region!)).toBeCloseTo(80e6 - 4e6, 3);
  });

  it("notches the edge when the opening reaches past it, and shares edges cleanly", () => {
    // An opening running flush along the slab's left edge, and one sticking out past the top.
    const regions = subtractPolygons(
      [rect(0, 0, 10000, 8000)],
      [rect(0, 1000, 1000, 5000), rect(6000, 7000, 7000, 9000)],
    );
    expect(regions).toHaveLength(1);
    expect(regions[0]!.holes).toHaveLength(0);
    expect(regionArea(regions[0]!)).toBeCloseTo(80e6 - 4e6 - 1e6, 3);
  });

  it("splits a room cut right across into two pieces, either winding", () => {
    const clockwise = rect(0, 0, 4000, 3000).reverse();
    const regions = subtractPolygons([clockwise], [rect(1500, -100, 2500, 3100)]);
    expect(regions).toHaveLength(2);
    expect(regions.reduce((s, r) => s + regionArea(r), 0)).toBeCloseTo(12e6 - 3e6, 3);
  });

  it("unions overlapping and touching rectangles into one outline", () => {
    const regions = unionPolygons([
      rect(0, 0, 2000, 1000),
      rect(2000, 0, 3000, 3000),
      rect(500, 500, 2500, 800),
    ]);
    expect(regions).toHaveLength(1);
    expect(regionArea(regions[0]!)).toBeCloseTo(2e6 + 3e6, 3);
  });

  it("finds where polygons overlap", () => {
    const regions = intersectPolygons([rect(0, 0, 2000, 2000)], [rect(1000, 1000, 3000, 3000)]);
    expect(regions.reduce((s, r) => s + regionArea(r), 0)).toBeCloseTo(1e6, 3);
    expect(intersectPolygons([rect(0, 0, 1, 1)], [rect(5, 5, 6, 6)])).toHaveLength(0);
  });

  it("keeps an island inside a hole as a region of its own", () => {
    // Non-zero winding: a clockwise ring inside makes a hole, an anticlockwise one inside that an island.
    const regions = unionPolygons([
      rect(0, 0, 100, 100),
      rect(20, 20, 80, 80).reverse(),
      rect(40, 40, 60, 60),
    ]);
    expect(regions).toHaveLength(2);
    const frame = regions.find((r) => r.holes.length === 1)!;
    const island = regions.find((r) => r.holes.length === 0)!;
    expect(regionArea(frame)).toBeCloseTo(10000 - 3600, 6);
    expect(regionArea(island)).toBeCloseTo(400, 6);
  });

  it("returns nothing for nothing", () => {
    expect(unionPolygons([])).toHaveLength(0);
    expect(subtractPolygons([rect(0, 0, 1, 1)], [rect(-1, -1, 2, 2)])).toHaveLength(0);
  });
});

describe("triangulateRegion", () => {
  it("covers a slab with two holes exactly", () => {
    const region: Region = {
      outer: rect(0, 0, 10, 10),
      holes: [rect(2, 2, 4, 4).reverse(), rect(6, 5, 8, 9).reverse()],
    };
    const result = triangulateRegion(region);
    expect(triangulatedArea(result)).toBeCloseTo(100 - 4 - 8, 9);
  });

  it("uses every ring point, even ones on a straight run", () => {
    const outer: Polygon = [
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 10],
      [5, 10],
      [0, 10],
      [0, 5],
    ];
    const result = triangulateRegion({ outer, holes: [] });
    expect(new Set(result.triangles).size).toBe(outer.length);
    expect(triangulatedArea(result)).toBeCloseTo(100, 9);
  });
});

describe("extrudeRegion", () => {
  it("makes a closed slab with a stair hole, of the right volume", () => {
    const [region] = subtractPolygons([rect(0, 0, 10000, 8000)], [rect(1000, 1000, 2000, 5000)]);
    const mesh = extrudeRegion(region!, -200, 0);
    expect(isClosedMesh(mesh.positions)).toBe(true);
    expect(meshVolume(mesh.positions)).toBeCloseTo((80e6 - 4e6) * 200, -3);
  });

  it("stays closed with points on straight runs, holes touching corners and L-shaped holes", () => {
    const lHole: Vec2[] = [
      [3000, 3000],
      [6000, 3000],
      [6000, 4000],
      [4000, 4000],
      [4000, 7000],
      [3000, 7000],
    ];
    const outer: Vec2[] = [
      [0, 0],
      [5000, 0],
      [10000, 0],
      [10000, 8000],
      [0, 8000],
    ];
    for (const regions of [
      subtractPolygons([outer], [lHole]),
      subtractPolygons([outer], [rect(0, 0, 1000, 2000), rect(9000, 6000, 10000, 8000)]),
    ]) {
      for (const region of regions) {
        const mesh = extrudeRegion(region, 0, 250);
        expect(isClosedMesh(mesh.positions)).toBe(true);
        expect(meshVolume(mesh.positions)).toBeCloseTo(regionArea(region) * 250, -3);
      }
    }
  });
});
