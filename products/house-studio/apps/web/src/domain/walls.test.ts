import {
  area,
  closestPointOnSegment,
  containsPoint,
  cross,
  dot,
  isSelfIntersecting,
  normalize,
  signedArea,
  sub,
  type Vec2,
} from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { createWall, type WallEntity } from "./schema";
import {
  crossingsAlong,
  findAttachments,
  followAttachments,
  planEndpointMove,
  planWallMove,
  solveWallOutlines,
  endsWithin,
  joinFoundEnds,
  wallOffsets,
} from "./walls";

let seq = 0;
const wall = (start: Vec2, end: Vec2, init: Partial<WallEntity> = {}) =>
  createWall({ id: init.id ?? `w${++seq}`, start, end, thickness: 200, ...init });

const total = (outlines: Map<string, Vec2[]>) => [...outlines.values()].reduce((s, p) => s + area(p), 0);

/** Deterministic pseudo-random numbers (mulberry32) so sampling tests are stable. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** True if p lies inside the wall's body band (between its faces, along its length). */
function inBand(w: WallEntity, p: Vec2): boolean {
  const dir = normalize(sub(w.end, w.start));
  const rel = sub(p, w.start);
  const along = dot(rel, dir);
  const side = cross(dir, rel); // positive on the left
  const { left, right } = wallOffsets(w);
  const len = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]);
  return along > 0 && along < len && side < left && side > -right;
}

/**
 * The outlines must tile the walls: every point inside some wall's body is covered by exactly
 * one outline, and no point anywhere is covered twice.
 */
function expectTiling(walls: WallEntity[], outlines = solveWallOutlines(walls)) {
  const rand = random(42);
  const xs = walls.flatMap((w) => [w.start[0], w.end[0]]);
  const ys = walls.flatMap((w) => [w.start[1], w.end[1]]);
  const minX = Math.min(...xs) - 500;
  const maxX = Math.max(...xs) + 500;
  const minY = Math.min(...ys) - 500;
  const maxY = Math.max(...ys) + 500;
  const polygons = [...outlines.values()];
  for (const polygon of polygons) {
    expect(signedArea(polygon)).toBeGreaterThan(0);
    expect(isSelfIntersecting(polygon)).toBe(false);
  }
  let inside = 0;
  for (let i = 0; i < 20000; i++) {
    // Bias half the samples near joints, where the interesting geometry is.
    const near = walls[Math.floor(rand() * walls.length)]!;
    const p: Vec2 =
      i % 2
        ? [minX + rand() * (maxX - minX), minY + rand() * (maxY - minY)]
        : [near.start[0] + (rand() - 0.5) * 900, near.start[1] + (rand() - 0.5) * 900];
    const covered = polygons.filter((poly) => containsPoint(poly, p)).length;
    expect(covered, `point ${p.join(", ")} covered ${covered} times`).toBeLessThanOrEqual(1);
    if (walls.some((w) => inBand(w, p))) {
      inside++;
      expect(covered, `point ${p.join(", ")} inside a wall but not covered`).toBe(1);
    }
  }
  expect(inside).toBeGreaterThan(100);
}

describe("wallOffsets", () => {
  it("splits thickness by justification", () => {
    expect(wallOffsets({ thickness: 200, justify: "center" })).toEqual({ left: 100, right: 100 });
    expect(wallOffsets({ thickness: 200, justify: "left" })).toEqual({ left: 0, right: 200 });
    expect(wallOffsets({ thickness: 200, justify: "right" })).toEqual({ left: 200, right: 0 });
  });
});

