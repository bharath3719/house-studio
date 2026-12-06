import { describe, expect, it } from "vitest";
import {
  isSelfIntersecting,
  signedArea,
  straightSkeleton,
  type Polygon,
  type StraightSkeleton,
  type Vec2,
} from "./index";

const rect = (w: number, h: number): Polygon => [
  [0, 0],
  [w, 0],
  [w, h],
  [0, h],
];

/** An L: 10 × 10 less a 6 × 6 corner. */
const lShape: Polygon = [
  [0, 0],
  [10, 0],
  [10, 4],
  [4, 4],
  [4, 10],
  [0, 10],
];

/** Seeded generator, so failures repeat. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * Checks what makes a skeleton a roof: one face per edge starting with that edge, faces that tile the
 * polygon without overlapping, and every node of a face on that face's plane (its distance in from
 * the edge's line is the edge's weight times its time).
 */
function expectValid(polygon: Polygon, weights: readonly number[], skeleton: StraightSkeleton | null) {
  expect(skeleton, "a skeleton").not.toBeNull();
  const { nodes, faces } = skeleton!;
  const n = polygon.length;
  const size = Math.max(...polygon.flat().map(Math.abs), 1);
  const tol = size * 1e-6;
  expect(faces).toHaveLength(n);
  let total = 0;
  faces.forEach((face, e) => {
    expect(face.edge).toBe(e);
    expect(face.nodes.slice(0, 2)).toEqual([e, (e + 1) % n]);
    const a = polygon[e]!;
    const b = polygon[(e + 1) % n]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const normal: Vec2 = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    for (const k of face.nodes) {
      const { point, time } = nodes[k]!;
      const inward = normal[0] * (point[0] - a[0]) + normal[1] * (point[1] - a[1]);
      expect(Math.abs(inward - weights[e]! * time), `node ${k} on face ${e}'s plane`).toBeLessThan(tol);
      expect(time).toBeGreaterThanOrEqual(-tol);
    }
    const area = signedArea(face.nodes.map((k) => nodes[k]!.point));
    expect(area, `face ${e} counter-clockwise`).toBeGreaterThan(-tol * size);
    if (weights[e] === 0) expect(Math.abs(area)).toBeLessThan(tol * size);
    total += area;
  });
  expect(Math.abs(total - signedArea(polygon))).toBeLessThan(tol * size * n);
}

const maxTime = (s: StraightSkeleton) => Math.max(...s.nodes.map((node) => node.time));
const apexes = (s: StraightSkeleton) => s.nodes.filter((node) => node.time > 0);

