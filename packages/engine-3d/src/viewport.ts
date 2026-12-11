import type { Mesh } from "three";
import {
  Box3,
  BufferGeometry,
  Color,
  EdgesGeometry,
  Float32BufferAttribute,
  GridHelper,
  Group,
  LineBasicMaterial,
  LineSegments,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
} from "three";
import { WebGPURenderer } from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DynamicLighting } from "three/addons/lighting/DynamicLighting.js";
import { createModelRoot, modelToWorld, worldToModel, type ModelPoint } from "./coords";
import { LightRig, type SunLighting } from "./lightRig";
import { walkDelta } from "./navigation";

export type RenderBackend = "WebGPU" | "WebGL2";

export interface ViewportStats {
  backend: RenderBackend;
  /** CPU time spent submitting the last frame, in ms. */
  frameMs: number;
  drawCalls: number;
  triangles: number;
  objects: number;
}

export interface PickHit {
  id: string;
  /** Hit point in model space (mm, Z-up). */
  point: ModelPoint;
  /** The `userData.part` of the hit mesh or its nearest parent that has one, below the entity's object. */
  part?: string;
}

export interface ViewportOptions {
  /**
   * Solid background colour. Omit for a transparent canvas so the page behind it shows
   * through, which keeps the viewport matched to CSS theming automatically.
   */
  background?: string;
  /** Minor (1 m) and major (5 m) grid line colours. */
  gridColor?: string;
  gridMajorColor?: string;
  /** Use the WebGL2 backend even when WebGPU is available. */
  forceWebGL?: boolean;
  selectionColor?: string;
  hoverColor?: string;
}

export interface RenderImageOptions {
  /** Picture size, px; scaled down to fit the renderer's largest picture if over it. */
  readonly width: number;
  readonly height: number;
  /** Objects under the model root to leave out, with their children (drawing aids). */
  readonly hide?: (object: Object3D) => boolean;
  /** A colour behind the model where the scene has no background of its own; transparent if not given. */
  readonly background?: string | null;
}

const DEFAULT_CAMERA = new Vector3(14, 11, 16);
const noRaycast = () => {};
/** Lamps batched without recompiling materials as they come and go; more than this per kind cost a recompile. */
const MAX_BATCHED_LAMPS = 64;

/** The grid floats just above its floor (m) so it never fights with the ground. */
const GRID_LIFT = 0.0005;

/**
 * A 3D viewport: renderer, camera, orbit controls, lighting (a studio rig, or the site's sun and sky; see
 * {@link LightRig}), ground grid, entity objects (keyed by id), picking and selection/hover highlighting.
 *
 * Rendering is on demand: a frame is drawn only when something changed.
 * Objects are added in model space (mm, Z-up) under {@link Viewport.modelRoot}. Lights an object carries
 * with `userData.candela` are lamps: they shine only under the sun rig with lamps on (see
 * {@link Viewport.setLighting}).
 */
export class Viewport {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(45, 1, 0.05, 2000);
  readonly controls: OrbitControls;
  readonly modelRoot = createModelRoot();
  readonly canvas: HTMLCanvasElement;
  readonly backend: RenderBackend;

  private readonly objects = new Map<string, Object3D>();
  private selection = new Set<string>();
  private hover: string | null = null;
  private readonly highlights = new Map<string, LineSegments[]>();
  private overlay: Object3D | null = null;
  private readonly statsListeners = new Set<(stats: ViewportStats) => void>();
  private readonly deviceLostListeners = new Set<(message: string) => void>();
  private readonly viewListeners = new Set<() => void>();
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly resizeObserver: ResizeObserver;
  /** Container size the renderer and camera were last set up for, px. */
  private size = { width: 0, height: 0 };
  /** Whether the container was last seen with no size: hidden, as the 3D view is while only the plan shows. */
  private collapsed = false;
  private readonly owned: { dispose(): void }[] = [];
  private readonly selectedMaterial: LineBasicMaterial;
  private readonly selectedHiddenMaterial: LineBasicMaterial;
  private readonly hoverMaterial: LineBasicMaterial;
  private gridMinor: LineBasicMaterial | null = null;
  private grids: Group | null = null;
  private gridMajor: LineBasicMaterial | null = null;
  private readonly lights: LightRig;
  /** Bumped whenever objects are added, removed, reshaped or moved, so the shadow box refits. */
  private contentVersion = 0;
  private dirty = true;
  private frameHandle = 0;
  private disposed = false;

