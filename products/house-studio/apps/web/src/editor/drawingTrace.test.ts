import { describe, expect, it } from "vitest";
import { findWalls, LineworkIndex, type Segment } from "../domain/linework";
import { traceLinework } from "./drawingTrace";
import type { DrawingAnalysis } from "./underlayDrawings";

const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: [x0, y0], b: [x1, y1] });
const rect = (x0: number, y0: number, x1: number, y1: number): Segment[] => [
  seg(x0, y0, x1, y0),
  seg(x1, y0, x1, y1),
  seg(x1, y1, x0, y1),
  seg(x0, y1, x0, y0),
];

/** A 6 × 4 m room of 200 mm walls round (0, 0) to (6000, 4000), and a table drawn inside it. */
function analysis(): DrawingAnalysis {
  const walls = [...rect(-100, -100, 6100, 4100), ...rect(100, 100, 5900, 3900)];
  const table = rect(2000, 1500, 3200, 2400);
  return {
    index: new LineworkIndex([...walls, ...table]),
    walls: findWalls(walls),
    wallLayers: ["A-WALL"],
  };
}

describe("traceLinework", () => {
  const a = analysis();
  it("takes a wall's centreline corner from inside the junction", () => {
    const hit = traceLinework(a, [40, -30], 60);
    expect(hit?.kind).toBe("corner");
    expect(hit?.point[0]).toBeCloseTo(0, 6);
    expect(hit?.point[1]).toBeCloseTo(0, 6);
    expect(hit?.thickness).toBeCloseTo(200, 6);
    expect(hit?.other).toBeDefined();
  });
  it("takes a face corner exactly when the pointer is on it", () => {
    const hit = traceLinework(a, [-96, -103], 60);
    expect(hit?.kind).toBe("point");
    expect(hit?.point).toEqual([-100, -100]);
    expect(hit?.thickness).toBeUndefined();
  });
  it("takes the centreline from anywhere inside a wall", () => {
    const hit = traceLinework(a, [3000, 70], 20);
    expect(hit?.kind).toBe("centre");
    expect(hit?.point[0]).toBeCloseTo(3000);
    expect(hit?.point[1]).toBeCloseTo(0);
  });
  it("takes points and lines of other linework exactly", () => {
    expect(traceLinework(a, [2005, 1497], 20)).toMatchObject({ kind: "point", point: [2000, 1500] });
    const line = traceLinework(a, [2600, 1510], 20);
    expect(line?.kind).toBe("line");
    expect(line?.point).toEqual([2600, 1500]);
    expect(traceLinework(a, [1000, 1000], 20)).toBeNull();
  });
});
