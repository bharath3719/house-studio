import { area, isClosedMesh, meshVolume, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { clearSpan, resolveOpenings, type OpeningCut } from "./openings";
import { createOpening, createWall, type OpeningEntity, type WallEntity } from "./schema";
import { buildWallMesh, type WallMeshData } from "./wallMesh";
import { layerBands, libraryWallType } from "./wallTypes";
import { solveWalls, wallOffsets } from "./walls";

let seq = 0;
const wall = (start: Vec2, end: Vec2, init: Partial<WallEntity> = {}) =>
  createWall({ id: init.id ?? `w${++seq}`, start, end, thickness: 200, height: 2700, ...init });
const opening = (host: string, offset: number, width: number, height: number, sill: number) =>
  createOpening({ id: `o${++seq}`, host, typeId: "door-single", offset, width, height, sill });

const cavity = libraryWallType("walltype-brick-cavity")!;
/** Brick cavity layers scaled to a wall's thickness, flipped on every other wall. */
const cavityBands = (w: WallEntity, k: number) =>
  layerBands({ ...w, flipped: k % 2 === 1 }, wallOffsets(w), cavity);

/**
 * Builds every wall's mesh with its openings, as one layer and as five, checking each is closed and
 * has the right volume.
 */
function expectSolid(walls: WallEntity[], openings: OpeningEntity[] = []) {
  const outlines = solveWalls(walls);
  let cut = 0;
  for (const w of walls) {
    const outline = outlines.get(w.id)!;
    const { cuts, conflicts } = resolveOpenings(
      w,
      outline,
      openings.filter((o) => o.host === w.id),
    );
    expect(conflicts).toEqual([]);
    cut += cuts.length;
    const holes = cuts.reduce((s, c) => s + (c.u1 - c.u0) * w.thickness * (c.z1 - c.z0), 0);
    const expected = area(outline.polygon) * w.height - holes;
    for (const layers of [undefined, cavityBands(w, walls.indexOf(w))]) {
      const mesh = buildWallMesh(w, outline, cuts, layers);
      const what = `wall ${w.id} with ${layers?.length ?? 1} layers`;
      expect(isClosedMesh(mesh.positions), `${what} is closed`).toBe(true);
      expect(meshVolume(mesh.positions) / expected, `${what} has the right volume`).toBeCloseTo(1, 4);
      expectGroupsCover(mesh);
    }
  }
  return cut;
}

/** Groups run back to back over every vertex. */
function expectGroupsCover(mesh: WallMeshData) {
  let next = 0;
  for (const g of mesh.groups) {
    expect(g.start).toBe(next);
    next += g.count;
  }
  expect(next).toBe(mesh.positions.length / 3);
}

/** Plan area of a group's triangles. */
function groupArea(mesh: WallMeshData, start: number, count: number): number {
  let sum = 0;
  for (let i = start; i < start + count; i += 3) {
    const [ax, ay, bx, by, cx, cy] = [0, 1, 3, 4, 6, 7].map((k) => mesh.positions[i * 3 + k]!);
    sum += Math.abs((bx! - ax!) * (cy! - ay!) - (cx! - ax!) * (by! - ay!)) / 2;
  }
  return sum;
}

/** Area of a group's triangles, in 3D. */
function groupArea3d(mesh: WallMeshData, start: number, count: number): number {
  let sum = 0;
  for (let i = start; i < start + count; i += 3) {
    const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => mesh.positions[(i + k) * 3 + c]!));
    const [a, b, c] = p as [number[], number[], number[]];
    const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
    const v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
    sum +=
      Math.hypot(
        u[1]! * v[2]! - u[2]! * v[1]!,
        u[2]! * v[0]! - u[0]! * v[2]!,
        u[0]! * v[1]! - u[1]! * v[0]!,
      ) / 2;
  }
  return sum;
}

