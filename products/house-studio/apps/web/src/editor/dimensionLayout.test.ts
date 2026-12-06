import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { dimensionGeometry } from "../domain/dimensions";
import { hitsDimension, layoutDimension } from "./dimensionLayout";

/** A plan view at 0.1 px/mm, y up, origin at (100, 500). */
const project = (p: Vec2) => ({ x: 100 + p[0] * 0.1, y: 500 - p[1] * 0.1 });

describe("layoutDimension", () => {
  it("draws a dimension below a wall with its value under the line", () => {
    const g = dimensionGeometry({ angle: 0, offset: -800 }, [-100, -100], [5100, -100]);
    const layout = layoutDimension(g, project)!;
    expect(layout.a).toEqual({ x: 90, y: 590 });
    expect(layout.b.x).toBeCloseTo(610);
    expect(layout.extensions).toHaveLength(2);
    expect(layout.ticks).toHaveLength(2);
    expect(layout.angle).toBeCloseTo(0);
    // Away from the measured points: further down the screen.
    expect(layout.label.y).toBeGreaterThan(590);
    expect(layout.label.x).toBeCloseTo(350);
  });

  it("turns vertical values to read bottom to top", () => {
    for (const offset of [600, -600]) {
      const up = layoutDimension(
        dimensionGeometry({ angle: Math.PI / 2, offset }, [0, 0], [0, 4000]),
        project,
      )!;
      const down = layoutDimension(
        dimensionGeometry({ angle: -Math.PI / 2, offset }, [0, 4000], [0, 0]),
        project,
      )!;
      expect(up.angle).toBeCloseTo(-90);
      expect(down.angle).toBeCloseTo(-90);
    }
  });

  it("keeps sloped values reading left to right", () => {
    const g = dimensionGeometry({ angle: Math.PI * 0.75, offset: 300 }, [3000, 0], [0, 3000]);
    const { angle } = layoutDimension(g, project)!;
    expect(angle).toBeGreaterThanOrEqual(-90);
    expect(angle).toBeLessThan(90);
  });

  it("skips dimensions too short to see", () => {
    expect(layoutDimension(dimensionGeometry({ angle: 0, offset: 0 }, [0, 0], [5, 0]), project)).toBeNull();
  });
});

describe("hitsDimension", () => {
  const layout = layoutDimension(
    dimensionGeometry({ angle: 0, offset: -800 }, [-100, -100], [5100, -100]),
    project,
  )!;

  it("hits the line and the value, and nothing far away", () => {
    expect(hitsDimension(layout, { x: 300, y: 593 })).toBe(true);
    expect(hitsDimension(layout, { x: layout.label.x + 20, y: layout.label.y + 4 })).toBe(true);
    expect(hitsDimension(layout, { x: 300, y: 560 })).toBe(false);
    expect(hitsDimension(layout, { x: 700, y: 590 })).toBe(false);
  });
});
