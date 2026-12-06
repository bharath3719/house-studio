import { area, containsPoint, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { resolveOpenings, wallFrame, type OpeningCut } from "./openings";
import { buildPlanDrawing, clipAlong, pickPlan, type PlanInput, type PlanRegion } from "./planDrawing";
import { roofEdgesFor, roofGeometry } from "./roofs";
import { createBlock, createOpening, createWall, type OpeningEntity, type WallEntity } from "./schema";
import { libraryWallType } from "./wallTypes";
import { solveWalls } from "./walls";

/** Walls around a 5 × 4 m box, 200 mm thick on their centrelines, 2.7 m high. */
function box(init: Partial<WallEntity> = {}): WallEntity[] {
  const corners: Vec2[] = [
    [0, 0],
    [5000, 0],
    [5000, 4000],
    [0, 4000],
  ];
  return corners.map((start, i) =>
    createWall({ id: `w${i + 1}`, start, end: corners[(i + 1) % 4]!, thickness: 200, height: 2700, ...init }),
  );
}

const door = (host: string, offset: number, init: Partial<OpeningEntity> = {}) =>
  createOpening({
    id: "o1",
    host,
    typeId: "door-single",
    offset,
    width: 900,
    height: 2100,
    sill: 0,
    ...init,
  });

const window_ = (host: string, offset: number, sill: number) =>
  createOpening({ id: "o1", host, typeId: "window-casement", offset, width: 1200, height: 1200, sill });

/** A plan of walls and openings, with cuts worked out the way the editor does. */
function plan(walls: WallEntity[], openings: OpeningEntity[] = [], extra: Partial<PlanInput> = {}) {
  const outlines = solveWalls(walls);
  const cuts = new Map<string, OpeningCut>();
  for (const wall of walls) {
    const hosted = openings.filter((o) => o.host === wall.id);
    for (const cut of resolveOpenings(wall, outlines.get(wall.id)!, hosted).cuts) cuts.set(cut.id, cut);
  }
  return buildPlanDrawing({ walls, outlines, openings, cuts, rooms: [], blocks: [], ...extra });
}

const styled = (drawing: ReturnType<typeof plan>, style: string, id?: string) =>
  drawing.items.filter((i) => i.style === style && (id === undefined || i.id === id));

describe("buildPlanDrawing", () => {
  it("draws walls cut at 1.2 m as solid pieces matching their outlines", () => {
    const walls = box();
    const drawing = plan(walls);
    const pieces = styled(drawing, "wall");
    expect(pieces).toHaveLength(4);
    const outlines = solveWalls(walls);
    for (const piece of pieces) {
      expect(Math.abs(area(piece.points))).toBeCloseTo(Math.abs(area(outlines.get(piece.id!)!.polygon)));
      expect(piece.closed).toBe(true);
    }
    expect(drawing.bounds).toEqual({ min: [-100, -100], max: [5100, 4100] });
  });

  it("fills a generic wall with plain poché under its outline", () => {
    const drawing = plan(box());
    const fills = styled(drawing, "layerSolid", "w1");
    expect(fills).toHaveLength(1);
    expect(fills[0]!.points).toEqual(styled(drawing, "wall", "w1")[0]!.points);
  });

  it("draws one hatched band per layer, exterior on the outside of a counter-clockwise room", () => {
    const cavity = libraryWallType("walltype-brick-cavity")!;
    const walls = box({ typeId: cavity.id, thickness: 315 });
    const drawing = plan(walls, [door("w1", 1500)], { types: new Map([[cavity.id, cavity]]) });
    const outline = solveWalls(walls).get("w1")!;
    const bands = ["layerBrick", "layerAir", "layerInsulation", "layerBlock", "layerFinish"];
    // Two pieces either side of the door, each split into five layers.
    for (const style of bands) expect(styled(drawing, style, "w1"), style).toHaveLength(2);
    const layered = bands.flatMap((style) => styled(drawing, style, "w1"));
    const pieces = styled(drawing, "wall", "w1");
    const sum = (items: typeof layered) => items.reduce((a, i) => a + Math.abs(area(i.points)), 0);
    expect(sum(layered)).toBeCloseTo(sum(pieces), 3);
    expect(sum(pieces)).toBeCloseTo(Math.abs(area(outline.polygon)) - 900 * 315, 3);
    // w1 runs along y = 0 with the room above it: brick is the band below, plaster the one above.
    const ys = (style: string) => styled(drawing, style, "w1")[0]!.points.map((p) => p[1]);
    expect(Math.max(...ys("layerBrick"))).toBeCloseTo(-57.5);
    expect(Math.min(...ys("layerFinish"))).toBeCloseTo(142.5);
  });

  it("breaks a wall at a door and draws its frame, swing arc and open leaf", () => {
    const drawing = plan(box(), [door("w1", 1500)]);
    const pieces = styled(drawing, "wall", "w1");
    expect(pieces).toHaveLength(2);
    // The gap is the door's width, 1050 to 1950 along the wall.
    const xs = pieces.map((p) => p.points.map((q) => q[0]));
    expect(Math.max(...xs[0]!)).toBeCloseTo(1050);
    expect(Math.min(...xs[1]!)).toBeCloseTo(1950);
    expect(styled(drawing, "frame", "o1").length).toBeGreaterThan(0);
    const [swing] = styled(drawing, "swing", "o1");
    const [leaf] = styled(drawing, "leaf", "o1");
    expect(swing!.closed).toBe(false);
    expect(swing!.points.length).toBeGreaterThan(8);
    expect(leaf!.points).toHaveLength(2);
    // A door on the floor has no sill to see.
    expect(styled(drawing, "sill", "o1")).toHaveLength(0);
  });

  it("draws a window the plane cuts with glass, frames and the wall faces seen below it", () => {
    const drawing = plan(box(), [window_("w1", 2500, 900)]);
    expect(styled(drawing, "wall", "w1")).toHaveLength(2);
    expect(styled(drawing, "glass", "o1").length).toBeGreaterThan(0);
    expect(styled(drawing, "frame", "o1").length).toBeGreaterThan(0);
    const faces = styled(drawing, "sill", "o1").filter((i) => !i.closed);
    expect(faces).toHaveLength(2);
    expect(faces.map((f) => f.points[0]![1]).sort((a, b) => a - b)).toEqual([-100, 100]);
  });

  it("dashes a window above the cut and leaves its wall whole", () => {
    const drawing = plan(box(), [window_("w1", 2500, 1500)]);
    expect(styled(drawing, "wall", "w1")).toHaveLength(1);
    expect(styled(drawing, "hidden", "o1")).toHaveLength(1);
    expect(styled(drawing, "glass", "o1")).toHaveLength(0);
  });

  it("outlines walls lower than the cut instead of filling them", () => {
    const drawing = plan(box({ height: 1000 }));
    expect(styled(drawing, "wall")).toHaveLength(0);
    expect(styled(drawing, "wallLow")).toHaveLength(4);
  });

  it("marks openings that don't fit their wall as conflicts", () => {
    // Reaches past the corner.
    const drawing = plan(box(), [door("w1", 200)]);
    expect(styled(drawing, "conflict", "o1")).toHaveLength(1);
    expect(styled(drawing, "wall", "w1")).toHaveLength(1);
  });

  it("draws rooms, blocks and the level below, and frames the level below when the level is empty", () => {
    const below: Vec2[][] = [
      [
        [0, 0],
        [8000, 0],
        [8000, 6000],
      ],
    ];
    const empty = plan([], [], { below });
    expect(styled(empty, "under")).toHaveLength(1);
    expect(empty.bounds).toEqual({ min: [0, 0], max: [8000, 6000] });

    const room: Vec2[] = [
      [100, 100],
      [4900, 100],
      [4900, 3900],
      [100, 3900],
    ];
    const block = createBlock({ id: "b1", position: [8000, 0, 0], size: [2000, 1000, 1000], rotation: 0 });
    const drawing = plan(box(), [], {
      rooms: [
        { id: "r1", polygon: room },
        { id: null, polygon: room },
      ],
      blocks: [block],
    });
    expect(styled(drawing, "room")).toHaveLength(2);
    expect(styled(drawing, "block", "b1")).toHaveLength(1);
    // Areas without a room yet are drawn but can't be picked.
    expect(drawing.regions.filter((r) => r.kind === "room").map((r) => r.id)).toEqual(["r1"]);
    // Front to back: openings, walls, blocks, rooms.
    expect(drawing.regions.map((r) => r.kind)).toEqual(["wall", "wall", "wall", "wall", "block", "room"]);
  });
});

describe("clipAlong", () => {
  it("keeps the part of a polygon between two distances along a wall", () => {
    const [w] = box();
    const frame = wallFrame(w!);
    const outline = solveWalls(box()).get("w1")!.polygon;
    const piece = clipAlong(outline, frame, 1000, 2000);
    expect(Math.abs(area(piece))).toBeCloseTo(1000 * 200);
    expect(clipAlong(outline, frame, -Infinity, Infinity)).toEqual(outline);
  });
});

describe("pickPlan", () => {
  const drawing = plan(box(), [door("w1", 1500)], {
    rooms: [
      {
        id: "r1",
        polygon: [
          [100, 100],
          [4900, 100],
          [4900, 3900],
          [100, 3900],
        ],
      },
    ],
  });
  const kindAt = (p: Vec2, accept?: (r: PlanRegion) => boolean) =>
    pickPlan(drawing.regions, p, 50, accept)?.id;

  it("picks a door over the wall it sits in", () => {
    expect(kindAt([1500, 0])).toBe("o1");
    expect(kindAt([3000, 0])).toBe("w1");
  });

  it("picks a wall the point is near, so thin walls stay easy to hit", () => {
    expect(kindAt([3000, 140])).toBe("w1");
    expect(kindAt([3000, -140])).toBe("w1");
  });

  it("picks the room only well inside it", () => {
    expect(kindAt([2500, 2000])).toBe("r1");
    expect(kindAt([2500, 2000], (r) => r.kind !== "room")).toBeUndefined();
    expect(kindAt([3000, 0], (r) => r.kind === "room")).toBeUndefined();
    expect(kindAt([3000, 140], (r) => r.kind === "room")).toBe("r1");
  });

  it("picks nothing outside the house", () => {
    expect(kindAt([-1000, -1000])).toBeUndefined();
  });

  it("regions cover what is drawn", () => {
    const wall = drawing.regions.find((r) => r.id === "w2")!;
    expect(containsPoint(wall.polygon, [5000, 2000])).toBe(true);
  });
});

describe("roofs in the plan", () => {
  // A hip roof on the box's outer faces with a 400 mm overhang: eaves from (-500, -500) to (5500, 4500),
  // ridge from (2000, 2000) to (3000, 2000).
  const outline: Vec2[] = [
    [-100, -100],
    [5100, -100],
    [5100, 4100],
    [-100, 4100],
  ];
  const geometry = roofGeometry({
    outline,
    edges: roofEdgesFor(outline, "hip"),
    pitch: Math.PI / 4,
    overhang: 400,
    thickness: 200,
    baseHeight: 2700,
  })!;
  const room = {
    id: "r1",
    polygon: [
      [100, 100],
      [4900, 100],
      [4900, 3900],
      [100, 3900],
    ] as Vec2[],
  };
  const drawing = plan(box(), [], { rooms: [room], roofs: [{ id: "roof1", geometry }] });
  const at = (p: Vec2) => pickPlan(drawing.regions, p, 50)?.id;

  it("dashes the eave line and the ridges and hips, and frames the eaves", () => {
    const items = styled(drawing, "roof", "roof1");
    expect(items).toHaveLength(1 + geometry.lines.length);
    expect(items[0]!.closed).toBe(true);
    expect(geometry.lines).toHaveLength(5);
    expect(drawing.bounds).toEqual({ min: [-500, -500], max: [5500, 4500] });
  });

  it("picks a roof near its lines or in its overhang, and the room under it elsewhere", () => {
    expect(at([2500, 2000])).toBe("roof1");
    expect(at([2500, -500])).toBe("roof1");
    expect(at([2500, -300])).toBe("roof1");
    expect(at([2500, 800])).toBe("r1");
    expect(at([3000, -100])).toBe("w1");
    expect(at([-1000, -1000])).toBeUndefined();
  });
});
