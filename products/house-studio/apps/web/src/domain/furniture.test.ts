import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import {
  furnitureFootprint,
  furnitureStrokes,
  placeFurniture,
  quarterTurn,
  rotationFacing,
  wallFaces,
  type WallFace,
} from "./furniture";
import {
  catalogItem,
  FURNITURE_CATALOG,
  FURNITURE_CATEGORIES,
  furnitureItem,
  itemSlots,
  searchCatalog,
  UNKNOWN_ITEM,
} from "./furnitureCatalog";
import { furnitureMesh, furniturePlanStrokes, partsBounds } from "./furnitureModel";
import { libraryMaterial, shownFinish, finishSlots, materialUsage } from "./materials";
import { createFurniture, createWall, HOUSE_SCHEMA, type Vec3 } from "./schema";
import { solveWalls } from "./walls";

const close = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;

describe("furniture catalog", () => {
  it("has unique ids, known categories and materials, and sizes no smaller than their minimum", () => {
    const ids = new Set(FURNITURE_CATALOG.map((i) => i.id));
    expect(ids.size).toBe(FURNITURE_CATALOG.length);
    expect(FURNITURE_CATALOG.length).toBeGreaterThanOrEqual(30);
    for (const item of FURNITURE_CATALOG) {
      expect(FURNITURE_CATEGORIES.some((c) => c.id === item.category)).toBe(true);
      expect(libraryMaterial(item.slots.main.material), `${item.id} main`).toBeDefined();
      if (item.slots.trim) expect(libraryMaterial(item.slots.trim.material), `${item.id} trim`).toBeDefined();
      for (let k = 0; k < 3; k++) expect(item.size[k]).toBeGreaterThanOrEqual(item.min[k]!);
    }
    // Every category has something in it, but Imported, which holds the project's own models.
    for (const c of FURNITURE_CATEGORIES.filter((c) => c.id !== "imported"))
      expect(FURNITURE_CATALOG.some((i) => i.category === c.id)).toBe(true);
  });

  it("builds every piece inside its size, at its default, smallest and a large size", () => {
    for (const item of FURNITURE_CATALOG) {
      const sizes: Vec3[] = [
        item.size,
        item.min,
        [item.size[0] * 1.6, item.size[1] * 1.4, item.size[2] * 1.3],
      ];
      for (const size of sizes) {
        const parts = item.parts(size);
        const [min, max] = partsBounds(parts);
        const label = `${item.id} at ${size.join("×")}`;
        expect(min[0], label).toBeGreaterThanOrEqual(-size[0] / 2 - 0.01);
        expect(max[0], label).toBeLessThanOrEqual(size[0] / 2 + 0.01);
        expect(min[1], label).toBeGreaterThanOrEqual(-size[1] / 2 - 0.01);
        expect(max[1], label).toBeLessThanOrEqual(size[1] / 2 + 0.01);
        expect(min[2], label).toBeGreaterThanOrEqual(-0.01);
        expect(max[2], label).toBeLessThanOrEqual(size[2] + (item.overhead ?? 0) + 0.01);
        // It fills its size: its parts reach its full height (bar fittings) and most of its footprint.
        expect(max[2], label).toBeGreaterThanOrEqual(size[2] - 0.01);
        expect(max[0] - min[0], label).toBeGreaterThan(size[0] * 0.8);
        expect(max[1] - min[1], label).toBeGreaterThan(size[1] * 0.6);

        const mesh = furnitureMesh(parts);
        expect(mesh.positions.length, label).toBeGreaterThan(0);
        expect(mesh.positions.every(Number.isFinite), label).toBe(true);
        expect(mesh.normals.every(Number.isFinite), label).toBe(true);
        // The mesh stays inside the parts' bounds.
        for (let i = 0; i < mesh.positions.length; i += 3)
          for (let k = 0; k < 3; k++) {
            expect(mesh.positions[i + k]!, label).toBeGreaterThanOrEqual(min[k]! - 0.01);
            expect(mesh.positions[i + k]!, label).toBeLessThanOrEqual(max[k]! + 0.01);
          }
        expect(furniturePlanStrokes(parts).length, label).toBeGreaterThan(0);
        // Fixed materials are library materials.
        for (const g of mesh.groups)
          if (g.surface.startsWith("material:"))
            expect(libraryMaterial(g.surface.slice(9)), `${label}: ${g.surface}`).toBeDefined();
        // Slots used are slots the item has.
        for (const g of mesh.groups)
          if (!g.surface.startsWith("material:")) expect(itemSlots(item), label).toContain(g.surface);
      }
    }
  });

  it("builds meshes whose normals face outward, in runs by slot", () => {
    const mesh = furnitureMesh(catalogItem("coffee-table")!.parts([1000, 500, 400]));
    expect(mesh.groups.map((g) => g.surface)).toEqual(["main", "trim"]);
    // Every triangle's winding agrees with its normals (counter-clockwise from outside).
    const p = mesh.positions;
    const n = mesh.normals;
    for (let t = 0; t < p.length; t += 9) {
      const ux = p[t + 3]! - p[t]!;
      const uy = p[t + 4]! - p[t + 1]!;
      const uz = p[t + 5]! - p[t + 2]!;
      const vx = p[t + 6]! - p[t]!;
      const vy = p[t + 7]! - p[t + 1]!;
      const vz = p[t + 8]! - p[t + 2]!;
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const avg = [0, 1, 2].map((k) => n[t + k]! + n[t + 3 + k]! + n[t + 6 + k]!);
      expect(cx * avg[0]! + cy * avg[1]! + cz * avg[2]!).toBeGreaterThan(0);
    }
  });

  it("finds pieces by name, room and keyword", () => {
    expect(searchCatalog("sofa").map((i) => i.id)).toEqual(["sofa-3", "sofa-2", "sofa-corner"]);
    expect(searchCatalog("couch").length).toBe(3);
    expect(searchCatalog("bed").map((i) => i.id)).toEqual(
      expect.arrayContaining(["bed-double", "bed-king", "bed-single"]),
    );
    expect(searchCatalog("wc").map((i) => i.id)).toEqual(["toilet"]);
    expect(searchCatalog("kitchen tab").map((i) => i.id)).toEqual(["dining-table", "dining-table-round"]);
    expect(searchCatalog("").length).toBe(FURNITURE_CATALOG.length);
    expect(searchCatalog("", "bathroom").every((i) => i.category === "bathroom")).toBe(true);
    expect(searchCatalog("zzz")).toEqual([]);
  });

  it("shows an unknown item as a plain box of the piece's size", () => {
    expect(furnitureItem("no-such-thing")).toBe(UNKNOWN_ITEM);
    const [min, max] = partsBounds(UNKNOWN_ITEM.parts([800, 400, 300]));
    expect([...min, ...max]).toEqual([-400, -200, 0, 400, 200, 300]);
  });
});

