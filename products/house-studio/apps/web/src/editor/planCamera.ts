import type { Vec2 } from "@keystone/geometry";

/**
 * The plan view's camera: the model point at the middle of the view and the zoom. Model y points
 * north (up the screen); screen y points down.
 */
export interface PlanCamera {
  readonly cx: number;
  readonly cy: number;
  /** Screen pixels per model millimetre. */
  readonly scale: number;
}

export interface ViewSize {
  readonly width: number;
  readonly height: number;
}

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** About 400 m across a typical view. */
export const MIN_PLAN_SCALE = 0.002;
/** About 0.5 m across a typical view. */
export const MAX_PLAN_SCALE = 2;
/** 12.5 m across 1000 px. */
export const DEFAULT_PLAN_CAMERA: PlanCamera = { cx: 0, cy: 0, scale: 0.08 };

const clampScale = (s: number) => Math.min(MAX_PLAN_SCALE, Math.max(MIN_PLAN_SCALE, s));

/** Where a model point appears, in pixels from the view's top-left corner. */
export function planToScreen(camera: PlanCamera, size: ViewSize, p: Vec2): ScreenPoint {
  return {
    x: size.width / 2 + (p[0] - camera.cx) * camera.scale,
    y: size.height / 2 - (p[1] - camera.cy) * camera.scale,
  };
}

/** The model point under a screen point (pixels from the view's top-left corner). */
export function screenToPlan(camera: PlanCamera, size: ViewSize, s: ScreenPoint): Vec2 {
  return [
    camera.cx + (s.x - size.width / 2) / camera.scale,
    camera.cy - (s.y - size.height / 2) / camera.scale,
  ];
}

/** Zooms by `factor` about a screen point, which stays over the same model point. */
export function zoomAt(camera: PlanCamera, size: ViewSize, s: ScreenPoint, factor: number): PlanCamera {
  const scale = clampScale(camera.scale * factor);
  const before = screenToPlan(camera, size, s);
  const next = { ...camera, scale };
  const after = screenToPlan(next, size, s);
  return { cx: next.cx + before[0] - after[0], cy: next.cy + before[1] - after[1], scale };
}

/** Moves the view so the model follows a pointer that moved by (dx, dy) pixels. */
export function panBy(camera: PlanCamera, dx: number, dy: number): PlanCamera {
  return { ...camera, cx: camera.cx - dx / camera.scale, cy: camera.cy + dy / camera.scale };
}

/** How much of the view WASD moves across per second, as a fraction of its longer side. */
const FLY_VIEWS_PER_SECOND = 0.7;
/** How fast Q and E zoom: the scale changes by e^rate per second. */
const FLY_ZOOM_RATE = 1.5;

/**
 * The camera after moving for `seconds` with WASD: `forward` up the screen (north), `right` to the right,
 * each from -1 to 1, at a speed that keeps pace with the zoom. `up` zooms out (positive) or in (negative)
 * about the middle of the view, as if rising above the plan or coming down to it.
 */
export function flyPlan(
  camera: PlanCamera,
  size: ViewSize,
  forward: number,
  right: number,
  up: number,
  seconds: number,
): PlanCamera {
  const middle = { x: size.width / 2, y: size.height / 2 };
  const zoomed = up ? zoomAt(camera, size, middle, Math.exp(-up * FLY_ZOOM_RATE * seconds)) : camera;
  const mm = (FLY_VIEWS_PER_SECOND * Math.max(size.width, size.height) * seconds) / zoomed.scale;
  return { ...zoomed, cx: zoomed.cx + right * mm, cy: zoomed.cy + forward * mm };
}

/** A camera that shows the box with `margin` pixels to spare on every side. Small boxes aren't magnified past 2 m across the view. */
export function fitPlan(
  bounds: { readonly min: Vec2; readonly max: Vec2 },
  size: ViewSize,
  margin = 48,
): PlanCamera {
  const w = Math.max(bounds.max[0] - bounds.min[0], 2000);
  const h = Math.max(bounds.max[1] - bounds.min[1], 2000);
  const scale = clampScale(
    Math.min((size.width - 2 * margin) / w, (size.height - 2 * margin) / h) || DEFAULT_PLAN_CAMERA.scale,
  );
  return {
    cx: (bounds.min[0] + bounds.max[0]) / 2,
    cy: (bounds.min[1] + bounds.max[1]) / 2,
    scale: scale > 0 ? scale : DEFAULT_PLAN_CAMERA.scale,
  };
}

/** Minor grid steps (mm) and the major step that goes with each. 1 m and 5 m match the 3D grid. */
const GRID_STEPS: readonly (readonly [minor: number, major: number])[] = [
  [100, 1000],
  [500, 5000],
  [1000, 5000],
  [5000, 50000],
  [10000, 50000],
  [50000, 500000],
];

/** Grid spacing (mm) for a zoom: the finest minor step at least `minPx` apart on screen. */
export function planGridSteps(scale: number, minPx = 14): { minor: number; major: number } {
  const [minor, major] = GRID_STEPS.find(([s]) => s * scale >= minPx) ?? GRID_STEPS[GRID_STEPS.length - 1]!;
  return { minor, major };
}
