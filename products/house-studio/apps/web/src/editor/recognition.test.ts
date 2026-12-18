import { distance, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { recognitionOptions } from "./planRecognition";
import {
  hollowWalls,
  recognizePicture,
  recognizePlan,
  thickInk,
  UNSURE,
  type RecognizedWall,
} from "./recognition";
import type { InkMap } from "./trace";

/**
 * A small plan drawn in pixels at 10 mm a pixel: a 6 × 4 m box of 150 mm walls with a door in its front, a
 * window in its back, and a 100 mm partition with a door of its own; plus hatching, a column and a word's
 * worth of strokes beside it that aren't walls.
 */
type Shape =
  | { kind: "rect"; x0: number; y0: number; x1: number; y1: number }
  | { kind: "arc"; centre: Vec2; radius: number; from: number; to: number }
  | { kind: "line"; a: Vec2; b: Vec2; width: number };

const rect = (x0: number, y0: number, x1: number, y1: number): Shape => ({ kind: "rect", x0, y0, x1, y1 });
const line = (a: Vec2, b: Vec2, width = 1.5): Shape => ({ kind: "line", a, b, width });
/** Lines joining points in turn. */
const polyline = (points: readonly Vec2[], width: number): Shape[] =>
  points.slice(1).map((p, k) => line(points[k]!, p, width));
/** A quarter circle about `centre`, angles in degrees with y down. */
const arc = (centre: Vec2, radius: number, from: number, to: number): Shape => ({
  kind: "arc",
  centre,
  radius,
  from: (from * Math.PI) / 180,
  to: (to * Math.PI) / 180,
});

const PLAN: Shape[] = [
  // Outer walls, faces at 50 and 650 across, 50 and 450 down, 15 px thick.
  rect(50, 50, 400, 65), // back, up to the window
  rect(520, 50, 650, 65), // back, after it
  rect(50, 435, 450, 450), // front, up to the door
  rect(540, 435, 650, 450), // front, after it
  rect(50, 50, 65, 450), // left
  rect(635, 50, 650, 450), // right
  // The window: frame and glass lines along the back wall, across the gap.
  line([400, 54], [520, 54]),
  line([400, 61], [520, 61]),
  // The front door: hung from x 450 on the inside face, opening into the room.
  arc([450, 435], 90, -90, 0),
  line([450, 435], [450, 345]),
  // The partition, 10 px thick at x 345 to 355, with a door from y 200 to 280 opening right.
  rect(345, 65, 355, 200),
  rect(345, 280, 355, 435),
  arc([355, 200], 80, 0, 90),
  line([355, 200], [435, 200]),
  // Not walls: hatching, a column, strokes of lettering.
  ...Array.from({ length: 12 }, (_, i) => line([680 + i * 8, 60], [680 + i * 8 + 40, 160])),
  rect(720, 300, 732, 312),
  line([700, 400], [700, 430]),
  line([700, 400], [715, 400]),
  line([720, 400], [720, 430]),
  line([730, 400], [745, 430]),
];

/** Draws the plan into an ink map, turned by `turn` degrees about its middle. */
function draw(shapes: readonly Shape[], turn = 0): InkMap {
  const width = 800;
  const height = 500;
  const ink = new Uint8Array(width * height);
  const c = Math.cos((-turn * Math.PI) / 180);
  const s = Math.sin((-turn * Math.PI) / 180);
  const inShape = (p: Vec2, shape: Shape): boolean => {
    if (shape.kind === "rect")
      return p[0] >= shape.x0 && p[0] < shape.x1 && p[1] >= shape.y0 && p[1] < shape.y1;
    if (shape.kind === "line") {
      const [a, b] = [shape.a, shape.b];
      const ab: Vec2 = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / (ab[0] ** 2 + ab[1] ** 2)),
      );
      return distance(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]) <= shape.width / 2;
    }
    const d = distance(p, shape.centre);
    const angle = Math.atan2(p[1] - shape.centre[1], p[0] - shape.centre[0]);
    return Math.abs(d - shape.radius) <= 0.75 && angle >= shape.from - 0.02 && angle <= shape.to + 0.02;
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      // The pixel's centre, turned back into the plan's own frame.
      const dx = x + 0.5 - width / 2;
      const dy = y + 0.5 - height / 2;
      const p: Vec2 = [width / 2 + dx * c - dy * s, height / 2 + dx * s + dy * c];
      if (shapes.some((shape) => inShape(p, shape))) ink[y * width + x] = 1;
    }
  return { width, height, ink };
}

