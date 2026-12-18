import { area, containsPoint, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { defaultCeilingHeight, nextLevelFields, restack } from "./levels";
import { matchRooms, planRooms, reconcileRooms } from "./rooms";
import { createLevel, createRoom, createWall, type RoomEntity, type WallEntity } from "./schema";
import { solveWalls } from "./walls";

/** Walls around a closed loop of corners, 200 mm thick on their centrelines. */
function loop(corners: Vec2[], prefix = "w", init: Partial<WallEntity> = {}): WallEntity[] {
  return corners.map((start, i) =>
    createWall({ id: `${prefix}${i + 1}`, start, end: corners[(i + 1) % corners.length]!, ...init }),
  );
}

const box = (w: number, h: number, x = 0, y = 0): Vec2[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

/** Bounding box of a polygon. */
function bounds(polygon: readonly Vec2[]) {
  const xs = polygon.map((p) => p[0]);
  const ys = polygon.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

describe("planRooms", () => {
  it("finds the room inside a closed rectangle, along the walls' inner faces", () => {
    const plan = planRooms(loop(box(5000, 4000)));
    expect(plan.rooms).toHaveLength(1);
    const [room] = plan.rooms;
    expect(room!.polygon).toHaveLength(4);
    expect(bounds(room!.polygon)).toEqual([100, 100, 4900, 3900]);
    expect(room!.area).toBeCloseTo(4800 * 3800);
    expect(room!.perimeter).toBeCloseTo(2 * (4800 + 3800));
    expect(room!.label).toEqual([2500, 2000]);
    expect([...room!.sides].sort()).toEqual(["w1:left", "w2:left", "w3:left", "w4:left"]);
    // The slab goes under the walls too: the outer faces.
    expect(plan.footprints).toHaveLength(1);
    expect(bounds(plan.footprints[0]!)).toEqual([-100, -100, 5100, 4100]);
    expect(area(plan.footprints[0]!)).toBeCloseTo(5200 * 4200);
  });

  it("finds nothing until the walls close", () => {
    const corners = box(5000, 4000);
    const open = loop(corners).slice(0, 3);
    expect(planRooms(open)).toEqual({ rooms: [], footprints: [] });
  });

  it("splits a room in two at a wall that ends on both sides (T joins)", () => {
    const walls = [...loop(box(6000, 4000)), createWall({ id: "d", start: [2000, 0], end: [2000, 4000] })];
    const rooms = planRooms(walls).rooms.sort((a, b) => a.area - b.area);
    expect(rooms).toHaveLength(2);
    expect(bounds(rooms[0]!.polygon)).toEqual([100, 100, 1900, 3900]);
    expect(rooms[0]!.area).toBeCloseTo(1800 * 3800);
    expect(bounds(rooms[1]!.polygon)).toEqual([2100, 100, 5900, 3900]);
    expect(rooms[1]!.area).toBeCloseTo(3800 * 3800);
    expect(rooms[1]!.sides).toContain("d:right");
  });

  it("records where each room runs along the wall faces around it, split at T joins", () => {
    const walls = [...loop(box(6000, 4000)), createWall({ id: "d", start: [2000, 0], end: [2000, 4000] })];
    const rooms = planRooms(walls).rooms.sort((a, b) => a.area - b.area);
    const along = (i: number, side: string) =>
      rooms[i]!.spans.filter((s) => `${s.wall}:${s.side}` === side).map((s) => [s.from, s.to]);
    for (const room of rooms) expect(room.spans).toHaveLength(room.sides.length);
    // The bottom wall runs from x 0 to 6000; the divider meets it at 2000.
    expect(along(0, "w1:left")).toEqual([[0, 2000]]);
    expect(along(1, "w1:left")).toEqual([[2000, 6000]]);
    // The top wall runs from x 6000 back to 0, so the divider meets it 4000 along.
    expect(along(0, "w3:left")).toEqual([[4000, 6000]]);
    expect(along(1, "w3:left")).toEqual([[0, 4000]]);
    expect(along(0, "d:left")).toEqual([[0, 4000]]);
    expect(along(1, "d:right")).toEqual([[0, 4000]]);
  });

  it("treats a side made of several walls in a line as one straight side", () => {
    const walls = [
      createWall({ id: "a", start: [0, 0], end: [2500, 0] }),
      createWall({ id: "b", start: [2500, 0], end: [5000, 0] }),
      createWall({ id: "c", start: [5000, 0], end: [5000, 4000] }),
      createWall({ id: "d", start: [5000, 4000], end: [0, 4000] }),
      createWall({ id: "e", start: [0, 4000], end: [0, 0] }),
    ];
    const [room] = planRooms(walls).rooms;
    expect(room!.polygon).toHaveLength(4);
    expect(room!.area).toBeCloseTo(4800 * 3800);
  });

  it("goes around a wall that juts into a room, and keeps it out of the area", () => {
    const walls = [...loop(box(5000, 4000)), createWall({ id: "stub", start: [2500, 0], end: [2500, 1500] })];
    const [room] = planRooms(walls).rooms;
    expect(room!.area).toBeCloseTo(4800 * 3800 - 200 * 1400);
    expect(containsPoint(room!.polygon, [2500, 1000])).toBe(false);
    expect(containsPoint(room!.polygon, [2500, 1700])).toBe(true);
  });

  it("subtracts free-standing walls inside a room, which get no slab of their own", () => {
    const walls = [
      ...loop(box(5000, 4000)),
      createWall({ id: "free", start: [1500, 2000], end: [3500, 2000] }),
    ];
    const plan = planRooms(walls);
    expect(plan.rooms).toHaveLength(1);
    expect(plan.rooms[0]!.area).toBeCloseTo(4800 * 3800 - 2000 * 200);
    expect(plan.footprints).toHaveLength(1);
  });

  it("puts an L-shaped room's label inside it", () => {
    const corners: Vec2[] = [
      [0, 0],
      [6000, 0],
      [6000, 2000],
      [2000, 2000],
      [2000, 6000],
      [0, 6000],
    ];
    const [room] = planRooms(loop(corners)).rooms;
    expect(room!.polygon).toHaveLength(6);
    expect(containsPoint(room!.polygon, room!.label)).toBe(true);
    expect(room!.area).toBeCloseTo(5800 * 1800 + 1800 * 4000);
  });

  it("handles a grid of rooms with a four-way joint", () => {
    const walls = [
      ...loop(box(6000, 6000)),
      createWall({ id: "h", start: [0, 3000], end: [6000, 3000] }),
      createWall({ id: "v1", start: [3000, 0], end: [3000, 3000] }),
      createWall({ id: "v2", start: [3000, 3000], end: [3000, 6000] }),
    ];
    const rooms = planRooms(walls).rooms;
    expect(rooms).toHaveLength(4);
    for (const room of rooms) expect(room.area).toBeCloseTo(2800 * 2800);
  });

  it("never joins walls on different levels", () => {
    const ground = loop(box(5000, 4000), "g");
    const upper = loop(box(5000, 4000), "u", { level: "upper" });
    const outlines = solveWalls([...ground, ...upper]);
    expect(outlines.get("g1")!.polygon).toEqual(outlines.get("u1")!.polygon);
    // A stub on the upper level ending on a ground wall's line makes no T with it.
    const stub = createWall({ id: "s", start: [2500, 0], end: [2500, -2000], level: "upper" });
    const withStub = solveWalls([...ground, stub]);
    expect(withStub.get("g1")!.polygon).toEqual(outlines.get("g1")!.polygon);
    expect(area(withStub.get("s")!.polygon)).toBeCloseTo(2000 * 200);
  });
});

describe("following rooms through edits", () => {
  const level = "level-ground";
  const reconcile = (before: WallEntity[], after: WallEntity[], rooms: RoomEntity[]) =>
    reconcileRooms({ level, before, after, rooms, names: rooms.map((r) => r.name), ceilingHeight: 2700 });

  it("creates a numbered room when walls close an area", () => {
    const walls = loop(box(5000, 4000));
    const edits = reconcile(walls.slice(0, 3), walls, []);
    expect(edits.remove).toEqual([]);
    expect(edits.create).toHaveLength(1);
    expect(edits.create[0]).toMatchObject({
      name: "Room 1",
      level,
      point: [2500, 2000],
      ceilingHeight: 2700,
    });
  });

  it("keeps a room's name when its walls move, and keeps its label at the centre", () => {
    const before = loop(box(5000, 4000));
    const room = createRoom({ id: "r", name: "Kitchen", level, point: [2500, 2000] });
    // The whole room moves 10 m east: its point is left outside, so it follows its walls.
    const after = before.map((w) => ({
      ...w,
      start: [w.start[0] + 10_000, w.start[1]] as Vec2,
      end: [w.end[0] + 10_000, w.end[1]] as Vec2,
    }));
    const edits = reconcile(before, after, [room]);
    expect(edits.create).toEqual([]);
    expect(edits.remove).toEqual([]);
    expect(edits.update.get("r")).toEqual({ point: [12_500, 2000] });
    // Nothing changed: nothing to do.
    const same = reconcile(before, before, [room]);
    expect([same.create, same.remove, [...same.update]]).toEqual([[], [], []]);
  });

  it("keeps the part of a split room its label is in, and names the other part", () => {
    const before = loop(box(6000, 4000));
    const room = createRoom({ id: "r", name: "Living", level, point: [3000, 2000] });
    const after = [...before, createWall({ id: "d", start: [2000, 0], end: [2000, 4000] })];
    const edits = reconcile(before, after, [room]);
    expect(edits.remove).toEqual([]);
    expect(edits.update.get("r")!.point[0]).toBeGreaterThan(2000);
    expect(edits.create).toHaveLength(1);
    expect(edits.create[0]!.name).toBe("Room 1");
    expect(edits.create[0]!.point[0]).toBeLessThan(2000);
  });

  it("merges rooms when the wall between them goes: the larger keeps its name", () => {
    const outer = loop(box(6000, 4000));
    const before = [...outer, createWall({ id: "d", start: [2000, 0], end: [2000, 4000] })];
    const small = createRoom({ id: "small", name: "Hall", level, point: [1000, 2000] });
    const large = createRoom({ id: "large", name: "Living", level, point: [4000, 2000] });
    const edits = reconcile(before, outer, [small, large]);
    expect(edits.remove).toEqual(["small"]);
    expect(edits.create).toEqual([]);
    expect(edits.update.get("large")).toEqual({ point: [3000, 2000] });
  });

  it("removes a room when its walls no longer enclose it", () => {
    const before = loop(box(5000, 4000));
    const room = createRoom({ id: "r", level, point: [2500, 2000] });
    expect(reconcile(before, before.slice(1), [room]).remove).toEqual(["r"]);
  });

  it("matches by shared wall faces only when a room's point is in no area", () => {
    const faces = planRooms([
      ...loop(box(6000, 4000)),
      createWall({ id: "d", start: [2000, 0], end: [2000, 4000] }),
    ]).rooms;
    const lost = createRoom({ id: "lost", level, point: [-5000, -5000] });
    const right = faces.findIndex((f) => f.sides.includes("d:right"));
    const match = matchRooms(faces, [lost], () => ({ sides: ["d:right", "w2:left"], area: 1 }));
    expect(match.byFace[right]).toBe("lost");
    expect(matchRooms(faces, [lost], () => undefined).orphans).toEqual(["lost"]);
  });
});

describe("levels", () => {
  const ground = createLevel({ id: "g", elevation: 0 });
  const first = createLevel({ id: "f", name: "Level 1", elevation: 2900 });

  it("stacks a new level one floor-to-floor height above the top one", () => {
    expect(nextLevelFields([ground])).toEqual({
      name: "Level 1",
      elevation: 2900,
      height: 2900,
      slabThickness: 200,
    });
    expect(nextLevelFields([ground, first]).elevation).toBe(5800);
  });

  it("gives rooms a ceiling up to the slab above, or the level's height less its slab at the top", () => {
    expect(defaultCeilingHeight([ground, first], "g")).toBe(2700);
    expect(defaultCeilingHeight([ground, { ...first, elevation: 3200 }], "g")).toBe(3000);
    expect(defaultCeilingHeight([ground, first], "f")).toBe(2700);
  });

  it("moves the levels above when a level's elevation or height changes", () => {
    const second = createLevel({ id: "s", elevation: 5800 });
    expect(restack([ground, first, second], "g", { height: 3000 })).toEqual(
      new Map([
        ["f", 3000],
        ["s", 5900],
      ]),
    );
    expect(restack([ground, first, second], "f", { elevation: 3100 })).toEqual(new Map([["s", 6000]]));
    expect(restack([ground, first], "f", { height: 2900 }).size).toBe(0);
  });
});

describe("naming new rooms from labels (ADR 0016)", () => {
  const level = "level-ground";
  // Two rooms side by side: 0–4000 and 4000–8000 along x.
  const walls = [...loop(box(8000, 4000)), createWall({ id: "p", start: [4000, 0], end: [4000, 4000] })];
  const named = (
    labels: { point: Vec2; name: string; numbered?: boolean }[],
    { rooms = [] as RoomEntity[], names = [] as string[], before = [] as WallEntity[] } = {},
  ) =>
    reconcileRooms({
      level,
      before,
      after: walls,
      rooms,
      names: [...names, ...rooms.map((r) => r.name)],
      ceilingHeight: 2700,
      labels: labels.map((l) => ({ numbered: true, ...l })),
    })
      .create.sort((a, b) => a.point[0] - b.point[0])
      .map((r) => r.name);

  it("names each new room by the label inside it", () => {
    expect(
      named([
        { point: [6000, 2000], name: "Bedroom" },
        { point: [1500, 2500], name: "Kitchen" },
      ]),
    ).toEqual(["Kitchen", "Bedroom"]);
  });

  it("numbers names that repeat in reading order, but not closets", () => {
    expect(
      named([
        { point: [6000, 2000], name: "Bedroom" },
        { point: [1000, 2000], name: "Bedroom" },
      ]),
    ).toEqual(["Bedroom 1", "Bedroom 2"]);
    expect(
      named([
        { point: [6000, 2000], name: "Closet", numbered: false },
        { point: [1000, 2000], name: "Closet", numbered: false },
      ]),
    ).toEqual(["Closet", "Closet"]);
  });

  it("numbers a name a room already has", () => {
    expect(named([{ point: [1000, 2000], name: "Bedroom" }], { names: ["Bedroom"] })).toEqual([
      "Bedroom 1",
      "Room 1",
    ]);
  });

  it("prefers a room's name to a closet's where a room has both, else the label nearer its middle", () => {
    expect(
      named([
        { point: [3500, 3500], name: "Closet", numbered: false },
        { point: [500, 500], name: "Bedroom" },
        { point: [6000, 2000], name: "Dining" },
        { point: [7500, 3500], name: "Kitchen" },
      ]),
    ).toEqual(["Bedroom", "Dining"]);
  });

  it("leaves rooms that were already there alone, and labels outside every room unused", () => {
    const left = loop(box(4000, 4000), "l");
    const kitchen = createRoom({ id: "k", name: "Kitchen", level, point: [2000, 2000] });
    const edits = reconcileRooms({
      level,
      before: left,
      after: walls,
      rooms: [kitchen],
      names: ["Kitchen"],
      ceilingHeight: 2700,
      labels: [
        { point: [2000, 2000], name: "Bedroom", numbered: true },
        { point: [20_000, 2000], name: "Hall", numbered: true },
      ],
    });
    expect(edits.create.map((r) => r.name)).toEqual(["Room 1"]);
    expect(edits.remove).toEqual([]);
  });
});