describe("furniture finishes", () => {
  it("has the item's slots, showing the item's defaults until set", () => {
    const sofa = createFurniture({ item: "sofa-3", position: [0, 0], size: [2100, 920, 850] });
    expect(finishSlots(sofa)).toEqual(["main", "trim"]);
    expect(shownFinish(sofa, "main")).toBe("fabric-grey");
    expect(shownFinish(sofa, "trim")).toBe("timber-walnut");
    const blue = { ...sofa, finishes: { main: "fabric-navy" } };
    expect(shownFinish(blue, "main")).toBe("fabric-navy");
    const rug = createFurniture({ item: "rug", position: [0, 0], size: [2000, 1400, 12] });
    expect(finishSlots(rug)).toEqual(["main"]);
    expect(materialUsage([sofa, blue, rug], "fabric-grey").surfaces).toBe(2);
  });
});

describe("furniture in plan", () => {
  it("turns and moves its footprint and symbol with the piece", () => {
    const piece = {
      item: "bed-double",
      position: [1000, 2000] as const,
      rotation: Math.PI / 2,
      size: [1600, 2100, 1000] as Vec3,
    };
    const corners = furnitureFootprint(piece);
    // Turned a quarter: the width runs along y, the depth along x.
    const xs = corners.map((p) => p[0]);
    const ys = corners.map((p) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2100);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(1600);
    for (const stroke of furnitureStrokes(piece))
      for (const [x, y] of stroke.points) {
        expect(x).toBeGreaterThanOrEqual(Math.min(...xs) - 0.01);
        expect(x).toBeLessThanOrEqual(Math.max(...xs) + 0.01);
        expect(y).toBeGreaterThanOrEqual(Math.min(...ys) - 0.01);
        expect(y).toBeLessThanOrEqual(Math.max(...ys) + 0.01);
      }
  });

  it("faces its front where asked, and turns in quarters", () => {
    expect(rotationFacing([0, -1])).toBeCloseTo(0);
    expect(rotationFacing([1, 0])).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(rotationFacing([0, 1]))).toBeCloseTo(Math.PI);
    expect(quarterTurn(0)).toBeCloseTo(Math.PI / 2);
    expect(quarterTurn(Math.PI / 2)).toBeCloseTo(Math.PI);
    expect(quarterTurn(Math.PI)).toBeCloseTo(-Math.PI / 2);
  });
});