  /** Creates the renderer (WebGPU, falling back to WebGL2) and mounts the canvas in `container`. */
  static async create(container: HTMLElement, options: ViewportOptions = {}): Promise<Viewport> {
    const renderer = new WebGPURenderer({ antialias: true, forceWebGL: options.forceWebGL ?? false });
    await renderer.init();
    return new Viewport(container, renderer, options);
  }

  private constructor(
    private readonly container: HTMLElement,
    private readonly renderer: WebGPURenderer,
    options: ViewportOptions,
  ) {
    const backend = renderer.backend as { isWebGPUBackend?: boolean };
    this.backend = backend.isWebGPUBackend ? "WebGPU" : "WebGL2";

    this.canvas = renderer.domElement;
    Object.assign(this.canvas.style, {
      display: "block",
      width: "100%",
      height: "100%",
      touchAction: "none",
    });
    container.appendChild(this.canvas);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap; // PCFSoft is not supported by the WebGPU renderer
    renderer.lighting = new DynamicLighting({
      maxPointLights: MAX_BATCHED_LAMPS,
      maxSpotLights: MAX_BATCHED_LAMPS,
    });

    // The GPU device (or WebGL context) can be lost: a driver reset, a crash, too much memory. Three logs it and
    // stops drawing; listeners can tell the person and reload.
    const onDeviceLost = renderer.onDeviceLost.bind(renderer);
    renderer.onDeviceLost = (info) => {
      onDeviceLost(info);
      const message = `${info.api} device lost: ${info.message}${info.reason ? ` (${info.reason})` : ""}`;
      for (const listener of this.deviceLostListeners) listener(message);
    };

    renderer.setClearColor(0x000000, 0);
    this.scene.background = options.background ? new Color(options.background) : null;
    this.camera.position.copy(DEFAULT_CAMERA);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.15;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI * 0.495; // stay above the ground
    this.controls.minDistance = 0.5;
    this.controls.maxDistance = 600;
    this.controls.addEventListener("change", () => {
      this.requestRender();
      this.emitViewChange();
    });

    this.selectedMaterial = this.own(new LineBasicMaterial({ color: options.selectionColor ?? "#2f6fed" }));
    this.selectedHiddenMaterial = this.own(
      new LineBasicMaterial({
        color: options.selectionColor ?? "#2f6fed",
        depthTest: false,
        transparent: true,
        opacity: 0.3,
      }),
    );
    this.hoverMaterial = this.own(new LineBasicMaterial({ color: options.hoverColor ?? "#7ea6f7" }));

    this.lights = new LightRig(this.scene, renderer, () => this.requestRender());
    this.buildEnvironment();
    this.setGridColors(options.gridColor ?? "#9aa3b2", options.gridMajorColor ?? "#7d8796");
    this.scene.add(this.modelRoot);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    const tick = () => {
      if (this.disposed) return;
      this.frameHandle = requestAnimationFrame(tick);
      const moved = this.controls.update();
      if (moved || this.dirty) this.render();
    };
    this.frameHandle = requestAnimationFrame(tick);
  }

  // ── Objects ───────────────────────────────────────────────────

  /** Adds (or replaces) the object for an entity. Its transform is in model space. */
  add(id: string, object: Object3D): void {
    if (this.objects.has(id)) this.remove(id);
    object.userData.entityId = id;
    this.objects.set(id, object);
    this.modelRoot.add(object);
    this.lights.applyLamps(object);
    this.refreshHighlight(id);
    this.contentChanged();
  }

  /** Detaches an entity's object. The caller owns and disposes its resources. */
  remove(id: string): void {
    const object = this.objects.get(id);
    if (!object) return;
    this.clearHighlight(id);
    this.modelRoot.remove(object);
    this.objects.delete(id);
    this.selection.delete(id);
    if (this.hover === id) this.hover = null;
    this.contentChanged();
  }

