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
  | { kind: "line"; a: Vec2; b: Vec2 };

const rect = (x0: number, y0: number, x1: number, y1: number): Shape => ({ kind: "rect", x0, y0, x1, y1 });
const line = (a: Vec2, b: Vec2): Shape => ({ kind: "line", a, b });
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
      return distance(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]) <= 0.75;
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

describe("recognizePlan, walls drawn hollow", () => {
  const found = recognizePlan(draw(HOLLOW), OPTIONS);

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
