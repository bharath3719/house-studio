import { add, angleOf, rotate, scale as scaleVec, sub, type Vec2 } from "@keystone/geometry";
import {
  isUnderlay,
  MAX_DRAWING_SCALE,
  MAX_UNDERLAY_SCALE,
  MIN_DRAWING_SCALE,
  MIN_UNDERLAY_SCALE,
  type HouseEntity,
  type UnderlayDrawing,
  type UnderlayEntity,
} from "./schema";

/**
 * Underlays: pictures to trace over, placed on a level (ADR 0010). An underlay's image pixels map to
 * the plan by a scale (mm per pixel), a turn and the position of the image's centre. Image pixels run
 * right and down from the top-left corner; the plan runs right and up.
 */

type Placement = Pick<UnderlayEntity, "pixels" | "position" | "scale" | "rotation">;

/** A new photo or scan starts this wide (its longer side), mm, until its scale is set. */
export const PHOTO_START_SPAN = 15_000;
/** A new PDF page starts at this drawing scale (1:100), since its paper size is known. */
export const PDF_START_SCALE = 100;

/** The underlay's width and height in the plan, mm. */
export function underlaySize(u: Pick<UnderlayEntity, "pixels" | "scale">): Vec2 {
  return [u.pixels[0] * u.scale, u.pixels[1] * u.scale];
}

/** Where an image pixel (x right, y down from the top-left corner) lies in the plan, mm. */
export function underlayToPlan(u: Placement, pixel: Vec2): Vec2 {
  const local: Vec2 = [(pixel[0] - u.pixels[0] / 2) * u.scale, (u.pixels[1] / 2 - pixel[1]) * u.scale];
  return add(u.position, rotate(local, u.rotation));
}

/** Which image pixel a plan point falls on (possibly outside the image). */
export function planToUnderlay(u: Placement, point: Vec2): Vec2 {
  const local = rotate(sub(point, u.position), -u.rotation);
  return [local[0] / u.scale + u.pixels[0] / 2, u.pixels[1] / 2 - local[1] / u.scale];
}

/** The image's corners in the plan: top-left, top-right, bottom-right, bottom-left. */
export function underlayCorners(u: Placement): Vec2[] {
  const [w, h] = u.pixels;
  return (
    [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ] as Vec2[]
  ).map((p) => underlayToPlan(u, p));
}

/** Whether a plan point falls on the image. */
export function underlayContains(u: Placement, point: Vec2): boolean {
  const [x, y] = planToUnderlay(u, point);
  return x >= 0 && y >= 0 && x <= u.pixels[0] && y <= u.pixels[1];
}

/** The underlay scaled by `factor` about a plan point, which stays where it is. */
export function scaledAbout(
  u: Placement,
  anchor: Vec2,
  factor: number,
): Pick<UnderlayEntity, "scale" | "position"> {
  return { scale: u.scale * factor, position: add(anchor, scaleVec(sub(u.position, anchor), factor)) };
}

/** The underlay turned by `radians` (counter-clockwise) about a plan point, which stays where it is. */
export function turnedAbout(
  u: Placement,
  anchor: Vec2,
  radians: number,
): Pick<UnderlayEntity, "rotation" | "position"> {
  return {
    rotation: normalizeTurn(u.rotation + radians),
    position: add(anchor, rotate(sub(u.position, anchor), radians)),
  };
}

/** An angle brought into (-π, π]. */
export function normalizeTurn(radians: number): number {
  const full = Math.PI * 2;
  let r = ((radians % full) + full) % full;
  if (r > Math.PI) r -= full;
  return Math.abs(r) < 1e-12 ? 0 : r;
}

/**
 * The turn that lays the line from `a` to `b` on the nearest axis (level or plumb), at most 45° either
 * way. Null for a line too short to have a direction.
 */
export function straighteningTurn(a: Vec2, b: Vec2): number | null {
  const d = sub(b, a);
  if (Math.hypot(d[0], d[1]) < 1e-6) return null;
  const angle = angleOf(d);
  const quarter = Math.PI / 2;
  return normalizeTurn(Math.round(angle / quarter) * quarter - angle);
}

/** A PDF page's drawing scale N (as in 1:N), or null for a photo or scan, whose paper size isn't known. */
export function drawingScale(u: Pick<UnderlayEntity, "scale" | "paper">): number | null {
  return u.paper ? u.scale / u.paper : null;
}

/** The scale (mm per pixel) that shows a PDF page at 1:N. */
export function scaleForDrawing(paper: number, n: number): number {
  return paper * n;
}

/**
 * The scale a new underlay starts at: a PDF page at 1:100, anything else {@link PHOTO_START_SPAN} across
 * its longer side.
 */
export function startScale(pixels: readonly [number, number], paper?: number): number {
  if (paper) return scaleForDrawing(paper, PDF_START_SCALE);
  return PHOTO_START_SPAN / Math.max(pixels[0], pixels[1], 1);
}

/** The asset ids a document's underlays use. */
export function underlayAssets(entities: Iterable<HouseEntity>): Set<string> {
  const ids = new Set<string>();
  for (const e of entities) if (isUnderlay(e)) ids.add(e.asset);
  return ids;
}

/** What to call an underlay from its file: the name without its extension, and the page of a PDF. */
export function underlayName(fileName: string, page?: { number: number; of: number }): string {
  const base = fileName.replace(/\.[a-z0-9]{1,5}$/i, "").trim() || "Underlay";
  return page && page.of > 1 ? `${base}, page ${page.number}` : base;
}

// ── CAD drawings (ADR 0011) ────────────────────────────────────