describe("solveWallOutlines", () => {
  it("gives a free wall square ends", () => {
    const a = wall([0, 0], [4000, 0]);
    expect(solveWallOutlines([a]).get(a.id)).toEqual([
      [0, -100],
      [4000, -100],
      [4000, 100],
      [0, 100],
    ]);
  });

  it("mitres an L join", () => {
    const a = wall([0, 0], [4000, 0]);
    const b = wall([4000, 0], [4000, 3000]);
    const outlines = solveWallOutlines([a, b]);
    expect(outlines.get(a.id)).toEqual([
      [0, -100],
      [4100, -100],
      [3900, 100],
      [0, 100],
    ]);
    expect(area(outlines.get(b.id)!)).toBeCloseTo(3000 * 200);
    expect(total(outlines)).toBeCloseTo(7000 * 200);
    expectTiling([a, b], outlines);
  });

  it("closes a rectangle with no gaps or overlaps", () => {
    const walls = [
      wall([0, 0], [5000, 0]),
      wall([5000, 0], [5000, 4000]),
      wall([5000, 4000], [0, 4000]),
      wall([0, 4000], [0, 0]),
    ];
    const outlines = solveWallOutlines(walls);
    // Outer minus inner rectangle.
    expect(total(outlines)).toBeCloseTo(5200 * 4200 - 4800 * 3800);
    expectTiling(walls, outlines);
  });

  it("trims a T join against the through wall's face, leaving the through wall whole", () => {
    const through = wall([0, 0], [4000, 0]);
    const stem = wall([2000, 0], [2000, 3000]);
    const outlines = solveWallOutlines([through, stem]);
    expect(area(outlines.get(through.id)!)).toBeCloseTo(4000 * 200);
    expect(outlines.get(stem.id)).toEqual([
      [2100, 100],
      [2100, 3000],
      [1900, 3000],
      [1900, 100],
    ]);
    expectTiling([through, stem], outlines);
  });

  it("handles an X of a through wall and walls ending on both sides", () => {
    const walls = [wall([0, 0], [4000, 0]), wall([2000, 0], [2000, 3000]), wall([2000, -2500], [2000, 0])];
    expectTiling(walls);
  });

  it("tiles a Y join of three walls ending at one point", () => {
    const at = (deg: number): Vec2 => [
      3000 * Math.cos((deg * Math.PI) / 180),
      3000 * Math.sin((deg * Math.PI) / 180),
    ];
    const walls = [wall([0, 0], at(90)), wall([0, 0], at(210)), wall(at(330), [0, 0])];
    const outlines = solveWallOutlines(walls);
    for (const polygon of outlines.values()) expect(polygon).toContainEqual([0, 0]);
    expectTiling(walls, outlines);
  });

  it("tiles a straight run split into three walls meeting a fourth", () => {
    const walls = [wall([0, 0], [2000, 0]), wall([2000, 0], [4000, 0]), wall([2000, 0], [2000, 2000])];
    expectTiling(walls);
  });

  it("joins mixed thicknesses and justifications", () => {
    const walls = [
      wall([0, 0], [5000, 0], { thickness: 300, justify: "left" }),
      wall([5000, 0], [5000, 4000], { thickness: 100, justify: "right" }),
      wall([5000, 4000], [0, 4000], { thickness: 200 }),
      wall([0, 4000], [0, 0], { thickness: 150, justify: "left" }),
      wall([2500, 0], [2500, 4000], { thickness: 100 }),
    ];
    expectTiling(walls);
  });

  it("falls back to square ends for very sharp angles instead of spikes", () => {
    const a = wall([0, 0], [4000, 0]);
    const b = wall([0, 0], [4000, 200]); // under 3° apart
    const outlines = solveWallOutlines([a, b]);
    for (const polygon of outlines.values()) {
      for (const [x] of polygon) expect(x).toBeGreaterThan(-500);
      expect(isSelfIntersecting(polygon)).toBe(false);
    }
  });

  it("skips zero-length walls without affecting others", () => {
    const a = wall([0, 0], [4000, 0]);
    const dot = wall([4000, 0], [4000, 0]);
    const outlines = solveWallOutlines([a, dot]);
    expect(outlines.has(dot.id)).toBe(false);
    expect(area(outlines.get(a.id)!)).toBeCloseTo(4000 * 200);
  });

  it("treats endpoints within a millimetre as joined", () => {
    const a = wall([0, 0], [4000, 0]);
    const b = wall([4000.4, 0.3], [4000, 3000]);
    expect(total(solveWallOutlines([a, b]))).toBeCloseTo(7000 * 200, -3);
  });
});

