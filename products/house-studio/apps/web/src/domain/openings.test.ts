import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import {
  abutments,
  clearSpan,
  faceLimits,
  faceSpan,
  fitOpenings,
  followOpenings,
  freeSegments,
  gapsOf,
  nearestFit,
  OPENING_GAP,
  openingExtent,
  openingPlacement,
  resolveOpenings,
  snapCentre,
} from "./openings";
import { createOpening, createWall, type OpeningEntity, type WallEntity } from "./schema";
import { solveWalls } from "./walls";

let seq = 0;
const wall = (start: Vec2, end: Vec2, init: Partial<WallEntity> = {}) =>
  createWall({ id: init.id ?? `w${++seq}`, start, end, thickness: 200, height: 2700, ...init });
const opening = (host: string, offset: number, init: Partial<OpeningEntity> = {}) =>
  createOpening({
    id: init.id ?? `o${++seq}`,
    host,
    typeId: "door-single",
    offset,
    width: 900,
    height: 2100,
    sill: 0,
    ...init,
  });
const outlineOf = (walls: WallEntity[], w: WallEntity) => solveWalls(walls).get(w.id)!;

describe("wall spans", () => {
  it("is the whole wall when nothing joins it", () => {
    const w = wall([0, 0], [4000, 0]);
    expect(clearSpan(w, outlineOf([w], w))).toEqual([0, 4000]);
  });

  it("stops at the inner corner of an L join, while the outer face runs on", () => {
    const a = wall([0, 0], [4000, 0]);
    const b = wall([4000, 0], [4000, 3000]);
    const walls = [a, b];
    const outline = outlineOf(walls, a);
    const span = clearSpan(a, outline);
    expect(span[0]).toBeCloseTo(0);
    expect(span[1]).toBeCloseTo(3900);
    // Room on the left of a (inside the L): its left face ends at the inner corner.
    expect(faceSpan(a, outline, "left")[1]).toBeCloseTo(3900);
    expect(faceSpan(a, outline, "right")[1]).toBeCloseTo(4100);
  });

  it("finds walls ending against a face, on the right side, as wide as they meet it", () => {
    const host = wall([0, 0], [6000, 0]);
    const square = wall([2000, 0], [2000, 3000], { thickness: 100 }); // left side of host
    const angled = wall([4000, 0], [5000, -1000]); // right side, at 45°
    const found = abutments(host, [host, square, angled]);
    expect(found).toHaveLength(2);
    const left = found.find((a) => a.side === "left")!;
    expect(left.from).toBeCloseTo(1950);
    expect(left.to).toBeCloseTo(2050);
    const right = found.find((a) => a.side === "right")!;
    // A 200 mm wall at 45° covers 200·√2 of the face, centred where its centreline meets the face.
    expect(right.to - right.from).toBeCloseTo(200 * Math.SQRT2);
    expect((right.from + right.to) / 2).toBeCloseTo(4100);
  });

  it("ignores walls that meet at an end, not against a face", () => {
    const a = wall([0, 0], [4000, 0]);
    expect(abutments(a, [a, wall([4000, 0], [4000, 3000])])).toEqual([]);
  });
});

describe("free segments and fitting", () => {
  it("keeps a gap from the span ends and from blocked ranges", () => {
    expect(freeSegments([0, 5000], [[1000, 1900]])).toEqual([
      [OPENING_GAP, 1000 - OPENING_GAP],
      [1900 + OPENING_GAP, 5000 - OPENING_GAP],
    ]);
    expect(freeSegments([0, 1000], [[0, 1000]])).toEqual([]);
  });

  it("moves the least distance to where the width fits", () => {
    const segments = freeSegments([0, 5000], [[2000, 3000]]);
    expect(nearestFit(1000, 900, segments)).toBe(1000);
    expect(nearestFit(2100, 900, segments)).toBeCloseTo(1990 - 450);
    expect(nearestFit(2900, 900, segments)).toBeCloseTo(3010 + 450);
    expect(nearestFit(2500, 6000, segments)).toBeNull();
  });
});

