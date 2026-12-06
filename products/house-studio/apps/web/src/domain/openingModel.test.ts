import { describe, expect, it } from "vitest";
import { openingModel, type OpeningShape } from "./openingModel";
import { OPENING_TYPES, openingType } from "./openingTypes";

const shape: OpeningShape = { width: 900, height: 2100, depth: 200, hinge: "start", side: "left" };

describe("openingModel", () => {
  it("keeps every part of every type inside the hole's outline (plus the lining's lip)", () => {
    for (const type of OPENING_TYPES) {
      const s = { ...shape, width: type.width, height: type.height };
      const { parts } = openingModel(type, s);
      expect(parts.length, type.id).toBeGreaterThan(0);
      for (const p of parts) {
        for (const axis of [0, 2] as const) {
          const half = p.size[axis] / 2;
          const limit = axis === 0 ? s.width / 2 : s.height;
          const lo = axis === 0 ? -limit : 0;
          expect(p.center[axis] - half, `${type.id} ${p.material}`).toBeGreaterThanOrEqual(lo - 1e-6);
          expect(p.center[axis] + half, `${type.id} ${p.material}`).toBeLessThanOrEqual(limit + 1e-6);
        }
        expect(Math.abs(p.center[1]) + p.size[1] / 2).toBeLessThanOrEqual(s.depth / 2 + 60);
        expect(Math.min(...p.size)).toBeGreaterThan(0);
      }
    }
  });

  it("hangs a single door from the chosen jamb and swings it to the chosen face", () => {
    const type = openingType("door-single");
    const leaf = (s: OpeningShape) => openingModel(type, s).parts.find((p) => p.material === "leaf")!;
    expect(leaf(shape).center[1]).toBeGreaterThan(0); // flush with the left face
    expect(leaf({ ...shape, side: "right" }).center[1]).toBeLessThan(0);

    const [arc] = openingModel(type, shape).swings;
    // Hinged at the start jamb: the arc starts at the closed leaf's free edge (towards +x) and opens to +y.
    expect(arc![0]![0]).toBeGreaterThan(arc![arc!.length - 1]![0]);
    expect(arc![arc!.length - 1]![1]).toBeGreaterThan(arc![0]![1]);
    const [flipped] = openingModel(type, { ...shape, hinge: "end" }).swings;
    expect(flipped![0]![0]).toBeLessThan(flipped![flipped!.length - 1]![0]);
  });

  it("gives double doors two leaves and swings, and windows glass but no swing", () => {
    const double = openingModel(openingType("door-double"), { ...shape, width: 1500 });
    expect(double.parts.filter((p) => p.material === "leaf")).toHaveLength(2);
    expect(double.swings).toHaveLength(4); // an arc and an open leaf each
    const window = openingModel(openingType("window-casement"), { ...shape, width: 1200, height: 1200 });
    expect(window.parts.some((p) => p.material === "glass")).toBe(true);
    expect(window.swings).toHaveLength(0);
  });
});