const OPTIONS = recognitionOptions(10);

const isAlong = (w: RecognizedWall, axis: 0 | 1) =>
  Math.abs(w.end[axis] - w.start[axis]) > 5 * Math.abs(w.end[1 - axis]! - w.start[1 - axis]!);
const pointAlong = (w: RecognizedWall, offset: number): Vec2 => {
  const length = distance(w.start, w.end);
  return [
    w.start[0] + ((w.end[0] - w.start[0]) * offset) / length,
    w.start[1] + ((w.end[1] - w.start[1]) * offset) / length,
  ];
};
/** The found wall whose centreline passes nearest a point, if within a few pixels. */
function wallThrough(walls: readonly RecognizedWall[], p: Vec2): RecognizedWall | undefined {
  return walls.find((w) => {
    const length = distance(w.start, w.end);
    const u: Vec2 = [(w.end[0] - w.start[0]) / length, (w.end[1] - w.start[1]) / length];
    const t = (p[0] - w.start[0]) * u[0] + (p[1] - w.start[1]) * u[1];
    const across = Math.abs((p[0] - w.start[0]) * u[1] - (p[1] - w.start[1]) * u[0]);
    return t >= -2 && t <= length + 2 && across <= 3;
  });
}

describe("recognizePlan", () => {
  const found = recognizePlan(draw(PLAN), OPTIONS);

  it("finds the box's four walls and the partition, closed at their corners, and nothing else", () => {
    expect(found.walls).toHaveLength(5);
    expect(found.angle).toBeCloseTo(0, 2);
    const back = wallThrough(found.walls, [345, 57.5])!;
    const front = wallThrough(found.walls, [345, 442.5])!;
    const left = wallThrough(found.walls, [57.5, 250])!;
    const right = wallThrough(found.walls, [642.5, 250])!;
    const partition = wallThrough(found.walls, [350, 250])!;
    for (const w of [back, front, left, right, partition]) expect(w).toBeDefined();
    expect(isAlong(back, 0) && isAlong(front, 0) && isAlong(left, 1) && isAlong(partition, 1)).toBe(true);
    // Corners at the centrelines' crossings; the partition ends on the walls' centrelines.
    expect(distance(back.start, back.end)).toBeCloseTo(585, -1);
    expect(distance(partition.start, partition.end)).toBeCloseTo(385, -1);
    expect(back.thickness).toBeCloseTo(15, 0);
    expect(partition.thickness).toBeCloseTo(10, 0);
    for (const w of found.walls) expect(w.confidence).toBeGreaterThanOrEqual(UNSURE);
  });

  it("reads the door, the window and the partition's door in the walls' gaps", () => {
    const back = wallThrough(found.walls, [345, 57.5])!;
    const front = wallThrough(found.walls, [345, 442.5])!;
    const partition = wallThrough(found.walls, [350, 250])!;
    expect(back.openings).toHaveLength(1);
    expect(back.openings[0]).toMatchObject({ category: "window" });
    expect(back.openings[0]!.width).toBeCloseTo(120, -1);
    expect(pointAlong(back, back.openings[0]!.offset)[0]).toBeCloseTo(460, -1);

    expect(front.openings).toHaveLength(1);
    const door = front.openings[0]!;
    expect(door).toMatchObject({ category: "door", double: false });
    expect(door.width).toBeCloseTo(90, -1);
    expect(pointAlong(front, door.offset)[0]).toBeCloseTo(495, -1);
    // Hung from the jamb at x 450, opening into the room (up the map).
    const hinge = pointAlong(
      front,
      door.hinge === "start" ? door.offset - door.width / 2 : door.offset + door.width / 2,
    );
    expect(hinge[0]).toBeCloseTo(450, -1);
    const dir: Vec2 = [
      (front.end[0] - front.start[0]) / distance(front.start, front.end),
      (front.end[1] - front.start[1]) / distance(front.start, front.end),
    ];
    const left: Vec2 = [-dir[1], dir[0]];
    expect(door.side === "left" ? left[1] : -left[1]).toBeLessThan(0);

    expect(partition.openings).toHaveLength(1);
    expect(partition.openings[0]).toMatchObject({ category: "door" });
    expect(partition.openings[0]!.width).toBeCloseTo(80, -1);
  });

  it("finds a drawing that's slightly turned, along its own direction", () => {
    const turned = recognizePlan(draw(PLAN, 2), OPTIONS);
    expect((turned.angle * 180) / Math.PI).toBeCloseTo(2, 0);
    expect(turned.walls).toHaveLength(5);
    expect(turned.walls.flatMap((w) => w.openings)).toHaveLength(3);
  });

  it("finds nothing on a page of lines and lettering", () => {
    expect(recognizePlan(draw(PLAN.slice(-17)), OPTIONS).walls).toEqual([]);
  });

  it("reads a door drawn opened 60°, its leaf where its swing ends", () => {
    const opened = PLAN.map((shape) =>
      shape.kind === "arc" && shape.centre[0] === 450
        ? arc([450, 435], 90, -60, 0)
        : shape.kind === "line" && shape.a[0] === 450 && shape.b[1] === 345
          ? line([450, 435], [450 + 45, 435 - 90 * Math.sin(Math.PI / 3)])
          : shape,
    );
    const front = wallThrough(recognizePlan(draw(opened), OPTIONS).walls, [345, 442.5])!;
    expect(front.openings).toHaveLength(1);
    expect(front.openings[0]).toMatchObject({ category: "door", double: false });
    expect(front.openings[0]!.width).toBeCloseTo(90, -1);
  });

  it("reads a door drawn opened 45°, its swing too short to fix its radius", () => {
    const opened = PLAN.map((shape) =>
      shape.kind === "arc" && shape.centre[0] === 450
        ? arc([450, 435], 90, -45, 0)
        : shape.kind === "line" && shape.a[0] === 450 && shape.b[1] === 345
          ? line([450, 435], [450 + 90 * Math.SQRT1_2, 435 - 90 * Math.SQRT1_2])
          : shape,
    );
    const front = wallThrough(recognizePlan(draw(opened), OPTIONS).walls, [345, 442.5])!;
    expect(front.openings).toHaveLength(1);
    expect(front.openings[0]).toMatchObject({ category: "door", double: false });
    expect(front.openings[0]!.width).toBeCloseTo(90, -1);
  });

  it("reads a door whose swing is broken where a label crosses it", () => {
    const broken = PLAN.flatMap((shape) =>
      shape.kind === "arc" && shape.centre[0] === 450
        ? [arc([450, 435], 90, -90, -55), arc([450, 435], 90, -35, 0)]
        : [shape],
    );
    const front = wallThrough(recognizePlan(draw(broken), OPTIONS).walls, [345, 442.5])!;
    expect(front.openings).toHaveLength(1);
    expect(front.openings[0]).toMatchObject({ category: "door", double: false });
  });

  it("doesn't read hatching beside a gap as a door's swing", () => {
    // Masonry hatched where the front door's swing would be, with no swing or leaf.
    const hatched = PLAN.filter(
      (shape) =>
        !(shape.kind === "arc" && shape.centre[0] === 450) && !(shape.kind === "line" && shape.a[0] === 450),
    ).concat(Array.from({ length: 24 }, (_, i) => line([400 + i * 6, 430], [460 + i * 6, 370])));
    const front = wallThrough(recognizePlan(draw(hatched), OPTIONS).walls, [345, 442.5]);
    expect(front?.openings.some((o) => o.category === "door") ?? false).toBe(false);
  });

  it("reads casement sashes swung open between mullions as one window", () => {
    // The back window as two sashes either side of a mullion thinner than the wall, each drawn swung open
    // with its swing, like doors.
    const casement = PLAN.filter(
      (shape) => !(shape.kind === "line" && (shape.a[1] === 54 || shape.a[1] === 61)),
    ).concat([
      rect(457, 50, 463, 65),
      arc([400, 65], 57, 0, 90),
      line([400, 65], [400, 122]),
      arc([520, 65], 57, 90, 180),
      line([520, 65], [520, 122]),
    ]);
    const back = wallThrough(recognizePlan(draw(casement), OPTIONS).walls, [200, 57.5])!;
    const read = back.openings.map((o) => [o.category, Math.round(o.width / 10)]);
    expect(read).toEqual([["window", 12]]);
  });

  it("leaves out a dark margin along the picture's edges", () => {
    const found = recognizePlan(draw([...PLAN, rect(0, 475, 800, 500), rect(775, 0, 800, 500)]), OPTIONS);
    expect(found.walls).toHaveLength(5);
    expect(found.bounds![1][0]).toBeLessThan(700);
  });
});