  get(id: string): Object3D | undefined {
    return this.objects.get(id);
  }

  /** Call after changing an object's geometry so highlights and lamps follow. */
  refresh(id: string): void {
    const object = this.objects.get(id);
    if (object) this.lights.applyLamps(object);
    this.refreshHighlight(id);
    this.contentChanged();
  }

  /** Call after moving objects (a transform alone), so the sun's shadows cover where they went. */
  contentChanged(): void {
    this.contentVersion++;
    this.requestRender();
  }

  /** A transient, non-pickable object such as a placement preview. Pass null to clear. */
  setOverlay(object: Object3D | null): void {
    if (this.overlay) this.modelRoot.remove(this.overlay);
    this.overlay = object;
    if (object) this.modelRoot.add(object);
    this.requestRender();
  }

  // ── Lighting ──────────────────────────────────────────────────

  /**
   * Lights the scene with the studio rig (null: even light for modelling, over the page's background) or
   * the site's sun, sky and lamps (see {@link SunLighting}).
   */
  setLighting(lighting: SunLighting | null): void {
    this.lights.set(lighting);
  }

  /** True while the site's sun lights the scene. */
  get sunlit(): boolean {
    return this.lights.sunlit;
  }

  /** The exposure frames are drawn with: 1 in the studio, more as the sun goes down. */
  get exposure(): number {
    return this.lights.appliedExposure;
  }

  /** The sun light's strength and where it shines from (world space, m), for tests. */
  get sunLight(): { readonly intensity: number; readonly position: Readonly<Vector3> } {
    return this.lights.sun;
  }

  // ── Selection & hover ─────────────────────────────────────────

  setSelection(ids: Iterable<string>): void {
    const next = new Set(ids);
    const changed = new Set(
      [...this.selection, ...next].filter((id) => this.selection.has(id) !== next.has(id)),
    );
    this.selection = next;
    for (const id of changed) this.refreshHighlight(id);
    if (changed.size) this.requestRender();
  }

  setHover(id: string | null): void {
    if (this.hover === id) return;
    const previous = this.hover;
    this.hover = id;
    if (previous) this.refreshHighlight(previous);
    if (id) this.refreshHighlight(id);
    this.requestRender();
  }

  private refreshHighlight(id: string): void {
    this.clearHighlight(id);
    const object = this.objects.get(id);
    if (!object) return;
    const selected = this.selection.has(id);
    if (!selected && this.hover !== id) return;

    const meshes: Mesh[] = [];
    object.traverse((child) => {
      if ((child as Mesh).isMesh && !child.userData.helper) meshes.push(child as Mesh);
    });
    const lines: LineSegments[] = [];
    for (const mesh of meshes) {
      // Content can hand over an outline of its own (an imported model's shared edges, or a box for a
      // heavy one), which stays its own; otherwise one is made from the mesh.
      const shared = mesh.userData.outline as BufferGeometry | undefined;
      const edges = shared ?? new EdgesGeometry(mesh.geometry, 25);
      const materials = selected
        ? [this.selectedMaterial, this.selectedHiddenMaterial]
        : [this.hoverMaterial];
      for (const material of materials) {
        const line = new LineSegments(edges, material);
        line.userData.helper = true;
        line.renderOrder = material.depthTest ? 5 : 6;
        line.raycast = noRaycast;
        if (shared) line.userData.sharedGeometry = true;
        mesh.add(line);
        lines.push(line);
      }
    }
    this.highlights.set(id, lines);
  }

  private clearHighlight(id: string): void {
    const lines = this.highlights.get(id);
    if (!lines) return;
    const geometries = new Set<BufferGeometry>();
    for (const line of lines) {
      line.removeFromParent();
      if (!line.userData.sharedGeometry) geometries.add(line.geometry);
    }
    for (const g of geometries) g.dispose();
    this.highlights.delete(id);
  }

  // ── Picking ───────────────────────────────────────────────────

