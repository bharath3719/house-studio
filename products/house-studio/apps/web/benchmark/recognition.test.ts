import { describe, expect, it } from "vitest";
import { benchmarkPlans, drawOverlay, loadTruth, recognizeScan, score, type Score } from "./benchmark";

/**
 * The recognition benchmark (M4): every plan with ground truth in e2e/fixtures, read as the editor reads it
 * and scored against what a person would model (see benchmark.ts). Scores are printed, and each must stay
 * above its plan's floor. RECOGNITION_DETAIL=1 lists each door and window; RECOGNITION_OVERLAY=<folder>
 * writes each plan with its truth and what was found drawn over it.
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