/**
 * A box of 150 mm walls with its front right corner cut off at 45°, drawn solid and hollow (each wall two
 * 2 px faces, 13 px apart), and a fan of thick strokes at 45° beside it, like a perspective's shading.
 */
const CUT = 199;
const BAY_SOLID: Shape[] = polyline(
  [
    [57.5, 57.5],
    [642.5, 57.5],
    [642.5, 442.5 - CUT],
    [642.5 - CUT, 442.5],
    [57.5, 442.5],
    [57.5, 57.5],
  ],
  15,
);
const INNER = 13 * Math.SQRT2 - 13; // how much further the inner face's corners stand from the cut
const BAY_HOLLOW: Shape[] = [
  ...polyline(
    [
      [51, 51],
      [649, 51],
      [649, 449 - CUT],
      [649 - CUT, 449],
      [51, 449],
      [51, 51],
    ],
    2,
  ),
  ...polyline(
    [
      [64, 64],
      [636, 64],
      [636, 449 - CUT - INNER],
      [649 - CUT - INNER, 436],
      [64, 436],
      [64, 64],
    ],
    2,
  ),
];

describe("recognizePlan, walls at 45°", () => {
  for (const [kind, shapes] of [
    ["solid", BAY_SOLID],
    ["hollow", BAY_HOLLOW],
  ] as const)
    it(`finds a wall at 45° drawn ${kind}, joined to the walls either end`, () => {
      const { walls } = recognizePlan(draw(shapes), OPTIONS);
      expect(walls).toHaveLength(5);
      const bay = wallThrough(walls, [642.5 - CUT / 2, 442.5 - CUT / 2])!;
      expect(bay).toBeDefined();
      // A pixel thinner each side, where a staircase edge runs across the grid; settled with its neighbours.
      expect(Math.abs(bay.thickness - 15)).toBeLessThanOrEqual(2);
      const ends = [bay.start, bay.end].sort((p, q) => p[0] - q[0]);
      expect(distance(ends[0]!, [642.5 - CUT, 442.5])).toBeLessThan(4);
      expect(distance(ends[1]!, [642.5, 442.5 - CUT])).toBeLessThan(4);
    });

  it("leaves out strokes at 45° that don't close a corner", () => {
    const shading = Array.from({ length: 8 }, (_, i) =>
      line([670 + i * 14, 60], [670 + i * 14 + 100, 160], 8),
    );
    const { walls } = recognizePlan(draw([...BAY_SOLID, ...shading]), OPTIONS);
    expect(walls).toHaveLength(5);
  });
});

