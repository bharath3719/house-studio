import { describe, expect, it } from "vitest";
import { area, signedArea, type Vec2 } from "./index";
import { silhouette } from "./silhouette";

/** Two triangles covering a rectangle. */
const rect = (x0: number, y0: number, x1: number, y1: number) => [
  x0,
  y0,
  x1,
  y0,
  x1,
  y1,
  x0,
  y0,
  x1,
  y1,
  x0,
  y1,
];

const bounds = (ring: readonly Vec2[]) => ({
  minX: Math.min(...ring.map((p) => p[0])),
  maxX: Math.max(...ring.map((p) => p[0])),
  minY: Math.min(...ring.map((p) => p[1])),
  maxY: Math.max(...ring.map((p) => p[1])),
});

describe("silhouette", () => {
  it("outlines a rectangle with four corners, counter-clockwise, within a cell of it", () => {
    const rings = silhouette(rect(0, 0, 2000, 1000));
    expect(rings).toHaveLength(1);
    const ring = rings[0]!;
    expect(signedArea(ring)).toBeGreaterThan(0);
    expect(ring.length).toBeLessThanOrEqual(8);
    const b = bounds(ring);
    const cell = 2000 / 160;
    expect(b.minX).toBeGreaterThanOrEqual(-cell - 1e-6);
    expect(b.minX).toBeLessThanOrEqual(0.5);
    expect(b.maxX).toBeGreaterThanOrEqual(1999.5);
    expect(b.maxX).toBeLessThanOrEqual(2000 + cell + 1e-6);
    expect(area(ring)).toBeGreaterThan(2000 * 1000 * 0.98);
    expect(area(ring)).toBeLessThan(2000 * 1000 * 1.06);
  });

  it("follows an L, and keeps separate parts apart", () => {
    const l = silhouette([...rect(0, 0, 2000, 600), ...rect(0, 600, 600, 1600)]);
    expect(l).toHaveLength(1);
    expect(area(l[0]!)).toBeGreaterThan((2000 * 600 + 600 * 1000) * 0.97);
    expect(area(l[0]!)).toBeLessThan((2000 * 600 + 600 * 1000) * 1.08);
    expect(l[0]!.length).toBeLessThanOrEqual(10);
    const two = silhouette([...rect(0, 0, 500, 500), ...rect(1500, 0, 2000, 500)]);
    expect(two).toHaveLength(2);
  });

  it("keeps a hole as a clockwise ring", () => {
    // A frame 1000 square with a 600 square hole.
    const frame = [
      ...rect(0, 0, 1000, 200),
      ...rect(0, 800, 1000, 1000),
      ...rect(0, 200, 200, 800),
      ...rect(800, 200, 1000, 800),
    ];
    const rings = silhouette(frame);
    expect(rings).toHaveLength(2);
    const [outer, hole] = [...rings].sort((a, b) => area(b) - area(a));
    expect(signedArea(outer!)).toBeGreaterThan(0);
    expect(signedArea(hole!)).toBeLessThan(0);
    expect(area(hole!)).toBeGreaterThan(600 * 600 * 0.9);
  });

  it("counts triangles seen edge on, like an upright panel", () => {
    // A vertical sheet seen from above is a line: a triangle with no area.
    const rings = silhouette([0, 0, 1000, 0, 500, 0, 0, 0, 0, 400, 0, 200]);
    expect(rings.length).toBeGreaterThan(0);
    const b = bounds(rings.flat());
    expect(b.maxX).toBeGreaterThan(990);
    expect(b.maxY).toBeGreaterThan(390);
  });

  it("returns nothing for no triangles or a single point", () => {
    expect(silhouette([])).toEqual([]);
    expect(silhouette([5, 5, 5, 5, 5, 5])).toEqual([]);
  });

  it("drops specks smaller than the minimum area", () => {
    const rings = silhouette([...rect(0, 0, 2000, 2000), ...rect(2500, 0, 2502, 2)]);
    expect(rings).toHaveLength(1);
  });
});
