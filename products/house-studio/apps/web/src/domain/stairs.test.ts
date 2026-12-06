import { isClosedMesh, meshVolume, signedArea, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { createLevel, type StairEntity } from "./schema";
import {
  flippedStair,
  stairGeometry,
  stairMesh,
  stairPlanLines,
  stairRise,
  stairRisersFor,
  stairSolids,
  stairWarnings,
  turnedStair,
  type StairGeometry,
  type StairParams,
} from "./stairs";

const base: StairParams = {
  shape: "straight",
  start: [0, 0],
  angle: 0,
  side: "left",
  width: 900,
  risers: 17,
  going: 250,
  split: 8,
  gap: 100,
  rise: 2900,
};

const geometry = (patch: Partial<StairParams> = {}): StairGeometry => {
  const g = stairGeometry({ ...base, ...patch });
  if (!g) throw new Error("no stair");
  return g;
};

/** The same ring of points, from whichever point each starts, within 1 µm. */
function sameRing(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  if (a.length !== b.length) return false;
  const close = (p: Vec2, q: Vec2) => Math.abs(p[0] - q[0]) < 1e-3 && Math.abs(p[1] - q[1]) < 1e-3;
  const start = b.findIndex((p) => close(p, a[0]!));
  return start >= 0 && a.every((p, i) => close(p, b[(start + i) % b.length]!));
}

/** Area of the triangles in one surface's runs, measured in plan. */
function planArea(mesh: ReturnType<typeof stairMesh>, surface: "tread" | "body"): number {
  let sum = 0;
  for (const g of mesh.groups) {
    if (g.surface !== surface) continue;
    for (let v = g.start; v < g.start + g.count; v += 3) {
      const p = (k: number): Vec2 => [mesh.positions[(v + k) * 3]!, mesh.positions[(v + k) * 3 + 1]!];
      sum += Math.abs(signedArea([p(0), p(1), p(2)]));
    }
  }
  return sum;
}

describe("stair rise and risers", () => {
  it("climbs to the floor of the level above, or the level's own height on top", () => {
    const ground = createLevel({ id: "g", elevation: 0, height: 2900 });
    const first = createLevel({ id: "f", elevation: 3100, height: 2800 });
    expect(stairRise([first, ground], "g")).toBe(3100);
    expect(stairRise([first, ground], "f")).toBe(2800);
    expect(stairRise([ground], "missing")).toBe(0);
  });

  it("gives new stairs as few risers as keep each under 180 mm", () => {
    expect(stairRisersFor(2900)).toBe(17);
    expect(stairRisersFor(2700)).toBe(15);
    expect(stairRisersFor(100)).toBe(2);
  });
});

describe("stair layout", () => {
  it("lays a straight flight out from its foot, on the side it is set to", () => {
    const left = geometry();
    expect(left.riser).toBeCloseTo(2900 / 17, 9);
    expect(left.length).toBeCloseTo(16 * 250, 9);
    expect(left.pitch).toBeCloseTo(Math.atan2(2900 / 17, 250), 9);
    expect(
      sameRing(left.outline, [
        [0, 0],
        [4000, 0],
        [4000, 900],
        [0, 900],
      ]),
    ).toBe(true);
    expect(left.walkLine).toEqual([
      [0, 450],
      [4000, 450],
    ]);
    const right = geometry({ side: "right", angle: Math.PI / 2, start: [1000, 0] });
    expect(signedArea(right.outline)).toBeGreaterThan(0);
    expect(
      sameRing(right.outline, [
        [1000, 0],
        [1900, 0],
        [1900, 4000],
        [1000, 4000],
      ]),
    ).toBe(true);
  });

  it("turns an L at a square landing, after the risers up to it", () => {
    const l = geometry({ shape: "L" });
    expect(l.flights).toHaveLength(2);
    expect(l.landing!.height).toBeCloseTo((8 * 2900) / 17, 9);
    expect(
      sameRing(l.landing!.polygon, [
        [1750, 0],
        [2650, 0],
        [2650, 900],
        [1750, 900],
      ]),
    ).toBe(true);
    expect(signedArea(l.outline)).toBeCloseTo(1750 * 900 + 900 * 900 + 900 * 2000, 0);
    expect(l.outline).toHaveLength(6);
    const second = l.flights[1]!;
    expect(second.origin[0]).toBeCloseTo(2650, 9);
    expect(second.origin[1]).toBeCloseTo(900, 9);
    expect(second.dir[1]).toBeCloseTo(1, 9);
    expect(second.across[0]).toBeCloseTo(-1, 9);
    expect(second.onFloor).toBe(false);
    expect(l.walkLine.at(-1)).toEqual([2200, 2900]);
    // Turning right mirrors it across the first flight's outer side.
    const r = geometry({ shape: "L", side: "right" });
    expect(sameRing(r.outline, l.outline.map(([x, y]): Vec2 => [x, -y]).reverse())).toBe(true);
  });

  it("brings a U back beside the first flight, with the gap between them in its footprint", () => {
    const u = geometry({ shape: "U" });
    expect(signedArea(u.outline)).toBeCloseTo(2650 * 1900 + 250 * 900, 0);
    expect(
      sameRing(u.landing!.polygon, [
        [1750, 0],
        [2650, 0],
        [2650, 1900],
        [1750, 1900],
      ]),
    ).toBe(true);
    expect(u.flights[1]!.dir[0]).toBeCloseTo(-1, 9);
    expect(u.walkLine.at(-1)).toEqual([-250, 1450]);
    // Equal flights make a plain rectangle.
    const even = geometry({ shape: "U", risers: 16, split: 8 });
    expect(even.outline).toHaveLength(4);
  });

  it("keeps the landing's place in range and refuses sizes that can't make a stair", () => {
    expect(geometry({ shape: "L", split: 0 }).split).toBe(1);
    expect(geometry({ shape: "L", split: 40 }).split).toBe(16);
    expect(stairGeometry({ ...base, risers: 1 })).toBeNull();
    expect(stairGeometry({ ...base, width: 10 })).toBeNull();
    expect(stairGeometry({ ...base, going: 0 })).toBeNull();
    expect(stairGeometry({ ...base, rise: 0 })).toBeNull();
  });
});

describe("stair solids", () => {
  const cases: [string, Partial<StairParams>][] = [
    ["straight", {}],
    ["straight, right, turned", { side: "right", angle: 2.1, start: [512.5, -340] }],
    ["L", { shape: "L" }],
    ["L right, uneven", { shape: "L", side: "right", split: 4, angle: -0.7 }],
    ["U", { shape: "U" }],
    ["U, no gap, one riser to the landing", { shape: "U", gap: 0, split: 1 }],
    ["two risers", { risers: 2, rise: 400 }],
  ];
  for (const [name, patch] of cases) {
    it(`builds closed solids of positive volume: ${name}`, () => {
      const solids = stairSolids(geometry(patch));
      expect(solids.length).toBeGreaterThan(0);
      for (const solid of solids) {
        expect(isClosedMesh(solid.positions)).toBe(true);
        expect(meshVolume(solid.positions)).toBeGreaterThan(0);
      }
    });
  }

  it("tops each step and the landing with tread, and nothing else", () => {
    const straight = stairMesh(geometry());
    expect(planArea(straight, "tread")).toBeCloseTo(16 * 250 * 900, -2);
    const l = stairMesh(geometry({ shape: "L" }));
    expect(planArea(l, "tread")).toBeCloseTo((7 + 8) * 250 * 900 + 900 * 900, -2);
  });

  it("gives a flight the volume of its steps and waist", () => {
    // Two risers of 200 on 250 treads: one step block plus the waist under it, cut off at the floor.
    const [solid] = stairSolids(geometry({ risers: 2, rise: 400 }));
    const slope = 200 / 250;
    const waist = 150 / Math.cos(Math.atan(slope));
    const toe = waist / slope;
    // Profile: (0,0) (0,200) (250,200) (250,400) (250, 250·0.8 − waist) (toe, 0).
    const profile: Vec2[] = [
      [0, 0],
      [0, 200],
      [250, 200],
      [250, 400],
      [250, 200 - waist],
      [toe, 0],
    ];
    expect(meshVolume(solid!.positions)).toBeCloseTo(Math.abs(signedArea(profile)) * 900, -3);
  });
});

describe("stair plan lines", () => {
  it("draws risers solid up to the cut and dashed above, with a break line where it passes", () => {
    const lines = stairPlanLines(geometry(), 1200);
    // Risers of 170.6: the seventh tops out at 1194, the eighth at 1365.
    const across = (l: readonly Vec2[]) => l.length === 2 && Math.abs(l[0]![0] - l[1]![0]) < 1e-6;
    expect(lines.solid.filter(across)).toHaveLength(7);
    expect(lines.hidden.filter(across)).toHaveLength(10);
    // Each side splits at 1750 mm, the eighth riser.
    expect(lines.hidden.some((l) => l[0]![0] === 1750 && l[1]![0] === 4000 && l[0]![1] === 0)).toBe(true);
    // The break runs diagonally across the last tread under the cut.
    expect(lines.solid.some((l) => l.length === 2 && l[0]![0] === 1500 && l[1]![0] === 1750)).toBe(true);
  });

  it("draws the whole stair solid when seen from above, with its walking line and arrow", () => {
    const lines = stairPlanLines(geometry({ shape: "U" }), Infinity);
    expect(lines.hidden).toHaveLength(0);
    expect(lines.solid.some((l) => l.length === 4 && l[3]![0] === -250)).toBe(true);
    const arrow = lines.solid.find((l) => l.length === 3 && l[1]![0] === -250);
    expect(arrow).toBeDefined();
  });
});

describe("stair checks and edits", () => {
  it("warns about steep or cramped steps only", () => {
    expect(stairWarnings(geometry())).toEqual([]);
    const steep = stairWarnings(geometry({ risers: 14, going: 200 }));
    expect(steep.map((w) => w.kind)).toEqual(["going", "pitch"]);
    expect(stairWarnings(geometry({ risers: 12 })).map((w) => w.kind)).toEqual(["riser", "pitch", "stride"]);
  });

  it("turns about the middle of its footprint, back to where it was after four quarter turns", () => {
    const stair: Pick<StairEntity, "start" | "angle"> = { start: [100, 200], angle: 0.3 };
    let s = stair;
    for (let i = 0; i < 4; i++) s = turnedStair(s, geometry(s).outline, Math.PI / 2);
    expect(s.start[0]).toBeCloseTo(100, 6);
    expect(s.start[1]).toBeCloseTo(200, 6);
    expect(s.angle).toBeCloseTo(0.3, 9);
    // Half a turn of a straight stair keeps its footprint but runs it the other way.
    const half = turnedStair(stair, geometry(stair).outline, Math.PI);
    expect(sameRing(geometry(half).outline, geometry(stair).outline)).toBe(true);
    expect(geometry(half).walkLine[0]).not.toEqual(geometry(stair).walkLine[0]);
  });

  it("flips an L about its first flight, so it turns the other way, and back", () => {
    const l: StairParams = { ...base, shape: "L", angle: 0.4, start: [300, -200] };
    const flipped = { ...l, ...flippedStair(l) };
    const a = geometry(l).flights[0]!;
    const b = geometry(flipped).flights[0]!;
    // The first flight covers the same ground, measured from its other side.
    const far = (f: typeof a): Vec2 => [f.origin[0] + f.across[0] * 900, f.origin[1] + f.across[1] * 900];
    expect(b.origin[0]).toBeCloseTo(far(a)[0], 6);
    expect(b.origin[1]).toBeCloseTo(far(a)[1], 6);
    expect(flipped.side).toBe("right");
    const back = { ...flipped, ...flippedStair(flipped) };
    expect(back.start[0]).toBeCloseTo(300, 6);
    expect(back.start[1]).toBeCloseTo(-200, 6);
    expect(back.side).toBe("left");
  });
});
