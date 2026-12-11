import { parseDocument } from "@keystone/doc-model";
import { distance, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { prepareDocument } from "./document";
import {
  createLevel,
  createProject,
  createUnderlay,
  createWall,
  GROUND_LEVEL_ID,
  HOUSE_SCHEMA,
  isDeletable,
  isElement,
  isSelectable,
  isUnderlay,
  type HouseEntity,
} from "./schema";
import {
  drawingCentre,
  drawingPlacement,
  drawingToPlan,
  guessDrawingUnits,
  isDrawingUnderlay,
  localToPlan,
  planToDrawing,
  planToLocal,
  scaleLimits,
  unitsOfScale,
  type DrawingUnderlay,
  drawingScale,
  normalizeTurn,
  planToUnderlay,
  scaledAbout,
  scaleForDrawing,
  startScale,
  straighteningTurn,
  turnedAbout,
  underlayAssets,
  underlayContains,
  underlayCorners,
  underlayName,
  underlaySize,
  underlayToPlan,
} from "./underlays";

const ASSET = "a".repeat(64);
const close = (a: Vec2, b: Vec2, digits = 6) => {
  expect(a[0]).toBeCloseTo(b[0], digits);
  expect(a[1]).toBeCloseTo(b[1], digits);
};

describe("underlay placement", () => {
  // A 1000 × 500 px image at 10 mm a pixel, centred at (2000, 1000): 10 m by 5 m.
  const u = createUnderlay({ asset: ASSET, pixels: [1000, 500], scale: 10, position: [2000, 1000] });

  it("maps pixels to the plan with y up and back again", () => {
    expect(underlaySize(u)).toEqual([10_000, 5000]);
    close(underlayToPlan(u, [500, 250]), [2000, 1000]);
    // Top-left pixel corner: left and up from the centre.
    close(underlayToPlan(u, [0, 0]), [-3000, 3500]);
    close(underlayToPlan(u, [1000, 500]), [7000, -1500]);
    close(planToUnderlay(u, [-3000, 3500]), [0, 0]);
    close(planToUnderlay(u, underlayToPlan(u, [123.4, 456.7])), [123.4, 456.7]);
  });

  it("turns about its centre", () => {
    const turned = { ...u, rotation: Math.PI / 2 };
    // The image's right goes up the plan.
    close(underlayToPlan(turned, [1000, 250]), [2000, 6000]);
    close(planToUnderlay(turned, underlayToPlan(turned, [10, 20])), [10, 20]);
    const corners = underlayCorners(turned);
    expect(corners).toHaveLength(4);
    expect(distance(corners[0]!, corners[1]!)).toBeCloseTo(10_000);
    expect(distance(corners[1]!, corners[2]!)).toBeCloseTo(5000);
  });

  it("knows what's on the image", () => {
    expect(underlayContains(u, [2000, 1000])).toBe(true);
    expect(underlayContains(u, [6999, -1499])).toBe(true);
    expect(underlayContains(u, [7001, 0])).toBe(false);
    expect(underlayContains({ ...u, rotation: Math.PI / 2 }, [6000, 1000])).toBe(false);
  });

  it("scales about a point that stays put", () => {
    const anchor = underlayToPlan(u, [100, 100]);
    const far = [900, 400] as const;
    const scaled = { ...u, ...scaledAbout(u, anchor, 2.5) };
    expect(scaled.scale).toBeCloseTo(25);
    close(underlayToPlan(scaled, [100, 100]), anchor);
    expect(distance(underlayToPlan(scaled, [100, 100]), underlayToPlan(scaled, far))).toBeCloseTo(
      2.5 * distance(anchor, underlayToPlan(u, far)),
    );
  });

  it("turns about a point that stays put", () => {
    const anchor = underlayToPlan(u, [200, 300]);
    const turned = { ...u, ...turnedAbout(u, anchor, 0.3) };
    expect(turned.rotation).toBeCloseTo(0.3);
    close(underlayToPlan(turned, [200, 300]), anchor);
    expect(turnedAbout({ ...u, rotation: 3 }, anchor, 0.5).rotation).toBeCloseTo(3.5 - Math.PI * 2);
  });

  it("finds the turn that lays a line level or plumb", () => {
    expect(straighteningTurn([0, 0], [1000, 50])).toBeCloseTo(-Math.atan2(50, 1000));
    expect(straighteningTurn([0, 0], [-40, 1000])).toBeCloseTo(-Math.atan2(40, 1000));
    // Just below the -x axis: a small clockwise turn.
    expect(straighteningTurn([0, 0], [-1000, -10])).toBeCloseTo(-Math.atan2(10, 1000));
    expect(straighteningTurn([0, 0], [1000, 0])).toBe(0);
    expect(straighteningTurn([5, 5], [5, 5])).toBeNull();
    // Never more than 45° either way.
    for (let a = -Math.PI; a < Math.PI; a += 0.1) {
      const turn = straighteningTurn([0, 0], [Math.cos(a), Math.sin(a)])!;
      expect(Math.abs(turn)).toBeLessThanOrEqual(Math.PI / 4 + 1e-9);
    }
  });

  it("normalizes turns into (-π, π]", () => {
    expect(normalizeTurn(Math.PI * 2)).toBe(0);
    expect(normalizeTurn(-Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
    expect(normalizeTurn(Math.PI * 3)).toBeCloseTo(Math.PI);
  });
});

describe("underlay scales", () => {
  it("shows a PDF page's drawing scale, and none for a photo", () => {
    // A page rendered at 300 dpi: 25.4 / 300 mm of paper a pixel.
    const paper = 25.4 / 300;
    const pdf = createUnderlay({
      asset: ASSET,
      pixels: [4961, 3508],
      scale: scaleForDrawing(paper, 50),
      paper,
    });
    expect(drawingScale(pdf)).toBeCloseTo(50);
    expect(drawingScale(createUnderlay({ asset: ASSET, pixels: [10, 10], scale: 3 }))).toBeNull();
  });

  it("starts a PDF page at 1:100 and a photo 15 m across", () => {
    expect(startScale([4961, 3508], 25.4 / 300)).toBeCloseTo((25.4 / 300) * 100);
    expect(startScale([4000, 3000])).toBeCloseTo(15_000 / 4000);
    expect(startScale([3000, 6000])).toBeCloseTo(15_000 / 6000);
  });
});

describe("underlay entities", () => {
  it("are deletable but not elements or picked in the views", () => {
    const u = createUnderlay({ asset: ASSET, pixels: [10, 10], scale: 1 });
    expect(u).toMatchObject({ kind: "Underlay", level: GROUND_LEVEL_ID, opacity: 0.6, rotation: 0 });
    expect(u).not.toHaveProperty("paper");
    expect(isUnderlay(u)).toBe(true);
    expect(isElement(u)).toBe(false);
    expect(isSelectable(u)).toBe(false);
    expect(isDeletable(u)).toBe(true);
  });

  it("list the assets a document uses", () => {
    const entities: HouseEntity[] = [
      createUnderlay({ asset: ASSET, pixels: [10, 10], scale: 1 }),
      createUnderlay({ asset: "b".repeat(64), pixels: [10, 10], scale: 1 }),
      createUnderlay({ asset: ASSET, pixels: [10, 10], scale: 2 }),
      createWall({ start: [0, 0], end: [1000, 0] }),
    ];
    expect(underlayAssets(entities)).toEqual(new Set([ASSET, "b".repeat(64)]));
  });

  it("are named after their file", () => {
    expect(underlayName("Ground floor.JPG")).toBe("Ground floor");
    expect(underlayName("plans.pdf", { number: 2, of: 3 })).toBe("plans, page 2");
    expect(underlayName("plan.pdf", { number: 1, of: 1 })).toBe("plan");
    expect(underlayName(".png")).toBe("Underlay");
  });

  it("load from version 11 documents unchanged, and move off a missing level", () => {
    const doc = parseDocument<HouseEntity>(
      { format: HOUSE_SCHEMA.format, schemaVersion: 11, entities: [createProject(), createLevel()] },
      HOUSE_SCHEMA,
    );
    expect(doc.schemaVersion).toBe(HOUSE_SCHEMA.version);
    const stray = createUnderlay({ asset: ASSET, pixels: [10, 10], scale: 1, level: "gone" });
    const prepared = prepareDocument([createProject(), createLevel({ id: GROUND_LEVEL_ID }), stray]);
    expect(prepared.find(isUnderlay)?.level).toBe(GROUND_LEVEL_ID);
  });
});

describe("drawing underlays", () => {
  const drawingUnderlay = (over: Partial<DrawingUnderlay> = {}): DrawingUnderlay =>
    createUnderlay({
      asset: ASSET,
      pixels: [6000, 4000],
      scale: 1,
      position: [3000, 2000],
      drawing: { origin: [0, 4000], hidden: [], roles: {} },
      ...over,
    }) as DrawingUnderlay;

  it("map drawing coordinates to the plan and back, scaled and turned", () => {
    const u = drawingUnderlay();
    expect(isDrawingUnderlay(u)).toBe(true);
    expect(drawingCentre(u)).toEqual([3000, 2000]);
    expect(drawingToPlan(u, [0, 0])).toEqual([0, 0]);
    expect(drawingToPlan(u, [6000, 4000])).toEqual([6000, 4000]);
    const turned = drawingUnderlay({
      scale: 1000,
      pixels: [6, 4],
      drawing: { origin: [10, 24], hidden: [], roles: {} },
      rotation: Math.PI / 2,
      position: [0, 0],
    });
    // The drawing's middle (13, 22) is at the position; a metre right of it is a metre up the plan.
    const p = drawingToPlan(turned, [14, 22]);
    expect(p[0]).toBeCloseTo(0);
    expect(p[1]).toBeCloseTo(1000);
    const back = planToDrawing(turned, p);
    expect(back[0]).toBeCloseTo(14);
    expect(back[1]).toBeCloseTo(22);
    expect(localToPlan(turned, [1000, 0])[1]).toBeCloseTo(1000);
    expect(planToLocal(turned, [0, 1000])[0]).toBeCloseTo(1000);
  });

  it("have wider scale limits than pictures", () => {
    expect(scaleLimits(drawingUnderlay())[1]).toBeGreaterThan(1000);
    expect(scaleLimits(createUnderlay({ asset: ASSET, pixels: [1, 1], scale: 1 }))[1]).toBe(1000);
  });

  it("know their units from their scale, and guess them for a drawing that doesn't say", () => {
    expect(unitsOfScale(1000)?.id).toBe("m");
    expect(unitsOfScale(25.4)?.id).toBe("in");
    expect(unitsOfScale(997)).toBeNull();
    expect(guessDrawingUnits(15_000, true).id).toBe("mm");
    expect(guessDrawingUnits(15, true).id).toBe("m");
    expect(guessDrawingUnits(1_500, true).id).toBe("cm");
    expect(guessDrawingUnits(600, false).id).toBe("in");
    expect(guessDrawingUnits(50, false).id).toBe("ft");
    expect(guessDrawingUnits(15_000, null).id).toBe("mm");
  });

  it("keep a drawing near its origin on the plan's origin, and centre one far away", () => {
    const near = drawingPlacement({ min: [0, 0], max: [12, 8] }, 1000, [500, 500], []);
    expect(near.origin).toEqual([0, 8]);
    expect(near.pixels).toEqual([12, 8]);
    expect(near.position).toEqual([6000, 4000]);
    const far = drawingPlacement(
      { min: [400_000, 5_000_000], max: [400_012, 5_000_008] },
      1000,
      [500, 500],
      [],
    );
    expect(far.position).toEqual([500, 500]);
  });

  it("line a drawing up with an earlier one in the same coordinates", () => {
    const first = drawingUnderlay({
      pixels: [12, 8],
      scale: 1000,
      rotation: 0.2,
      position: [100, 200],
      drawing: { origin: [400_000, 5_000_008], hidden: [], roles: {} },
    });
    const next = drawingPlacement(
      { min: [400_002, 5_000_001], max: [400_010, 5_000_007] },
      1,
      [0, 0],
      [first],
    );
    expect(next.scale).toBe(1000);
    expect(next.rotation).toBe(0.2);
    const placed = {
      ...first,
      ...next,
      drawing: { origin: next.origin, hidden: [], roles: {} },
    } as DrawingUnderlay;
    // A drawing point lands in the same place through either underlay.
    const a = drawingToPlan(first, [400_005, 5_000_003]);
    const b = drawingToPlan(placed, [400_005, 5_000_003]);
    expect(a[0]).toBeCloseTo(b[0], 6);
    expect(a[1]).toBeCloseTo(b[1], 6);
  });
});