/**
 * The same plan drawn hollow: each wall two 2 px faces, its thickness apart, capped where it stops at a door
 * or a window. The window is two fine lines close together across its gap; the partition opens into the
 * back and front walls (their inner faces stop either side of it).
 */
const HOLLOW: Shape[] = [
  // Outer faces, all round.
  rect(50, 50, 400, 52),
  rect(520, 50, 650, 52),
  rect(50, 448, 450, 450),
  rect(540, 448, 650, 450),
  rect(50, 50, 52, 450),
  rect(648, 50, 650, 450),
  // Inner faces, broken where the partition meets the back and front walls.
  rect(63, 63, 347, 65),
  rect(353, 63, 400, 65),
  rect(520, 63, 637, 65),
  rect(63, 435, 347, 437),
  rect(353, 435, 450, 437),
  rect(540, 435, 637, 437),
  rect(63, 63, 65, 437),
  rect(635, 63, 637, 437),
  // Caps at the window's and the door's jambs.
  rect(398, 50, 400, 65),
  rect(520, 50, 522, 65),
  rect(448, 435, 450, 450),
  rect(540, 435, 542, 450),
  // The window's frame and glass, and the front door.
  line([400, 56], [520, 56]),
  line([400, 59], [520, 59]),
  arc([450, 435], 90, -90, 0),
  line([450, 435], [450, 345]),
  // The partition, faces at x 345 and 353, capped either side of its door.
  rect(345, 65, 347, 200),
  rect(353, 65, 355, 200),
  rect(345, 280, 347, 435),
  rect(353, 280, 355, 435),
  rect(345, 198, 355, 200),
  rect(345, 280, 355, 282),
  arc([355, 200], 80, 0, 90),
  line([355, 200], [435, 200]),
];

