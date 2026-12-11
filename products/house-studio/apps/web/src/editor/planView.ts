import type { ModelPoint, PickHit } from "@keystone/engine-3d";
import { EMPTY_PLAN, pickPlan, type PlanDrawing } from "../domain/planDrawing";
import { Signal } from "../lib/signal";
import {
  DEFAULT_PLAN_CAMERA,
  fitPlan,
  flyPlan,
  panBy,
  planToScreen,
  screenToPlan,
  zoomAt,
  type PlanCamera,
  type ViewSize,
} from "./planCamera";
import type { EditorView } from "./views";

type Bounds = { min: readonly [number, number]; max: readonly [number, number] };

function mergeBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a || !b) return a ?? b;
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1])],
  };
}

/** How close (px) the pointer must be to a wall, door, window or block to pick it. */
const PICK_PX = 4;
/** Zoom per wheel notch (100 px of deltaY). */
const WHEEL_ZOOM = 1.25;

/**
 * The 2D plan as an editor view: its camera (pan and zoom), picking against the plan drawing,
 * and its own camera input (drag empty space, or right- or middle-drag, to pan; wheel to zoom).
 * Framework-free; the React plan canvas draws `drawing` through `camera`.
 */
export class PlanView implements EditorView {
  readonly kind = "plan";
  readonly version = new Signal(0);
  readonly camera = new Signal<PlanCamera>(DEFAULT_PLAN_CAMERA);
  readonly size = new Signal<ViewSize>({ width: 0, height: 0 });
  /** Height (mm) reported for picked points: the active level's floor. */
  elevation = 0;
  private drawing: PlanDrawing = EMPTY_PLAN;
  /** The box around the underlays shown, which fitting the level takes in too. */
  private underlayBounds: Bounds | null = null;
  private controlsEnabled = true;
  private framed = false;
  private pan: { id: number; x: number; y: number } | null = null;
  private readonly resizeObserver: ResizeObserver;
  private readonly disposers: (() => void)[] = [];

  constructor(readonly host: HTMLElement) {
    this.resizeObserver = new ResizeObserver(() => this.measure());
    this.resizeObserver.observe(host);
    this.measure();

    const onDown = (e: PointerEvent) => {
      // Tools claim presses in the editor's capture-phase handler, which stops this one.
      if (!this.controlsEnabled || this.pan || e.button > 2) return;
      this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
      host.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      const pan = this.pan;
      if (!pan || pan.id !== e.pointerId) return;
      this.setCamera(panBy(this.camera.get(), e.clientX - pan.x, e.clientY - pan.y));
      pan.x = e.clientX;
      pan.y = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (this.pan?.id !== e.pointerId) return;
      this.pan = null;
      if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = host.getBoundingClientRect();
      // Trackpad pinches arrive as wheel events with Ctrl held and small deltas.
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const factor = WHEEL_ZOOM ** (-delta / (e.ctrlKey ? 25 : 100));
      this.setCamera(
        zoomAt(
          this.camera.get(),
          this.size.get(),
          { x: e.clientX - rect.left, y: e.clientY - rect.top },
          factor,
        ),
      );
    };
    host.addEventListener("pointerdown", onDown);
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerup", onUp);
    host.addEventListener("pointercancel", onUp);
    host.addEventListener("wheel", onWheel, { passive: false });
    this.disposers.push(() => {
      host.removeEventListener("pointerdown", onDown);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerup", onUp);
      host.removeEventListener("pointercancel", onUp);
      host.removeEventListener("wheel", onWheel);
    });
  }

  get visible(): boolean {
    const { width, height } = this.size.get();
    return width > 0 && height > 0;
  }

  /** The plan currently drawn, for picking and framing. Never moves the camera: that would jump mid-edit. */
  setDrawing(drawing: PlanDrawing): void {
    this.drawing = drawing;
  }

  /** The box around the underlays on screen (or null), so fitting the level shows them. */
  setUnderlayBounds(bounds: Bounds | null): void {
    this.underlayBounds = bounds;
  }

  /** Fits a box (mm) in view. */
  frameBounds(bounds: Bounds): void {
    this.measure();
    if (!this.visible) return;
    this.framed = true;
    this.setCamera(fitPlan(bounds, this.size.get()));
  }

  setCamera(camera: PlanCamera): void {
    this.camera.set(camera);
    this.bump();
  }

  fly(forward: number, right: number, up: number, seconds: number): void {
    if (!this.visible) return;
    this.setCamera(flyPlan(this.camera.get(), this.size.get(), forward, right, up, seconds));
  }

  toScreen(point: ModelPoint): { x: number; y: number } {
    const rect = this.host.getBoundingClientRect();
    const s = planToScreen(this.camera.get(), this.size.get(), [point[0], point[1]]);
    return { x: rect.left + s.x, y: rect.top + s.y };
  }

  /** The plan is cut and seen from above: nothing hides a point on the active level. */
  inSight(points: readonly ModelPoint[]): boolean[] {
    return points.map(() => true);
  }

  groundAt(clientX: number, clientY: number, elevation: number): ModelPoint | null {
    if (!this.visible) return null;
    const rect = this.host.getBoundingClientRect();
    const [x, y] = screenToPlan(this.camera.get(), this.size.get(), {
      x: clientX - rect.left,
      y: clientY - rect.top,
    });
    return [x, y, elevation];
  }

  pick(clientX: number, clientY: number, accept: (id: string) => boolean): PickHit | null {
    const ground = this.groundAt(clientX, clientY, this.elevation);
    if (!ground) return null;
    const region = pickPlan(
      this.drawing.regions,
      [ground[0], ground[1]],
      PICK_PX / this.camera.get().scale,
      (r) => accept(r.id),
    );
    return region ? { id: region.id, point: ground } : null;
  }

  setControlsEnabled(enabled: boolean): void {
    this.controlsEnabled = enabled;
    if (!enabled) this.pan = null;
  }

  setCursor(cursor: string): void {
    this.host.style.cursor = cursor;
  }

  /** Fits the given entities (or everything on the level) in view; with nothing to show, centres the origin. */
  frame(ids?: readonly string[]): void {
    // The host may have just changed size (a layout change) before the resize observer reports it.
    this.measure();
    const size = this.size.get();
    if (!this.visible) return;
    this.framed = true;
    const wanted = ids?.length ? new Set(ids) : null;
    const polygons = wanted ? this.drawing.regions.filter((r) => wanted.has(r.id)).map((r) => r.polygon) : [];
    let bounds = mergeBounds(this.drawing.bounds, wanted ? null : this.underlayBounds);
    if (polygons.length) {
      const xs = polygons.flatMap((p) => p.map((q) => q[0]));
      const ys = polygons.flatMap((p) => p.map((q) => q[1]));
      bounds = { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
    }
    this.setCamera(bounds ? fitPlan(bounds, size) : DEFAULT_PLAN_CAMERA);
  }

  private measure(): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    const size = this.size.get();
    if (size.width === width && size.height === height) return;
    // Subscribers (the editor) bring the drawing up to date first, so framing sees what's there.
    this.size.set({ width, height });
    // The first time on screen, fit what's there (or centre the origin).
    if (!this.framed && width > 0 && height > 0) this.frame();
    this.bump();
  }

  private bump(): void {
    this.version.set(this.version.get() + 1);
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    for (const dispose of this.disposers) dispose();
  }
}