  /**
   * The entity under a screen point, with the hit point in model space. Hidden objects are skipped.
   * With `accept`, the nearest visible object must pass it or nothing is picked: objects that can't
   * be picked still block what is behind them, so a click never reaches something out of sight.
   */
  pick(clientX: number, clientY: number, accept?: (id: string) => boolean): PickHit | null {
    // Objects may have moved since the last frame; picking needs current world matrices.
    this.scene.updateMatrixWorld();
    this.setRay(clientX, clientY);
    const visible = [...this.objects.values()].filter((o) => o.visible);
    const hits = this.raycaster.intersectObjects(visible, true);
    for (const hit of hits) {
      if (!(hit.object as Mesh).isMesh || hit.object.userData.helper) continue;
      let node: Object3D | null = hit.object;
      let shown = true;
      let part: string | undefined;
      while (node && node.userData.entityId === undefined) {
        shown &&= node.visible;
        part ??= node.userData.part as string | undefined;
        node = node.parent;
      }
      if (!node || !shown) continue;
      const id = node.userData.entityId as string;
      if (accept && !accept(id)) return null;
      return { id, point: worldToModel(hit.point), ...(part ? { part } : {}) };
    }
    return null;
  }

  /**
   * Whether each model point is in sight of the camera: no shown object (helpers aside) stands between
   * them, up to `tolerance` mm short of the point. For screen-space labels that shouldn't show through
   * walls and roofs.
   */
  inSight(points: readonly ModelPoint[], tolerance = 50): boolean[] {
    if (!points.length) return [];
    this.scene.updateMatrixWorld();
    const visible = [...this.objects.values()].filter((o) => o.visible);
    const origin = this.camera.position;
    const result = points.map((point) => {
      const target = modelToWorld(point);
      const direction = target.sub(origin);
      const distance = direction.length();
      if (distance <= tolerance / 1000) return true;
      this.raycaster.set(origin, direction.divideScalar(distance));
      this.raycaster.far = distance - tolerance / 1000;
      for (const hit of this.raycaster.intersectObjects(visible, true)) {
        if (!(hit.object as Mesh).isMesh || hit.object.userData.helper) continue;
        let node: Object3D | null = hit.object;
        let shown = true;
        while (node && node.userData.entityId === undefined) {
          shown &&= node.visible;
          node = node.parent;
        }
        if (node && shown) return false;
      }
      return true;
    });
    this.raycaster.far = Infinity;
    return result;
  }

  /** Where a screen point meets the horizontal plane at `elevation` (mm). */
  pickGround(clientX: number, clientY: number, elevation = 0): ModelPoint | null {
    this.setRay(clientX, clientY);
    const plane = new Plane(new Vector3(0, 1, 0), -elevation / 1000);
    const hit = this.raycaster.ray.intersectPlane(plane, new Vector3());
    if (!hit || hit.distanceTo(this.camera.position) > this.camera.far) return null;
    return worldToModel(hit);
  }

