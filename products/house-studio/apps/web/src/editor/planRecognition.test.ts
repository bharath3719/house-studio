import { describe, expect, it } from "vitest";
import { startScale } from "../domain/underlays";
import {
  keptWalls,
  pictureScaleSet,
  recognitionInPlan,
  recognitionOptions,
  reviewDropped,
  reviewItemAt,
  reviewShapes,
  settleThicknesses,
  toggleReviewItem,
  type RecognitionReview,
  type ReviewWall,
} from "./planRecognition";
import type { Recognition } from "./recognition";

const picture = {
  pixels: [1000, 800] as const,
  position: [0, 0] as [number, number],
  scale: 10,
  rotation: 0,
};

const found = (angle = 0): Recognition => ({
  angle,
  bounds: null,
  walls: [
    {
      start: [100, 100],
      end: [100 + 200 * Math.cos(angle), 100 + 200 * Math.sin(angle)],
      thickness: 15,
      confidence: 1,
      openings: [
        {
          category: "door",
          offset: 50,
          width: 90,
          double: false,
          hinge: "start",
          side: "left",
          confidence: 0.9,
        },
      ],
    },
  ],
});

describe("recognitionOptions", () => {
  it("gives recognition's limits in the map's pixels, never thinner than a line", () => {
    expect(recognitionOptions(10)).toEqual({
      minThickness: 5,
      maxThickness: 60,
      minOpening: 30,
      maxOpening: 500,
      maxLeaf: 120,
      minHollow: 7.5,
      maxHollow: 40,
    });
    expect(recognitionOptions(100)).toMatchObject({ minThickness: 3, minHollow: 6, maxHollow: 9 });
  });
});

describe("pictureScaleSet", () => {
  it("is false for a picture still at its import scale, true once it's set", () => {
    const pixels = [2000, 1500] as const;
    expect(pictureScaleSet({ pixels, scale: startScale(pixels) })).toBe(false);
    expect(pictureScaleSet({ pixels, scale: 8.2 })).toBe(true);
  });

  it("is true for a PDF page, whose drawing scale is shown", () => {
    const pixels = [2000, 1500] as const;
    expect(pictureScaleSet({ pixels, scale: startScale(pixels, 0.085), paper: 0.085 })).toBe(true);
  });
});

describe("recognitionInPlan", () => {
  it("puts what was found in the plan in mm, with door sides mirrored as the plan sees them", () => {
    const { walls, turn } = recognitionInPlan(picture, found(), 1);
    expect(turn).toBe(0);
    expect(walls).toHaveLength(1);
    const [wall] = walls;
    // Picture pixel (100, 100) of a 1000 × 800 picture at 10 mm a pixel, centred on the origin.
    expect(wall!.start).toEqual([-4000, 3000]);
    expect(wall!.end).toEqual([-2000, 3000]);
    expect(wall!.thickness).toBe(150);
    expect(wall!.openings[0]).toMatchObject({ offset: 500, width: 900, hinge: "start", side: "right" });
  });

  it("scales by the ink map's pixels", () => {
    const { walls } = recognitionInPlan(picture, found(), 2);
    expect(walls[0]!.start).toEqual([-3000, 2000]);
    expect(walls[0]!.thickness).toBe(300);
    expect(walls[0]!.openings[0]!.width).toBe(1800);
  });

  it("squares a slightly turned drawing to the plan, and says how far the picture turns with it", () => {
    const angle = (1.5 * Math.PI) / 180;
    const { walls, turn } = recognitionInPlan(picture, found(angle), 1);
    expect((turn * 180) / Math.PI).toBeCloseTo(1.5, 6);
    expect(walls[0]!.end[1] - walls[0]!.start[1]).toBe(0);
  });

  it("leaves a drawing turned further than 5° as it is", () => {
    const angle = (10 * Math.PI) / 180;
    const { walls, turn } = recognitionInPlan(picture, found(angle), 1);
    expect(turn).toBe(0);
    expect(walls[0]!.end[1]).toBeLessThan(walls[0]!.start[1] - 300);
  });
});

