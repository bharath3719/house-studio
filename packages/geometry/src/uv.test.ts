import { describe, expect, it } from "vitest";
import { planarUVs } from "./uv";

/** One triangle's three vertices, each with the same normal. */
function triangle(points: [number, number, number][], normal: [number, number, number]) {
  return { positions: points.flat(), normals: [normal, normal, normal].flat() };
}

const pairs = (uvs: Float32Array) =>
  Array.from({ length: uvs.length / 2 }, (_, i) => [uvs[i * 2]!, uvs[i * 2 + 1]!]);

describe("planarUVs", () => {
  it("maps level faces to plan x and y in metres, mirrored on faces looking down", () => {
    const up = triangle(
      [
        [0, 0, 100],
        [2000, 0, 100],
        [0, 3000, 100],
      ],
      [0, 0, 1],
    );
    expect(pairs(planarUVs(up.positions, up.normals))).toEqual([
      [0, 0],
      [2, 0],
      [0, 3],
    ]);
    const down = triangle(
      [
        [0, 0, 0],
        [0, 3000, 0],
        [2000, 0, 0],
      ],
      [0, 0, -1],
    );
    expect(pairs(planarUVs(down.positions, down.normals))).toEqual([
      [0, -0],
      [0, -3],
      [2, -0],
    ]);
  });

  it("runs u along an upright face, to the right seen from in front, and v straight up", () => {
    // Facing -y (seen from the south): right is +x.
    const south = triangle(
      [
        [1000, 0, 0],
        [3000, 0, 0],
        [1000, 0, 2500],
      ],
      [0, -1, 0],
    );
    const [a, b, c] = pairs(planarUVs(south.positions, south.normals));
    expect(b![0]! - a![0]!).toBeCloseTo(2);
    expect(c![1]! - a![1]!).toBeCloseTo(2.5);
    expect(c![0]).toBeCloseTo(a![0]!);
    // Facing +x (seen from the east): right is +y.
    const east = triangle(
      [
        [0, 0, 0],
        [0, 1000, 0],
        [0, 0, 1000],
      ],
      [1, 0, 0],
    );
    const [p, q, r] = pairs(planarUVs(east.positions, east.normals));
    expect(q![0]! - p![0]!).toBeCloseTo(1);
    expect(r![1]! - p![1]!).toBeCloseTo(1);
  });

  it("runs v up the slope of a sloping face, so courses stay level", () => {
    const k = Math.SQRT1_2;
    // A 45° roof plane rising to the north: z = y.
    const slope = triangle(
      [
        [0, 0, 0],
        [1000, 0, 0],
        [0, 1000, 1000],
      ],
      [0, -k, k],
    );
    const [a, b, c] = pairs(planarUVs(slope.positions, slope.normals));
    expect(b![1]).toBeCloseTo(a![1]!); // along the eaves: level
    expect(b![0]! - a![0]!).toBeCloseTo(1);
    expect(c![1]! - a![1]!).toBeCloseTo(Math.SQRT2); // up the slope: its true length
  });

  it("takes a unit and normalises normals", () => {
    const up = triangle(
      [
        [0, 0, 0],
        [500, 0, 0],
        [0, 500, 0],
      ],
      [0, 0, 7],
    );
    expect(pairs(planarUVs(up.positions, up.normals, 500))).toEqual([
      [0, 0],
      [1, 0],
      [0, 1],
    ]);
  });
});
