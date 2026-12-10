import { walkSpeed, type ModelPoint, type PickHit, type Viewport } from "@keystone/engine-3d";
import { Signal } from "../lib/signal";

export type ViewKind = "3d" | "plan";
/** Which views are on screen: one of them, or both side by side. */
export type ViewMode = "3d" | "plan" | "split";

/** Browser storage key for the view mode: a per-viewer preference, kept out of the document. */
const VIEW_MODE_KEY = "house-studio:view-mode";

/** The view mode last used in this browser, or the 3D view. */
export function loadViewMode(): ViewMode {
  try {
    const value = localStorage.getItem(VIEW_MODE_KEY);
    return value === "plan" || value === "split" ? value : "3d";
  } catch {
    return "3d";
  }
}

export function saveViewMode(mode: ViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_KEY, mode);
  } catch {
    // A preference only: fine to lose.
  }
}

/** Browser storage key for sun lighting in the 3D view (ADR 0009): a per-viewer preference too. */
const SUNLIGHT_KEY = "house-studio:sunlight";

/** Whether the 3D view showed the site's sun last time in this browser; the studio light by default. */
export function loadSunlight(): boolean {
  try {
    return localStorage.getItem(SUNLIGHT_KEY) === "on";
  } catch {
    return false;
  }
}

export function saveSunlight(on: boolean): void {
  try {
    localStorage.setItem(SUNLIGHT_KEY, on ? "on" : "off");
  } catch {
    // A preference only: fine to lose.
  }
}

/**
 * A view of the model the editor can take input from: the 3D viewport or the 2D plan. Tools work
 * through this, so they behave the same in either. Screen points are client pixels.
 */
export interface EditorView {
  readonly kind: ViewKind;
  /** The element pointer input arrives on. */
  readonly host: HTMLElement;
  /** Bumps whenever screen positions of model points change (camera moves, resizes). */
  readonly version: Signal<number>;
  /** True while the view is on screen. */
  readonly visible: boolean;
  /** Where a model point appears on screen. */
  toScreen(point: ModelPoint): { x: number; y: number };
  /** Whether each model point can be seen in the view, not hidden behind walls, roofs or furniture. */
  inSight(points: readonly ModelPoint[]): boolean[];
  /** Where a screen point meets the horizontal plane at `elevation` (mm). */
  groundAt(clientX: number, clientY: number, elevation: number): ModelPoint | null;
  /** The entity under a screen point; `accept` can refuse it (and then nothing is picked). */
  pick(clientX: number, clientY: number, accept: (id: string) => boolean): PickHit | null;
  /** Turns the view's own camera dragging on or off (off while a tool owns a drag). */
  setControlsEnabled(enabled: boolean): void;
  setCursor(cursor: string): void;
  /** Fits the given entities, or everything shown, in view. */
  frame(ids?: readonly string[]): void;
  /**
   * Moves the camera for `seconds` of WASD: `forward`, `right` and `up` from -1 to 1, at a speed the
   * view picks for its zoom. The 3D view walks over the ground and rises; the plan pans and zooms out.
   */
  fly(forward: number, right: number, up: number, seconds: number): void;
}

/** The 3D viewport as an editor view. */
export class SceneView implements EditorView {
  readonly kind = "3d";
  readonly host: HTMLElement;
  readonly version = new Signal(0);
  private readonly dispose: () => void;

  constructor(readonly viewport: Viewport) {
    const host = viewport.canvas.parentElement;
    if (!host) throw new Error("Viewport canvas must be mounted");
    this.host = host;
    this.dispose = viewport.onViewChange(() => this.version.set(this.version.get() + 1));
  }

  get visible(): boolean {
    return this.host.clientWidth > 0 && this.host.clientHeight > 0;
  }

  toScreen(point: ModelPoint) {
    return this.viewport.projectToScreen(point);
  }

  inSight(points: readonly ModelPoint[]): boolean[] {
    return this.viewport.inSight(points);
  }

  groundAt(clientX: number, clientY: number, elevation: number): ModelPoint | null {
    return this.viewport.pickGround(clientX, clientY, elevation);
  }

  pick(clientX: number, clientY: number, accept: (id: string) => boolean): PickHit | null {
    return this.viewport.pick(clientX, clientY, accept);
  }

  setControlsEnabled(enabled: boolean): void {
    this.viewport.setControlsEnabled(enabled);
  }

  setCursor(cursor: string): void {
    this.viewport.canvas.style.cursor = cursor;
  }

  frame(ids?: readonly string[]): void {
    this.viewport.frame(ids?.length ? ids : undefined);
  }

  fly(forward: number, right: number, up: number, seconds: number): void {
    const step = walkSpeed(this.viewport.orbitDistance) * seconds;
    this.viewport.walk(forward * step, right * step, up * step);
  }

  detach(): void {
    this.dispose();
  }
}