  /** Screen position (client pixels) of a model-space point. */
  projectToScreen(point: ModelPoint): { x: number; y: number } {
    const v = modelToWorld(point).project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  private setRay(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  // ── Camera ────────────────────────────────────────────────────

  setControlsEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  /**
   * Walks the camera and what it orbits together, as WASD does in a game: `forward` and `right` along
   * the ground relative to the view, `up` straight up, in metres (see {@link walkDelta}).
   */
  walk(forward: number, right: number, up: number): void {
    const screenUp = new Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const [dx, dy, dz] = walkDelta(
      this.camera.position.toArray(),
      this.controls.target.toArray(),
      screenUp.toArray(),
      forward,
      right,
      up,
    );
    if (!dx && !dy && !dz) return;
    this.camera.position.x += dx;
    this.camera.position.y += dy;
    this.camera.position.z += dz;
    this.controls.target.x += dx;
    this.controls.target.y += dy;
    this.controls.target.z += dz;
    // update() reports the move through the change listener; if it saw nothing, report it here.
    if (!this.controls.update()) {
      this.requestRender();
      this.emitViewChange();
    }
  }

  /** How far the camera is from the point it orbits, metres. */
  get orbitDistance(): number {
    return this.camera.position.distanceTo(this.controls.target);
  }

  /** Fits the given entities (or everything) in view. Resets the view when empty. */
  frame(ids?: Iterable<string>): void {
    // The container may have just changed size (a layout change) before the resize observer reports it.
    this.resize();
    // Before the first render, world matrices are stale (the mm → m scale isn't applied yet).
    this.scene.updateMatrixWorld();
    const box = new Box3();
    for (const id of ids ?? this.objects.keys()) {
      const object = this.objects.get(id);
      if (object?.visible) box.expandByObject(object);
    }
    if (box.isEmpty()) {
      this.controls.target.set(0, 0, 0);
      this.camera.position.copy(DEFAULT_CAMERA);
    } else {
      const sphere = box.getBoundingSphere(new Sphere());
      const radius = Math.max(sphere.radius, 1);
      // Fit the narrower of the two fields of view, so tall, thin views (side by side) fit too.
      const vertical = (this.camera.fov * Math.PI) / 360;
      const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
      const distance = (radius / Math.sin(Math.min(vertical, horizontal))) * 1.1;
      const direction = this.camera.position.clone().sub(this.controls.target).normalize();
      this.controls.target.copy(sphere.center);
      this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    }
    this.controls.update();
    this.requestRender();
    this.emitViewChange();
  }

  /** A solid background colour, or null for a transparent canvas. */
  setBackground(color: string | null): void {
    this.scene.background = color ? new Color(color) : null;
    this.requestRender();
  }

  /** Moves the grid to a height (mm), e.g. the floor of the level being worked on. */
  setGridElevation(elevation: number): void {
    if (!this.grids) return;
    this.grids.position.y = elevation / 1000 + GRID_LIFT;
    this.requestRender();
  }

  setGridColors(minor: string, major: string): void {
    this.gridMinor?.color.set(minor);
    this.gridMajor?.color.set(major);
    this.requestRender();
  }

  // ── Rendering ─────────────────────────────────────────────────

  requestRender(): void {
    this.dirty = true;
  }

  /** The largest picture side the renderer can draw, px. */
  get maxImageSize(): number {
    const backend = this.renderer.backend as {
      device?: { limits?: { maxTextureDimension2D?: number } };
      gl?: WebGL2RenderingContext;
    };
    const limit =
      backend.device?.limits?.maxTextureDimension2D ??
      (backend.gl ? (backend.gl.getParameter(backend.gl.MAX_RENDERBUFFER_SIZE) as number) : undefined);
    return Math.min(limit ?? 4096, 8192);
  }

  /**
   * Renders the view as a PNG at a size of its own (ADR 0013): the same camera, lights, sky and exposure,
   * with the camera's aspect following the picture and its vertical field of view kept. The grid, selection
   * and hover outlines and the overlay are left out, as is every object `hide` accepts (and its children).
   * Drawn into the view's canvas and put straight back within one task, so the view never shows it.
   */
  renderImage(options: RenderImageOptions): Promise<Blob> {
    const fit = Math.min(1, this.maxImageSize / Math.max(options.width, options.height));
    const width = Math.max(1, Math.round(options.width * fit));
    const height = Math.max(1, Math.round(options.height * fit));
    const hidden: Object3D[] = [];
    const hide = (object: Object3D | null | undefined) => {
      if (object?.visible) {
        object.visible = false;
        hidden.push(object);
      }
    };
    hide(this.grids);
    hide(this.overlay);
    for (const lines of this.highlights.values()) for (const line of lines) hide(line);
    if (options.hide) {
      const visit = (node: Object3D) => {
        if (!node.visible) return;
        if (options.hide!(node)) hide(node);
        else for (const child of node.children) visit(child);
      };
      for (const child of this.modelRoot.children) visit(child);
    }
    const background = this.scene.background;
    if (!background && options.background) this.scene.background = new Color(options.background);
    const ratio = this.renderer.getPixelRatio();
    const aspect = this.camera.aspect;
    let blob: Promise<Blob>;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.lights.beforeRender(this.camera, this.objects.values(), this.contentVersion);
      this.renderer.render(this.scene, this.camera);
      // The canvas is copied when toBlob is called, before anything else draws into it.
      blob = new Promise((resolve, reject) =>
        this.canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("The render couldn't be read."))),
          "image/png",
        ),
      );
    } finally {
      for (const object of hidden) object.visible = true;
      this.scene.background = background;
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(this.size.width, this.size.height, false);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.requestRender();
    }
    return blob;
  }

  onStats(listener: (stats: ViewportStats) => void): () => void {
    this.statsListeners.add(listener);
    return () => this.statsListeners.delete(listener);
  }

  /** Called with a description when the GPU device or WebGL context is lost; nothing draws after that. */
  onDeviceLost(listener: (message: string) => void): () => void {
    this.deviceLostListeners.add(listener);
    return () => this.deviceLostListeners.delete(listener);
  }

  /**
   * Called whenever the camera or canvas size changes, i.e. whenever screen positions of
   * model points move. Use it to keep screen-space overlays (labels, markers) in place.
   */
  onViewChange(listener: () => void): () => void {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  }

  private emitViewChange(): void {
    for (const listener of [...this.viewListeners]) listener();
  }

  private render(): void {
    this.dirty = false;
    const start = performance.now();
    this.lights.beforeRender(this.camera, this.objects.values(), this.contentVersion);
    this.renderer.render(this.scene, this.camera);
    const frameMs = performance.now() - start;
    if (this.statsListeners.size === 0) return;
    const info = this.renderer.info.render;
    const stats: ViewportStats = {
      backend: this.backend,
      frameMs,
      drawCalls: info.drawCalls,
      triangles: info.triangles,
      objects: this.objects.size,
    };
    for (const listener of this.statsListeners) listener(stats);
  }

  /** Matches the renderer and camera to the container. Cheap when nothing changed. */
  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height) {
      this.collapsed = true;
      return;
    }
    // Shown again at the size it had: nothing to set up, but overlays laid out while it was hidden move.
    const shown = this.collapsed;
    this.collapsed = false;
    if (width === this.size.width && height === this.size.height) {
      if (shown) this.emitViewChange();
      return;
    }
    this.size = { width, height };
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.requestRender();
    this.emitViewChange();
  }

  /** The ground grid and axes; the lights and the ground are the {@link LightRig}'s. */
  private buildEnvironment(): void {
    const grids = new Group();
    grids.position.y = GRID_LIFT;
    this.grids = grids;
    const minor = this.grid(60, 60, 0.45);
    const major = this.grid(60, 12, 0.75);
    this.gridMinor = minor.material as LineBasicMaterial;
    this.gridMajor = major.material as LineBasicMaterial;
    grids.add(minor, major, this.axes(30));
    grids.traverse((o) => {
      o.raycast = noRaycast;
      o.userData.helper = true;
    });
    this.scene.add(grids);
  }

  /** White vertex colours, tinted through the material colour so the theme can change it. */
  private grid(size: number, divisions: number, opacity: number): GridHelper {
    const grid = new GridHelper(size, divisions, "#ffffff", "#ffffff");
    const material = grid.material as Material;
    Object.assign(material, { transparent: true, opacity, depthWrite: false });
    this.own(grid.geometry);
    this.own(material);
    return grid;
  }

  /** Model X axis (red, east) and model Y axis (green, north) through the origin. */
  private axes(half: number): LineSegments {
    const geometry = this.own(new BufferGeometry());
    // World coords: model X → world +X, model Y → world -Z.
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute([-half, 0, 0, half, 0, 0, 0, 0, half, 0, 0, -half], 3),
    );
    geometry.setAttribute(
      "color",
      new Float32BufferAttribute([0.85, 0.3, 0.3, 0.85, 0.3, 0.3, 0.3, 0.7, 0.4, 0.3, 0.7, 0.4], 3),
    );
    const material = this.own(new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8 }));
    return new LineSegments(geometry, material);
  }

  private own<T extends { dispose(): void }>(resource: T): T {
    this.owned.push(resource);
    return resource;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frameHandle);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    for (const id of [...this.highlights.keys()]) this.clearHighlight(id);
    this.lights.dispose();
    for (const resource of this.owned) resource.dispose();
    this.statsListeners.clear();
    this.viewListeners.clear();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