describe("placeFurniture", () => {
  // A 4 × 3 m room of 200 mm walls on centre lines, drawn counter-clockwise: inner faces at x = 100 and
  // 3900, y = 100 and 2900.
  const room = [
    createWall({ id: "s", start: [0, 0], end: [4000, 0] }),
    createWall({ id: "e", start: [4000, 0], end: [4000, 3000] }),
    createWall({ id: "n", start: [4000, 3000], end: [0, 3000] }),
    createWall({ id: "w", start: [0, 3000], end: [0, 0] }),
  ];
  const faces: WallFace[] = wallFaces(solveWalls(room));
  const options = { reach: 300, step: 50 };

  it("finds each wall's two faces, looking away from the wall", () => {
    expect(faces.length).toBe(8);
    const south = faces.filter((f) => f.wall === "s");
    expect(south.map((f) => f.normal[1]).sort()).toEqual([-1, 1]);
  });

  it("stands a piece against the nearest wall face, back to the wall, a whole step from its nearer end", () => {
    // A sideboard 1600 × 450 near the south wall's inside: front faces north (+y), rotation π.
    const placed = placeFurniture([1234, 400], [1600, 450], 0, faces, options);
    expect(placed.face?.wall).toBe("s");
    expect(placed.corner).toBe(false);
    expect(Math.abs(placed.rotation)).toBeCloseTo(Math.PI);
    expect(placed.position[1]).toBeCloseTo(100 + 225);
    // Its nearer side (left, from the face's start at x = 100) a whole 50 mm step along.
    const side = placed.position[0] - 800 - 100;
    expect(close(side / 50, Math.round(side / 50), 1e-6)).toBe(true);
  });

  it("slides into a corner when its side comes within reach of the wall beside it", () => {
    const placed = placeFurniture([3500, 2500], [600, 600], 0, faces, options);
    expect(placed.corner).toBe(true);
    // Against the north or the east inner face, with its side touching the other.
    const [x, y] = placed.position;
    expect(close(x, 3900 - 300, 1e-6)).toBe(true);
    expect(close(y, 2900 - 300, 1e-6)).toBe(true);
  });

  it("slides out of the wall beside it however far it would run in", () => {
    // A 1900-wide bed against the north face with its centre 400 from the east face: 550 into that wall.
    const placed = placeFurniture([3500, 1900], [1900, 2100], 0, faces, options);
    expect(placed.face?.wall).toBe("n");
    expect(placed.corner).toBe(true);
    expect(placed.position[0]).toBeCloseTo(3900 - 950);
    expect(placed.position[1]).toBeCloseTo(2900 - 1050);
  });

  it("keeps its rotation and snaps to the grid away from walls, and goes exactly where asked with Alt", () => {
    const placed = placeFurniture([2012, 1488], [600, 600], 0.3, faces, options);
    expect(placed.face).toBeNull();
    expect(placed.rotation).toBe(0.3);
    expect(placed.position).toEqual([2000, 1500]);
    const free = placeFurniture([3500, 2500], [600, 600], 0.3, faces, { ...options, free: true });
    expect(free.position).toEqual([3500, 2500]);
    expect(free.face).toBeNull();
  });

  it("doesn't snap to a wall from behind it or beyond its ends", () => {
    // Outside the room south of the south wall: snaps to its outer face, facing south.
    const outside = placeFurniture([2000, -400], [600, 600], 0, faces, options);
    expect(outside.face?.wall).toBe("s");
    expect(outside.rotation).toBeCloseTo(0);
    expect(outside.position[1]).toBeCloseTo(-100 - 300);
    // Far from any face.
    expect(placeFurniture([8000, 8000], [600, 600], 0, faces, options).face).toBeNull();
  });

  // A base unit 600 × 600 in the north-east corner, back to the east face (front facing west).
  const corner = {
    position: [3600, 2600] as Vec2,
    rotation: rotationFacing([-1, 0]),
    size: [600, 600, 900] as Vec3,
  };

  it("slides against the side of a piece already along the face", () => {
    // An 800 sink unit wanted 70 mm short of the corner unit: it closes the gap rather than keeping to steps.
    const placed = placeFurniture([3600, 1830], [800, 600], 0, faces, { ...options, others: [corner] });
    expect(placed.face?.wall).toBe("e");
    expect(placed.position[0]).toBeCloseTo(3900 - 300);
    expect(placed.position[1]).toBeCloseTo(2300 - 400);
    // And the next unit along, wanted 40 mm into the sink, slides out against it.
    const sink = { position: placed.position, rotation: placed.rotation, size: [800, 600, 900] as Vec3 };
    const next = placeFurniture([3600, 1240], [600, 600], 0, faces, { ...options, others: [corner, sink] });
    expect(next.position[1]).toBeCloseTo(1500 - 300);
  });

  it("never overlaps a piece along the face, and ignores pieces out in the room", () => {
    // Wanted right on top of the corner unit, turned like it: pushed out along the face, beside it.
    const west = rotationFacing([-1, 0]);
    const placed = placeFurniture([3600, 2550], [600, 600], west, faces, { ...options, others: [corner] });
    expect(placed.position[1]).toBeCloseTo(2300 - 300);
    expect(placed.corner).toBe(false);
    // A table 1.5 m out from the east face doesn't stand in the way of a unit against it.
    const table = { position: [2100, 1500] as Vec2, rotation: 0, size: [1200, 800, 750] as Vec3 };
    const free = placeFurniture([3600, 1500], [600, 600], 0, faces, { ...options, others: [table] });
    expect(free.position).toEqual(placeFurniture([3600, 1500], [600, 600], 0, faces, options).position);
  });

  it("slides out of a piece the way that keeps it on the face, never into the wall across it", () => {
    // A sofa 2100 long against the west face, running into the north-west corner. A 450 lamp wanted over its
    // north end, against the north face, goes east of it: west would put it inside the west wall.
    const sofa = {
      position: [560, 1850] as Vec2,
      rotation: rotationFacing([1, 0]),
      size: [2100, 920, 800] as Vec3,
    };
    const lamp = placeFurniture([400, 2650], [450, 450], 0, faces, { ...options, others: [sofa] });
    expect(lamp.face?.wall).toBe("n");
    expect(lamp.position[0]).toBeCloseTo(100 + 920 + 225);
    // Against the west face it goes south of the sofa, not north into the north wall.
    const west = placeFurniture([350, 2600], [450, 450], rotationFacing([1, 0]), faces, {
      ...options,
      others: [sofa],
    });
    expect(west.face?.wall).toBe("w");
    expect(west.position[1]).toBeCloseTo(2900 - 2100 - 225);
  });

  it("in a corner, backs onto the wall its turn faces away from", () => {
    // As near the north face as the east one: facing south (rotation 0) it backs onto the north face;
    // turned a quarter (facing east or west), onto the east face. Space picks the wall.
    const at: Vec2 = [3590, 2610];
    expect(placeFurniture(at, [600, 650], 0, faces, options).face?.wall).toBe("n");
    expect(placeFurniture(at, [600, 650], Math.PI / 2, faces, options).face?.wall).toBe("e");
    expect(placeFurniture(at, [600, 650], -Math.PI / 2, faces, options).face?.wall).toBe("e");
    // A face clearly nearer wins whatever the turn.
    expect(placeFurniture([3590, 2200], [600, 650], 0, faces, options).face?.wall).toBe("e");
  });
});

describe("schema v10", () => {
  it("upgrades v9 documents unchanged", () => {
    const doc = { format: "house-studio/document", version: 9, entities: [{ id: "x", kind: "Block" }] };
    expect(HOUSE_SCHEMA.migrations?.[9]?.(doc as never)).toEqual(doc);
  });
});