describe("settleThicknesses", () => {
  it("settles thicknesses within 15% of each other to their length-weighted median, in 5 mm steps", () => {
    const settled = settleThicknesses([
      { thickness: 152, length: 9000 },
      { thickness: 146, length: 3000 },
      { thickness: 161, length: 1000 },
      { thickness: 101, length: 4000 },
      { thickness: 94, length: 2000 },
      { thickness: 300, length: 500 },
    ]);
    expect(settled).toEqual([150, 150, 150, 100, 100, 300]);
  });
});

describe("the review", () => {
  const walls: ReviewWall[] = [
    {
      start: [0, 0],
      end: [5000, 0],
      thickness: 200,
      confidence: 1,
      openings: [
        {
          category: "door",
          offset: 1000,
          width: 900,
          double: false,
          hinge: "start",
          side: "left",
          confidence: 0.5,
        },
        {
          category: "window",
          offset: 3000,
          width: 1200,
          double: false,
          hinge: "start",
          side: "left",
          confidence: 1,
        },
      ],
    },
    { start: [0, 0], end: [0, 4000], thickness: 100, confidence: 0.4, openings: [] },
  ];
  const review: RecognitionReview = {
    underlay: "u",
    status: "ready",
    walls,
    turn: 0,
    droppedWalls: new Set(),
    droppedOpenings: new Set(),
    seconds: 1,
  };

  it("picks the nearest wall at a point, and the opening it's beside", () => {
    expect(reviewItemAt(walls, [2000, 50], 0)).toEqual({ wall: 0 });
    expect(reviewItemAt(walls, [1200, -80], 0)).toEqual({ wall: 0, opening: 0 });
    expect(reviewItemAt(walls, [3500, 0], 0)).toEqual({ wall: 0, opening: 1 });
    expect(reviewItemAt(walls, [40, 2000], 0)).toEqual({ wall: 1 });
    expect(reviewItemAt(walls, [2000, 300], 0)).toBeNull();
    expect(reviewItemAt(walls, [2000, 300], 250)).toEqual({ wall: 0 });
  });

  it("leaves walls and openings out and puts them back; an opening goes with its wall", () => {
    const out = toggleReviewItem(toggleReviewItem(review, { wall: 1 }), { wall: 0, opening: 1 });
    expect(reviewDropped(out, { wall: 1 })).toBe(true);
    expect(reviewDropped(out, { wall: 0, opening: 1 })).toBe(true);
    expect(reviewDropped(out, { wall: 0, opening: 0 })).toBe(false);
    expect(keptWalls(out)).toHaveLength(1);
    expect(keptWalls(out)[0]!.openings.map((o) => o.category)).toEqual(["door"]);
    expect(toggleReviewItem(out, { wall: 1 }).droppedWalls.size).toBe(0);
    expect(reviewDropped(toggleReviewItem(review, { wall: 0 }), { wall: 0, opening: 0 })).toBe(true);
  });

  it("draws each wall's band, each opening's gap, a door's swing and a window's glazing", () => {
    const shapes = reviewShapes(toggleReviewItem(review, { wall: 1 }), { wall: 0, opening: 1 });
    expect(shapes.map((s) => s.kind)).toEqual(["wall", "wall", "opening", "line", "opening", "line"]);
    expect(shapes[1]).toMatchObject({ unsure: true, dropped: true });
    expect(shapes[2]).toMatchObject({ unsure: true, dropped: false, hot: false });
    expect(shapes[4]).toMatchObject({ unsure: false, hot: true });
    // The door's swing: a quarter circle from the far jamb to the open leaf, on its left (+y) face.
    const swing = shapes[3]!.points;
    expect(swing[0]![0]).toBeCloseTo(1450, 6);
    expect(swing[0]![1]).toBeCloseTo(100, 6);
    expect(swing.at(-2)![0]).toBeCloseTo(550, 6);
    expect(swing.at(-2)![1]).toBeCloseTo(1000, 6);
  });
});
