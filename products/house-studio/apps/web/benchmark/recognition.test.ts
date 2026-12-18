import { describe, expect, it } from "vitest";
import {
  benchmarkPlans,
  drawOverlay,
  loadTruth,
  readScan,
  recognizeScan,
  score,
  scoreLettering,
  type Score,
} from "./benchmark";

/**
 * The recognition benchmark (M4): every plan with ground truth in e2e/fixtures, read as the editor reads it
 * and scored against what a person would model (see benchmark.ts): its walls, doors and windows, and its
 * room names and scale (M4 slice 5). Scores are printed, and each must stay above its plan's floor.
 * RECOGNITION_DETAIL=1 lists each door and window; RECOGNITION_OVERLAY=<folder> writes each plan with its
 * truth and what was found drawn over it.
 */

interface Floors {
  wallsFound: number;
  wallPrecision: number;
  openingRecall: number;
  openingPrecision: number;
}

// A little under what each scores: raise them as recognition improves. A plan with truth needs floors here.
// 7048 and 7049 draw walls solid; 7181, 7184 and 7213 draw them hollow, which recognition reads as well since
// M4 slice 4, though fewer of their doors and windows.
const FLOORS: Record<string, Floors> = {
  "usda-plan-7048": { wallsFound: 0.9, wallPrecision: 0.9, openingRecall: 0.9, openingPrecision: 0.85 },
  "usda-plan-7049": { wallsFound: 0.95, wallPrecision: 0.9, openingRecall: 0.9, openingPrecision: 0.8 },
  "usda-plan-7181": { wallsFound: 0.9, wallPrecision: 0.8, openingRecall: 0.6, openingPrecision: 0.45 },
  "usda-plan-7184": { wallsFound: 0.9, wallPrecision: 0.8, openingRecall: 0.5, openingPrecision: 0.5 },
  "usda-plan-7213": { wallsFound: 0.9, wallPrecision: 0.6, openingRecall: 0.6, openingPrecision: 0.35 },
};

/** Across all the plans, the share of walls found (97% now): M4's target was 90% before review. */
const MEAN_WALLS_FOUND = 0.95;

const scores = new Map<string, Score>();
const plans = benchmarkPlans();

describe("recognition benchmark", () => {
  it.each(plans)(
    "finds the walls, doors and windows of %s",
    async (plan) => {
      const truth = loadTruth(plan);
      const { found, recognition, ms } = await recognizeScan(truth);
      const s = score(truth, found, !!process.env.RECOGNITION_DETAIL);
      scores.set(plan, s);
      const overlay = process.env.RECOGNITION_OVERLAY;
      if (overlay) await drawOverlay(truth, found, `${overlay.replace(/[\\/]$/, "")}/${plan}`);
      console.log(
        [
          `${truth.name} (${plan})`,
          `walls found: ${Math.round(s.wallsFound * 100)}% of ${truth.walls.length}`,
          `wall precision: ${Math.round(s.wallPrecision * 100)}%`,
          `openings found: ${s.openings} (${Math.round(s.openingRecall * 100)}%)`,
          `opening precision: ${Math.round(s.openingPrecision * 100)}%`,
          `missed: ${s.missed.join(", ") || "none"}`,
          `${recognition.walls.length} walls in ${Math.round(ms)} ms, drawing at ${((recognition.angle * 180) / Math.PI).toFixed(2)}°`,
          ...s.lines,
        ].join("\n"),
      );
      const floors = FLOORS[plan];
      expect(floors, `floors for ${plan}`).toBeDefined();
      expect(s.wallsFound).toBeGreaterThanOrEqual(floors!.wallsFound);
      expect(s.wallPrecision).toBeGreaterThanOrEqual(floors!.wallPrecision);
      expect(s.openingRecall).toBeGreaterThanOrEqual(floors!.openingRecall);
      expect(s.openingPrecision).toBeGreaterThanOrEqual(floors!.openingPrecision);
    },
    60_000,
  );

  it("finds most walls across the plans", () => {
    const all = [...scores.values()];
    const mean = all.reduce((sum, s) => sum + s.wallsFound, 0) / all.length;
    console.log(`walls found across ${all.length} plans: ${Math.round(mean * 100)}%`);
    expect(mean).toBeGreaterThanOrEqual(MEAN_WALLS_FOUND);
  });
});

interface LetteringFloors {
  roomRecall: number;
  roomPrecision: number;
  /** Whether the scale must be read; a scale read must always be within {@link SCALE_ERROR}. */
  scaleRead: boolean;
}

// A little under what each scores: raise them as reading improves. 7049 letters few dimensions, its longest
// across shrubs: its scale isn't read, which is right (Find walls then asks for Set scale); a wrong one would
// fail. Names missed now: 7048's faint LIVING ROOM, 7181's LAUNDRY, LINEN and COATS, 7213's UTILITY and
// BATHROOM, and the KITCHEN & over its DINING AREA.
const LETTERING_FLOORS: Record<string, LetteringFloors> = {
  "usda-plan-7048": { roomRecall: 0.85, roomPrecision: 0.95, scaleRead: true },
  "usda-plan-7049": { roomRecall: 0.95, roomPrecision: 0.95, scaleRead: false },
  "usda-plan-7181": { roomRecall: 0.7, roomPrecision: 0.95, scaleRead: true },
  "usda-plan-7184": { roomRecall: 0.9, roomPrecision: 0.9, scaleRead: true },
  "usda-plan-7213": { roomRecall: 0.6, roomPrecision: 0.8, scaleRead: true },
};

/**
 * How far a scale read may be from the truth's. Hand-drafted sheets aren't drawn exactly to scale: 7184's
 * dimensions along its rooms add up to 2% more than its overall 60'-0", which the truth's scale is from.
 */
const SCALE_ERROR = 0.03;

describe("lettering benchmark", () => {
  it.each(plans)(
    "reads the room names and scale of %s",
    async (plan) => {
      const truth = loadTruth(plan);
      const { rooms, mmPerPx, dimensions, ms } = await readScan(truth);
      const s = scoreLettering(truth, rooms, mmPerPx);
      console.log(
        [
          `${truth.name} (${plan})`,
          `room names read: ${Math.round(s.roomRecall * 100)}% of ${truth.rooms.length}`,
          `room name precision: ${Math.round(s.roomPrecision * 100)}%`,
          `missed: ${s.missed.join(", ") || "none"}; wrong: ${s.wrong.join(", ") || "none"}`,
          `scale: ${s.scaleError === null ? "not read" : `${(s.scaleError * 100).toFixed(1)}% off, from ${dimensions} dimensions`}`,
          `read in ${Math.round(ms)} ms`,
        ].join("\n"),
      );
      const floors = LETTERING_FLOORS[plan];
      expect(floors, `lettering floors for ${plan}`).toBeDefined();
      expect(s.roomRecall).toBeGreaterThanOrEqual(floors!.roomRecall);
      expect(s.roomPrecision).toBeGreaterThanOrEqual(floors!.roomPrecision);
      if (floors!.scaleRead) expect(s.scaleError).not.toBeNull();
      if (s.scaleError !== null) expect(Math.abs(s.scaleError)).toBeLessThanOrEqual(SCALE_ERROR);
    },
    60_000,
  );
});