describe("editing with joins kept", () => {
  const rectangle = () => [
    wall([0, 0], [5000, 0], { id: "bottom" }),
    wall([5000, 0], [5000, 4000], { id: "right" }),
    wall([5000, 4000], [0, 4000], { id: "top" }),
    wall([0, 4000], [0, 0], { id: "left" }),
  ];

  it("finds coincident and T attachments", () => {
    const walls = [...rectangle(), wall([2500, 0], [2500, 4000], { id: "middle" })];
    const attachments = findAttachments(walls, new Set(["bottom"]));
    expect(attachments).toEqual(
      expect.arrayContaining([
        { wallId: "right", endpoint: "start", target: "bottom", at: "end" },
        { wallId: "left", endpoint: "end", target: "bottom", at: "start" },
        { wallId: "middle", endpoint: "start", target: "bottom", at: 0.5 },
      ]),
    );
    expect(attachments).toHaveLength(3);
  });

  it("moving a wall drags the walls joined to it", () => {
    const walls = rectangle();
    const lines = planWallMove(walls, new Set(["top"]))([0, 500]);
    expect(lines.get("top")).toEqual({ start: [5000, 4500], end: [0, 4500] });
    expect(lines.get("right")).toEqual({ start: [5000, 0], end: [5000, 4500] });
    expect(lines.get("left")).toEqual({ start: [0, 4500], end: [0, 0] });
    expect(lines.has("bottom")).toBe(false);
  });

  it("a T-joined wall follows sideways moves but not moves along the through wall", () => {
    const walls = [wall([0, 0], [4000, 0], { id: "through" }), wall([2000, 0], [2000, 3000], { id: "stem" })];
    const plan = planWallMove(walls, new Set(["through"]));
    expect(plan([0, -300]).get("stem")).toEqual({ start: [2000, -300], end: [2000, 3000] });
    expect(plan([700, 0]).has("stem")).toBe(false);
  });

  it("dragging a corner moves both walls that meet there", () => {
    const walls = rectangle();
    const lines = planEndpointMove(walls, "right", "end")([5500, 4200]);
    expect(lines.get("right")).toEqual({ start: [5000, 0], end: [5500, 4200] });
    expect(lines.get("top")).toEqual({ start: [5500, 4200], end: [0, 4000] });
    expect(lines.size).toBe(2);
  });

  it("follows only attachments whose target was edited", () => {
    const walls = rectangle();
    const attachments = findAttachments(walls, new Set(["top", "bottom"]));
    const lines = followAttachments(
      walls,
      attachments,
      new Map([["top", { start: [5000, 4100], end: [0, 4100] }]]),
    );
    expect([...lines.keys()].sort()).toEqual(["left", "right"]);
    expect(closestPointOnSegment([0, 4100], lines.get("left")!.start, lines.get("left")!.end).distance).toBe(
      0,
    );
  });
});

describe("endsWithin", () => {
  it("moves a free end just past a new wall back onto its line", () => {
    const partition = wall([1000, 3000], [1000, -7], { id: "partition" });
    // A 100 mm wall along y = 0 crosses the partition 7 mm from its end.
    expect(endsWithin([0, 0], [4000, 0], [partition], 50)).toEqual([
      { id: "partition", end: "end", to: [1000, 0] },
    ]);
    // From its start too.
    const reversed = wall([1000, -7], [1000, 3000], { id: "reversed" });
    expect(endsWithin([0, 0], [4000, 0], [reversed], 50)).toEqual([
      { id: "reversed", end: "start", to: [1000, 0] },
    ]);
  });

  it("moves a free end just short of a new wall on onto its line", () => {
    const short = wall([1000, 3000], [1000, 27], { id: "short" });
    expect(endsWithin([0, 0], [4000, 0], [short], 50)).toEqual([{ id: "short", end: "end", to: [1000, 0] }]);
  });

  it("leaves ends out of reach, ends another wall meets, walls across it or along it, and short walls", () => {
    expect(endsWithin([0, 0], [4000, 0], [wall([1000, 3000], [1000, -80])], 50)).toEqual([]);
    expect(endsWithin([0, 0], [4000, 0], [wall([1000, 3000], [1000, 80])], 50)).toEqual([]);
    const partition = wall([1000, 3000], [1000, -7], { id: "partition" });
    const meets = wall([1000, -7], [3000, -7], { id: "meets" });
    expect(endsWithin([0, 0], [4000, 0], [partition, meets], 50)).toEqual([]);
    expect(endsWithin([0, 0], [4000, 0], [wall([1000, 3000], [1000, -3000])], 50)).toEqual([]);
    expect(endsWithin([0, 0], [4000, 0], [wall([500, 20], [3500, 20])], 50)).toEqual([]);
    expect(endsWithin([0, 0], [4000, 0], [wall([1000, 60], [1000, -7])], 50)).toEqual([]);
    // Ending just short of where the new wall's line would be, but beyond the new wall's end.
    expect(endsWithin([0, 0], [4000, 0], [wall([5000, 3000], [5000, 20])], 50)).toEqual([]);
  });
});

