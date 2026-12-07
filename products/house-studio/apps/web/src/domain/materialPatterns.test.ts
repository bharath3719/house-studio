import { describe, expect, it } from "vitest";
import { libraryMaterial, MATERIAL_LIBRARY } from "./materials";
import { hashString, patternLayout, seededRandom } from "./materialPatterns";
import type { MaterialEntity } from "./schema";

const look = (id: string, patch: Partial<MaterialEntity> = {}) => ({ ...libraryMaterial(id)!, ...patch });

describe("seeded randomness", () => {
  it("repeats for a seed and stays in [0, 1)", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const values = Array.from({ length: 100 }, () => a());
    expect(values).toEqual(Array.from({ length: 100 }, () => b()));
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(hashString("oak")).toBe(hashString("oak"));
    expect(hashString("oak")).not.toBe(hashString("ash"));
  });
});

describe("patternLayout", () => {
  it("lays every library material out the same way each time", () => {
    for (const m of MATERIAL_LIBRARY) {
      const layout = patternLayout(m);
      expect(patternLayout(m), m.id).toEqual(layout);
      expect(layout.units.length, m.id).toBeGreaterThan(0);
      expect(layout.units.length, m.id).toBeLessThanOrEqual(2500);
      expect(layout.width, m.id).toBeGreaterThan(0);
      expect(layout.height, m.id).toBeGreaterThan(0);
      for (const u of layout.units) expect(Math.abs(u.tone), m.id).toBeLessThanOrEqual(1);
    }
  });

  it("is one unit for a plain material", () => {
    const layout = patternLayout(look("paint-white"));
    expect(layout.units).toHaveLength(1);
    expect([layout.width, layout.height]).toEqual([600, 600]);
  });

  it("grids tiles in cells of tile plus joint", () => {
    const layout = patternLayout(look("tile-porcelain-grey", { patternSize: [600, 600], jointWidth: 3 }));
    expect(layout.width % 603).toBe(0);
    expect(layout.height % 603).toBe(0);
    expect(layout.units).toHaveLength((layout.width / 603) * (layout.height / 603));
    expect(layout.units[0]).toMatchObject({ x: 1.5, y: 1.5, w: 600, h: 600 });
  });

  it("offsets every other brick course by half a brick, over an even number of courses", () => {
    const layout = patternLayout(look("brick"));
    const cellU = 215 + 10;
    const cellV = 65 + 10;
    const rows = layout.height / cellV;
    expect(rows % 2).toBe(0);
    const firstOf = (row: number) => layout.units.find((u) => Math.abs(u.y - (row * cellV + 5)) < 1e-6)!;
    expect(firstOf(0).x).toBeCloseTo(5);
    expect(firstOf(1).x).toBeCloseTo(cellU / 2 + 5);
  });

  it("fills each course of stone exactly across the repeat", () => {
    const m = look("stone-fieldstone");
    const layout = patternLayout(m);
    const rows = new Map<number, number>();
    for (const u of layout.units) rows.set(u.y, (rows.get(u.y) ?? 0) + u.w + m.jointWidth);
    for (const total of rows.values()) expect(total).toBeCloseTo(layout.width, 3);
  });

  it("keeps tiny mosaics to a bounded number of units", () => {
    const layout = patternLayout(look("tile-mosaic-blue", { patternSize: [5, 5], jointWidth: 1 }));
    expect(layout.units.length).toBeLessThanOrEqual(2500);
    expect(layout.units.length).toBeGreaterThan(100);
  });

  it("changes when the look changes", () => {
    const a = patternLayout(look("wood-oak"));
    const b = patternLayout(look("wood-oak", { patternSize: [1800, 150] }));
    expect(b).not.toEqual(a);
  });
});