/** An underlay that shows a CAD drawing rather than a picture. */
export type DrawingUnderlay = UnderlayEntity & { readonly drawing: UnderlayDrawing };

export const isDrawingUnderlay = (u: UnderlayEntity): u is DrawingUnderlay => u.drawing !== undefined;

/** The scales (mm per pixel, or per drawing unit) an underlay may take. */
export function scaleLimits(u: Pick<UnderlayEntity, "drawing">): readonly [number, number] {
  return u.drawing ? [MIN_DRAWING_SCALE, MAX_DRAWING_SCALE] : [MIN_UNDERLAY_SCALE, MAX_UNDERLAY_SCALE];
}

/** The drawing coordinates at the middle of a drawing underlay. */
export function drawingCentre(u: Pick<DrawingUnderlay, "drawing" | "pixels">): Vec2 {
  return [u.drawing.origin[0] + u.pixels[0] / 2, u.drawing.origin[1] - u.pixels[1] / 2];
}

/** Where a point in a drawing's own coordinates (its units, y up) lies in the plan, mm. */
export function drawingToPlan(u: DrawingUnderlay, p: Vec2): Vec2 {
  return underlayToPlan(u, [p[0] - u.drawing.origin[0], u.drawing.origin[1] - p[1]]);
}

/** Which drawing point a plan point falls on. */
export function planToDrawing(u: DrawingUnderlay, p: Vec2): Vec2 {
  const [x, y] = planToUnderlay(u, p);
  return [x + u.drawing.origin[0], u.drawing.origin[1] - y];
}

/**
 * A drawing's "local" frame: mm, unturned, from the drawing's middle. Geometry worked out there (walls
 * found in the linework) holds however the underlay is moved or turned, and only its scale changes it.
 */
export function localToPlan(u: Pick<UnderlayEntity, "position" | "rotation">, local: Vec2): Vec2 {
  return add(u.position, rotate(local, u.rotation));
}

export function planToLocal(u: Pick<UnderlayEntity, "position" | "rotation">, p: Vec2): Vec2 {
  return rotate(sub(p, u.position), -u.rotation);
}

/** A drawing's units a person would pick from. */
export const DRAWING_UNITS = [
  { id: "mm", name: "Millimetres", mm: 1 },
  { id: "cm", name: "Centimetres", mm: 10 },
  { id: "m", name: "Metres", mm: 1000 },
  { id: "in", name: "Inches", mm: 25.4 },
  { id: "ft", name: "Feet", mm: 304.8 },
] as const;

export type DrawingUnit = (typeof DRAWING_UNITS)[number];

/** The units a drawing underlay's scale stands for, or null once it's been calibrated to something else. */
export function unitsOfScale(scale: number): DrawingUnit | null {
  return DRAWING_UNITS.find((u) => Math.abs(scale / u.mm - 1) < 1e-9) ?? null;
}

/** A house plan is drawn somewhere between this small and this big across, mm. */
const PLAN_SPAN = [2_000, 400_000] as const;

/**
 * The units of a drawing that doesn't say: the one that makes it a plausible size for a house or a site
 * (preferring millimetres, then metres, for metric drawings; inches, then feet, otherwise).
 */
export function guessDrawingUnits(span: number, metric: boolean | null): DrawingUnit {
  const order = metric === false ? ["in", "ft", "mm", "m", "cm"] : ["mm", "m", "cm", "in", "ft"];
  for (const id of order) {
    const unit = DRAWING_UNITS.find((u) => u.id === id)!;
    const mm = span * unit.mm;
    if (mm >= PLAN_SPAN[0] && mm <= PLAN_SPAN[1]) return unit;
  }
  return DRAWING_UNITS[0];
}

type DrawingBounds = { readonly min: Vec2; readonly max: Vec2 };

/**
 * Where a new drawing goes. A drawing whose coordinates overlap an earlier drawing's (another storey of the
 * same CAD project) lines up with it. Otherwise, a drawing near its own origin keeps it on the plan's
 * origin, so CAD coordinates are model coordinates; one far from it (survey coordinates) goes to `centre`.
 */
export function drawingPlacement(
  bounds: DrawingBounds,
  scale: number,
  centre: Vec2,
  earlier: readonly DrawingUnderlay[],
): Pick<UnderlayEntity, "pixels" | "position" | "scale" | "rotation"> & { origin: Vec2 } {
  const width = Math.max(bounds.max[0] - bounds.min[0], 1e-6);
  const height = Math.max(bounds.max[1] - bounds.min[1], 1e-6);
  const origin: Vec2 = [bounds.min[0], bounds.max[1]];
  const middle: Vec2 = [bounds.min[0] + width / 2, bounds.max[1] - height / 2];
  const pixels: [number, number] = [width, height];
  for (let i = earlier.length - 1; i >= 0; i--) {
    const e = earlier[i]!;
    const [ex0, ey1] = e.drawing.origin;
    const ex1 = ex0 + e.pixels[0];
    const ey0 = ey1 - e.pixels[1];
    const overlaps =
      bounds.min[0] <= ex1 && bounds.max[0] >= ex0 && bounds.min[1] <= ey1 && bounds.max[1] >= ey0;
    if (overlaps)
      return { pixels, origin, scale: e.scale, rotation: e.rotation, position: drawingToPlan(e, middle) };
  }
  const span = Math.max(width, height);
  const nearOrigin =
    bounds.min[0] - span <= 0 &&
    bounds.max[0] + span >= 0 &&
    bounds.min[1] - span <= 0 &&
    bounds.max[1] + span >= 0;
  return { pixels, origin, scale, rotation: 0, position: nearOrigin ? scaleVec(middle, scale) : centre };
}
