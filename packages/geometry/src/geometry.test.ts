import { describe, expect, it } from "vitest";
import {
  angleOf,
  area,
  centroid,
  closestPointOnSegment,
  containsPoint,
  extrudePolygon,
  fromAngle,
  intersectLines,
  intersectSegments,
  isClosedMesh,
  isSelfIntersecting,
  meshVolume,
  normalize,
  normalizeAngle,
  perp,
  perimeter,
  poleOfInaccessibility,
  projectParameter,
  removeDuplicatePoints,
  signedArea,
  toCounterClockwise,
  triangulate,
  type Polygon,
  type Vec2,
} from "./index";

const square: Polygon = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

/** An L-shaped (concave) room, 6 × 4 with a 3 × 2 notch. Area 18. */
const lShape: Polygon = [
  [0, 0],
  [6, 0],
  [6, 2],
  [3, 2],
  [3, 4],
  [0, 4],
];

function triangleArea(polygon: Polygon, indices: number[]): number {
  let sum = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [polygon[indices[i]!]!, polygon[indices[i + 1]!]!, polygon[indices[i + 2]!]!];
    const a = signedArea(tri);
    expect(a).toBeGreaterThanOrEqual(-1e-9); // every triangle counter-clockwise
    sum += a;
  }
  return sum;
}

describe("vec2", () => {
  it("normalizes, rotates and measures angles", () => {
    expect(normalize([3, 4])).toEqual([0.6, 0.8]);
    expect(normalize([0, 0])).toEqual([0, 0]);
    expect(perp([1, 0])).toEqual([-0, 1]);
    expect(angleOf([0, 2])).toBeCloseTo(Math.PI / 2);
    const v = fromAngle(Math.PI);
    expect(v[0]).toBeCloseTo(-1);
    expect(v[1]).toBeCloseTo(0);
    expect(normalizeAngle(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2);
    expect(normalizeAngle(5 * Math.PI)).toBeCloseTo(Math.PI);
  });
});

describe("lines", () => {
  it("intersects lines with parameters on both", () => {
    const hit = intersectLines([0, 0], [1, 0], [5, -5], [0, 2]);
    expect(hit?.point).toEqual([5, 0]);
    expect(hit?.s).toBeCloseTo(5);
    expect(hit?.t).toBeCloseTo(2.5);
  });

  it("returns null for parallel lines", () => {
    expect(intersectLines([0, 0], [1, 1], [0, 1], [2, 2])).toBeNull();
    expect(intersectLines([0, 0], [0, 0], [0, 1], [1, 0])).toBeNull();
  });

  it("intersects segments only within both, endpoints included", () => {
    expect(intersectSegments([0, 0], [10, 0], [5, -1], [5, 1])?.point).toEqual([5, 0]);
    expect(intersectSegments([0, 0], [10, 0], [12, -1], [12, 1])).toBeNull();
    expect(intersectSegments([0, 0], [10, 0], [10, 0], [10, 5])?.point).toEqual([10, 0]);
  });

  it("projects points onto segments, clamped", () => {
    expect(closestPointOnSegment([5, 3], [0, 0], [10, 0])).toEqual({ point: [5, 0], t: 0.5, distance: 3 });
    expect(closestPointOnSegment([-4, 3], [0, 0], [10, 0])).toEqual({ point: [0, 0], t: 0, distance: 5 });
    expect(closestPointOnSegment([1, 1], [2, 2], [2, 2]).t).toBe(0);
    expect(projectParameter([15, 3], [0, 0], [10, 0])).toBe(1.5);
  });
});

describe("polygon", () => {
  it("measures area, winding, perimeter and centroid", () => {
    expect(signedArea(square)).toBe(100);
    expect(signedArea([...square].reverse())).toBe(-100);
    expect(area(lShape)).toBe(18);
    expect(perimeter(square)).toBe(40);
    expect(centroid(square)).toEqual([5, 5]);
    expect(toCounterClockwise([...square].reverse())).toEqual(square);
  });

  it("tests containment for concave rings", () => {
    expect(containsPoint(lShape, [1, 3])).toBe(true);
    expect(containsPoint(lShape, [5, 3])).toBe(false);
    expect(containsPoint(lShape, [5, 1])).toBe(true);
  });

  it("drops duplicate and closing points", () => {
    expect(
      removeDuplicatePoints([
        [0, 0],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ]),
    ).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
  });

  it("detects self-intersection", () => {
    expect(isSelfIntersecting(square)).toBe(false);
    expect(isSelfIntersecting(lShape)).toBe(false);
    const bowtie: Polygon = [
      [0, 0],
      [10, 10],
      [10, 0],
      [0, 10],
    ];
    expect(isSelfIntersecting(bowtie)).toBe(true);
  });
});

describe("triangulate", () => {
  it("covers convex and concave rings exactly, either winding", () => {
    for (const ring of [square, lShape, [...lShape].reverse()]) {
      const indices = triangulate(ring);
      expect(indices.length).toBe((ring.length - 2) * 3);
      expect(triangleArea(ring, indices)).toBeCloseTo(area(ring));
    }
  });

  it("keeps collinear vertices as zero-area triangles", () => {
    const withMidpoints: Vec2[] = [
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 10],
      [5, 10],
      [0, 10],
    ];
    const indices = triangulate(withMidpoints);
    expect(indices.length).toBe(12);
    expect(new Set(indices).size).toBe(6);
    expect(triangleArea(withMidpoints, indices)).toBeCloseTo(100);
  });

  it("handles a comb-shaped ring with many reflex vertices", () => {
    const comb: Vec2[] = [[0, 0]];
    for (let i = 0; i < 6; i++) comb.push([i * 2 + 1, 10], [i * 2 + 2, 0]);
    comb.push([12, -2], [0, -2]);
    const ccw = toCounterClockwise(comb);
    expect(triangleArea(ccw, triangulate(ccw))).toBeCloseTo(area(ccw));
  });

  it("returns nothing for degenerate input", () => {
    expect(triangulate([])).toEqual([]);
    expect(
      triangulate([
        [0, 0],
        [1, 1],
      ]),
    ).toEqual([]);
  });
});