describe("hollowWalls", () => {
  const map = draw([
    ...HOLLOW,
    // A dimension line drawn fine, 20 px outside the back wall, and wall cupboards dashed inside it.
    rect(50, 30, 650, 31),
    ...Array.from({ length: 16 }, (_, i) => rect(100 + i * 12, 80, 106 + i * 12, 82)),
  ]);
  const filled = hollowWalls(map, thickInk(map, OPTIONS.minThickness), 0, OPTIONS);
  const at = (x: number, y: number) => filled[Math.floor(y) * map.width + Math.floor(x)] === 1;

  it("fills the paper between a hollow wall's faces, through crossings and junctions", () => {
    for (const p of [
      [200, 57], // back
      [600, 57],
      [57, 250], // left
      [642, 250], // right
      [200, 442], // front
      [350, 120], // the partition
      [350, 57], // the back wall, where the partition meets it
    ] as Vec2[])
      expect(at(p[0], p[1]), `${p}`).toBe(true);
  });

  it("leaves the gaps of doors and windows, a fine line beside a wall and a dashed one empty", () => {
    for (const p of [
      [460, 57], // the window
      [495, 442], // the door
      [350, 240], // the partition's door
      [300, 40], // between the dimension line and the wall
      [150, 72], // between the wall and the dashed cupboards
    ] as Vec2[])
      expect(at(p[0], p[1]), `${p}`).toBe(false);
  });
});