describe("buildWallMesh", () => {
  it("splits a face into parts at given stations, staying closed", () => {
    const w = wall([0, 0], [6000, 0]);
    const outline = solveWalls([w]).get(w.id)!;
    const cut: OpeningCut = { id: "x", u0: 2500, u1: 3500, z0: 900, z1: 2100 };
    const expected = area(outline.polygon) * w.height - 1000 * 200 * 1200;
    for (const layers of [undefined, cavityBands(w, 0)]) {
      // One left split falls in the window, so the window's column joins the part before it; one right
      // split sits at the wall's end and changes nothing.
      const mesh = buildWallMesh(w, outline, [cut], layers, {
        left: [2000, 3000, 4000],
        right: [1000, 6000],
      });
      expect(isClosedMesh(mesh.positions)).toBe(true);
      expect(meshVolume(mesh.positions) / expected).toBeCloseTo(1, 4);
      expectGroupsCover(mesh);
      const faceArea = (side: "left" | "right", part: number) =>
        mesh.groups
          .filter((g) => g.surface.kind === "face" && g.surface.side === side && g.surface.part === part)
          .reduce((sum, g) => sum + groupArea3d(mesh, g.start, g.count), 0);
      expect(faceArea("right", 0)).toBeCloseTo(1000 * 2700, 0);
      expect(faceArea("right", 1)).toBeCloseTo(5000 * 2700 - 1000 * 1200, 0);
      expect(faceArea("right", 2)).toBe(0);
      expect(faceArea("left", 0)).toBeCloseTo(2000 * 2700, 0);
      expect(faceArea("left", 1)).toBeCloseTo(1500 * 2700 - 1000 * 1200, 0);
      expect(faceArea("left", 2)).toBeCloseTo(500 * 2700, 0);
      expect(faceArea("left", 3)).toBeCloseTo(2000 * 2700, 0);
    }
  });

  it("builds a plain wall as a closed box", () => {
    expect(expectSolid([wall([0, 0], [4000, 0])])).toBe(0);
  });

  it("cuts a door through the floor line and a window through the middle", () => {
    const w = wall([0, 0], [5000, 0]);
    expect(expectSolid([w], [opening(w.id, 1000, 900, 2100, 0), opening(w.id, 3500, 1200, 1200, 900)])).toBe(
      2,
    );
  });

  it("cuts an opening as tall as the wall, splitting the top", () => {
    const w = wall([0, 0], [3000, 0], { height: 2100 });
    expect(expectSolid([w], [opening(w.id, 1500, 900, 2400, 0)])).toBe(1);
  });

  it("cuts openings next to each other with a narrow pier between", () => {
    const w = wall([0, 0], [4000, 0]);
    expect(
      expectSolid(
        [w],
        [
          opening(w.id, 1000, 1000, 2100, 0),
          opening(w.id, 2020, 1000, 1000, 1200),
          opening(w.id, 3040, 1000, 300, 0),
        ],
      ),
    ).toBe(3);
  });

  it("puts the top and each face in their own groups and keeps normals unit length", () => {
    const w = wall([0, 0], [3000, 1000], { justify: "left" });
    const outline = solveWalls([w]).get(w.id)!;
    const span = clearSpan(w, outline);
    const cut: OpeningCut = { id: "x", u0: span[0] + 500, u1: span[0] + 1400, z0: 0, z1: 2100 };
    const mesh = buildWallMesh(w, outline, [cut]);
    expect(mesh.groups.map((g) => g.surface)).toEqual(
      expect.arrayContaining([
        { kind: "face", side: "right", part: 0 },
        { kind: "face", side: "left", part: 0 },
        { kind: "cut", band: 0 },
        { kind: "layer", band: 0 },
      ]),
    );
    for (const g of mesh.groups.filter((g) => g.surface.kind === "cut")) {
      for (let i = g.start; i < g.start + g.count; i++) expect(mesh.normals[i * 3 + 2]).toBeCloseTo(1);
    }
    for (let i = 0; i < mesh.normals.length; i += 3) {
      expect(Math.hypot(mesh.normals[i]!, mesh.normals[i + 1]!, mesh.normals[i + 2]!)).toBeCloseTo(1);
    }
  });

  it("splits the top into one strip per layer, exterior on the right face unless flipped", () => {
    const w = wall([0, 0], [4000, 0], { thickness: 315 });
    const outline = solveWalls([w]).get(w.id)!;
    for (const flipped of [false, true]) {
      const bands = layerBands({ ...w, flipped }, wallOffsets(w), cavity);
      const mesh = buildWallMesh(w, outline, [], bands);
      const tops = mesh.groups.filter((g) => g.surface.kind === "cut");
      expect(tops).toHaveLength(5);
      for (const g of tops) {
        const band = bands[(g.surface as { band: number }).band]!;
        expect(groupArea(mesh, g.start, g.count)).toBeCloseTo(4000 * (band.v1 - band.v0), 3);
      }
      // Brick (the exterior layer) is the band on the right face, at v from -157.5 to -57.5.
      const brick = bands.find((b) => b.material.id === "brick")!;
      expect(flipped ? brick.v1 : brick.v0).toBeCloseTo(flipped ? 157.5 : -157.5);
    }
  });

  it("stays closed at mitred L corners, T joins and joints where three walls meet", () => {
    const a = wall([0, 0], [5000, 0]);
    const b = wall([5000, 0], [5000, 4000], { justify: "left", thickness: 150 });
    const c = wall([2500, 0], [2500, -3000]); // T onto a
    const d = wall([0, 0], [-3000, 2000]); // a, d and e meet at the origin
    const e = wall([0, 0], [-1000, -3000], { thickness: 300 });
    const walls = [a, b, c, d, e];
    const openings = [
      opening(a.id, 1200, 900, 2100, 0),
      opening(a.id, 3800, 1200, 1200, 900),
      opening(b.id, 2000, 900, 2100, 0),
      opening(c.id, 1500, 800, 1000, 1000),
      opening(d.id, 1800, 900, 2100, 0),
      opening(e.id, 1600, 600, 600, 1500),
    ];
    expect(expectSolid(walls, openings)).toBe(6);
  });

  it("stays closed for random layouts and openings", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    let cuts = 0;
    for (let round = 0; round < 40; round++) {
      const corners: Vec2[] = [[0, 0]];
      for (let k = 0; k < 4; k++) {
        const angle = rand() * Math.PI * 2;
        const len = 1500 + rand() * 4000;
        const p = corners[corners.length - 1]!;
        corners.push([Math.round(p[0] + Math.cos(angle) * len), Math.round(p[1] + Math.sin(angle) * len)]);
      }
      const justify = (["left", "center", "right"] as const)[Math.floor(rand() * 3)]!;
      const walls = corners
        .slice(1)
        .map((p, k) => wall(corners[k]!, p, { justify, thickness: 100 + Math.round(rand() * 200) }));
      const outlines = solveWalls(walls);
      const openings: OpeningEntity[] = [];
      for (const w of walls) {
        const [s, e] = clearSpan(w, outlines.get(w.id)!);
        const width = 400 + rand() * 800;
        if (e - s < width + 40) continue;
        const offset = s + 20 + width / 2 + rand() * (e - s - width - 40);
        const door = rand() < 0.5;
        openings.push(opening(w.id, offset, width, door ? 2100 : 900, door ? 0 : 800));
      }
      cuts += expectSolid(walls, openings);
    }
    expect(cuts).toBeGreaterThan(60);
  });
});