describe("extrudePolygon", () => {
  it("builds a closed outward-facing prism with the right volume", () => {
    const mesh = extrudePolygon(lShape, 0, 3);
    expect(meshVolume(mesh.positions)).toBeCloseTo(18 * 3);
    expect(isClosedMesh(mesh.positions)).toBe(true);
    // 4 cap triangles per cap, 2 per side edge.
    expect(mesh.positions.length / 9).toBe(4 * 2 + 6 * 2);
    expect(mesh.groups.bottom).toEqual([0, 12]);
    expect(mesh.groups.top).toEqual([12, 12]);
    expect(mesh.groups.sides).toEqual([24, 36]);
  });

  it("is winding-independent and honours a raised base", () => {
    const mesh = extrudePolygon([...square].reverse(), 100, 350);
    expect(meshVolume(mesh.positions)).toBeCloseTo(100 * 250);
    expect(Math.min(...mesh.positions.filter((_, i) => i % 3 === 2))).toBe(100);
  });

  it("gives side faces horizontal outward normals", () => {
    const mesh = extrudePolygon(square, 0, 1);
    const [start] = mesh.groups.sides;
    // First side edge runs (0,0) → (10,0): outward is -y.
    expect([...mesh.normals.slice(start * 3, start * 3 + 3)]).toEqual([0, -1, 0]);
  });

  it("returns an empty mesh for a degenerate ring", () => {
    const mesh = extrudePolygon(
      [
        [0, 0],
        [0, 0],
      ],
      0,
      1,
    );
    expect(mesh.positions.length).toBe(0);
  });
});

describe("isClosedMesh", () => {
  const prism = () => extrudePolygon(square, 0, 1).positions;

  it("rejects a surface with a missing face", () => {
    expect(isClosedMesh(prism().slice(9))).toBe(false);
  });

  it("rejects a flipped face", () => {
    const p = prism();
    // Swap two corners of the first triangle.
    const [x, y, z] = [p[3]!, p[4]!, p[5]!];
    p.set([p[6]!, p[7]!, p[8]!], 3);
    p.set([x, y, z], 6);
    expect(isClosedMesh(p)).toBe(false);
  });

  it("rejects an empty mesh", () => {
    expect(isClosedMesh(new Float32Array())).toBe(false);
  });
});

describe("poleOfInaccessibility", () => {
  it("finds the centre of a rectangle", () => {
    const [x, y] = poleOfInaccessibility([
      [0, 0],
      [4000, 0],
      [4000, 2000],
      [0, 2000],
    ]);
    expect(x).toBeCloseTo(2000, -1);
    expect(y).toBeCloseTo(1000, -1);
  });

  it("stays inside an L shape, whose centroid falls outside", () => {
    const l: Vec2[] = [
      [0, 0],
      [6000, 0],
      [6000, 1000],
      [1000, 1000],
      [1000, 6000],
      [0, 6000],
    ];
    expect(containsPoint(l, centroid(l))).toBe(false);
    const p = poleOfInaccessibility(l, 1);
    expect(containsPoint(l, p)).toBe(true);
    // In the corner square, where it can be 586 mm from the outer edges and the inner corner.
    expect(p[0]).toBeCloseTo(586, -1);
    expect(p[1]).toBeCloseTo(586, -1);
  });
});