describe("hollowWalls, with annotation", () => {
  const map = draw([
    // A wall with a face drawn heavier than the fine veneer line between the faces.
    rect(50, 100, 600, 103),
    rect(50, 107, 600, 108),
    rect(50, 112, 600, 115),
    // A closet lined against a wall's face, from x 300 to 450, heavy enough to read as thick ink.
    rect(50, 200, 600, 202),
    rect(50, 213, 600, 215),
    rect(300, 215, 450, 220),
    // A dimension crossing a wall: two short lines between its faces, narrower than any opening.
    rect(50, 300, 600, 302),
    rect(50, 313, 600, 315),
    rect(290, 306, 310, 307),
    rect(290, 309, 310, 310),
    // A dimension's heavy dot drawn over a wall's face.
    rect(50, 450, 600, 452),
    rect(50, 463, 600, 465),
    rect(300, 446, 318, 456),
  ]);
  const lining = new Uint8Array(map.width * map.height);
  const filled = hollowWalls(map, thickInk(map, OPTIONS.minThickness), 0, OPTIONS, lining);
  const at = (x: number, y: number) => filled[Math.floor(y) * map.width + Math.floor(x)] === 1;

  it("fills walls with a heavier face, a lining, a dimension across them or a dot on a face", () => {
    for (const p of [
      [300, 105], // between the heavier face and the veneer line
      [300, 110],
      [375, 207], // beside the lining
      [300, 304], // where the dimension crosses
      [309, 459], // under the dot
    ] as Vec2[])
      expect(at(p[0], p[1]), `${p}`).toBe(true);
  });

  it("marks the lining, not the wall, as what's drawn against the face", () => {
    expect(lining[218 * map.width + 375]).toBe(1);
    expect(at(375, 218)).toBe(false);
  });
});

describe("recognizePlan, walls drawn hollow", () => {
  const found = recognizePlan(draw(HOLLOW), OPTIONS);

  it("reads windows drawn between faces that run on across them, either side of a mullion", () => {
    // The back wall's faces run on across its window, drawn as a bar between them, broken at a mullion
    // drawn in outline, with its frame's ends drawn across the wall.
    const windows = HOLLOW.filter(
      (shape) => !(shape.kind === "rect" && shape.y1 <= 65) && shape.kind !== "line",
    )
      .concat(HOLLOW.filter((shape) => shape.kind === "line" && shape.a[1] !== 56 && shape.a[1] !== 59))
      .concat([
        rect(50, 50, 650, 52),
        rect(63, 63, 347, 65),
        rect(353, 63, 637, 65),
        rect(345, 65, 347, 200),
        rect(353, 65, 355, 200),
        rect(345, 198, 355, 200),
        rect(399, 52, 401, 63),
        rect(519, 52, 521, 63),
        rect(400, 54, 458, 60),
        rect(462, 54, 520, 60),
        rect(458, 52, 459, 63),
        rect(461, 52, 462, 63),
      ]);
    const back = wallThrough(recognizePlan(draw(windows), OPTIONS).walls, [200, 57.5])!;
    expect(back).toBeDefined();
    expect(distance(back.start, back.end)).toBeCloseTo(585, -1);
    const read = back.openings.map((o) => [o.category, Math.round(pointAlong(back, o.offset)[0] / 10)]);
    expect(read.sort()).toEqual([
      ["window", 43],
      ["window", 49],
    ]);
  });

  it("finds the same walls, as thick as their faces are apart", () => {
    expect(found.walls).toHaveLength(5);
    const back = wallThrough(found.walls, [345, 57.5])!;
    const partition = wallThrough(found.walls, [350, 250])!;
    for (const p of [
      [345, 442.5],
      [57.5, 250],
      [642.5, 250],
    ] as const)
      expect(wallThrough(found.walls, [...p])).toBeDefined();
    expect(back.thickness).toBeCloseTo(15, 0);
    expect(partition.thickness).toBeCloseTo(10, 0);
    expect(distance(back.start, back.end)).toBeCloseTo(585, -1);
  });

  it("reads the window and the doors in their gaps", () => {
    expect(
      found.walls
        .flatMap((w) => w.openings)
        .map((o) => o.category)
        .sort(),
    ).toEqual(["door", "door", "window"]);
  });
});

describe("recognizePicture", () => {
  it("reads a picture's luminance into ink, then the plan", () => {
    const map = draw(PLAN);
    const luminance = new Uint8Array(map.ink.length);
    for (let i = 0; i < luminance.length; i++) luminance[i] = map.ink[i] ? 30 : 235;
    const found = recognizePicture(luminance, map.width, map.height, OPTIONS);
    expect(found.walls).toHaveLength(5);
    expect(
      found.walls
        .flatMap((w) => w.openings)
        .map((o) => o.category)
        .sort(),
    ).toEqual(["door", "door", "window"]);
  });
});