describe("straightSkeleton", () => {
  it("turns a square into a pyramid", () => {
    const square = rect(8, 8);
    const s = straightSkeleton(square);
    expectValid(square, [1, 1, 1, 1], s);
    expect(apexes(s!)).toEqual([{ point: [4, 4], time: 4 }]);
    expect(s!.faces.every((f) => f.nodes.length === 3)).toBe(true);
  });

  it("gives a rectangle a hip roof with a ridge along its length", () => {
    const s = straightSkeleton(rect(10, 8))!;
    expectValid(rect(10, 8), [1, 1, 1, 1], s);
    const ridge = apexes(s)
      .map((node) => node.point)
      .sort((a, b) => a[0] - b[0]);
    expect(ridge).toEqual([
      [4, 4],
      [6, 4],
    ]);
    expect(maxTime(s)).toBeCloseTo(4);
    // Two trapezoids along the long sides, two triangles at the ends.
    expect(s.faces.map((f) => f.nodes.length)).toEqual([4, 3, 4, 3]);
  });

  it("gives gable ends to edges of weight 0", () => {
    const weights = [1, 0, 1, 0];
    const s = straightSkeleton(rect(10, 8), weights)!;
    expectValid(rect(10, 8), weights, s);
    const ridge = apexes(s)
      .map((node) => node.point)
      .sort((a, b) => a[0] - b[0]);
    expect(ridge).toEqual([
      [0, 4],
      [10, 4],
    ]);
    // The gable ends stand upright: triangles in elevation, flat in plan.
    expect(s.faces[1]!.nodes).toHaveLength(3);
    expect(signedArea(s.faces[0]!.nodes.map((k) => s.nodes[k]!.point))).toBeCloseTo(40);
  });

  it("slopes a shed roof from one edge up to the opposite one", () => {
    const weights = [2, 0, 0, 0];
    const s = straightSkeleton(rect(10, 8), weights)!;
    expectValid(rect(10, 8), weights, s);
    expect(maxTime(s)).toBeCloseTo(4);
    expect(signedArea(s.faces[0]!.nodes.map((k) => s.nodes[k]!.point))).toBeCloseTo(80);
  });

  it("makes a valley at an L's inside corner", () => {
    const s = straightSkeleton(lShape)!;
    expectValid(
      lShape,
      lShape.map(() => 1),
      s,
    );
    expect(maxTime(s)).toBeCloseTo(2);
    // The inside corner's path runs diagonally in to where the two wings' ridges meet.
    const valley = s.arcs.find((a) => a.from === 3 || a.to === 3)!;
    const end = s.nodes[valley.from === 3 ? valley.to : valley.from]!;
    expect(end.point).toEqual([2, 2]);
    expect(end.time).toBeCloseTo(2);
  });

  it("splits a T where its stem meets the bar", () => {
    const t: Polygon = [
      [4, 0],
      [6, 0],
      [6, 6],
      [10, 6],
      [10, 8],
      [0, 8],
      [0, 6],
      [4, 6],
    ];
    expectValid(
      t,
      t.map(() => 1),
      straightSkeleton(t),
    );
  });

  it("handles a plus where every arm closes at once", () => {
    const plus: Polygon = [
      [2, 0],
      [4, 0],
      [4, 2],
      [6, 2],
      [6, 4],
      [4, 4],
      [4, 6],
      [2, 6],
      [2, 4],
      [0, 4],
      [0, 2],
      [2, 2],
    ];
    const s = straightSkeleton(plus)!;
    expectValid(
      plus,
      plus.map(() => 1),
      s,
    );
    expect(maxTime(s)).toBeCloseTo(1);
  });

  it("handles a U, an arm narrower than the rest, and gables on an L", () => {
    const u: Polygon = [
      [0, 0],
      [9, 0],
      [9, 7],
      [6, 7],
      [6, 3],
      [3, 3],
      [3, 7],
      [0, 7],
    ];
    expectValid(
      u,
      u.map(() => 1),
      straightSkeleton(u),
    );
    const arm: Polygon = [
      [0, 0],
      [10, 0],
      [10, 10],
      [6, 10],
      [6, 15],
      [5, 15],
      [5, 10],
      [0, 10],
    ];
    expectValid(
      arm,
      arm.map(() => 1),
      straightSkeleton(arm),
    );
    const gables = [1, 0, 1, 1, 0, 1];
    expectValid(lShape, gables, straightSkeleton(lShape, gables));
  });

  it("works at house sizes in millimetres, with any pitch", () => {
    const house = lShape.map(([x, y]) => [x * 1234.5 + 50_000, y * 987.6 - 20_000] as Vec2);
    const cot30 = 1 / Math.tan(Math.PI / 6);
    expectValid(
      house,
      house.map(() => cot30),
      straightSkeleton(
        house,
        house.map(() => cot30),
      ),
    );
  });

  it("refuses clockwise rings, repeated points and all-zero weights", () => {
    expect(straightSkeleton([...rect(4, 4)].reverse())).toBeNull();
    expect(
      straightSkeleton([
        [0, 0],
        [4, 0],
        [4, 0],
        [4, 4],
      ]),
    ).toBeNull();
    expect(straightSkeleton(rect(4, 4), [0, 0, 0, 0])).toBeNull();
  });

  it("stays valid over random stepped outlines, where many corners meet at once", () => {
    const rand = random(7);
    for (let trial = 0; trial < 300; trial++) {
      // A row of columns on a common base, each a whole number of metres wide and tall.
      const columns = 2 + Math.floor(rand() * 6);
      const top: Vec2[] = [];
      let x = 0;
      for (let c = 0; c < columns; c++) {
        const width = 1000 * (1 + Math.floor(rand() * 4));
        const height = 1000 * (2 + Math.floor(rand() * 6));
        top.push([x, height], [x + width, height]);
        x += width;
      }
      const ring: Vec2[] = [[0, 0], [x, 0], ...top.reverse()];
      // Drop corners in the middle of straight runs (columns of equal height).
      const polygon = ring.filter((p, i) => {
        const a = ring[(i + ring.length - 1) % ring.length]!;
        const b = ring[(i + 1) % ring.length]!;
        return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-9;
      });
      const weights = polygon.map(() => (rand() < 0.15 ? 0 : 0.5 + rand()));
      if (!weights.some((w) => w > 0)) weights[0] = 1;
      const uniform = polygon.map(() => 1);
      expectValid(polygon, uniform, straightSkeleton(polygon, uniform));
      expectValid(polygon, weights, straightSkeleton(polygon, weights));
    }
  });

  it("is right or null when gables meet inside corners, and nearly upright gables always work", () => {
    const rand = random(5);
    let nulls = 0;
    for (let trial = 0; trial < 300; trial++) {
      const n = 4 + Math.floor(rand() * 10);
      const angles = Array.from({ length: n }, () => rand() * Math.PI * 2).sort((a, b) => a - b);
      const polygon: Vec2[] = angles.map((a) => {
        const r = 3000 + rand() * 7000;
        return [Math.cos(a) * r, Math.sin(a) * r];
      });
      if (signedArea(polygon) <= 0 || isSelfIntersecting(polygon)) continue;
      const weights = polygon.map(() => (rand() < 0.4 ? 0 : 1));
      if (!weights.some((w) => w > 0)) weights[0] = 1;
      const s = straightSkeleton(polygon, weights);
      if (s) expectValid(polygon, weights, s);
      else {
        nulls++;
        const nearly = weights.map((w) => (w === 0 ? 1e-5 : w));
        expectValid(polygon, nearly, straightSkeleton(polygon, nearly));
      }
    }
    expect(nulls).toBeLessThan(30);
  });

  it("stays valid over random star-shaped outlines", () => {
    const rand = random(11);
    for (let trial = 0; trial < 300; trial++) {
      const n = 3 + Math.floor(rand() * 12);
      const angles = Array.from({ length: n }, () => rand() * Math.PI * 2).sort((a, b) => a - b);
      const polygon: Vec2[] = angles.map((a) => {
        const r = 3000 + rand() * 7000;
        return [Math.cos(a) * r, Math.sin(a) * r];
      });
      if (signedArea(polygon) <= 0 || isSelfIntersecting(polygon)) continue;
      const weights = polygon.map(() => 0.3 + rand() * 2);
      expectValid(polygon, weights, straightSkeleton(polygon, weights));
    }
  });
});