describe("joinFoundEnds", () => {
  const loose = (start: Vec2, end: Vec2, thickness = 200) => ({ start, end, thickness });
  const bar = loose([0, 0], [4000, 0]);

  it("moves a stem stopping short of a wall, or poking past it, onto its line", () => {
    const short = loose([1000, 3000], [1000, 140], 100);
    const past = loose([2000, -60], [2000, 3000], 100);
    const [, a, b] = joinFoundEnds([bar, short, past]);
    expect(a).toEqual({ start: [1000, 3000], end: [1000, 0] });
    expect(b).toEqual({ start: [2000, 0], end: [2000, 3000] });
  });

  it("closes a corner where both walls stop short of each other", () => {
    const side = loose([4100, 90], [4100, 3000]);
    const [a, b] = joinFoundEnds([loose([0, 0], [3950, 0]), side]);
    expect(a).toEqual({ start: [0, 0], end: [4100, 0] });
    expect(b).toEqual({ start: [4100, 0], end: [4100, 3000] });
  });

  it("joins walls already drawn without moving them", () => {
    const [a] = joinFoundEnds([loose([1000, 3000], [1000, 120])], [bar]);
    expect(a!.end).toEqual([1000, 0]);
  });

  it("leaves ends out of reach, ends a wall meets, walls along one another and short walls", () => {
    const far = loose([1000, 3000], [1000, 260]);
    expect(joinFoundEnds([bar, far])[1]!.end).toEqual([1000, 260]);
    const met = loose([1000, 3000], [1000, 100]);
    const meets = loose([0, 100], [2000, 100]);
    expect(joinFoundEnds([bar, met, meets])[1]!.end).toEqual([1000, 100]);
    const along = loose([4100, 50], [8000, 50]);
    expect(joinFoundEnds([bar, along])[1]!.start).toEqual([4100, 50]);
    const stub = loose([1000, 300], [1000, 150]);
    expect(joinFoundEnds([bar, stub])[1]).toEqual({ start: [1000, 300], end: [1000, 150] });
    // The lines cross past the end of a wall already drawn, which can't move to meet this one.
    expect(joinFoundEnds([loose([4100, 90], [4100, 3000])], [bar])[0]!.start).toEqual([4100, 90]);
  });
});

describe("crossingsAlong", () => {
  const walls = [
    wall([2000, -1000], [2000, 1000], { id: "a" }),
    wall([5000, -1000], [5000, 1000], { id: "b" }),
    wall([8000, 0], [8000, 3000], { id: "ends-on-the-line" }),
    wall([0, 500], [9000, 500], { id: "parallel" }),
  ];

  it("finds where a segment crosses walls mid-span, in order along it", () => {
    expect(crossingsAlong([6000, 0], [0, 0], walls)).toEqual([1000, 4000]);
    expect(crossingsAlong([0, 0], [9000, 0], walls)).toEqual([2000, 5000]);
  });

  it("skips crossings at either segment's end: those already join", () => {
    // Starting or ending on a wall is a T join; a wall ending on the segment is a T join the other way.
    expect(crossingsAlong([2000, 0], [5000, 0], walls)).toEqual([]);
    // Lying along wall a isn't crossing it; the segment still crosses the horizontal wall.
    expect(crossingsAlong([2000, -1000], [2000, 1000], walls)).toEqual([1500]);
    expect(crossingsAlong([7000, 0], [9000, 0], walls)).toEqual([]);
  });

  it("finds one crossing where several walls meet at a point", () => {
    const star = [wall([0, -1000], [0, 1000]), wall([-1000, -1000], [1000, 1000])];
    expect(crossingsAlong([-2000, 0], [2000, 0], star)).toEqual([2000]);
  });
});