describe("resolveOpenings", () => {
  it("cuts openings that fit and clips heights to the wall", () => {
    const w = wall([0, 0], [5000, 0], { height: 2000 });
    const door = opening(w.id, 1000);
    const window = opening(w.id, 3000, { width: 1200, height: 1200, sill: 900 });
    const { cuts, conflicts } = resolveOpenings(w, outlineOf([w], w), [window, door]);
    expect(conflicts).toEqual([]);
    expect(cuts.map((c) => c.id)).toEqual([door.id, window.id]);
    expect(cuts[0]).toMatchObject({ u0: 550, u1: 1450, z0: 0, z1: 2000 });
    expect(cuts[1]).toMatchObject({ u0: 2400, u1: 3600, z0: 900, z1: 2000 });
  });

  it("reports openings past the clear span, too close to another, or above the wall", () => {
    const w = wall([0, 0], [4000, 0]);
    const outline = outlineOf([w], w);
    const ok = opening(w.id, 1000);
    const overlapping = opening(w.id, 1500);
    const pastEnd = opening(w.id, 3800);
    const tooHigh = opening(w.id, 2600, { sill: 2700 });
    const { cuts, conflicts } = resolveOpenings(w, outline, [ok, overlapping, pastEnd, tooHigh]);
    expect(cuts.map((c) => c.id)).toEqual([ok.id]);
    expect(conflicts.sort()).toEqual([overlapping.id, pastEnd.id, tooHigh.id].sort());
  });
});

describe("keeping openings on their walls", () => {
  it("leaves openings that fit alone and moves the rest the least distance", () => {
    const w = wall([0, 0], [4000, 0]);
    const ok = opening(w.id, 1000);
    const clash = opening(w.id, 1500);
    const fitted = fitOpenings([w], [ok, clash]);
    expect(fitted.has(ok.id)).toBe(false);
    expect(fitted.get(clash.id)).toBeCloseTo(1450 + OPENING_GAP + 450);
  });

  it("keeps the distance from the end that stays put", () => {
    const before = wall([0, 0], [5000, 0]);
    const o = opening(before.id, 1000);
    // Dragging the end keeps the offset from the start.
    expect(followOpenings([before], [{ ...before, end: [6000, 0] }], [o]).size).toBe(0);
    // Dragging the start keeps the distance from the end: 4000 from it.
    const startMoved = followOpenings([before], [{ ...before, start: [-1000, 0] }], [o]);
    expect(startMoved.get(o.id)).toBeCloseTo(2000);
    // Moving the whole wall carries the opening.
    expect(followOpenings([before], [{ ...before, start: [0, 500], end: [5000, 500] }], [o]).size).toBe(0);
  });

  it("pushes openings in when a wall gets too short for them", () => {
    const before = wall([0, 0], [5000, 0]);
    const o = opening(before.id, 4000);
    const result = followOpenings([before], [{ ...before, end: [3000, 0] }], [o]);
    expect(result.get(o.id)).toBeCloseTo(3000 - OPENING_GAP - 450);
  });

  it("keeps openings clear of a corner that a new join creates", () => {
    const a = wall([0, 0], [4000, 0]);
    const o = opening(a.id, 3540); // ends 10 mm before the end
    const b = wall([4000, 0], [4000, 3000]);
    const result = fitOpenings([a, b], [o]);
    expect(result.get(o.id)).toBeCloseTo(3900 - OPENING_GAP - 450);
  });
});

describe("measuring and snapping", () => {
  const host = wall([0, 0], [6000, 0]);
  const cross = wall([4000, 0], [4000, 3000]); // ends against host's left face
  const walls = [host, cross];
  const outline = outlineOf(walls, host);

  it("measures along the chosen face to corners, joining walls and other openings", () => {
    const other = opening(host.id, 1000);
    const extent = openingExtent({ offset: 2500, width: 900 });
    const left = faceLimits(host, outline, walls, [other], "left", extent);
    expect(left).toMatchObject({ side: "left", start: 1450 });
    expect(left.end).toBeCloseTo(3900);
    expect(gapsOf(extent, left).start).toBeCloseTo(600);
    // The right face has no joining wall: it runs to the corner.
    expect(faceLimits(host, outline, walls, [other], "right", extent).end).toBeCloseTo(6000);
  });

  it("snaps to the middle between limits, else to whole steps from the nearer one", () => {
    const limits = { side: "left" as const, start: 0, end: 4000 };
    expect(snapCentre(2030, 900, limits, 50, 60)).toBe(2000);
    // Nearer the start: the gap before it rounds to 50 mm steps.
    expect(snapCentre(1012, 900, limits, 50, 60) - 450).toBe(550);
    // Nearer the end: the gap after it rounds instead.
    expect(4000 - (snapCentre(3290, 900, limits, 50, 60) + 450)).toBe(250);
  });

  it("places an opening at mid-thickness, turned with its wall", () => {
    const w = wall([1000, 1000], [1000, 5000], { justify: "left" }); // runs north, left face is west
    const { point, angle } = openingPlacement(w, 2000);
    expect(point[0]).toBeCloseTo(1100); // thickness grows to the right (east)
    expect(point[1]).toBeCloseTo(3000);
    expect(angle).toBeCloseTo(Math.PI / 2);
  });
});
