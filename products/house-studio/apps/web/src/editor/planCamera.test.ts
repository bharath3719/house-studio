import { describe, expect, it } from "vitest";
import {
  fitPlan,
  flyPlan,
  MAX_PLAN_SCALE,
  MIN_PLAN_SCALE,
  panBy,
  planGridSteps,
  planToScreen,
  screenToPlan,
  zoomAt,
  type PlanCamera,
} from "./planCamera";

const size = { width: 800, height: 600 };
const camera: PlanCamera = { cx: 2500, cy: 2000, scale: 0.1 };

describe("plan camera", () => {
  it("puts the camera centre mid-view with y up", () => {
    expect(planToScreen(camera, size, [2500, 2000])).toEqual({ x: 400, y: 300 });
    expect(planToScreen(camera, size, [3500, 3000])).toEqual({ x: 500, y: 200 });
    expect(screenToPlan(camera, size, { x: 500, y: 200 })).toEqual([3500, 3000]);
  });

  it("zooms about the pointer, which stays over the same model point", () => {
    const at = { x: 650, y: 120 };
    const before = screenToPlan(camera, size, at);
    const zoomed = zoomAt(camera, size, at, 2);
    expect(zoomed.scale).toBeCloseTo(0.2);
    const after = screenToPlan(zoomed, size, at);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });

  it("keeps zoom within limits", () => {
    expect(zoomAt(camera, size, { x: 0, y: 0 }, 1e6).scale).toBe(MAX_PLAN_SCALE);
    expect(zoomAt(camera, size, { x: 0, y: 0 }, 1e-6).scale).toBe(MIN_PLAN_SCALE);
  });

  it("pans so the model follows the pointer", () => {
    const panned = panBy(camera, 100, 50);
    expect(planToScreen(panned, size, [2500, 2000])).toEqual({ x: 500, y: 350 });
  });

  it("fits a box with a margin, and doesn't blow small things up", () => {
    const fit = fitPlan({ min: [-100, -100], max: [5100, 4100] }, size, 50);
    expect(fit.cx).toBe(2500);
    expect(fit.cy).toBe(2000);
    expect(fit.scale).toBeCloseTo(Math.min(700 / 5200, 500 / 4200));
    const tiny = fitPlan({ min: [0, 0], max: [10, 10] }, size, 50);
    expect(tiny.scale).toBeCloseTo(500 / 2000);
  });

  it("picks grid steps that stay apart on screen", () => {
    expect(planGridSteps(0.2)).toEqual({ minor: 100, major: 1000 });
    expect(planGridSteps(0.05)).toEqual({ minor: 500, major: 5000 });
    expect(planGridSteps(0.02)).toEqual({ minor: 1000, major: 5000 });
    expect(planGridSteps(1e-6)).toEqual({ minor: 50000, major: 500000 });
  });
});

describe("flyPlan", () => {
  it("pans up, down, left and right at 70% of the view a second, whatever the zoom", () => {
    // 800 px wide at 0.1 px/mm: 0.7 × 800 / 0.1 = 5600 mm a second.
    expect(flyPlan(camera, size, 1, 0, 0, 0.5)).toEqual({ ...camera, cy: 2000 + 2800 });
    expect(flyPlan(camera, size, 0, -1, 0, 0.5)).toEqual({ ...camera, cx: 2500 - 2800 });
    const close = { ...camera, scale: 0.4 };
    expect(flyPlan(close, size, -1, 0, 0, 0.5)).toEqual({ ...close, cy: 2000 - 700 });
  });

  it("zooms about the middle: in going down, out going up", () => {
    const down = flyPlan(camera, size, 0, 0, -1, 1);
    expect(down.scale).toBeCloseTo(0.1 * Math.exp(1.5));
    expect([down.cx, down.cy]).toEqual([2500, 2000]);
    expect(flyPlan(camera, size, 0, 0, 1, 1).scale).toBeCloseTo(0.1 * Math.exp(-1.5));
    expect(flyPlan({ ...camera, scale: MAX_PLAN_SCALE }, size, 0, 0, -1, 1).scale).toBe(MAX_PLAN_SCALE);
  });
});
