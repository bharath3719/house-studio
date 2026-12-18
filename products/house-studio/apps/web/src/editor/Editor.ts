import {
  bestAssetStore,
  bestAvailableStorage,
  collectAssets,
  createId,
  DocStore,
  DocumentFormatError,
  parseDocument,
  serialize,
  startAutosave,
  type AssetStore,
  type Autosave,
  type ChangeEvent,
  type CommitOptions,
  type Command,
  type KeyValueStorage,
  type SaveState,
  type Transaction,
} from "@keystone/doc-model";
import { onlyComments } from "@keystone/file-io";
import type { Material } from "three";
import {
  modelPositions,
  Viewport,
  type ModelPoint,
  type PickHit,
  type RenderBackend,
  type SunLighting,
  type ViewportStats,
} from "@keystone/engine-3d";
import {
  add,
  containsPoint,
  distance,
  dot,
  fromAngle,
  intersectPolygons,
  normalize,
  regionArea,
  scale,
  sub,
  type Vec2,
} from "@keystone/geometry";
import {
  fitOpenings,
  followOpenings,
  openingExtent,
  faceLimits,
  nearestFit,
  toLocal,
  wallFrame,
} from "../domain/openings";
import { prepareDocument } from "../domain/document";
import {
  ceilingElevation,
  roomCentre,
  furnitureFootprint,
  furnitureStrokes,
  placeCeilingFitting,
  placeFurniture,
  quarterTurn,
  wallFaces,
  type FurniturePlacement,
  type WallFace,
} from "../domain/furniture";
import { furnitureItem, itemSlots, setImportedModels, slotSpec } from "../domain/furnitureCatalog";
import {
  documentAssets,
  isModelSlot,
  modelIdOf,
  modelItemId,
  modelOrigin,
  modelPlacement,
  modelSize,
  modelSlot,
  modelUnitName,
  measureModel,
  placeAtOrigin,
  rescaledMeasure,
} from "../domain/models";
import {
  EXPOSURE_LIMITS,
  LAMP_LIMITS,
  lampsOn,
  lightingOf,
  northTurn,
  siteAt,
  siteOf,
  panoramaSunState,
  sunState,
  validDate,
  validSite,
  type ResolvedLighting,
  type SunState,
} from "../domain/lighting";
import {
  anchorContext,
  dimensionGeometry,
  followDimensions,
  resolveDimension,
  type DimensionGeometry,
} from "../domain/dimensions";
import {
  defaultCeilingHeight,
  levelAbove,
  levelBelow,
  nextLevelFields,
  restack,
  sortLevels,
} from "../domain/levels";
import {
  finishOf,
  finishSlots,
  invalidMaterial,
  isFinished,
  isMaterial,
  libraryMaterial,
  MATERIAL_LIBRARY,
  materialIdsIn,
  materialUsage,
  shownFinish,
  wallMaterial,
  withFinish,
  type FinishSlot,
  type FinishTarget,
  type MaterialUsage,
} from "../domain/materials";
import {
  DEFAULT_OPENING_TYPE,
  openingNamePrefix,
  openingType,
  type OpeningCategory,
} from "../domain/openingTypes";
import { layerRoles, loadRememberedRoles, rememberRole } from "../domain/drawingLayers";
import type { FoundOpening } from "../domain/linework";
import {
  buildPlanDrawing,
  EMPTY_PLAN,
  PLAN_CUT_HEIGHT,
  type PlanDrawing,
  type PlanInput,
} from "../domain/planDrawing";
import {
  arrangeRoof,
  followFootprint,
  footprintAt,
  roofGeometry,
  roofProbe,
  turnRoof,
  wallUnderEdge,
  type RoofShapeName,
} from "../domain/roofs";
import { planRooms, reconcileRooms, type RoomLabel } from "../domain/rooms";
import {
  clampSplit,
  flippedStair,
  stairGeometry,
  stairRise,
  stairRisersFor,
  turnedStair,
} from "../domain/stairs";
import {
  createFurniture,
  createLevel,
  createOpening,
  createWall,
  createProject,
  createRoof,
  createStair,
  createUnderlay,
  createModel,
  createWallType,
  DRAWING_OPACITY,
  GROUND_LEVEL_ID,
  HOUSE_SCHEMA,
  isBlock,
  isDeletable,
  isDimension,
  isElement,
  isFurniture,
  isLevel,
  isOpening,
  isProject,
  isRoof,
  isRoom,
  isSelectable,
  isStair,
  isUnderlay,
  isModel,
  isWall,
  isWallType,
  MAX_STAIR_RISERS,
  MIN_CEILING_HEIGHT,
  MIN_FURNITURE_SIZE,
  MAX_ROOF_PITCH,
  MIN_OPENING_SIZE,
  MIN_ROOF_PITCH,
  MIN_ROOF_THICKNESS,
  MIN_STAIR_GOING,
  MIN_STAIR_RISERS,
  MIN_STAIR_WIDTH,
  MIN_WALL_HEIGHT,
  MIN_WALL_LENGTH,
  MIN_WALL_THICKNESS,
  nextName,
  PROJECT_ID,
  ROOF_DEFAULTS,
  STAIR_DEFAULTS,
  WALL_DEFAULTS,
  type BlockEntity,
  type DimensionEntity,
  type ElementEntity,
  type FurnitureEntity,
  type ModelEntity,
  type ModelUp,
  type ModelUse,
  type SkyPicture,
  type FurnitureLight,
  type HouseEntity,
  type LayerRole,
  type LevelEntity,
  type LightingSettings,
  type MaterialEntity,
  type OpeningEntity,
  type ProjectEntity,
  type RoofEdge,
  type RoofEntity,
  type RoomEntity,
  type SiteSettings,
  type StairEntity,
  type StairShape,
  type UnderlayEntity,
  type Vec3,
  type WallEntity,
  type WallSide,
  type WallTypeEntity,
} from "../domain/schema";
import {
  drawingPlacement,
  guessDrawingUnits,
  isDrawingUnderlay,
  localToPlan,
  planToLocal,
  planToUnderlay,
  scaledAbout,
  scaleLimits,
  scaleForDrawing,
  startScale,
  straighteningTurn,
  turnedAbout,
  underlayContains,
  underlayCorners,
  underlayToPlan,
} from "../domain/underlays";
import {
  DEFAULT_WALL_TYPE_ID,
  genericTypeFor,
  invalidLayers,
  libraryWallType,
  matchesType,
  variantFor,
  WALL_TYPE_LIBRARY,
  wallTypeThickness,
} from "../domain/wallTypes";
import {
  crossingsAlong,
  joinFoundEnds,
  planEndpointMove,
  planWallMove,
  solveWallGraph,
  solveWalls,
  wallAngle,
  type Endpoint,
  type WallLine,
} from "../domain/walls";
import { Signal } from "../lib/signal";
import { firstSteps, type FirstStep, type StepId } from "../onboarding/firstSteps";
import { loadExported, loadFirstSteps, saveExported, saveFirstSteps } from "../onboarding/prefs";
import { SAMPLES, loadSample } from "../samples";
import type { UsageEvent } from "../telemetry";
import { chooseFiles, chooseSaveTarget, openFile, saveFile, writeSaveTarget } from "../project/files";
import { decodeProject, encodeProject, projectFileName } from "../project/hsproj";
import { AUTOSAVE_KEY } from "../project/rescue";
import { readDrawing, type DrawingImport } from "../project/importDrawing";
import { MODEL_SLOW_TRIANGLES, readModel, type ModelImport } from "../project/importModel";
import { readSky, type SkyImport } from "../project/importSky";
import { ImportError, readPicture, type PagePick, type Picture } from "../project/importPicture";
import { isModelKind, sniff, SNIFF_BYTES } from "../project/sniff";
import { drawStep, formatLength, type UnitSystem } from "../units";
import { hitsDimension, layoutDimension } from "./dimensionLayout";
import { dimensionTargets, type DimensionTargets } from "./dimensionSnap";
import { centreForGap, gapDims, hostContext } from "./openingPlacement";
import type { DimOverlay, DrawOverlay } from "./overlay";
import { PlanView } from "./planView";
import { SceneSync, type RoofInfo, type RoomInfo, type StairInfo } from "./sceneSync";
import { snapPoint, type SnapResult, type TraceSnap } from "./snapping";
import { traceLinework } from "./drawingTrace";
import { traceAt } from "./trace";
import { UnderlayDrawings } from "./underlayDrawings";
import { UnderlayImages } from "./underlayImages";
import {
  keptRooms,
  keptWalls,
  pictureScaleSet,
  recognitionInPlan,
  roomsInPlan,
  startRecognition,
  toggleReviewItem,
  type RecognitionReview,
  type ReviewItem,
} from "./planRecognition";
import { numberedName } from "./roomNames";
import { UnderlayScene } from "./underlayScene";
import { ModelLibrary } from "./modelLibrary";
import {
  encodeGlb,
  encodeObjZip,
  encodePlanPdf,
  EXPORT_FILES,
  exportFileName,
  loadExportSettings,
  renderSize,
  saveExportSettings,
  type ExportFormat,
  type ExportSettings,
} from "./exports";
import { defaultPaper, layoutSheets, scaleLabel, type PlanSheets, type SheetLevel } from "./planSheet";
import { buildExportTree, isDrawingAid, type ExportLevel } from "./sceneExport";
import { SkyPanoramas, type LoadedSky } from "./skyPanoramas";
import {
  BlockTool,
  DimensionTool,
  FURNITURE_SNAP_PX,
  FurnitureTool,
  OpeningTool,
  PaintTool,
  ReviewTool,
  RoofTool,
  SelectTool,
  StairTool,
  UnderlayTool,
  WallTool,
  type FurnitureToolSettings,
  type OpeningToolSettings,
  type RoofToolSettings,
  type StairToolSettings,
  type Tool,
  type ToolId,
  type ToolPointer,
  type UnderlayStep,
  type WallToolSettings,
} from "./tools";
import {
  loadSunlight,
  loadViewMode,
  saveSunlight,
  saveViewMode,
  SceneView,
  type EditorView,
  type ViewMode,
} from "./views";

/** Unused assets younger than this survive a new session, so another tab's fresh import isn't lost. */
const ASSET_GRACE_MS = 3_600_000;
/** Walls traced from an underlay are at least this thick (thinner ink is a line), mm. */
const TRACE_MIN_THICKNESS = 50;
/** …and at most this thick: two lines further apart aren't one hollow wall, mm. */
const TRACE_MAX_THICKNESS = 700;
/**
 * What the Import button offers: pictures a browser can show, PDFs, DXF drawings, 3D models with the files
 * they refer to, and HDRI skies.
 */
const IMPORT_ACCEPT = [
  "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,application/pdf,.pdf",
  ".dxf,image/vnd.dxf,application/dxf",
  ".glb,.gltf,.bin,model/gltf-binary,model/gltf+json,.obj,.mtl,.fbx,.stl,model/stl",
  ".hdr,.exr,image/vnd.radiance,image/x-exr",
].join(",");
/** Pointer travel (px) below which a press counts as a click, not a drag. */
const CLICK_SLOP = 4;
/** How close (px) the pointer must be to a wall end handle to grab it. */
const HANDLE_PX = 10;
/** How far (mm) two pieces' heights must overlap for one to stand beside the other when placed. */
const NEIGHBOUR_OVERLAP = 50;

/** The editor started its renderer but couldn't show the project autosave kept (ADR 0014). */
export class ProjectStartError extends Error {
  override name = "ProjectStartError";
  constructor(override readonly cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    if (cause instanceof Error && cause.stack) this.stack = cause.stack;
  }
}

export interface EditorState {
  tool: ToolId;
  selection: readonly string[];
  /** Changes on every document change; lets views re-read the store. */
  docVersion: number;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | undefined;
  redoLabel: string | undefined;
  saveState: SaveState;
  showPerf: boolean;
  /** The level being worked on: tools draw on it and only its objects can be picked. */
  activeLevel: string;
  /** Show the levels above the active one too (normally hidden, to see into the active one). */
  showAllLevels: boolean;
  /** Which views are on screen. */
  viewMode: ViewMode;
  /** Roofs are shown (hide them to see into the rooms under them). */
  showRoofs: boolean;
  /** The 3D view shows the site's sun, sky and lamps rather than the studio light (ADR 0009). */
  sunlight: boolean;
  /** Underlays on the active level are shown (ADR 0010). */
  showUnderlays: boolean;
}

export interface Notice {
  id: number;
  text: string;
  tone: "info" | "error";
  /** A button in the notice. */
  action?: { label: string; run: () => void };
}

/** The Help dialog's tabs (ADR 0014). */
export type HelpTab = "start" | "shortcuts" | "privacy";

/** Where a surface's material comes from: itself, the room a wall face looks into, its wall type, or a default. */
export type FinishSource = "own" | "room" | "type" | "default";

/** What a paint click would change. */
export interface PaintTarget {
  /** The entity under the pointer, to highlight. */
  readonly id: string;
  readonly targets: readonly FinishTarget[];
  /** What gets painted, e.g. "Wall 3, Kitchen side" or "every wall in Kitchen". */
  readonly label: string;
  /** The material showing there now, which Alt-click picks up. */
  readonly current: string;
}

interface PointerSession {
  id: number;
  view: EditorView;
  x: number;
  y: number;
  captured: boolean;
  moved: boolean;
}

/**
 * Keys that move the view while held, by physical position (`KeyboardEvent.code`) so they sit under the
 * left hand on any layout: [forward, right, up]. W/S forward and back, A/D left and right, E/Q up and down.
 */
const MOVE_KEYS: Record<string, readonly [number, number, number]> = {
  KeyW: [1, 0, 0],
  KeyS: [-1, 0, 0],
  KeyA: [0, -1, 0],
  KeyD: [0, 1, 0],
  KeyE: [0, 0, 1],
  KeyQ: [0, 0, -1],
};

/** The drag data type catalog cards carry; its value is the item id. */
export const FURNITURE_DRAG_TYPE = "application/x-house-studio-furniture";

const toPointer = (e: PointerEvent): ToolPointer => ({
  clientX: e.clientX,
  clientY: e.clientY,
  shift: e.shiftKey,
  alt: e.altKey,
});

/**
 * Whether a key belongs to the element it was typed in rather than to the editor. A checkbox or radio
 * button keeps only the keys that work it (Space and the arrows), so shortcuts like undo still work after
 * a click on one, as they do after a click on a button.
 */
const isEditable = (target: EventTarget | null, key?: string) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    (target instanceof HTMLInputElement &&
      (!(target.type === "checkbox" || target.type === "radio") ||
        key === undefined ||
        key === " " ||
        key.startsWith("Arrow"))));

const cssVar = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** Grid colours from the theme tokens. The canvas itself is transparent over --viewport-bg. */
const gridColors = () => ({
  gridColor: cssVar("--viewport-grid", "#9aa3b2"),
  gridMajorColor: cssVar("--viewport-grid-major", "#7d8796"),
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The box around some points. */
function boundsOf(points: readonly Vec2[]): { min: Vec2; max: Vec2 } {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
}

/** "door", "window" or "opening" for a set of openings. */
function openingNoun(openings: readonly OpeningEntity[]): string {
  const categories = new Set(openings.map((o) => openingType(o.typeId).category));
  return categories.size === 1 ? [...categories][0]! : "opening";
}

/** What to call a set of elements in an undo label: "wall", "door", "object"… */
function elementNoun(elements: readonly (ElementEntity | DimensionEntity | UnderlayEntity)[]): string {
  if (elements.every(isUnderlay)) return "underlay";
  if (elements.some(isUnderlay)) return "item";
  if (elements.every(isDimension)) return "dimension";
  if (elements.some(isDimension)) return "object";
  if (elements.every(isWall)) return "wall";
  if (elements.every(isBlock)) return "block";
  if (elements.every(isRoof)) return "roof";
  if (elements.every(isStair)) return "stair";
  if (elements.every(isFurniture)) return "furniture";
  if (elements.every(isOpening)) return openingNoun(elements as OpeningEntity[]);
  return "object";
}

const defaultOpeningSettings = (category: OpeningCategory): OpeningToolSettings => {
  const type = openingType(DEFAULT_OPENING_TYPE[category]);
  return { typeId: type.id, width: type.width, height: type.height, sill: type.sill };
};

/**
 * The editor core: document, viewport, tools, selection, history, persistence and input.
 * Framework-free; React subscribes to its signals.
 */
export class Editor {
  readonly store = new DocStore<HouseEntity>();
  readonly state: Signal<EditorState>;
  readonly cursor = new Signal<ModelPoint | null>(null);
  readonly stats = new Signal<ViewportStats | null>(null);
  readonly notice = new Signal<Notice | null>(null);
  /** Snap marker, guides and the live dimension while drawing or dragging. */
  readonly overlay = new Signal<DrawOverlay | null>(null);
  /** The selectable entity under the pointer, highlighted in every view. */
  readonly hover = new Signal<string | null>(null);
  /** A room whose name the inspector should put the cursor in, set by {@link renameRoom}. */
  readonly renaming = new Signal<string | null>(null);
  /** The active level drawn as a plan, kept current while the plan view is on screen. */
  readonly planDrawing = new Signal<PlanDrawing>(EMPTY_PLAN);
  readonly sceneView: SceneView;
  readonly planView: PlanView;
  readonly wallSettings = new Signal<WallToolSettings>({ ...WALL_DEFAULTS });
  /** Type and size for the next doors and windows placed. */
  readonly openingSettings = new Signal<Record<OpeningCategory, OpeningToolSettings>>({
    door: defaultOpeningSettings("door"),
    window: defaultOpeningSettings("window"),
  });
  /** Shape and settings for the next roof added. */
  readonly roofSettings = new Signal<RoofToolSettings>({ shape: "gable", ...ROOF_DEFAULTS });
  /** Shape and sizes for new stairs. */
  readonly stairSettings = new Signal<StairToolSettings>({ ...STAIR_DEFAULTS });
  /** The catalog item the furniture tool places, and its turn away from walls. */
  readonly furnitureSettings = new Signal<FurnitureToolSettings>({
    item: "sofa-3",
    rotation: 0,
    category: null,
  });
  /** The material the paint tool puts on what's clicked. */
  readonly paintMaterial = new Signal<string>("paint-sage");
  /** What a click with the paint tool would paint right now, described for the inspector. */
  readonly paintTarget = new Signal<PaintTarget | null>(null);
  readonly backend: RenderBackend;
  readonly storageName: string;
  /** Underlay pictures, loaded from the asset store (ADR 0010). */
  readonly images: UnderlayImages;
  /** Underlay CAD drawings, loaded from the asset store and parsed (ADR 0011). */
  readonly drawings: UnderlayDrawings;
  /** Imported models' meshes, loaded from the asset store (ADR 0012). */
  readonly modelLibrary: ModelLibrary;
  /** HDRI skies, loaded from the asset store and analysed (ADR 0012). */
  readonly skies: SkyPanoramas;
  /** A PDF waiting for one of its pages to be picked, for the page dialog. */
  readonly pagePick = new Signal<PagePick | null>(null);
  /** Files are being read for import. */
  readonly importing = new Signal<boolean>(false);
  /** The export dialog is open (ADR 0013). */
  readonly exportDialog = new Signal<boolean>(false);
  /** An export is being made. */
  readonly exporting = new Signal<boolean>(false);
  /** What the export dialog last chose, remembered per browser. */
  readonly exportSettings = new Signal<ExportSettings>(loadExportSettings());
  /** The Help dialog's tab while it's open: Start, Shortcuts or Privacy (ADR 0014). */
  readonly help = new Signal<HelpTab | null>(null);
  /** The first-steps list shows (a per-browser preference). */
  readonly firstStepsShown = new Signal<boolean>(loadFirstSteps());
  /** What Find walls found in a picture, while it's reviewed (ADR 0015); null when there's no review. */
  readonly review = new Signal<RecognitionReview | null>(null);
  /** Find walls at work: stops it. */
  private findingWalls: { cancel: () => void } | null = null;
  /** Names for the rooms Make walls encloses (ADR 0016), while it commits: `keepRooms` gives them to new rooms. */
  private roomLabels: { level: string; labels: RoomLabel[] } | null = null;

  private readonly tools: {
    select: SelectTool;
    wall: WallTool;
    block: BlockTool;
    door: OpeningTool;
    window: OpeningTool;
    dimension: DimensionTool;
    roof: RoofTool;
    stair: StairTool;
    paint: PaintTool;
    furniture: FurnitureTool;
    underlay: UnderlayTool;
    review: ReviewTool;
  };
  private tool: Tool;
  /** The view the pointer is in (or was last in): where tools take their input from. */
  private view: EditorView;
  /** Movement keys held down (`KeyboardEvent.code`), the frame moving the view, and whether Shift is down. */
  private readonly heldMoves = new Set<string>();
  private moveLoop = 0;
  private moveFast = false;
  private viewMode: ViewMode = loadViewMode();
  private planStale = true;
  private selection: readonly string[] = [];
  private saveState: SaveState = "saved";
  private showPerf = false;
  private activeLevel = GROUND_LEVEL_ID;
  private showAllLevels = false;
  private showRoofs = true;
  private showUnderlays = true;
  private warnedAssetMemory = false;
  private sunlight = loadSunlight();
  private autosave: Autosave | null = null;
  private fileHandle: FileSystemFileHandle | null = null;
  private readonly sync: SceneSync;
  private readonly underlayScene: UnderlayScene;
  private readonly disposers: (() => void)[] = [];
  private pointer: PointerSession | null = null;
  private pendingMove: PointerEvent | null = null;
  private lastHover: ToolPointer | null = null;
  private moveFrame = 0;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private noticeId = 0;
  private lastStatsAt = 0;
  /** Something has been exported in this browser: the first-steps list's last step. */
  private exportedOnce = loadExported();
  private readonly usageListeners = new Set<(event: UsageEvent) => void>();
  /** Tools used this session, so `tool.use` is told once each. */
  private readonly toolsUsed = new Set<ToolId>();
  /** Steps done when the project was opened (not done here), and steps already told this session. */
  private stepBaseline = new Set<StepId>();
  private readonly stepsTold = new Set<StepId>();
  /** Steps aren't checked while a project is being replaced. */
  private stepsPaused = true;
  private readonly startedAt = performance.now();

  /**
   * Creates the editor with its 3D viewport in `sceneHost` and its plan view in `planHost`. A failure once the
   * renderer is running is the project's (it couldn't be shown) and rejects with a {@link ProjectStartError}.
   */
  static async create(sceneHost: HTMLElement, planHost: HTMLElement): Promise<Editor> {
    const viewport = await Viewport.create(sceneHost, gridColors());
    let editor: Editor | null = null;
    try {
      editor = new Editor(viewport, planHost, bestAvailableStorage("house-studio:"), bestAssetStore());
      await editor.restore();
      return editor;
    } catch (error) {
      if (editor) editor.dispose();
      else viewport.dispose();
      throw new ProjectStartError(error);
    }
  }

  private constructor(
    readonly viewport: Viewport,
    planHost: HTMLElement,
    private readonly storage: KeyValueStorage,
    /** Imported files the document refers to, such as underlay pictures (ADR 0010). */
    readonly assets: AssetStore,
  ) {
    this.backend = viewport.backend;
    this.storageName = storage.name;
    this.sceneView = new SceneView(viewport);
    this.planView = new PlanView(planHost);
    this.view = this.viewMode === "plan" ? this.planView : this.sceneView;
    this.modelLibrary = new ModelLibrary(assets);
    this.skies = new SkyPanoramas(assets);
    this.sync = new SceneSync(
      viewport,
      {
        walls: () => this.walls(),
        wallType: (id) => this.wallType(id),
        material: (id) => this.material(id),
        openings: () => this.openings(),
        levels: () => this.levels(),
        rooms: () => this.rooms(),
        roofs: () => this.roofs(),
        stairs: () => this.stairs(),
        blocks: () => this.blocks(),
        furniture: () => this.furniture(),
      },
      this.modelLibrary,
    );
    this.tools = {
      select: new SelectTool(this),
      wall: new WallTool(this),
      block: new BlockTool(this),
      door: new OpeningTool(this, "door"),
      window: new OpeningTool(this, "window"),
      dimension: new DimensionTool(this),
      roof: new RoofTool(this),
      stair: new StairTool(this),
      paint: new PaintTool(this),
      furniture: new FurnitureTool(this),
      underlay: new UnderlayTool(this),
      review: new ReviewTool(this),
    };
    this.tool = this.tools.select;
    this.images = new UnderlayImages(assets);
    this.drawings = new UnderlayDrawings(assets);
    this.underlayScene = new UnderlayScene(
      viewport,
      this.images,
      this.drawings,
      {
        underlays: () => this.store.ofKind("Underlay"),
        shown: (u) => this.showUnderlays && u.level === this.activeLevel,
        elevation: (id) => {
          const level = this.store.get(id);
          return isLevel(level) ? level.elevation : 0;
        },
      },
      cssVar("--plan-thin", "#8a93a3"),
    );
    // A picture that finishes loading shows in 3D (the plan subscribes itself).
    this.disposers.push(this.images.version.subscribe(() => this.underlayScene.sync()));
    this.disposers.push(this.drawings.version.subscribe(() => this.underlayScene.sync()));
    // An HDRI sky that finishes loading lights the view; a model that does shows in the inspector.
    this.disposers.push(this.skies.version.subscribe(() => (this.applyLighting(), this.refresh())));
    this.disposers.push(this.modelLibrary.version.subscribe(() => this.refresh()));
    this.state = new Signal(this.buildState());
    this.disposers.push(this.store.subscribe((event) => this.onDocChange(event)));
    // Wall types first: rooms and dimensions follow the walls' final thicknesses.
    this.disposers.push(this.store.addCommitHook((tx) => this.keepWallTypes(tx)));
    this.disposers.push(this.store.addCommitHook((tx) => this.keepRooms(tx)));
    this.disposers.push(this.store.addCommitHook((tx) => this.keepDimensions(tx)));
    this.disposers.push(this.store.addCommitHook((tx) => this.keepRoofs(tx)));
    // Last: copies in library materials that anything above started using.
    this.disposers.push(this.store.addCommitHook((tx) => this.keepMaterials(tx)));
    this.disposers.push(viewport.onStats((stats) => this.onStats(stats)));
    // The plan view redraws when it comes on screen (or changes size) after edits made while hidden.
    this.disposers.push(this.planView.size.subscribe(() => this.planStale && this.refreshPlan()));
    this.attachInput(this.sceneView);
    this.attachInput(this.planView);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    // A picture pasted from the clipboard (a screenshot of a plan) becomes an underlay.
    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void this.importFiles(
        files.map((f) => (f.name ? f : new File([f], "Pasted picture.png", { type: f.type }))),
      );
    };
    window.addEventListener("paste", onPaste);
    this.disposers.push(() => window.removeEventListener("paste", onPaste));
    // A key let go while another window has focus never reports its keyup.
    const stopMoving = () => this.heldMoves.clear();
    window.addEventListener("blur", stopMoving);
    this.disposers.push(() => {
      window.removeEventListener("keydown", this.onKeyDown);
      window.removeEventListener("keyup", this.onKeyUp);
      window.removeEventListener("blur", stopMoving);
    });
    this.attachLifecycle();
  }

  // ── Document access ───────────────────────────────────────────

  get project(): ProjectEntity {
    const project = this.store.get(PROJECT_ID);
    return isProject(project) ? project : createProject();
  }

  get units(): UnitSystem {
    return this.project.unitSystem;
  }

  get activeTool(): Tool {
    return this.tool;
  }

  blocks(): BlockEntity[] {
    return this.store.ofKind("Block");
  }

  furniture(): FurnitureEntity[] {
    return this.store.ofKind("Furniture");
  }

  walls(): WallEntity[] {
    return this.store.ofKind("Wall");
  }

  /** Wall types in the document. */
  wallTypes(): WallTypeEntity[] {
    return this.store.ofKind("WallType");
  }

  /** A wall type by id: the document's, else the starter library's. */
  wallType(id: string): WallTypeEntity | undefined {
    const own = this.store.get(id);
    return isWallType(own) ? own : libraryWallType(id);
  }

  /**
   * Types to choose from: the library's, in library order (the document's copy where it has one), then
   * the document's own. The order stays put when a library type is first used, so lists don't jump.
   */
  wallTypeChoices(): WallTypeEntity[] {
    const own = new Map(this.wallTypes().map((t) => [t.id, t]));
    const library = WALL_TYPE_LIBRARY.map((t) => own.get(t.id) ?? t);
    const extra = [...own.values()].filter((t) => !libraryWallType(t.id));
    return [...library, ...extra];
  }

  /** How many walls, on any level, are of a type. */
  wallTypeUsage(id: string): number {
    return this.walls().filter((w) => w.typeId === id).length;
  }

  /** Materials in the document. */
  materials(): MaterialEntity[] {
    return this.store.ofKind("Material");
  }

  /** A material by id: the document's, else the starter library's, else generic. */
  material(id: string): MaterialEntity {
    const own = this.store.get(id);
    return isMaterial(own) ? own : wallMaterial(id);
  }

  /**
   * Materials to choose from, in a stable order: the library's (the document's copy where it has one),
   * then the document's own (duplicates and the like), so a swatch doesn't move once it's used.
   */
  materialChoices(): MaterialEntity[] {
    const own = new Map(this.materials().map((m) => [m.id, m]));
    const library = MATERIAL_LIBRARY.map((m) => own.get(m.id) ?? m);
    const extra = [...own.values()].filter((m) => !libraryMaterial(m.id));
    return [...library, ...extra];
  }

  /** Surfaces a material finishes (set or by default) and walls built with it. */
  materialUsage(id: string): MaterialUsage {
    return materialUsage(this.store.all(), id);
  }

  /** Where rooms touch a wall face, along the wall from its start, as shown now. */
  faceStretches(
    wallId: string,
    side: WallSide,
  ): readonly { from: number; to: number; room: string | null }[] {
    return this.sync.faceStretches(wallId, side);
  }

  /** The ids of the materials an object's 3D mesh shows (for tests). */
  meshMaterials(id: string): string[] {
    return this.sync.meshMaterials(id);
  }

  /**
   * The material a surface shows now and where it comes from: set on the surface (`own`), a wall face's
   * room or type, or the slot's default. Null for a room's walls left to each wall. For a wall face that
   * runs through several rooms with different finishes, the first room's.
   */
  shownFinish(target: FinishTarget): { material: string; source: FinishSource } | null {
    const entity = this.store.get(target.id);
    if (!isFinished(entity) || !finishSlots(entity).includes(target.slot)) return null;
    const own = finishOf(entity, target.slot);
    if (own) return { material: own, source: "own" };
    if (isWall(entity)) {
      const side = target.slot as WallSide;
      const rooms = this.faceStretches(entity.id, side)
        .map((s) => (s.room ? this.store.get(s.room) : undefined))
        .filter(isRoom);
      const roomFinish = rooms.map((r) => r.finishes?.walls).find(Boolean);
      if (roomFinish) return { material: roomFinish, source: "room" };
      const type = this.wallType(entity.typeId);
      const layers = type?.layers ?? [];
      const exterior = layers[0]?.material ?? "generic";
      const interior = layers.at(-1)?.material ?? "generic";
      const right = entity.flipped ? interior : exterior;
      const left = entity.flipped ? exterior : interior;
      return { material: side === "right" ? right : left, source: "type" };
    }
    const shown = shownFinish(entity as RoomEntity | RoofEntity | StairEntity | FurnitureEntity, target.slot);
    return shown ? { material: shown, source: "default" } : null;
  }

  /** The names of the rooms a wall face looks into, in order along it; empty if it faces outside. */
  faceRooms(wallId: string, side: WallSide): string[] {
    const names: string[] = [];
    for (const s of [...this.faceStretches(wallId, side)].sort((a, b) => a.from - b.from)) {
      const room = s.room ? this.store.get(s.room) : undefined;
      if (isRoom(room) && !names.includes(room.name)) names.push(room.name);
    }
    return names;
  }

  openings(): OpeningEntity[] {
    return this.store.ofKind("Opening");
  }

  /** Levels from the lowest up. */
  levels(): LevelEntity[] {
    return sortLevels(this.store.ofKind("Level"));
  }

  rooms(): RoomEntity[] {
    return this.store.ofKind("Room");
  }

  roofs(): RoofEntity[] {
    return this.store.ofKind("Roof");
  }

  stairs(): StairEntity[] {
    return this.store.ofKind("Stair");
  }

  /** Underlays on a level (the active one by default), in the order they were imported. */
  underlays(levelId = this.level.id): UnderlayEntity[] {
    return this.store.ofKind("Underlay").filter((u) => u.level === levelId);
  }

  /** The underlays the views show now: the active level's, unless underlays are hidden. */
  shownUnderlays(): UnderlayEntity[] {
    return this.showUnderlays ? this.underlays() : [];
  }

  /** Dimensions on a level (the active one by default). */
  dimensions(levelId = this.level.id): DimensionEntity[] {
    return this.store.ofKind("Dimension").filter((d) => d.level === levelId);
  }

  /** The level being worked on. */
  get level(): LevelEntity {
    const level = this.store.get(this.activeLevel);
    return isLevel(level) ? level : (this.levels()[0] ?? createLevel({ id: GROUND_LEVEL_ID }));
  }

  /** Height of the active level's floor, mm: where tools draw. */
  get elevation(): number {
    return this.level.elevation;
  }

  /** Walls on a level (the active one by default). */
  levelWalls(levelId = this.level.id): WallEntity[] {
    return this.walls().filter((w) => w.level === levelId);
  }

  /** The level an entity stands on (openings: their wall's). */
  levelOf(entity: HouseEntity | undefined): string | undefined {
    if (
      isWall(entity) ||
      isBlock(entity) ||
      isRoom(entity) ||
      isRoof(entity) ||
      isStair(entity) ||
      isFurniture(entity) ||
      isDimension(entity)
    )
      return entity.level;
    if (isOpening(entity)) return this.levelOf(this.store.get(entity.host));
    return undefined;
  }

  /** True if an entity is on the active level, so it can be picked and edited. */
  isOnActiveLevel(id: string): boolean {
    return this.levelOf(this.store.get(id)) === this.level.id;
  }

  /** The areas the walls enclose right now, on one level (the active one by default). */
  roomInfos(levelId = this.level.id): RoomInfo[] {
    return this.sync.rooms.filter((r) => r.level === levelId);
  }

  /** A room's area, outline and label point as its walls stand now. */
  roomInfo(id: string): RoomInfo | undefined {
    return this.sync.rooms.find((r) => r.id === id);
  }

  /** A roof as shown now: on the footprint it stands over (mid-edit too), and its shape there. */
  roofInfo(id: string): RoofInfo | undefined {
    return this.sync.roofs.get(id);
  }

  /** A stair as shown now: its fields, how far it climbs and its shape. */
  stairInfo(id: string): StairInfo | undefined {
    return this.sync.stairs.get(id);
  }

  /**
   * A stair on the active level with the settings for new stairs, not yet in the document: its foot at
   * `start`, running up along `angle`. An L or U turns where its outer side reaches `reach` mm from the
   * foot (if given; else half way). It lies on whichever side of its outer side keeps it out of walls
   * (left on a tie), and L and U stairs turn that way.
   */
  draftStair(start: Vec2, angle: number, reach?: number): StairEntity {
    const settings = this.stairSettings.get();
    const levelId = this.level.id;
    const risers = stairRisersFor(stairRise(this.levels(), levelId));
    let split = Math.ceil(risers / 2);
    if (settings.shape !== "straight" && reach !== undefined)
      split = clampSplit(Math.round((reach - settings.width) / settings.going) + 1, risers);
    // A U turning before half way would bring its second flight back past its foot, through whatever is
    // behind it: it turns half way at the earliest.
    if (settings.shape === "U") split = Math.max(split, Math.ceil(risers / 2));
    const draft = (side: StairEntity["side"]) =>
      createStair({
        level: levelId,
        start: [Math.round(start[0] * 1000) / 1000, Math.round(start[1] * 1000) / 1000],
        angle,
        side,
        risers,
        split,
        shape: settings.shape,
        width: settings.width,
        going: settings.going,
        gap: settings.gap,
        name: nextName(
          "Stair",
          this.stairs().map((s) => s.name),
        ),
      });
    const walls = this.levelWalls()
      .map((w) => this.sync.outlines.get(w.id)?.polygon)
      .filter((p): p is Vec2[] => !!p);
    const clash = (stair: StairEntity) => {
      const geometry = stairGeometry({ ...stair, rise: stairRise(this.levels(), levelId) });
      if (!geometry || !walls.length) return 0;
      return intersectPolygons([geometry.outline], walls).reduce((sum, r) => sum + regionArea(r), 0);
    };
    const left = draft("left");
    const right = draft("right");
    return clash(right) < clash(left) - 1 ? right : left;
  }

  /** Outlines of the groups of joined walls enclosing rooms on a level (the active one by default). */
  footprints(levelId = this.level.id): readonly Vec2[][] {
    return this.sync.footprints(levelId);
  }

  /** The footprint on the active level under a screen point in the active view, if any. */
  footprintUnder(clientX: number, clientY: number): readonly Vec2[] | null {
    const ground = this.groundAt(clientX, clientY, this.elevation);
    return ground ? footprintAt(this.footprints(), [ground[0], ground[1]]) : null;
  }

  /** The roof standing over a footprint on the active level, if there is one. */
  roofOver(footprint: readonly Vec2[]): RoofEntity | undefined {
    return this.roofs().find(
      (r) => r.level === this.level.id && containsPoint(footprint, roofProbe(r.outline)),
    );
  }

  /**
   * A roof over a footprint on the active level with the settings for new roofs, not yet in the
   * document: it sits on the tallest wall under its edges, in the first arrangement of the chosen shape
   * that can be built.
   */
  draftRoof(footprint: readonly Vec2[]): RoofEntity {
    const settings = this.roofSettings.get();
    const outline = [...footprint];
    const walls = this.levelWalls();
    const heights = outline.flatMap((_, i) => {
      const under = wallUnderEdge(outline, i, walls);
      return under ? [under.wall.height] : [];
    });
    const params = {
      outline,
      pitch: settings.pitch,
      overhang: settings.overhang,
      thickness: settings.thickness,
      baseHeight: heights.length ? Math.max(...heights) : WALL_DEFAULTS.height,
    };
    const edges = arrangeRoof(params, settings.shape) ?? outline.map((): RoofEdge => "slope");
    return createRoof({
      ...params,
      edges,
      level: this.level.id,
      name: nextName(
        "Roof",
        this.roofs().map((r) => r.name),
      ),
    });
  }

  /** True if an opening doesn't fit in its wall as placed, so no hole is cut for it. */
  isOpeningConflict(id: string): boolean {
    return this.sync.conflicts.has(id);
  }

  /** Everything that is part of the model: walls, openings and blocks. */
  elements(): ElementEntity[] {
    return this.store.all().filter(isElement);
  }

  /** Where each dimension on a level (the active one by default) is drawn, with its ends where their walls are now. */
  dimensionGeometries(levelId = this.level.id): { dim: DimensionEntity; geometry: DimensionGeometry }[] {
    const dims = this.dimensions(levelId);
    if (!dims.length) return [];
    const ctx = anchorContext(this.walls(), this.sync.outlines, this.openings());
    return dims.map((dim) => {
      const { start, end } = resolveDimension(dim, ctx);
      return { dim, geometry: dimensionGeometry(dim, start, end) };
    });
  }

  /** What a dimension on the active level can snap to: wall corners, ends and faces, door and window edges. */
  dimensionTargets(): DimensionTargets {
    const walls = this.levelWalls();
    const ids = new Set(walls.map((w) => w.id));
    return dimensionTargets(
      walls,
      this.sync.outlines,
      this.openings().filter((o) => ids.has(o.host)),
    );
  }

  /** The view tools take input from: the one the pointer is in, or was last in. */
  get activeView(): EditorView {
    return this.view;
  }

  /** The views on screen. */
  visibleViews(): EditorView[] {
    return [this.sceneView, this.planView].filter((v) => this.showsView(v));
  }

  private showsView(view: EditorView): boolean {
    return this.viewMode === "split" || this.viewMode === view.kind;
  }

  /** Where a screen point meets the plane at `elevation` (mm), in the active view. */
  groundAt(clientX: number, clientY: number, elevation: number): ModelPoint | null {
    return this.view.groundAt(clientX, clientY, elevation);
  }

  /** Where a model point appears in the active view, in client pixels. */
  toScreen(point: ModelPoint): { x: number; y: number } {
    return this.view.toScreen(point);
  }

  /** Sets the pointer cursor over the active view (or every view, for a tool's default). */
  setCursor(cursor: string, everywhere = false): void {
    for (const view of everywhere ? [this.sceneView, this.planView] : [this.view]) view.setCursor(cursor);
  }

  /**
   * The entity under a screen point in the active view that can be selected: a dimension, element or
   * room on the active level. Dimensions are drawn over everything, so they are found first. In 3D,
   * anything else in the way (other levels, slabs) blocks the pick.
   */
  pick(clientX: number, clientY: number): PickHit | null {
    const view = this.view;
    const dim = this.dimensionAt(view, clientX, clientY);
    if (dim) {
      const point = view.groundAt(clientX, clientY, this.elevation) ?? [0, 0, this.elevation];
      return { id: dim, point };
    }
    return view.pick(clientX, clientY, (id) => isSelectable(this.store.get(id)) && this.isOnActiveLevel(id));
  }

  /**
   * The piece of furniture under a screen point in a view, if it's what a click there would pick: room labels
   * sit where tables, rugs and ceiling lights go, and let clicks through to them.
   */
  furnitureAt(view: EditorView, clientX: number, clientY: number): string | null {
    const hit = view.pick(
      clientX,
      clientY,
      (id) => isSelectable(this.store.get(id)) && this.isOnActiveLevel(id),
    );
    return hit && isFurniture(this.store.get(hit.id)) ? hit.id : null;
  }

  /** The dimension on the active level under a screen point in a view, if any. */
  private dimensionAt(view: EditorView, clientX: number, clientY: number): string | null {
    const z = this.elevation;
    for (const { dim, geometry } of this.dimensionGeometries().reverse()) {
      const layout = layoutDimension(geometry, (p) => view.toScreen([p[0], p[1], z]));
      if (layout && hitsDimension(layout, { x: clientX, y: clientY })) return dim.id;
    }
    return null;
  }

  // ── Selection ─────────────────────────────────────────────────

  isSelected(id: string): boolean {
    return this.selection.includes(id);
  }

  selectedElements(): ElementEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isElement);
  }

  selectedBlocks(): BlockEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isBlock);
  }

  selectedWalls(): WallEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isWall);
  }

  selectedOpenings(): OpeningEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isOpening);
  }

  selectedRooms(): RoomEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isRoom);
  }

  selectedRoofs(): RoofEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isRoof);
  }

  selectedStairs(): StairEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isStair);
  }

  selectedFurniture(): FurnitureEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isFurniture);
  }

  selectedUnderlays(): UnderlayEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isUnderlay);
  }

  selectedDimensions(): DimensionEntity[] {
    return this.selection.map((id) => this.store.get(id)).filter(isDimension);
  }

  select(ids: readonly string[]): void {
    this.setSelection(ids);
  }

  /** Selects a room and asks the inspector to put the cursor in its name, ready to type over. */
  renameRoom(id: string): void {
    if (!isRoom(this.store.get(id))) return;
    this.select([id]);
    this.renaming.set(id);
  }

  toggleSelected(id: string): void {
    this.setSelection(this.isSelected(id) ? this.selection.filter((s) => s !== id) : [...this.selection, id]);
  }

  /** Selects every element on the active level. */
  selectAll(): void {
    this.setSelection(
      this.elements()
        .filter((e) => this.isOnActiveLevel(e.id) && (this.showRoofs || !isRoof(e)))
        .map((e) => e.id),
    );
  }

  private setSelection(ids: readonly string[], refresh = true): void {
    this.selection = [...new Set(ids)].filter((id) => this.store.has(id));
    this.viewport.setSelection(this.selection);
    if (refresh) this.refresh();
  }

  // ── Tools ─────────────────────────────────────────────────────

  setTool(id: ToolId): void {
    if (this.tool.id === id) return;
    this.tool.deactivate?.();
    this.tool = this.tools[id];
    // A tool that adds or paints things shows its own settings, not whatever was selected. Set scale and
    // the other underlay steps work on the selected underlay.
    if (id !== "select" && id !== "underlay" && id !== "review") this.setSelection([], false);
    // Roofs being added should be seen.
    if (id === "roof" && !this.showRoofs) this.toggleRoofs();
    this.tool.activate?.();
    this.setCursor(this.tool.cursor, true);
    this.setHover(null);
    if (this.lastHover) this.tool.onHover?.(this.lastHover);
    if (id !== "select" && !this.toolsUsed.has(id)) {
      this.toolsUsed.add(id);
      this.track({ name: "tool.use", tool: id });
    }
    this.refresh();
  }

  /** Tells the views that the active tool changed its state (its hint, what it's doing). */
  refreshTool(): void {
    this.refresh();
  }

  /** Escape: cancel the current action, else leave the tool, else clear the selection. */
  escape(): void {
    if (this.tool.cancel?.()) return;
    if (this.tool.id !== "select") this.setTool("select");
    else this.select([]);
  }

  /** Commits whatever the active tool has in progress (e.g. walls being drawn). */
  finishToolWork(): void {
    this.tool.finish?.();
  }

  /** Changes the settings for new walls. Choosing a type takes its thickness. */
  setWallSettings(patch: Partial<WallToolSettings>): void {
    const current = this.wallSettings.get();
    const next = { ...current, ...patch };
    if (patch.typeId && patch.typeId !== current.typeId && patch.thickness === undefined) {
      const type = this.wallType(patch.typeId);
      if (type) next.thickness = wallTypeThickness(type);
    }
    this.wallSettings.set(next);
    this.tools.wall.applySettings();
  }

  /**
   * Within a transaction, the type for new walls drawn with these settings: the chosen type, or a
   * variant of it if the settings' thickness differs. Puts it in the document if it isn't yet, and
   * says so, so a tool can take it out again if no wall ends up using it.
   */
  newWallType(
    tx: Transaction<HouseEntity>,
    settings: Pick<WallToolSettings, "typeId" | "thickness">,
  ): { id: string; added: boolean } {
    const base = this.wallType(settings.typeId) ?? libraryWallType(DEFAULT_WALL_TYPE_ID)!;
    const variant = variantFor(base, settings.thickness, this.wallTypeChoices(), this.units, () =>
      createId("walltype"),
    );
    const type = variant?.type ?? base;
    if (isWallType(tx.get(type.id))) return { id: type.id, added: false };
    tx.put(type);
    return { id: type.id, added: true };
  }

  /** Changes the shape and settings for new roofs. */
  setRoofSettings(patch: Partial<RoofToolSettings>): void {
    this.roofSettings.set({ ...this.roofSettings.get(), ...patch });
    this.tools.roof.refresh();
  }

  /** Chooses the piece the furniture tool places, or its turn. */
  setFurnitureSettings(patch: Partial<FurnitureToolSettings>): void {
    this.furnitureSettings.set({ ...this.furnitureSettings.get(), ...patch });
    this.tools.furniture.refresh();
  }

  /** Chooses a catalog item and starts the furniture tool with it. */
  startFurniture(item: string): void {
    this.setFurnitureSettings({ item });
    this.setTool("furniture");
  }

  /** Changes the shape and sizes for new stairs. */
  setStairSettings(patch: Partial<StairToolSettings>): void {
    this.stairSettings.set({ ...this.stairSettings.get(), ...patch });
    this.tools.stair.refresh();
  }

  /** Changes the settings for new doors or windows. Choosing a type takes its sizes. */
  setOpeningSettings(category: OpeningCategory, patch: Partial<OpeningToolSettings>): void {
    const all = this.openingSettings.get();
    let next = { ...all[category], ...patch };
    if (patch.typeId && patch.typeId !== all[category].typeId) {
      const type = openingType(patch.typeId);
      next = { typeId: type.id, width: type.width, height: type.height, sill: type.sill, ...patch };
    }
    this.openingSettings.set({ ...all, [category]: next });
    this.tools[category].refresh();
  }

  /**
   * Snaps a pointer position for drawing on the active level, against the given walls and points.
   * Heights in the result are above the level's floor. See {@link snapPoint} for the rules.
   */
  snapAt(
    p: ToolPointer,
    options: {
      walls: readonly WallEntity[];
      points?: readonly Vec2[];
      anchor?: Vec2 | null;
      /** Snap to walls drawn in the shown underlays too (ADR 0010). */
      trace?: boolean;
      /** With `trace`, the corners of traced walls' faces too (Set scale). */
      faces?: boolean;
    },
  ): SnapResult | null {
    const view = this.view;
    const base = this.elevation;
    const traceable = options.trace && this.shownUnderlays().length > 0;
    const result = snapPoint({
      cursor: { x: p.clientX, y: p.clientY },
      cursorAt: (z) => {
        const g = view.groundAt(p.clientX, p.clientY, base + z);
        return g ? [g[0], g[1]] : null;
      },
      toScreen: (point, z) => view.toScreen([point[0], point[1], base + z]),
      walls: options.walls,
      points: options.points,
      anchor: options.anchor,
      step: drawStep(this.units),
      constrain: p.shift,
      free: p.alt,
      ...(traceable ? { trace: (point: Vec2, radius: number) => this.traceUnderlays(point, radius) } : {}),
      faces: options.faces,
    });
    if (result?.kind === "trace" && result.thickness !== undefined && result.label)
      return { ...result, label: `${result.label} · ${formatLength(result.thickness, this.units)}` };
    return result;
  }

  /**
   * The wall drawn in a shown underlay near a plan point, within `radius` mm: its centreline, thickness,
   * and where the point snaps (a corner, an end or onto the centreline). The newest underlay under the
   * point wins. Null until the picture has loaded.
   */
  traceUnderlays(point: Vec2, radius: number): TraceSnap | null {
    const underlays = this.shownUnderlays();
    for (let i = underlays.length - 1; i >= 0; i--) {
      const u = underlays[i]!;
      if (isDrawingUnderlay(u)) {
        const analysis = this.drawings.analysis(u);
        const hit = analysis && traceLinework(analysis, planToLocal(u, point), radius);
        if (!hit) continue;
        const toPlan = (q: Vec2) => localToPlan(u, q);
        return {
          ...hit,
          point: toPlan(hit.point),
          line: [toPlan(hit.line[0]), toPlan(hit.line[1])],
          ...(hit.other ? { other: [toPlan(hit.other[0]), toPlan(hit.other[1])] as const } : {}),
        };
      }
      if (!underlayContains(u, point)) continue;
      const ink = this.images.ink(u.asset);
      if (!ink) continue;
      // mm in the plan per ink-map pixel.
      const k = u.scale * ink.scale;
      const pixel = planToUnderlay(u, point);
      const hit = traceAt(ink.map, [pixel[0] / ink.scale, pixel[1] / ink.scale], {
        radius: radius / k,
        maxThickness: TRACE_MAX_THICKNESS / k,
        minThickness: Math.max(2, TRACE_MIN_THICKNESS / k),
      });
      if (!hit) continue;
      const toPlan = (q: Vec2): Vec2 => underlayToPlan(u, [q[0] * ink.scale, q[1] * ink.scale]);
      const [band, other] = hit.bands;
      return {
        point: toPlan(hit.point),
        kind: hit.kind,
        line: [toPlan(band!.ends[0]), toPlan(band!.ends[1])],
        thickness: band!.thickness * k,
        ...(other
          ? {
              other: [toPlan(other.ends[0]), toPlan(other.ends[1])] as const,
              otherThickness: other.thickness * k,
            }
          : {}),
      };
    }
    return null;
  }

  /**
   * The wall under a screen point (or the host of an opening under it), on the active level, and
   * where on it the pointer is. `z` is the height in the model, not above the level's floor.
   */
  wallAt(
    clientX: number,
    clientY: number,
  ): { wall: WallEntity; along: number; across: number; z: number } | null {
    const hit = this.pick(clientX, clientY);
    if (!hit) return null;
    const entity = this.store.get(hit.id);
    const wall = isOpening(entity) ? this.store.get(entity.host) : entity;
    if (!isWall(wall)) return null;
    const [along, across] = toLocal(wallFrame(wall), [hit.point[0], hit.point[1]]);
    return { wall, along, across, z: hit.point[2] };
  }

  /** Millimetres per screen pixel along a wall at a point on it, for turning pixel tolerances into lengths. */
  mmPerPixel(wall: WallEntity, along: number, z: number): number {
    const frame = wallFrame(wall);
    const a = add(frame.origin, scale(frame.u, along));
    const b = add(a, scale(frame.u, 1000));
    const sa = this.view.toScreen([a[0], a[1], z]);
    const sb = this.view.toScreen([b[0], b[1], z]);
    const px = Math.hypot(sb.x - sa.x, sb.y - sa.y);
    return px > 1e-6 ? 1000 / px : Infinity;
  }

  /** Millimetres per screen pixel at a point on the plane at height `z`, in the active view. */
  mmPerPixelAt(point: Vec2, z: number): number {
    const sa = this.view.toScreen([point[0], point[1], z]);
    const sb = this.view.toScreen([point[0] + 1000, point[1], z]);
    const px = Math.hypot(sb.x - sa.x, sb.y - sa.y);
    return px > 1e-6 ? 1000 / px : Infinity;
  }

  /** The end handle of the single selected wall under a screen point, if any. */
  wallHandleAt(clientX: number, clientY: number): { wallId: string; endpoint: Endpoint } | null {
    if (this.tool.id !== "select" || this.selection.length !== 1) return null;
    const wall = this.store.get(this.selection[0]!);
    if (!isWall(wall)) return null;
    for (const endpoint of ["end", "start"] as const) {
      const [x, y] = wall[endpoint];
      const s = this.view.toScreen([x, y, this.elevation]);
      if (Math.hypot(s.x - clientX, s.y - clientY) <= HANDLE_PX) return { wallId: wall.id, endpoint };
    }
    return null;
  }

  // ── Commands ──────────────────────────────────────────────────

  /** Runs an edit as one undo step, first committing any tool work in progress. */
  transact(
    label: string,
    fn: (tx: Transaction<HouseEntity>) => void,
    options?: CommitOptions,
  ): Command<HouseEntity> | null {
    this.finishToolWork();
    return this.store.transact(label, fn, options);
  }

  undo(): void {
    if (this.tool.undoStep?.()) return;
    if (this.tool.cancel?.()) return;
    this.store.undo();
  }

  redo(): void {
    this.finishToolWork();
    this.store.redo();
  }

  updateBlock(
    id: string,
    patch: Partial<Omit<BlockEntity, "id" | "kind">>,
    label: string,
    mergeKey?: string,
  ): void {
    this.transact(label, (tx) => tx.update(id, patch), { mergeKey });
  }

  /**
   * Plans where openings go as walls change. Call the result with the walls' new lines or fields
   * (e.g. every drag frame); it returns new offsets for the openings that move.
   */
  planOpenings(): (patches: ReadonlyMap<string, Partial<WallEntity>>) => Map<string, number> {
    const walls = this.walls();
    const openings = this.openings();
    return (patches) => {
      if (!openings.length || !patches.size) return new Map();
      const after = walls.map((w) => {
        const patch = patches.get(w.id);
        return patch ? { ...w, ...patch } : w;
      });
      return followOpenings(walls, after, openings);
    };
  }

  /** Moves openings that no longer fit their walls (e.g. after a new wall joins one) within an open transaction. */
  fitOpeningsIn(tx: Transaction<HouseEntity>): void {
    fitOpenings(this.walls(), this.openings()).forEach((offset, id) => tx.update(id, { offset }));
  }

  /**
   * Applies wall changes, and the opening moves they cause, as one undo step. `first` runs at the
   * start of the transaction, for edits that go with the walls (say, the type they now use).
   */
  private editWalls(
    label: string,
    patches: ReadonlyMap<string, Partial<WallEntity>>,
    first?: (tx: Transaction<HouseEntity>) => void,
  ): void {
    this.finishToolWork();
    const offsets = this.planOpenings()(patches);
    this.transact(label, (tx) => {
      first?.(tx);
      patches.forEach((patch, id) => tx.update(id, patch));
      offsets.forEach((offset, id) => tx.update(id, { offset }));
    });
  }

  /** Puts a library type into the document within a transaction, if that's the only place it is. */
  private ensureWallTypeIn(tx: Transaction<HouseEntity>, id: string): WallTypeEntity | undefined {
    const own = tx.get(id);
    if (isWallType(own)) return own;
    const library = libraryWallType(id);
    if (library) tx.put(library);
    return library;
  }

  /** Gives walls a type, and with it the type's thickness, as one undo step. */
  setWallsType(ids: readonly string[], typeId: string): void {
    const type = this.wallType(typeId);
    const walls = ids.map((id) => this.store.get(id)).filter(isWall);
    if (!type || !walls.length) return;
    const thickness = wallTypeThickness(type);
    this.editWalls(
      walls.length > 1 ? "Change walls' type" : "Change wall type",
      new Map(walls.map((w) => [w.id, { typeId, thickness }])),
      (tx) => this.ensureWallTypeIn(tx, typeId),
    );
  }

  /**
   * Makes walls `thickness` thick as one undo step. Each switches to a variant of its type (an
   * existing type with exactly those layers, or a new one), so other walls of the type don't change.
   * Returns false if it's too thin for a wall or for a type's layers.
   */
  setWallsThickness(ids: readonly string[], thickness: number): boolean {
    const walls = ids.map((id) => this.store.get(id)).filter(isWall);
    if (!walls.length || !(thickness >= MIN_WALL_THICKNESS)) return false;
    const known = this.wallTypeChoices();
    const added: WallTypeEntity[] = [];
    const chosen = new Map<string, string>();
    for (const wall of walls) {
      if (chosen.has(wall.typeId)) continue;
      const base = this.wallType(wall.typeId) ?? genericTypeFor(wall.thickness, this.units);
      const variant = variantFor(base, thickness, known, this.units, () => createId("walltype"));
      if (!variant) return false;
      if (variant.created) {
        added.push(variant.type);
        known.push(variant.type);
      }
      chosen.set(wall.typeId, variant.type.id);
    }
    this.editWalls(
      walls.length > 1 ? "Change walls' thickness" : "Change wall thickness",
      new Map(walls.map((w) => [w.id, { typeId: chosen.get(w.typeId)!, thickness }])),
      (tx) => {
        added.forEach((t) => tx.put(t));
        new Set(chosen.values()).forEach((id) => this.ensureWallTypeIn(tx, id));
      },
    );
    return true;
  }

  /**
   * Renames a wall type or changes its layers. Every wall of the type takes its new thickness, with
   * their openings following, as one undo step. Returns false for a blank name or layers that can't
   * make a wall.
   */
  updateWallType(
    id: string,
    patch: Partial<Pick<WallTypeEntity, "name" | "layers">>,
    label: string,
  ): boolean {
    const type = this.wallType(id);
    if (!type) return false;
    if (patch.name !== undefined && !patch.name.trim()) return false;
    if (patch.layers && invalidLayers(patch.layers, MIN_WALL_THICKNESS)) return false;
    const next: WallTypeEntity = { ...type, ...patch, ...(patch.name ? { name: patch.name.trim() } : {}) };
    const thickness = wallTypeThickness(next);
    const patches = new Map(
      this.walls()
        .filter((w) => w.typeId === id && !matchesType(w, next))
        .map((w) => [w.id, { thickness }]),
    );
    this.editWalls(label, patches, (tx) => tx.put(next));
    return true;
  }

  /** Copies a wall type and gives the copy to walls, so it can change without touching others. */
  duplicateWallType(id: string, wallIds: readonly string[]): WallTypeEntity | null {
    const type = this.wallType(id);
    if (!type) return null;
    const names = new Set(this.wallTypeChoices().map((t) => t.name));
    let name = `${type.name} copy`;
    for (let n = 2; names.has(name); n++) name = `${type.name} copy ${n}`;
    const copy = createWallType({ name, layers: type.layers });
    this.transact("Duplicate wall type", (tx) => {
      tx.put(copy);
      for (const wallId of wallIds) if (isWall(tx.get(wallId))) tx.update(wallId, { typeId: copy.id });
    });
    return copy;
  }

  /** Swaps which face of each wall gets its type's exterior layer. */
  flipWalls(ids: readonly string[]): void {
    const walls = ids.map((id) => this.store.get(id)).filter(isWall);
    if (!walls.length) return;
    this.editWalls(
      walls.length > 1 ? "Flip walls" : "Flip wall",
      new Map(walls.map((w) => [w.id, { flipped: !w.flipped }])),
    );
  }

  /** Applies the same patch to one or more walls as a single undo step. */
  updateWalls(ids: readonly string[], patch: Partial<Omit<WallEntity, "id" | "kind">>, label: string): void {
    this.editWalls(label, new Map(ids.map((id) => [id, patch])));
  }

  /** Sets a wall's length by moving its end; walls joined there follow. */
  setWallLength(id: string, length: number): void {
    const wall = this.store.get(id);
    if (!isWall(wall) || length < MIN_WALL_LENGTH) return;
    const end = add(wall.start, scale(fromAngle(wallAngle(wall)), length));
    this.editWalls("Change wall length", planEndpointMove(this.walls(), id, "end")(end));
  }

  /** Rotates a wall about its start to an absolute angle; walls joined at its end follow. */
  setWallAngle(id: string, radians: number): void {
    const wall = this.store.get(id);
    if (!isWall(wall)) return;
    const length = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
    const end = add(wall.start, scale(fromAngle(radians), length));
    this.editWalls("Rotate wall", planEndpointMove(this.walls(), id, "end")(end));
  }

  /** Renames or flips openings: changes that don't affect where they fit. */
  updateOpenings(
    ids: readonly string[],
    patch: Partial<Pick<OpeningEntity, "name" | "hinge" | "side">>,
    label: string,
  ): void {
    this.transact(label, (tx) => ids.forEach((id) => tx.update(id, patch)));
  }

  /**
   * Changes an opening's size or type. It keeps its centre if it still fits there, else moves the
   * least distance to where it does. Returns false, changing nothing, if it can't fit: too wide for
   * the free wall, smaller than the minimum, or reaching above the wall.
   */
  resizeOpening(
    id: string,
    patch: Partial<Pick<OpeningEntity, "width" | "height" | "sill" | "typeId">>,
    label: string,
  ): boolean {
    const opening = this.store.get(id);
    if (!isOpening(opening)) return false;
    const host = this.store.get(opening.host);
    if (!isWall(host)) return false;
    const next = { ...opening, ...patch };
    if (
      next.width < MIN_OPENING_SIZE ||
      next.height < MIN_OPENING_SIZE ||
      next.sill < 0 ||
      next.sill + next.height > host.height + 1e-6
    ) {
      return false;
    }
    const ctx = hostContext(this.walls(), this.openings(), opening.host, id);
    const centre = ctx ? nearestFit(next.offset, next.width, ctx.segments) : null;
    if (centre === null) return false;
    this.transact(label, (tx) => tx.update(id, { ...patch, offset: centre }));
    return true;
  }

  /** Changes an opening's type. Doors stay doors and windows stay windows, so sizes carry over. */
  setOpeningType(id: string, typeId: string): boolean {
    const opening = this.store.get(id);
    if (!isOpening(opening)) return false;
    const from = openingType(opening.typeId);
    const to = openingType(typeId);
    if (from.category === to.category) {
      this.transact(`Change ${from.category} type`, (tx) => tx.update(id, { typeId: to.id }));
      return true;
    }
    return this.resizeOpening(
      id,
      { typeId: to.id, width: to.width, height: to.height, sill: to.sill },
      "Change type",
    );
  }

  /**
   * Moves an opening so its gap on one side (along its face, to the nearest corner, joining wall or
   * other opening) is `gap`. Returns false if it wouldn't fit there.
   */
  setOpeningGap(id: string, which: "start" | "end", gap: number): boolean {
    const opening = this.store.get(id);
    if (!isOpening(opening) || gap < 0) return false;
    const ctx = hostContext(this.walls(), this.openings(), opening.host, id);
    if (!ctx) return false;
    const limits = faceLimits(
      ctx.wall,
      ctx.outline,
      ctx.walls,
      ctx.others,
      opening.side,
      openingExtent(opening),
    );
    const centre = centreForGap(ctx, limits, which, gap, opening.width);
    if (centre === null) return false;
    this.transact(`Move ${openingNoun([opening])}`, (tx) => tx.update(id, { offset: centre }));
    return true;
  }

  /** An opening's gaps either side, along its face, to the nearest corner, joining wall or opening. */
  openingGaps(id: string): { start: number; end: number } | null {
    const opening = this.store.get(id);
    if (!isOpening(opening)) return null;
    const ctx = hostContext(this.walls(), this.openings(), opening.host, id);
    if (!ctx) return null;
    const extent = openingExtent(opening);
    const limits = faceLimits(ctx.wall, ctx.outline, ctx.walls, ctx.others, opening.side, extent);
    return { start: extent[0] - limits.start, end: limits.end - extent[1] };
  }

  /** Temporary dimensions shown for a selected opening: its gaps either side. */
  openingDims(id: string): DimOverlay[] {
    const opening = this.store.get(id);
    if (!isOpening(opening)) return [];
    const ctx = hostContext(this.walls(), this.openings(), opening.host, id);
    if (!ctx) return [];
    const extent = openingExtent(opening);
    const limits = faceLimits(ctx.wall, ctx.outline, ctx.walls, ctx.others, opening.side, extent);
    return gapDims(ctx, extent, limits, opening.sill, this.units);
  }

  // ── Levels ────────────────────────────────────────────────────

  /** Makes a level the one being worked on. */
  setActiveLevel(id: string): void {
    if (!isLevel(this.store.get(id)) || id === this.activeLevel) return;
    this.finishToolWork();
    this.tool.cancel?.();
    this.activeLevel = id;
    this.setSelection(
      this.selection.filter((s) => this.isOnActiveLevel(s)),
      false,
    );
    this.applyLevelView();
    if (this.lastHover) this.tool.onHover?.(this.lastHover);
    this.refresh();
  }

  /** Goes one level up (+1) or down (-1). */
  stepLevel(direction: 1 | -1): void {
    const next =
      direction > 0 ? levelAbove(this.levels(), this.level.id) : levelBelow(this.levels(), this.level.id);
    if (next) this.setActiveLevel(next.id);
  }

  toggleAllLevels(): void {
    this.showAllLevels = !this.showAllLevels;
    this.applyLevelView();
    this.refresh();
  }

  /** Adds a level on top of the others and starts working on it. */
  addLevel(): LevelEntity {
    const level = createLevel(nextLevelFields(this.levels()));
    this.transact("Add level", (tx) => tx.put(level));
    this.setActiveLevel(level.id);
    return level;
  }

  /**
   * Changes a level. A new elevation or height moves the levels above by the same amount, so they
   * keep their spacing. Returns false, changing nothing, for values out of range.
   */
  updateLevel(id: string, patch: Partial<Omit<LevelEntity, "id" | "kind">>, label: string): boolean {
    const level = this.store.get(id);
    if (!isLevel(level)) return false;
    const next = { ...level, ...patch };
    if (
      !next.name.trim() ||
      next.slabThickness < 0 ||
      next.height < next.slabThickness + MIN_WALL_HEIGHT ||
      !Number.isFinite(next.elevation)
    ) {
      return false;
    }
    const moves = restack(this.levels(), id, patch);
    this.transact(label, (tx) => {
      tx.update(id, patch);
      moves.forEach((elevation, other) => tx.update(other, { elevation }));
    });
    return true;
  }

  /** Deletes a level and everything on it, as one undo step. The last level can't be deleted. */
  deleteLevel(id: string): boolean {
    const levels = this.levels();
    const level = levels.find((l) => l.id === id);
    if (!level || levels.length < 2) return false;
    const fallback = levelBelow(levels, id) ?? levelAbove(levels, id)!;
    const doomed = this.store.all().filter((e) => this.levelOf(e) === id && !isOpening(e));
    this.transact(`Delete ${level.name}`, (tx) => {
      this.deleteWithOpenings(
        tx,
        doomed.map((e) => e.id),
      );
      tx.delete(id);
    });
    this.setActiveLevel(fallback.id);
    return true;
  }

  /** Grid at the active level's floor; levels above it hidden unless all are shown; the plan shows it. */
  private applyLevelView(): void {
    const level = this.level;
    this.viewport.setGridElevation(level.elevation);
    this.planView.elevation = level.elevation;
    const shown = new Set(
      this.levels()
        .filter((l) => this.showAllLevels || l.elevation <= level.elevation)
        .map((l) => l.id),
    );
    this.sync.setVisibleLevels((id) => shown.has(id));
    this.underlayScene.sync();
    this.refreshPlan();
  }

  // ── Rooms ─────────────────────────────────────────────────────

  /** Renames rooms or changes their ceiling height. Returns false for values out of range. */
  updateRooms(
    ids: readonly string[],
    patch: Partial<Pick<RoomEntity, "name" | "ceilingHeight">>,
    label: string,
  ): boolean {
    if (patch.name !== undefined && !patch.name.trim()) return false;
    if (patch.ceilingHeight !== undefined && !(patch.ceilingHeight >= MIN_CEILING_HEIGHT)) return false;
    this.transact(label, (tx) => ids.forEach((id) => isRoom(tx.get(id)) && tx.update(id, patch)));
    return true;
  }

  // ── Materials and finishes ────────────────────────────────────

  /**
   * Puts a material on surfaces (wall faces, room floors, ceilings and walls, roof coverings, stair
   * treads), or with `null` clears them back to their defaults, as one undo step. A library material is
   * copied into the document by the commit hook. Returns false if none of the targets has that slot.
   */
  setFinish(targets: readonly FinishTarget[], materialId: string | null, label?: string): boolean {
    const patches = new Map<string, Partial<Record<FinishSlot, string>>>();
    for (const { id, slot } of targets) {
      const entity = this.store.get(id);
      if (!isFinished(entity)) continue;
      const current = patches.get(id) ?? entity.finishes ?? {};
      const next = withFinish({ ...entity, finishes: current } as typeof entity, slot, materialId);
      if (next) patches.set(id, next);
    }
    if (!patches.size) return false;
    const changed = [...patches].some(([id, next]) => {
      const entity = this.store.get(id) as { finishes?: object } | undefined;
      return JSON.stringify(entity?.finishes ?? {}) !== JSON.stringify(next);
    });
    if (!changed) return true;
    const name = materialId ? this.material(materialId).name : null;
    this.transact(label ?? (name ? `Finish with ${name}` : "Reset finish"), (tx) =>
      patches.forEach((finishes, id) => tx.update(id, { finishes } as Partial<WallEntity>)),
    );
    return true;
  }

  /**
   * Changes a material's look or name, for every surface and wall layer using it, as one undo step (a
   * library material is copied in first). Pass a `mergeKey` for rapid edits like dragging a colour.
   * Returns false for values out of range.
   */
  updateMaterial(
    id: string,
    patch: Partial<Omit<MaterialEntity, "id" | "kind">>,
    label: string,
    mergeKey?: string,
  ): boolean {
    const next: MaterialEntity = {
      ...this.material(id),
      ...patch,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      id,
      kind: "Material",
    };
    if (invalidMaterial(next)) return false;
    this.transact(label, (tx) => tx.put(next), { mergeKey });
    return true;
  }

  /**
   * Copies a material ("Sage green paint copy") and puts the copy on the given surfaces, so it can change
   * without touching the others. Returns the copy.
   */
  duplicateMaterial(id: string, targets: readonly FinishTarget[]): MaterialEntity {
    const source = this.material(id);
    const names = new Set(this.materialChoices().map((m) => m.name));
    let name = `${source.name} copy`;
    for (let n = 2; names.has(name); n++) name = `${source.name} copy ${n}`;
    const copy: MaterialEntity = { ...source, id: createId("material"), name };
    this.transact("Duplicate material", (tx) => {
      tx.put(copy);
      for (const { id: target, slot } of targets) {
        const entity = tx.get(target);
        if (!isFinished(entity)) continue;
        const finishes = withFinish(entity, slot, copy.id);
        if (finishes) tx.update(target, { finishes } as Partial<WallEntity>);
      }
    });
    return copy;
  }

  /**
   * What a paint click at a screen point would paint on the active level: a wall face (with `wholeRoom`,
   * every wall face in the room it looks into), a room's floor, a roof's covering or a stair's treads.
   */
  paintTargetAt(clientX: number, clientY: number, wholeRoom = false): PaintTarget | null {
    const hit = this.pick(clientX, clientY);
    const entity = hit ? this.store.get(hit.id) : undefined;
    if (!hit || !entity) return null;
    const single = (slot: FinishSlot, label: string): PaintTarget => ({
      id: entity.id,
      targets: [{ id: entity.id, slot }],
      label,
      current: this.shownFinish({ id: entity.id, slot })?.material ?? "generic",
    });
    if (isRoom(entity)) return single("floor", `${entity.name} floor`);
    if (isRoof(entity)) return single("covering", `${entity.name} covering`);
    if (isStair(entity)) return single("treads", `${entity.name} treads`);
    if (isFurniture(entity)) {
      const item = furnitureItem(entity.item);
      let slot: FinishSlot;
      // A piece of an imported model paints the material clicked (ADR 0012).
      if (item.model) slot = hit.part && isModelSlot(hit.part) ? hit.part : modelSlot(0);
      else slot = hit.part === "trim" && item.slots.trim ? "trim" : "main";
      const label = slotSpec(item, slot)?.label ?? "body";
      return single(slot, `${entity.name}, ${item.model ? label : label.toLowerCase()}`);
    }
    if (!isWall(entity)) return null;
    const frame = wallFrame(entity);
    const [along, across] = toLocal(frame, [hit.point[0], hit.point[1]]);
    const side: WallSide = across >= (frame.left - frame.right) / 2 ? "left" : "right";
    const stretch = this.faceStretches(entity.id, side).find((s) => along >= s.from - 1 && along <= s.to + 1);
    const room = stretch?.room ? this.store.get(stretch.room) : undefined;
    const current = this.shownFinish({ id: entity.id, slot: side })?.material ?? "generic";
    if (wholeRoom && isRoom(room))
      return {
        id: entity.id,
        targets: [{ id: room.id, slot: "walls" }],
        label: `every wall in ${room.name}`,
        current: room.finishes?.walls ?? current,
      };
    const rooms = this.faceRooms(entity.id, side);
    const where = rooms.length ? `${rooms.join(" and ")} side` : "outside face";
    return {
      id: entity.id,
      targets: [{ id: entity.id, slot: side }],
      label: `${entity.name}, ${where}`,
      current,
    };
  }

  /** Sets the paint tool's material. */
  setPaintMaterial(id: string): void {
    this.paintMaterial.set(id);
  }

  // ── Furniture ─────────────────────────────────────────────────

  /** The faces of the walls on a level (the active one by default), for standing furniture against. */
  furnitureFaces(levelId = this.level.id): WallFace[] {
    const ids = new Set(this.levelWalls(levelId).map((w) => w.id));
    return wallFaces([...this.sync.outlines].filter(([id]) => ids.has(id)));
  }

  /**
   * Where a piece `size` wide and deep goes with its centre wanted at `point` on the active level: against
   * a wall face or into a corner when one is within reach, else on the grid with `rotation`; exactly there
   * with `free`. Reach is a screen distance, measured where the pointer `p` is.
   */
  snapFurniture(
    point: Vec2,
    item: string,
    size: Vec3,
    rotation: number,
    free: boolean,
    p?: ToolPointer,
    moving?: FurnitureEntity,
  ): FurniturePlacement {
    const ground = p ? this.groundAt(p.clientX, p.clientY, this.elevation) : null;
    const at: Vec2 = ground ? [ground[0], ground[1]] : point;
    const reach = Math.min(600, Math.max(80, FURNITURE_SNAP_PX * this.mmPerPixelAt(at, this.elevation)));
    const options = { reach, step: drawStep(this.units), free };
    const catalog = furnitureItem(item);
    if (catalog.mount === "ceiling") {
      // Room centres pull from further than wall faces: a light is usually wanted in the middle.
      const centres = this.roomInfos().map((r) => roomCentre(r.polygon, r.label));
      return placeCeilingFitting(point, rotation, centres, { ...options, reach: Math.max(600, reach * 2) });
    }
    // Neighbours are the pieces it would stand beside: on this level, at its height (base units, not the
    // wall units above them; not a rug), the one being moved aside.
    const bottom = moving?.elevation ?? catalog.elevation;
    const top = bottom + size[2];
    const others = this.furniture().filter(
      (f) =>
        f.level === this.level.id &&
        f.id !== moving?.id &&
        furnitureItem(f.item).mount !== "ceiling" &&
        Math.min(top, f.elevation + f.size[2]) - Math.max(bottom, f.elevation) > NEIGHBOUR_OVERLAP,
    );
    const faces = catalog.flat ? [] : this.furnitureFaces();
    return placeFurniture(point, size, rotation, faces, { ...options, others });
  }

  /** Where a piece would go for a pointer on the active level, or null off the floor plane. */
  furniturePlacementAt(
    p: ToolPointer,
    item: string,
    size: Vec3,
    rotation: number,
  ): FurniturePlacement | null {
    const ground = this.groundAt(p.clientX, p.clientY, this.elevation);
    if (!ground) return null;
    return this.snapFurniture([ground[0], ground[1]], item, size, rotation, p.alt, p);
  }

  /** The ceiling height over a point on a level: its room's, else the level's default, mm above its floor. */
  ceilingAt(point: Vec2, levelId = this.level.id): number {
    const room = this.roomInfos(levelId).find((r) => containsPoint(r.polygon, point));
    const entity = room?.id ? this.store.get(room.id) : undefined;
    return isRoom(entity) ? entity.ceilingHeight : defaultCeilingHeight(this.levels(), levelId);
  }

  /**
   * How high a piece of an item and size goes off the floor at a point: hung from the ceiling there for
   * ceiling fittings, else the item's own height.
   */
  furnitureElevation(item: string, size: Vec3, position: Vec2, levelId = this.level.id): number {
    const catalog = furnitureItem(item);
    return catalog.mount === "ceiling"
      ? ceilingElevation(size[2], this.ceilingAt(position, levelId))
      : catalog.elevation;
  }

  /** Adds a piece of a catalog item at its default size, as one undo step. */
  addFurniture(item: string, position: Vec2, rotation: number): FurnitureEntity {
    const catalog = furnitureItem(item);
    const piece = createFurniture({
      item,
      name: nextName(
        catalog.name,
        this.furniture().map((f) => f.name),
      ),
      level: this.level.id,
      position,
      rotation,
      size: catalog.size,
      elevation: this.furnitureElevation(item, catalog.size, position),
    });
    this.transact(`Add ${catalog.name.toLowerCase()}`, (tx) => tx.put(piece));
    return piece;
  }

  /**
   * Switches light fittings on or off, or changes their brightness (lumens) or colour temperature (kelvin),
   * as one undo step (merged with others of the same `mergeKey`). Pieces that aren't light fittings are
   * skipped. Returns false for values out of range or when none of the pieces is a light.
   */
  setFurnitureLight(
    ids: readonly string[],
    patch: FurnitureLight,
    label: string,
    mergeKey?: string,
  ): boolean {
    const lights = ids
      .map((id) => this.store.get(id))
      .filter(isFurniture)
      .filter((f) => furnitureItem(f.item).light);
    if (!lights.length) return false;
    const within = (v: number | undefined, [lo, hi]: readonly [number, number]) =>
      v === undefined || (Number.isFinite(v) && v >= lo && v <= hi);
    if (!within(patch.lumens, LAMP_LIMITS.lumens) || !within(patch.kelvin, LAMP_LIMITS.kelvin)) return false;
    this.transact(
      label,
      (tx) => lights.forEach((f) => tx.update(f.id, { light: { ...(f.light ?? {}), ...patch } })),
      mergeKey ? { mergeKey } : undefined,
    );
    return true;
  }

  /**
   * Renames, resizes, raises, turns or moves pieces of furniture, as one undo step (merged with others of
   * the same `mergeKey`). Returns false for sizes below the minimum or a negative height off the floor.
   */
  updateFurniture(
    ids: readonly string[],
    patch: Partial<Pick<FurnitureEntity, "name" | "size" | "elevation" | "rotation" | "position">>,
    label: string,
    mergeKey?: string,
  ): boolean {
    const pieces = ids.map((id) => this.store.get(id)).filter(isFurniture);
    if (!pieces.length) return false;
    if (patch.size && !patch.size.every((v) => v >= MIN_FURNITURE_SIZE)) return false;
    // Reference models keep their file's height, which may be below the floor (ADR 0012).
    const below = (f: FurnitureEntity) => furnitureItem(f.item).model?.use === "reference";
    if (patch.elevation !== undefined && !Number.isFinite(patch.elevation)) return false;
    if (patch.elevation !== undefined && patch.elevation < 0 && !pieces.every(below)) return false;
    if (patch.name !== undefined && !patch.name.trim()) return false;
    this.transact(
      label,
      (tx) => pieces.forEach((f) => tx.update(f.id, patch)),
      mergeKey ? { mergeKey } : undefined,
    );
    return true;
  }

  /**
   * Changes width, depth or height of pieces, each keeping its other sizes, or with `proportional` scaling
   * them all by the same factor (pieces of imported models, ADR 0012).
   */
  resizeFurniture(ids: readonly string[], axis: 0 | 1 | 2, value: number, proportional = false): boolean {
    if (!(value >= MIN_FURNITURE_SIZE)) return false;
    const pieces = ids.map((id) => this.store.get(id)).filter(isFurniture);
    if (!pieces.length) return false;
    if (
      proportional &&
      !pieces.every((f) => f.size.every((v) => (v * value) / f.size[axis] >= MIN_FURNITURE_SIZE))
    )
      return false;
    const name = ["width", "depth", "height"][axis];
    this.transact(proportional ? "Resize furniture" : `Change furniture ${name}`, (tx) =>
      pieces.forEach((f) => {
        const k = value / f.size[axis];
        const size = (proportional ? f.size.map((v) => v * k) : [...f.size]) as [number, number, number];
        size[axis] = value;
        // A ceiling fitting made taller or shorter stays hung from the same ceiling.
        const hung = axis === 2 && furnitureItem(f.item).mount === "ceiling";
        tx.update(f.id, hung ? { size, elevation: Math.max(0, f.elevation + f.size[2] - value) } : { size });
      }),
    );
    return true;
  }

  /** Turns pieces a quarter counter-clockwise about their centres. Rapid turns merge into one undo step. */
  turnFurniture(ids: readonly string[]): boolean {
    const pieces = ids.map((id) => this.store.get(id)).filter(isFurniture);
    if (!pieces.length) return false;
    this.transact(
      pieces.length > 1 ? "Turn furniture" : `Turn ${pieces[0]!.name}`,
      (tx) => pieces.forEach((f) => tx.update(f.id, { rotation: quarterTurn(f.rotation) })),
      { mergeKey: `turn:${ids.join(",")}` },
    );
    return true;
  }

  /**
   * Swaps pieces for another catalog item, keeping where they stand and which way they face: they take
   * its default size, height and name, and drop finishes for slots it doesn't have.
   */
  setFurnitureItem(ids: readonly string[], item: string): boolean {
    const pieces = ids.map((id) => this.store.get(id)).filter(isFurniture);
    const catalog = furnitureItem(item);
    if (!pieces.length || catalog.id !== item) return false;
    const names = this.furniture().map((f) => f.name);
    this.transact(`Change to ${catalog.name.toLowerCase()}`, (tx) =>
      pieces.forEach((f) => {
        const name = nextName(catalog.name, names);
        names.push(name);
        const keep = new Set<string>(itemSlots(catalog));
        const finishes = Object.fromEntries(
          Object.entries(f.finishes ?? {}).filter(([slot]) => keep.has(slot)),
        ) as FurnitureEntity["finishes"];
        tx.update(f.id, {
          item,
          name,
          size: catalog.size,
          elevation: this.furnitureElevation(item, catalog.size, f.position, f.level),
          finishes,
          // A lamp's changes carry over to another light fitting, and go with a piece that isn't one.
          light: catalog.light ? f.light : undefined,
        });
      }),
    );
    return true;
  }

  // ── Furniture dragged in from the catalog ─────────────────────

  /** A catalog card started being dragged: the furniture tool takes the item, ready for it to land. */
  beginFurnitureDrag(item: string): void {
    this.startFurniture(item);
  }

  /** A catalog drag is over a view: the ghost follows. */
  furnitureDragOver(view: EditorView, clientX: number, clientY: number, alt: boolean): void {
    if (this.tool.id !== "furniture") return;
    this.useView(view);
    const p = { clientX, clientY, shift: false, alt };
    this.lastHover = p;
    this.tool.onHover?.(p);
  }

  /** A catalog drag left the views: the ghost hides. */
  furnitureDragLeave(): void {
    if (this.tool.id !== "furniture") return;
    this.lastHover = null;
    this.tool.onHover?.(null);
  }

  /** A catalog drag landed on a view: the piece is placed there. */
  dropFurniture(view: EditorView, clientX: number, clientY: number, alt: boolean): void {
    if (this.tool.id !== "furniture") return;
    this.useView(view);
    this.tool.onClick?.({ clientX, clientY, shift: false, alt });
  }

  // ── Roofs ─────────────────────────────────────────────────────

  /**
   * Adds a roof over a footprint on the active level, with the settings for new roofs, and selects it.
   * If a roof is already there, selects that instead. Returns the new roof, or null.
   */
  addRoof(footprint: readonly Vec2[]): RoofEntity | null {
    const existing = this.roofOver(footprint);
    if (existing) {
      this.select([existing.id]);
      this.showNotice(`${existing.name} already covers this part of the house.`);
      return null;
    }
    const roof = this.draftRoof(footprint);
    if (!roofGeometry(roof)) {
      this.showNotice("A roof with these settings doesn't fit here. Try a smaller overhang.", "error");
      return null;
    }
    this.transact("Add roof", (tx) => tx.put(roof));
    this.select([roof.id]);
    return roof;
  }

  /**
   * Renames roofs or changes their pitch, overhang, thickness or base height, as one undo step.
   * Returns false, changing nothing, for values out of range or that would leave a roof that can't be
   * built (an overhang that turns its eaves inside out).
   */
  updateRoofs(
    ids: readonly string[],
    patch: Partial<Pick<RoofEntity, "name" | "pitch" | "overhang" | "thickness" | "baseHeight">>,
    label: string,
  ): boolean {
    const roofs = ids.map((id) => this.store.get(id)).filter(isRoof);
    if (!roofs.length) return false;
    if (patch.name !== undefined && !patch.name.trim()) return false;
    if (
      patch.pitch !== undefined &&
      !(patch.pitch >= MIN_ROOF_PITCH - 1e-9 && patch.pitch <= MAX_ROOF_PITCH + 1e-9)
    )
      return false;
    if (patch.thickness !== undefined && !(patch.thickness >= MIN_ROOF_THICKNESS)) return false;
    if (patch.overhang !== undefined && !(patch.overhang >= 0)) return false;
    if (patch.baseHeight !== undefined && !(patch.baseHeight >= 0)) return false;
    if (roofs.some((r) => roofGeometry(r) && !roofGeometry({ ...r, ...patch }))) return false;
    const clean = patch.name !== undefined ? { ...patch, name: patch.name.trim() } : patch;
    this.transact(label, (tx) => roofs.forEach((r) => tx.update(r.id, clean)));
    return true;
  }

  /** Gives roofs a shape: every edge sloping (hip), gable ends, one slope (shed) or flat. */
  setRoofShape(ids: readonly string[], shape: RoofShapeName): boolean {
    const roofs = ids.map((id) => this.store.get(id)).filter(isRoof);
    const edges = new Map<string, RoofEdge[]>();
    for (const roof of roofs) {
      const next = arrangeRoof(roof, shape);
      if (!next) return false;
      edges.set(roof.id, next);
    }
    if (!edges.size) return false;
    this.transact(`Make ${shape} roof`, (tx) => edges.forEach((e, id) => tx.update(id, { edges: e })));
    return true;
  }

  /** Turns roofs' ridges: gables move to the other wing ends, a shed slopes from the next edge. */
  turnRoofs(ids: readonly string[]): boolean {
    const edges = new Map<string, RoofEdge[]>();
    for (const roof of ids.map((id) => this.store.get(id)).filter(isRoof)) {
      const next = turnRoof(roof);
      if (next) edges.set(roof.id, next);
    }
    if (!edges.size) return false;
    this.transact(edges.size > 1 ? "Turn roofs" : "Turn roof", (tx) =>
      edges.forEach((e, id) => tx.update(id, { edges: e })),
    );
    return true;
  }

  /** Makes one edge of a roof slope or stand as a gable end. Returns false if the roof couldn't be built. */
  setRoofEdge(id: string, index: number, kind: RoofEdge): boolean {
    const roof = this.store.get(id);
    if (!isRoof(roof) || index < 0 || index >= roof.edges.length || roof.edges[index] === kind) return false;
    const edges = roof.edges.map((e, i) => (i === index ? kind : e));
    if (!roofGeometry({ ...roof, edges })) return false;
    this.transact(kind === "gable" ? "Make gable end" : "Slope roof edge", (tx) => tx.update(id, { edges }));
    return true;
  }

  // ── Stairs ────────────────────────────────────────────────────

  /** Adds a stair and selects it. Returns false, adding nothing, if it can't be built. */
  addStair(stair: StairEntity): boolean {
    if (!stairGeometry({ ...stair, rise: stairRise(this.levels(), stair.level) })) {
      this.showNotice("A stair can't be built here with these sizes.", "error");
      return false;
    }
    this.transact("Add stair", (tx) => tx.put(stair));
    this.select([stair.id]);
    return true;
  }

  /**
   * Changes stairs, as one undo step. Returns false, changing nothing, for values out of range or that
   * would leave a stair that can't be built. Fewer risers keep the landing within the flights.
   */
  updateStairs(
    ids: readonly string[],
    patch: Partial<Omit<StairEntity, "id" | "kind" | "level">>,
    label: string,
  ): boolean {
    const stairs = ids.map((id) => this.store.get(id)).filter(isStair);
    if (!stairs.length) return false;
    if (patch.name !== undefined && !patch.name.trim()) return false;
    if (patch.width !== undefined && !(patch.width >= MIN_STAIR_WIDTH)) return false;
    if (patch.going !== undefined && !(patch.going >= MIN_STAIR_GOING)) return false;
    if (patch.gap !== undefined && !(patch.gap >= 0)) return false;
    if (
      patch.risers !== undefined &&
      !(
        Number.isInteger(patch.risers) &&
        patch.risers >= MIN_STAIR_RISERS &&
        patch.risers <= MAX_STAIR_RISERS
      )
    )
      return false;
    const levels = this.levels();
    const next = new Map<string, Partial<StairEntity>>();
    for (const stair of stairs) {
      const merged = { ...stair, ...patch };
      // More or fewer risers keep an L's landing where it is (its first flight as long), and a U's at the
      // same share of the climb, so its flights stay as matched as they were.
      if (patch.risers !== undefined && patch.split === undefined && merged.shape === "U")
        merged.split = Math.round((stair.split * patch.risers) / stair.risers);
      const fixed: Partial<StairEntity> = {
        ...patch,
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.risers !== undefined || patch.split !== undefined
          ? { split: clampSplit(merged.split, merged.risers) }
          : {}),
      };
      if (!stairGeometry({ ...merged, ...fixed, rise: stairRise(levels, stair.level) })) return false;
      next.set(stair.id, fixed);
    }
    this.transact(label, (tx) => next.forEach((fields, id) => tx.update(id, fields)));
    return true;
  }

  /** Makes stairs straight, L or U. Ones turning for the first time turn half way up. */
  setStairShape(ids: readonly string[], shape: StairShape): boolean {
    return this.updateStairs(ids, { shape }, `Make ${shape === "straight" ? "straight" : shape} stair`);
  }

  /** Mirrors stairs about their first flight, so L and U stairs turn the other way. */
  flipStairs(ids: readonly string[]): void {
    const stairs = ids.map((id) => this.store.get(id)).filter(isStair);
    if (!stairs.length) return;
    this.transact(stairs.length > 1 ? "Flip stairs" : "Flip stair", (tx) =>
      stairs.forEach((s) => tx.update(s.id, flippedStair(s))),
    );
  }

  /** Turns stairs about the middle of their footprint. */
  turnStairs(ids: readonly string[], radians: number): void {
    const turns = new Map<string, Pick<StairEntity, "start" | "angle">>();
    for (const stair of ids.map((id) => this.store.get(id)).filter(isStair)) {
      const outline = this.stairInfo(stair.id)?.geometry?.outline;
      if (outline) turns.set(stair.id, turnedStair(stair, outline, radians));
    }
    if (!turns.size) return;
    this.transact(turns.size > 1 ? "Turn stairs" : "Turn stair", (tx) =>
      turns.forEach((fields, id) => tx.update(id, fields)),
    );
  }

  /** Shows or hides every roof, to see into the rooms under them. */
  toggleRoofs(): void {
    this.showRoofs = !this.showRoofs;
    this.sync.setRoofsShown(this.showRoofs);
    if (!this.showRoofs)
      this.setSelection(
        this.selection.filter((id) => !isRoof(this.store.get(id))),
        false,
      );
    this.refreshPlan();
    this.refresh();
  }

  // ── Underlays ──────────────────────────────────────────────────

  /** Shows or hides every underlay (a view setting, like roofs). */
  toggleUnderlays(): void {
    this.showUnderlays = !this.showUnderlays;
    if (!this.showUnderlays && (this.tool.id === "underlay" || this.tool.id === "review"))
      this.setTool("select");
    this.underlayScene.sync();
    this.refreshPlan();
    this.refresh();
  }

  /**
   * Imports dropped, pasted or picked files: pictures and PDF pages become underlays on the active level, at
   * `at` or the middle of the view, and the last one starts Set scale (ADR 0010); DXF drawings become
   * drawing underlays (ADR 0011); 3D models become models with a first piece, taking the pictures, MTL and
   * other files picked with them as their textures and buffers; and an HDRI becomes the sky (ADR 0012). A
   * project file opens instead. Problems are reported as notices.
   */
  async importFiles(files: readonly File[], at?: Vec2): Promise<void> {
    if (!files.length || this.importing.get()) return;
    this.finishToolWork();
    this.importing.set(true);
    let last: UnderlayEntity | null = null;
    let drew: UnderlayEntity | null = null;
    let modelled: { piece: FurnitureEntity; read: ModelImport } | null = null;
    let sky: SkyImport | null = null;
    const report = (error: unknown, name: string) => {
      if (!(error instanceof ImportError)) console.error("Import failed", error);
      this.showNotice(error instanceof ImportError ? error.message : `Couldn't import ${name}.`, "error");
    };
    const told = (kind: string, ok: boolean) => this.track({ name: "import", kind, ok });
    try {
      const read = await Promise.all(
        files.map(async (file) => {
          const bytes = new Uint8Array(await file.arrayBuffer());
          let kind = sniff(bytes.subarray(0, SNIFF_BYTES), bytes.length);
          // An OBJ that starts with a long comment can only be told by its name.
          if (kind === "unknown" && /\.obj$/i.test(file.name) && onlyComments(bytes.subarray(0, SNIFF_BYTES)))
            kind = "obj";
          return { name: file.name, bytes, kind };
        }),
      );
      // A model brings the files it refers to (textures, an MTL, a .bin): they're its parts, not imports.
      const hasModel = read.some((r) => isModelKind(r.kind));
      const resources = hasModel
        ? read.filter((r) => !isModelKind(r.kind) && !["hsproj", "dxf", "pdf", "hdr", "exr"].includes(r.kind))
        : [];
      for (const file of read) {
        const { name, bytes, kind } = file;
        if (resources.includes(file)) continue;
        if (kind === "hsproj" && /\.hsproj$/i.test(name)) {
          if (this.confirmReplace()) await this.openProject({ name, bytes, handle: null }, "import");
          return;
        }
        if (kind === "dxf") {
          try {
            this.showNotice(`Reading ${name}…`);
            drew = await this.addDrawingUnderlay(readDrawing({ name, bytes }), at);
            last = null;
            told(kind, true);
          } catch (error) {
            report(error, name);
            told(kind, false);
          }
          continue;
        }
        if (isModelKind(kind)) {
          try {
            this.showNotice(`Reading ${name}…`);
            const model = await readModel(kind, { name, bytes }, [file, ...resources]);
            modelled = { piece: await this.addModel(model, at), read: model };
            told(kind, true);
          } catch (error) {
            report(error, name);
            told(kind, false);
          }
          continue;
        }
        if (kind === "hdr" || kind === "exr") {
          try {
            this.showNotice(`Reading ${name}…`);
            sky = await readSky(kind, { name, bytes });
            await this.setSkyPicture(sky);
            told(kind, true);
          } catch (error) {
            report(error, name);
            told(kind, false);
          }
          continue;
        }
        try {
          if (/\.pdf$/i.test(name)) this.showNotice(`Reading ${name}…`);
          const picture = await readPicture(
            { name, bytes },
            (request) =>
              new Promise<number | null>((resolve) =>
                this.pagePick.set({
                  ...request,
                  choose: (page) => {
                    this.pagePick.set(null);
                    resolve(page);
                  },
                }),
              ),
          );
          if (picture) {
            last = await this.addUnderlay(picture, at);
            drew = null;
            told(kind, true);
          }
        } catch (error) {
          report(error, name);
          told(kind, false);
        }
      }
    } finally {
      this.importing.set(false);
    }
    if (last) {
      this.startUnderlayStep(last.id, "scale");
      this.showNotice(`Imported ${last.name}. Click the two ends of a length you know to set its scale.`);
    } else if (drew) this.showNotice(this.drawingNotice(drew));
    else if (modelled)
      this.showNotice(this.modelNotice(modelled.read), modelled.read.missing.length ? "error" : "info");
    else if (sky)
      this.showNotice(
        `${sky.name} is the sky now. Its sun lights the house; turn it in the Sun and sky panel.`,
      );
  }

  /** What to say about a model just imported: its size and units, and anything missing or slow. */
  private modelNotice(read: ModelImport): string {
    const size = [0, 1, 2]
      .map((i) => formatLength(read.measure.bounds.max[i]! - read.measure.bounds.min[i]!, this.units))
      .join(" × ");
    const units = read.unitGuessed
      ? `in ${modelUnitName(read.unit).toLowerCase()} (a guess: check its size)`
      : `in ${modelUnitName(read.unit).toLowerCase()}`;
    const parts = [`Imported ${read.name}: ${size}, ${units}.`];
    if (read.use === "reference") parts.push("It's big, so it stays where its file puts it, as reference.");
    if (read.missing.length)
      parts.push(
        `Missing ${read.missing.slice(0, 3).join(", ")}${read.missing.length > 3 ? "…" : ""}: drop them with the model.`,
      );
    if (read.triangles > MODEL_SLOW_TRIANGLES)
      parts.push(`${Math.round(read.triangles / 1000)}k triangles may make the view slow.`);
    return parts.join(" ");
  }

  /** What to say about a drawing just imported: its layers, its units and what will make walls. */
  private drawingNotice(u: UnderlayEntity): string {
    const drawing = this.drawings.drawing(u.asset);
    if (!drawing || !isDrawingUnderlay(u)) return `Imported ${u.name}.`;
    const layers = drawing.layers.filter((l) => l.count).length;
    const units = drawing.units
      ? `in ${drawing.units.name}`
      : `in ${guessDrawingUnits(Math.max(...u.pixels), drawing.metric).name.toLowerCase()} (a guess: check a length you know)`;
    const walls = Object.entries(u.drawing.roles)
      .filter(([, role]) => role === "walls")
      .map(([name]) => name);
    const next = walls.length
      ? `Make walls in its panel builds the walls on ${walls.join(", ")}.`
      : "Mark its wall layers in its panel, then Make walls.";
    return `Imported ${u.name}: ${layers} layer${layers === 1 ? "" : "s"}, ${units}. ${next}`;
  }

  /** Asks for files and imports them: pictures, PDFs, DXF drawings, 3D models and HDRIs (the Import button). */
  async importFromFile(): Promise<void> {
    this.finishToolWork();
    await this.importFiles(await chooseFiles(IMPORT_ACCEPT));
  }

  /** Asks for an HDRI panorama and makes it the sky (the Sun and sky panel). */
  async importSkyFromFile(): Promise<void> {
    this.finishToolWork();
    await this.importFiles(await chooseFiles(".hdr,.exr,image/vnd.radiance,image/x-exr", false));
  }

  /** Puts a picture in the asset store and an underlay showing it on the active level, as one undo step. */
  async addUnderlay(picture: Picture, at?: Vec2): Promise<UnderlayEntity> {
    const asset = await this.assets.put(picture.bytes);
    this.warnAssetMemory();
    const underlay = createUnderlay({
      name: picture.name,
      level: this.level.id,
      asset,
      pixels: picture.pixels,
      scale: startScale(picture.pixels, picture.paper),
      position: at ?? this.viewCentre(),
      ...(picture.paper ? { paper: picture.paper } : {}),
    });
    this.finishToolWork();
    this.transact(`Import ${picture.name}`, (tx) => tx.put(underlay));
    if (!this.showUnderlays) this.toggleUnderlays();
    this.select([underlay.id]);
    this.frameUnderlay(underlay.id);
    return underlay;
  }

  /**
   * Puts a CAD drawing in the asset store and an underlay showing it on the active level, as one undo step
   * (ADR 0011). Its units come from the file, or are guessed from its size; layers off in the file start
   * hidden, and layers get the roles chosen for their names before, or guessed from them.
   */
  async addDrawingUnderlay(file: DrawingImport, at?: Vec2): Promise<UnderlayEntity> {
    const { drawing } = file;
    const bounds = drawing.bounds!;
    const asset = await this.assets.put(file.bytes);
    this.drawings.prime(asset, drawing);
    const span = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1]);
    const unit = drawing.units?.mm ?? guessDrawingUnits(span, drawing.metric).mm;
    const earlier = this.store.ofKind("Underlay").filter(isDrawingUnderlay);
    const { origin, ...placement } = drawingPlacement(bounds, unit, at ?? this.viewCentre(), earlier);
    const underlay = createUnderlay({
      name: file.name,
      level: this.level.id,
      asset,
      ...placement,
      opacity: DRAWING_OPACITY,
      drawing: {
        origin,
        hidden: drawing.layers.filter((l) => l.hidden).map((l) => l.name),
        roles: layerRoles(drawing.layers, loadRememberedRoles()),
      },
    });
    this.finishToolWork();
    this.transact(`Import ${file.name}`, (tx) => tx.put(underlay));
    if (!this.showUnderlays) this.toggleUnderlays();
    this.select([underlay.id]);
    this.frameUnderlay(underlay.id);
    return underlay;
  }

  /** Says once if imported files won't survive a reload because the browser has no lasting storage. */
  private warnAssetMemory(): void {
    if (this.assets.name !== "memory" || this.warnedAssetMemory) return;
    this.warnedAssetMemory = true;
    this.showNotice(
      "This browser can't keep imported files after a reload. Save the project to a file to keep them.",
      "error",
    );
  }

  // ── Imported models (ADR 0012) ────────────────────────────────

  /** The models imported into the project, whose pieces are furniture. */
  models(): ModelEntity[] {
    return this.store.ofKind("Model");
  }

  /** The model a piece of furniture shows, or null for a catalog item. */
  modelOf(piece: FurnitureEntity): ModelEntity | null {
    const id = modelIdOf(piece.item);
    const model = id ? this.store.get(id) : undefined;
    return isModel(model) ? model : null;
  }

  /**
   * Keeps a converted model as an asset and adds its `Model` and a first piece on the active level, as one
   * undo step: furniture at `at` or the middle of the view, reference geometry where its file puts it. A
   * file imported before gives another piece of the same model, keeping its units and up axis.
   */
  async addModel(read: ModelImport, at?: Vec2): Promise<FurnitureEntity> {
    const asset = await this.assets.put(read.glb);
    this.warnAssetMemory();
    this.modelLibrary.prime(asset, read.flat);
    const earlier = this.models().find((m) => m.asset === asset);
    const model =
      earlier ??
      createModel({
        name: read.name,
        asset,
        format: read.format,
        unit: read.unit,
        up: read.up,
        bounds: read.measure.bounds,
        outline: read.measure.outline,
        materials: read.materials,
        triangles: read.triangles,
        use: read.use,
      });
    const item = modelItemId(model.id);
    const piece = createFurniture({
      item,
      name: nextName(
        model.name,
        this.furniture().map((f) => f.name),
      ),
      level: this.level.id,
      ...modelPlacement(model, at ?? this.viewCentre()),
      rotation: 0,
      size: modelSize(model),
    });
    this.finishToolWork();
    this.transact(`Import ${read.name}`, (tx) => {
      if (!earlier) tx.put(model);
      tx.put(piece);
    });
    this.select([piece.id]);
    if (!at || model.use === "reference") this.frame();
    return piece;
  }

  /**
   * Changes the unit a model's file is in (mm per file unit), as one undo step: the model and every piece of
   * it scale by the change, furniture about its footprint's middle and reference geometry about its file's
   * origin, so a site stays where it was put.
   */
  setModelUnit(id: string, unit: number): boolean {
    const model = this.store.get(id);
    if (!isModel(model) || !(Number.isFinite(unit) && unit >= 0.001 && unit <= 1e6)) return false;
    if (unit === model.unit) return true;
    const k = unit / model.unit;
    const measure = rescaledMeasure(model, unit);
    const next = { ...model, unit, ...measure };
    const pieces = this.piecesOf(model.id);
    if (!pieces.every((f) => f.size.every((v) => v * k >= MIN_FURNITURE_SIZE))) return false;
    this.transact(`Set ${model.name} in ${modelUnitName(unit).toLowerCase()}`, (tx) => {
      tx.update(model.id, { unit, bounds: measure.bounds, outline: measure.outline });
      for (const f of pieces) {
        const size = f.size.map((v) => v * k) as unknown as Vec3;
        tx.update(
          f.id,
          model.use === "reference" ? { size, ...this.keepOrigin(model, next, f, size) } : { size },
        );
      }
    });
    return true;
  }

  /**
   * Changes which of a model's file axes points up, as one undo step: the model is measured again, and each
   * piece takes the new shape at the same overall scale (reference geometry keeping its file's origin).
   * False until the model has loaded.
   */
  setModelUp(id: string, up: ModelUp): boolean {
    const model = this.store.get(id);
    if (!isModel(model)) return false;
    if (up === model.up) return true;
    const loaded = this.modelLibrary.model(model.asset);
    if (!loaded) {
      this.showNotice(`${model.name} hasn't loaded yet.`, "error");
      return false;
    }
    const measure = measureModel(modelPositions(loaded.flat), up, model.unit);
    if (!measure) return false;
    const next = { ...model, up, ...measure };
    const own = modelSize(model);
    const shape = modelSize(next);
    this.transact(`Turn ${model.name} ${up} up`, (tx) => {
      tx.update(model.id, { up, bounds: measure.bounds, outline: measure.outline });
      for (const f of this.piecesOf(model.id)) {
        // The piece's overall stretch: the cube root of its three, so a piece made bigger stays bigger.
        const k = Math.cbrt((f.size[0] / own[0]) * (f.size[1] / own[1]) * (f.size[2] / own[2]));
        const size = shape.map((v) => Math.max(MIN_FURNITURE_SIZE, v * k)) as unknown as Vec3;
        tx.update(
          f.id,
          model.use === "reference" ? { size, ...this.keepOrigin(model, next, f, size) } : { size },
        );
      }
    });
    return true;
  }

  /**
   * Makes a model furniture (stands on floors, against walls) or reference geometry (stays where it's put,
   * may go below the floor, never snaps to walls), as one undo step. Furniture below the floor comes up.
   */
  setModelUse(id: string, use: ModelUse): boolean {
    const model = this.store.get(id);
    if (!isModel(model)) return false;
    if (use === model.use) return true;
    this.transact(
      use === "reference" ? `Make ${model.name} reference` : `Make ${model.name} furniture`,
      (tx) => {
        tx.update(model.id, { use });
        if (use === "furniture")
          for (const f of this.piecesOf(model.id)) if (f.elevation < 0) tx.update(f.id, { elevation: 0 });
      },
    );
    return true;
  }

  /** Takes a model no piece uses out of the project, as one undo step (its file stays, for undo). */
  removeModel(id: string): boolean {
    const model = this.store.get(id);
    if (!isModel(model) || this.piecesOf(id).length) return false;
    this.transact(`Remove ${model.name}`, (tx) => tx.delete(id));
    return true;
  }

  /** The pieces of a model, on every level. */
  piecesOf(modelId: string): FurnitureEntity[] {
    const item = modelItemId(modelId);
    return this.furniture().filter((f) => f.item === item);
  }

  /** Where a reference piece goes at a new size so its model's file origin stays put. */
  private keepOrigin(
    was: ModelEntity,
    now: Pick<ModelEntity, "bounds">,
    piece: FurnitureEntity,
    size: Vec3,
  ): { position: Vec2; elevation: number } {
    return placeAtOrigin(now, modelOrigin(was, piece), size, piece.rotation);
  }

  /** Where the middle of the view the pointer was last in meets the active level's floor. */
  private viewCentre(): Vec2 {
    const rect = this.view.host.getBoundingClientRect();
    const g = this.view.groundAt(rect.left + rect.width / 2, rect.top + rect.height / 2, this.elevation);
    return g ? [Math.round(g[0]), Math.round(g[1])] : [0, 0];
  }

  /** Fits an underlay in every view on screen. */
  frameUnderlay(id: string): void {
    const u = this.store.get(id);
    if (!isUnderlay(u)) return;
    this.underlayScene.sync();
    if (this.showsView(this.sceneView)) this.viewport.frame([id]);
    if (this.showsView(this.planView)) this.planView.frameBounds(boundsOf(underlayCorners(u)));
  }

  /**
   * Changes an underlay's name, opacity, turn, position or scale. Returns false for values out of range:
   * an empty name, opacity outside 0 to 1, or a scale outside 0.01 to 1000 mm per pixel.
   */
  updateUnderlay(
    id: string,
    patch: Partial<Pick<UnderlayEntity, "name" | "opacity" | "rotation" | "position" | "scale">>,
    label: string,
    mergeKey?: string,
  ): boolean {
    const u = this.store.get(id);
    if (!isUnderlay(u)) return false;
    if (patch.name !== undefined && !patch.name.trim()) return false;
    if (patch.opacity !== undefined && !(patch.opacity >= 0 && patch.opacity <= 1)) return false;
    const [minScale, maxScale] = scaleLimits(u);
    if (patch.scale !== undefined && !(patch.scale >= minScale && patch.scale <= maxScale)) return false;
    if (patch.rotation !== undefined && !Number.isFinite(patch.rotation)) return false;
    const clean = patch.name !== undefined ? { ...patch, name: patch.name.trim() } : patch;
    this.transact(label, (tx) => tx.update(id, clean), mergeKey ? { mergeKey } : undefined);
    return true;
  }

  /** Sets an underlay's width in the plan (mm), scaling it about its centre. */
  setUnderlayWidth(id: string, width: number): boolean {
    const u = this.store.get(id);
    if (!isUnderlay(u) || !(width > 0)) return false;
    return this.updateUnderlay(id, { scale: width / u.pixels[0] }, "Resize underlay");
  }

  /** Sets a PDF page's drawing scale to 1:n, about its centre. False for a photo, whose paper size isn't known. */
  setUnderlayDrawingScale(id: string, n: number): boolean {
    const u = this.store.get(id);
    if (!isUnderlay(u) || !u.paper || !(n > 0)) return false;
    return this.updateUnderlay(id, { scale: scaleForDrawing(u.paper, n) }, "Set drawing scale");
  }

  /** Scales an underlay about `a` so the line from `a` to `b` is `length` mm long (Set scale). */
  calibrateUnderlay(id: string, a: Vec2, b: Vec2, length: number): boolean {
    const u = this.store.get(id);
    const measured = distance(a, b);
    if (!isUnderlay(u) || measured < 1e-6 || !(length > 0)) return false;
    const patch = scaledAbout(u, a, length / measured);
    const [minScale, maxScale] = scaleLimits(u);
    if (!(patch.scale >= minScale && patch.scale <= maxScale)) {
      this.showNotice("That would make the underlay unreasonably large or small. Check the length.", "error");
      return false;
    }
    this.transact("Set underlay scale", (tx) => tx.update(id, patch));
    return true;
  }

  /** Turns an underlay about `a` so the line from `a` to `b` lies level or plumb (Straighten). */
  straightenUnderlay(id: string, a: Vec2, b: Vec2): boolean {
    const u = this.store.get(id);
    const turn = straighteningTurn(a, b);
    if (!isUnderlay(u) || turn === null) return false;
    this.transact("Straighten underlay", (tx) => tx.update(id, turnedAbout(u, a, turn)));
    return true;
  }

  /** Moves an underlay so the point `from` lands on `to`. */
  moveUnderlay(id: string, from: Vec2, to: Vec2): boolean {
    const u = this.store.get(id);
    if (!isUnderlay(u)) return false;
    this.transact("Move underlay", (tx) => tx.update(id, { position: add(u.position, sub(to, from)) }));
    return true;
  }

  /** Sets a drawing underlay's units (mm in one drawing unit), scaling it about its centre. */
  setUnderlayUnits(id: string, mm: number): boolean {
    const u = this.store.get(id);
    if (!isUnderlay(u) || !isDrawingUnderlay(u) || !(mm > 0)) return false;
    return this.updateUnderlay(id, { scale: mm }, "Set drawing units");
  }

  /**
   * Shows or hides a drawing's layer, or sets what it draws (walls, doors, windows or none). A role chosen
   * here is remembered in this browser for layers of the same name in later drawings.
   */
  setDrawingLayer(id: string, layer: string, patch: { shown?: boolean; role?: LayerRole | null }): boolean {
    const u = this.store.get(id);
    if (!isUnderlay(u) || !isDrawingUnderlay(u)) return false;
    let { hidden, roles } = u.drawing;
    if (patch.shown !== undefined) {
      const others = hidden.filter((name) => name !== layer);
      hidden = patch.shown ? others : [...others, layer];
    }
    if (patch.role !== undefined) {
      const { [layer]: _, ...rest } = roles;
      roles = patch.role ? { ...rest, [layer]: patch.role } : rest;
      rememberRole(layer, patch.role);
    }
    const label =
      patch.role !== undefined ? "Set layer role" : patch.shown ? "Show drawing layer" : "Hide drawing layer";
    this.transact(label, (tx) => tx.update(id, { drawing: { ...u.drawing, hidden, roles } }));
    return true;
  }

  /**
   * Makes walls, with their doors and windows, from a drawing underlay (ADR 0011): the walls found on its
   * wall layers (or every shown layer if none is marked), as one undo step (see `buildFoundWalls`).
   * Returns how many walls were made.
   */
  makeWallsFromDrawing(id: string): number {
    const u = this.store.get(id);
    if (!isUnderlay(u) || !isDrawingUnderlay(u)) return 0;
    const analysis = this.drawings.analysis(u);
    if (!analysis) {
      this.showNotice("The drawing hasn't loaded yet.", "error");
      return 0;
    }
    this.finishToolWork();
    const inPlan = analysis.walls.walls.map((w) => ({
      ...w,
      start: localToPlan(u, w.start),
      end: localToPlan(u, w.end),
    }));
    const made = this.buildFoundWalls(u, inPlan, { near: () => 5 });
    if (made === null)
      this.showNotice(
        analysis.walls.walls.length
          ? "Those walls are already there."
          : `No walls found on ${analysis.wallLayers.join(", ") || "the shown layers"}. Check which layers draw walls.`,
        "error",
      );
    return made ?? 0;
  }

  /**
   * Builds walls found in an underlay (a drawing's linework, ADR 0011, or a picture, ADR 0015) on its level,
   * with their doors and windows, as one undo step: walls in the wall tool's type (a variant of it for each
   * thickness, rounded to 0.1 mm), split where they cross others so they join, each turned so its exterior
   * faces out. A found wall within `near` mm of a wall already drawn along it isn't made again, but its
   * openings go onto that wall where they fit. `also` makes further changes in the same step. Returns how
   * many walls were made, or null if there was nothing to make.
   */
  private buildFoundWalls(
    u: UnderlayEntity,
    walls: readonly FoundWallIn[],
    { near, also }: { near: (wall: FoundWallIn) => number; also?: (tx: Transaction<HouseEntity>) => void },
  ): number | null {
    const existing = this.levelWalls(u.level);
    // A wall already drawn along a found one stays as it is, but takes the doors and windows found in it.
    const onExisting: { host: WallEntity; opening: FoundOpeningIn }[] = [];
    const kept = walls.filter((w) => {
      const host = existing.find((e) => coincides(e, w, near(w)));
      if (!host) return true;
      onExisting.push(...openingsOnto(host, w, this.openings()).map((opening) => ({ host, opening })));
      return false;
    });
    if (!kept.length && !onExisting.length) return null;
    // Ends that stop within a thickness of a wall join it, so rooms close; openings keep their place.
    const found = joinFoundEnds(kept, existing).map((ends, i): FoundWallIn => {
      const w = kept[i]!;
      const dir = normalize(sub(w.end, w.start));
      const shift = dot(sub(w.start, ends.start), dir);
      const length = distance(ends.start, ends.end);
      const openings = w.openings.map((o) => ({ ...o, offset: o.offset + shift }));
      const fits = openings.every((o) => o.offset - o.width / 2 >= 0 && o.offset + o.width / 2 <= length);
      return fits ? { ...w, ...ends, openings } : w;
    });
    // Split where walls cross, so they join there; openings go with the piece they're in.
    const pieces: { start: Vec2; end: Vec2; thickness: number; openings: FoundOpeningIn[] }[] = [];
    found.forEach((w, i) => {
      const others = [...existing, ...found.filter((_, j) => j !== i)];
      const length = distance(w.start, w.end);
      const cuts = [0, ...crossingsAlong(w.start, w.end, others), length];
      for (let k = 1; k < cuts.length; k++) {
        const [a, b] = [cuts[k - 1]!, cuts[k]!];
        if (b - a < MIN_WALL_LENGTH) continue;
        const along = (t: number): Vec2 => [
          w.start[0] + ((w.end[0] - w.start[0]) * t) / length,
          w.start[1] + ((w.end[1] - w.start[1]) * t) / length,
        ];
        const openings = w.openings
          .filter((o) => o.offset - o.width / 2 >= a - 1e-6 && o.offset + o.width / 2 <= b + 1e-6)
          .map((o) => ({ ...o, offset: o.offset - a }));
        pieces.push({ start: along(a), end: along(b), thickness: w.thickness, openings });
      }
    });
    const settings = this.wallSettings.get();
    let doors = 0;
    let windows = 0;
    this.transact(`Make walls from ${u.name}`, (tx) => {
      const types = new Map<number, string>();
      const wallNames = this.store.ofKind("Wall").map((w) => w.name);
      const openingNames = this.openings().map((o) => o.name);
      const put = (host: string, o: FoundOpeningIn) => {
        const type = foundOpeningType(o);
        const opening = createOpening({
          name: nextName(openingNamePrefix(type), openingNames),
          host,
          typeId: type.id,
          offset: Math.round(o.offset * 10) / 10,
          width: Math.round(o.width * 10) / 10,
          height: type.height,
          sill: type.sill,
          hinge: o.hinge,
          side: o.side,
        });
        openingNames.push(opening.name);
        tx.put(opening);
        if (type.category === "door") doors++;
        else windows++;
      };
      const made: WallEntity[] = [];
      for (const piece of pieces) {
        const thickness = Math.round(piece.thickness * 10) / 10;
        let typeId = types.get(thickness);
        if (!typeId) {
          typeId = this.newWallType(tx, { typeId: settings.typeId, thickness }).id;
          types.set(thickness, typeId);
        }
        const wall = createWall({
          name: nextName("Wall", wallNames),
          level: u.level,
          start: piece.start,
          end: piece.end,
          typeId,
          thickness,
          height: settings.height,
          justify: "center",
        });
        wallNames.push(wall.name);
        made.push(wall);
        tx.put(wall);
        for (const o of piece.openings) put(wall.id, o);
      }
      // Exterior layers face out: a wall with walls all round its right side and open space to its left is flipped.
      const all = [...existing, ...made];
      for (const wall of made) if (outsideOnLeft(wall, all)) tx.update(wall.id, { flipped: true });
      for (const { host, opening } of onExisting) put(host.id, opening);
      also?.(tx);
    });
    const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const extras = [doors ? count(doors, "door") : "", windows ? count(windows, "window") : ""].filter(
      Boolean,
    );
    this.showNotice(
      pieces.length
        ? `Made ${count(pieces.length, "wall")}${extras.length ? ` with ${extras.join(" and ")}` : ""} from ${u.name}.`
        : `Added ${extras.join(" and ")} from ${u.name} to the walls already there.`,
    );
    return pieces.length;
  }

  // ── Find walls (ADR 0015) ─────────────────────────────────────

  /**
   * Finds the walls, doors and windows drawn in a picture underlay and reads the room names lettered in it, in
   * a worker, and opens the review: the review tool, with the picture selected and shown in the plan. A
   * picture whose scale isn't set has it read from its dimensions (ADR 0016), as an undo step of its own,
   * before its walls are measured. Returns whether it started.
   */
  findWalls(id: string): boolean {
    const u = this.store.get(id);
    if (!isUnderlay(u) || isDrawingUnderlay(u)) return false;
    const picture = this.images.luminance(u.asset);
    if (!picture) {
      this.showNotice("The picture hasn't loaded yet.", "error");
      return false;
    }
    if (u.level !== this.activeLevel) this.setActiveLevel(u.level);
    if (!this.showUnderlays) this.toggleUnderlays();
    if (this.viewMode === "3d") this.setViewMode("plan");
    this.finishToolWork();
    if (this.tool.id !== "select") this.setTool("select");
    const empty = {
      walls: [],
      turn: 0,
      droppedWalls: new Set<number>(),
      droppedOpenings: new Set<string>(),
      rooms: [],
      droppedRooms: new Set<number>(),
      scaleFrom: null,
    };
    this.review.set({ underlay: id, status: "finding", seconds: 0, ...empty });
    this.setTool("review");
    this.setSelection([id]);
    const started = performance.now();
    const scaled = pictureScaleSet(u);
    const run = startRecognition({
      luminance: picture.data,
      width: picture.width,
      height: picture.height,
      mmPerPx: scaled ? u.scale * picture.scale : null,
    });
    this.findingWalls = run;
    run.result.then(
      (reading) => {
        if (this.findingWalls !== run) return;
        this.findingWalls = null;
        let now = this.store.get(id);
        if (!isUnderlay(now)) {
          this.cancelReview();
          return;
        }
        let scaleFrom: number | null = null;
        if (!scaled) {
          // The scale the walls were measured at, read from the dimensions: the picture takes it.
          const read = reading.scale;
          const patch = read && scaledAbout(now, now.position, read.mmPerPx / picture.scale / now.scale);
          const [minScale, maxScale] = scaleLimits(now);
          if (
            !read ||
            !reading.recognition ||
            !patch ||
            !(patch.scale >= minScale && patch.scale <= maxScale)
          ) {
            this.cancelReview();
            this.showNotice("Couldn't read the scale from the dimensions. Set the scale first.", "error");
            return;
          }
          this.transact("Set underlay scale from its dimensions", (tx) => tx.update(id, patch));
          now = this.store.get(id);
          if (!isUnderlay(now)) return;
          scaleFrom = read.dimensions.length;
        }
        const { walls, turn } = reading.recognition
          ? recognitionInPlan(now, reading.recognition, picture.scale)
          : { walls: [], turn: 0 };
        if (!walls.length) {
          this.cancelReview();
          this.showNotice("No walls found in this picture.", "error");
          return;
        }
        const rooms = roomsInPlan(now, reading.rooms, picture.scale, turn, walls);
        const seconds = Math.round((performance.now() - started) / 100) / 10;
        this.setReview({ ...empty, underlay: id, status: "ready", walls, turn, rooms, scaleFrom, seconds });
        if (scaleFrom !== null) this.showNotice(`Scale read from ${scaleFrom} dimensions.`);
      },
      (error: unknown) => {
        if (this.findingWalls !== run) return;
        this.findingWalls = null;
        console.error("Couldn't find walls", error);
        this.cancelReview();
        this.showNotice("Couldn't find walls in this picture.", "error");
      },
    );
    return true;
  }

  /** In the review, leaves a found wall, opening or room name out, or puts it back. */
  toggleReviewed(item: ReviewItem): void {
    const review = this.review.get();
    if (review?.status !== "ready" || !("room" in item ? review.rooms[item.room] : review.walls[item.wall]))
      return;
    this.setReview(toggleReviewItem(review, item));
  }

  /**
   * Makes the walls the review keeps, with their openings, as one undo step (`buildFoundWalls`), turning the
   * picture with them where they were squared to the plan, and ends the review. The rooms they enclose take
   * the names the review keeps (`keepRooms`). Returns how many walls were made.
   */
  makeReviewedWalls(): number {
    const review = this.review.get();
    if (review?.status !== "ready") return 0;
    const u = this.store.get(review.underlay);
    if (!isUnderlay(u)) {
      this.cancelReview();
      return 0;
    }
    const walls = keptWalls(review);
    if (!walls.length) {
      this.showNotice("Every wall is left out.", "error");
      return 0;
    }
    this.roomLabels = {
      level: u.level,
      labels: keptRooms(review).map((r) => ({ point: r.at, name: r.name, numbered: numberedName(r.name) })),
    };
    let made: number | null;
    try {
      made = this.buildFoundWalls(u, walls, {
        // A wall traced by hand is within half a thickness of where it's drawn.
        near: (w) => Math.max(5, w.thickness / 2),
        also: (tx) => {
          if (review.turn) tx.update(u.id, turnedAbout(u, u.position, review.turn));
        },
      });
    } finally {
      this.roomLabels = null;
    }
    if (made === null) this.showNotice("Those walls are already there.", "error");
    this.closeReview(true);
    this.setTool("select");
    if (this.store.has(u.id)) this.select([u.id]);
    return made ?? 0;
  }

  /** Ends the review without making anything, back to the select tool with the picture selected. */
  cancelReview(): void {
    const review = this.review.get();
    this.closeReview(false);
    if (this.tool.id === "review") this.setTool("select");
    if (review && this.store.has(review.underlay)) this.select([review.underlay]);
  }

  /** Drops the review, if there is one: the review tool calls this when it's left. */
  dropReview(): void {
    this.closeReview(false);
  }

  private setReview(review: RecognitionReview | null): void {
    this.review.set(review);
    this.tools.review.update();
    this.refreshTool();
  }

  private closeReview(made: boolean): void {
    const review = this.review.get();
    if (!review) return;
    this.findingWalls?.cancel();
    this.findingWalls = null;
    if (review.status === "ready") {
      const openings = review.walls.reduce((n, w) => n + w.openings.length, 0);
      this.track({
        name: "recognize",
        walls: review.walls.length,
        openings,
        rooms: review.rooms.length,
        leftOut: review.droppedWalls.size + review.droppedOpenings.size + review.droppedRooms.size,
        scaleRead: review.scaleFrom !== null,
        made,
        seconds: review.seconds,
      });
    }
    this.setReview(null);
  }

  /** Whether an underlay's picture or drawing is loading, ready or missing. */
  underlayStatus(u: UnderlayEntity): "loading" | "ready" | "missing" {
    return isDrawingUnderlay(u) ? this.drawings.status(u.asset) : this.images.status(u.asset);
  }

  /** Starts Set scale, Straighten or Move on an underlay with the underlay tool. */
  startUnderlayStep(id: string, step: UnderlayStep): void {
    const u = this.store.get(id);
    if (!isUnderlay(u)) return;
    if (u.level !== this.activeLevel) this.setActiveLevel(u.level);
    if (!this.showUnderlays) this.toggleUnderlays();
    this.finishToolWork();
    if (this.tool.id === "underlay") this.setTool("select");
    this.tools.underlay.begin(id, step);
    this.setTool("underlay");
    this.setSelection([id]);
  }

  /** What the underlay tool is doing, if it's active. */
  underlayTask(): UnderlayTool["task"] {
    return this.tool.id === "underlay" ? this.tools.underlay.task : null;
  }

  /**
   * Commit hook, run before the others: keeps each changed wall's type in the document and its
   * thickness equal to the type's, inside the same undo step. Library types that walls start using
   * are copied in. Where a type changed, or a wall changed type (or is new), the wall takes the type's
   * thickness and openings refit; where only a wall's thickness changed, the wall gets a variant type
   * of that thickness instead.
   */
  private keepWallTypes(tx: Transaction<HouseEntity>): void {
    const changedTypes = new Set<string>();
    const touched = new Map<string, WallEntity | undefined>();
    for (const { id, before, after } of tx.changes()) {
      if (isWallType(before) || isWallType(after)) changedTypes.add(id);
      if (isWall(after)) touched.set(id, isWall(before) ? before : undefined);
    }
    if (!changedTypes.size && !touched.size) return;
    let refit = false;
    for (const wall of this.walls()) {
      if (!touched.has(wall.id) && !changedTypes.has(wall.typeId)) continue;
      let type = this.ensureWallTypeIn(tx, wall.typeId);
      if (!type) {
        // Its type is gone: a generic one of its thickness keeps its shape.
        const generic = genericTypeFor(wall.thickness, this.units);
        type = this.ensureWallTypeIn(tx, generic.id);
        if (!type) {
          tx.put(generic);
          type = generic;
        }
        tx.update(wall.id, { typeId: type.id });
      }
      if (matchesType(wall, type)) continue;
      const before = touched.get(wall.id);
      const typeWins =
        changedTypes.has(type.id) ||
        !before ||
        before.typeId !== wall.typeId ||
        before.thickness === wall.thickness;
      if (typeWins) {
        tx.update(wall.id, { thickness: wallTypeThickness(type) });
        refit = true;
        continue;
      }
      const variant = variantFor(type, wall.thickness, this.wallTypeChoices(), this.units, () =>
        createId("walltype"),
      );
      const chosen = variant?.type ?? genericTypeFor(wall.thickness, this.units);
      if (!isWallType(tx.get(chosen.id))) tx.put(chosen);
      tx.update(wall.id, { typeId: chosen.id });
    }
    if (refit) this.fitOpeningsIn(tx);
  }

  /**
   * Commit hook: after any edit that changed walls, brings the rooms on the levels it touched in
   * line with them (new areas get rooms, rooms follow their walls, rooms whose area is gone go),
   * inside the same undo step.
   */
  private keepRooms(tx: Transaction<HouseEntity>): void {
    const changes = tx.changes();
    const touched = new Set<string>();
    const before = new Map(this.walls().map((w) => [w.id, w]));
    for (const { id, before: was, after } of changes) {
      if (isWall(was)) {
        touched.add(was.level);
        before.set(id, was);
      } else if (isWall(after)) before.delete(id);
      if (isWall(after)) touched.add(after.level);
    }
    const levels = this.levels();
    const levelIds = new Set(levels.map((l) => l.id));
    for (const room of this.rooms()) if (!levelIds.has(room.level)) tx.delete(room.id);
    if (!touched.size) return;
    const names = this.rooms().map((r) => r.name);
    for (const level of touched) {
      if (!levelIds.has(level)) continue;
      const edits = reconcileRooms({
        level,
        before: [...before.values()].filter((w) => w.level === level),
        after: this.levelWalls(level),
        rooms: this.rooms().filter((r) => r.level === level),
        names,
        ceilingHeight: defaultCeilingHeight(levels, level),
        labels: this.roomLabels?.level === level ? this.roomLabels.labels : undefined,
      });
      edits.remove.forEach((id) => tx.delete(id));
      edits.update.forEach((patch, id) => tx.update(id, patch));
      edits.create.forEach((room) => {
        tx.put(room);
        names.push(room.name);
      });
    }
  }

  /**
   * Commit hook: after any edit that changed walls or openings, moves the ends of dimensions
   * attached to them to where they are now, and deletes dimensions attached to a wall or opening
   * that is gone, inside the same undo step.
   */
  private keepDimensions(tx: Transaction<HouseEntity>): void {
    const changes = tx.changes();
    if (
      !changes.some((c) => isWall(c.before) || isWall(c.after) || isOpening(c.before) || isOpening(c.after))
    )
      return;
    const dims = this.store.ofKind("Dimension").filter((d) => d.startAnchor || d.endAnchor);
    if (!dims.length) return;
    const walls = this.walls();
    const ctx = anchorContext(walls, solveWalls(walls), this.openings());
    const edits = followDimensions(dims, ctx);
    edits.remove.forEach((id) => tx.delete(id));
    edits.update.forEach((patch, id) => tx.update(id, patch));
  }

  /**
   * Commit hook, run after the others: after any edit that changed walls, moves each roof on the levels
   * it touched onto the footprint it now stands over, carrying its edges across, inside the same undo
   * step. A roof over no footprint (its walls opened up) keeps its outline until they close again.
   */
  private keepRoofs(tx: Transaction<HouseEntity>): void {
    const roofs = this.roofs();
    if (!roofs.length) return;
    const levelIds = new Set(this.levels().map((l) => l.id));
    for (const roof of roofs) if (!levelIds.has(roof.level)) tx.delete(roof.id);
    const touched = new Set<string>();
    for (const { before, after } of tx.changes()) {
      if (isWall(before)) touched.add(before.level);
      if (isWall(after)) touched.add(after.level);
    }
    for (const level of touched) {
      const onLevel = roofs.filter((r) => r.level === level && tx.get(r.id));
      if (!onLevel.length) continue;
      const walls = this.levelWalls(level);
      const { footprints } = planRooms(walls, solveWallGraph(walls));
      for (const roof of onLevel) {
        const placed = followFootprint(roof, footprints);
        if (placed) tx.update(roof.id, placed);
      }
    }
  }

  /**
   * Commit hook, run last: copies into the document any library material that a wall type's layers or a
   * surface's finish started naming in this transaction, so the document carries every material it uses.
   */
  private keepMaterials(tx: Transaction<HouseEntity>): void {
    const named = new Set<string>();
    for (const { after } of tx.changes()) if (after) for (const id of materialIdsIn(after)) named.add(id);
    for (const id of named) {
      if (isMaterial(tx.get(id))) continue;
      const library = libraryMaterial(id);
      if (library) tx.put(library);
    }
  }

  updateProject(patch: Partial<Omit<ProjectEntity, "id" | "kind">>, label: string): void {
    this.transact(label, (tx) => tx.update(PROJECT_ID, patch));
  }

  // ── Sun, sky and lamps (ADR 0009) ─────────────────────────────

  /** Where the house stands: the project's site, else the one shown for the browser's time zone. */
  get site(): SiteSettings {
    return siteOf(this.project);
  }

  /** The moment, sky, exposure and lamps the sun lighting shows, with defaults filled in. */
  get lighting(): ResolvedLighting {
    return lightingOf(this.project);
  }

  /**
   * Where the sun is for the site and moment, and when it rises and sets that day; with an HDRI sky that has
   * a sun, where the picture's sun is (ADR 0012).
   */
  sunState(): SunState {
    const base = sunState(this.site, this.lighting);
    const shown = this.shownSky();
    const sun = shown?.sky?.light.sun;
    return sun ? panoramaSunState(base, sun, shown.picture.turn, this.site.north) : base;
  }

  /** The HDRI sky the document shows, whether it has loaded and, once it has, its textures and light. */
  shownSky(): {
    picture: SkyPicture;
    status: ReturnType<SkyPanoramas["status"]>;
    sky: LoadedSky | null;
  } | null {
    const picture = this.lighting.hdri;
    if (!picture) return null;
    return { picture, status: this.skies.status(picture.asset), sky: this.skies.sky(picture.asset) };
  }

  /** Keeps an HDRI panorama as an asset and shows it as the sky, as one undo step; sun lighting comes on. */
  async setSkyPicture(sky: SkyImport): Promise<void> {
    const asset = await this.assets.put(sky.bytes);
    this.warnAssetMemory();
    const hdri: SkyPicture = { asset, name: sky.name, turn: 0 };
    this.finishToolWork();
    this.transact(`Set the sky to ${sky.name}`, (tx) =>
      tx.update(PROJECT_ID, { lighting: { ...(this.project.lighting ?? {}), hdri } }),
    );
    this.toggleSunlight(true);
  }

  /** Turns the HDRI sky about the vertical, radians anticlockwise seen from above; its sun turns with it. */
  turnSky(turn: number, mergeKey?: string): boolean {
    const hdri = this.lighting.hdri;
    if (!hdri || !Number.isFinite(turn)) return false;
    const tau = 2 * Math.PI;
    const lighting = {
      ...(this.project.lighting ?? {}),
      hdri: { ...hdri, turn: ((turn % tau) + tau) % tau },
    };
    this.transact(
      "Turn the sky",
      (tx) => tx.update(PROJECT_ID, { lighting }),
      mergeKey ? { mergeKey } : undefined,
    );
    return true;
  }

  /** Goes back to the modelled sky, as one undo step (the picture stays in the asset store, for undo). */
  removeSky(): boolean {
    const current = this.project.lighting;
    if (!current?.hdri) return false;
    const { hdri, ...lighting } = current;
    this.transact(`Remove the sky picture ${hdri.name}`, (tx) => tx.update(PROJECT_ID, { lighting }));
    return true;
  }

  /** Switches the 3D view between the studio light and the site's sun, sky and lamps; kept per browser. */
  toggleSunlight(on = !this.sunlight): void {
    if (on === this.sunlight) return;
    this.sunlight = on;
    saveSunlight(on);
    this.applyLighting();
    this.refresh();
  }

  /**
   * Changes the site, as one undo step; the fields not given keep their values (the shown default site's,
   * if none was chosen yet). Returns false for a site the sun can't be worked out for.
   */
  updateSite(patch: Partial<SiteSettings>, label: string, mergeKey?: string): boolean {
    const site = { ...this.site, ...patch };
    if (!validSite(site)) return false;
    this.transact(label, (tx) => tx.update(PROJECT_ID, { site }), mergeKey ? { mergeKey } : undefined);
    return true;
  }

  /** Moves the site to a listed place: its position and time zone, keeping which way north is. */
  setSitePlace(name: string): boolean {
    const site = siteAt(name, this.site.north);
    if (!site) return false;
    this.transact(`Set the site to ${name}`, (tx) => tx.update(PROJECT_ID, { site }));
    return true;
  }

  /**
   * Changes the moment, sky, exposure or interior lights, as one undo step (merged with others of the same
   * `mergeKey`, so dragging the time is one step). Returns false for values it can't show.
   */
  updateLighting(patch: LightingSettings, label: string, mergeKey?: string): boolean {
    if (patch.date !== undefined && !validDate(patch.date)) return false;
    if (patch.time !== undefined && !(Number.isFinite(patch.time) && patch.time >= 0 && patch.time < 1440))
      return false;
    if (
      patch.exposure !== undefined &&
      !(
        Number.isFinite(patch.exposure) &&
        patch.exposure >= EXPOSURE_LIMITS[0] &&
        patch.exposure <= EXPOSURE_LIMITS[1]
      )
    )
      return false;
    const lighting = { ...(this.project.lighting ?? {}), ...patch };
    this.transact(label, (tx) => tx.update(PROJECT_ID, { lighting }), mergeKey ? { mergeKey } : undefined);
    return true;
  }

  /** Hands the viewport the sun, sky and lamps for the document's site and moment, or the studio light. */
  private applyLighting(): void {
    if (!this.sunlight) {
      this.viewport.setLighting(null);
      return;
    }
    const lighting = this.lighting;
    const sun = this.sunState();
    const shown = this.shownSky();
    const loaded = shown?.sky;
    const settings: SunLighting = {
      direction: sun.direction,
      altitude: sun.altitude,
      // A photographed sky decides the weather: clear with a sun in it, overcast without (ADR 0012).
      sky: loaded ? (loaded.light.sun ? "clear" : "overcast") : lighting.sky,
      exposure: lighting.exposure,
      interior: lampsOn(lighting.interior, sun.altitude),
      ...(loaded && shown
        ? {
            panorama: {
              background: loaded.background,
              environment: loaded.environment,
              turn: shown.picture.turn,
              irradiance: loaded.light.irradiance,
            },
          }
        : {}),
    };
    this.viewport.setLighting(settings);
  }

  /** Deletes the selection, and the openings in any deleted wall. */
  deleteSelection(): void {
    const elements = this.selection.map((id) => this.store.get(id)).filter(isDeletable);
    if (!elements.length) {
      if (this.selectedRooms().length)
        this.showNotice("Rooms follow the walls around them. Delete a wall to merge or open up rooms.");
      return;
    }
    const noun = elementNoun(elements);
    const many =
      noun === "furniture" ? `${elements.length} pieces of furniture` : plural(elements.length, noun);
    const label = elements.length > 1 ? `Delete ${many}` : `Delete ${noun}`;
    this.transact(label, (tx) =>
      this.deleteWithOpenings(
        tx,
        elements.map((e) => e.id),
      ),
    );
  }

  /** Deletes entities within a transaction, along with openings hosted by any walls among them. */
  deleteWithOpenings(tx: Transaction<HouseEntity>, ids: Iterable<string>): void {
    const doomed = new Set(ids);
    for (const opening of this.openings()) if (doomed.has(opening.host)) doomed.add(opening.id);
    for (const id of doomed) if (tx.get(id)) tx.delete(id);
  }

  /**
   * Moves the selection by (dx, dy) mm. Joined walls and hosted openings follow; selected openings
   * slide along their walls by the part of the move that runs along them. Rapid nudges merge into one undo step.
   */
  nudge(dx: number, dy: number): void {
    const blocks = this.selectedBlocks();
    const stairs = this.selectedStairs();
    const furniture = this.selectedFurniture();
    const walls = this.selectedWalls();
    const wallIds = new Set(walls.map((w) => w.id));
    const openings = this.selectedOpenings().filter((o) => !wallIds.has(o.host));
    const underlays = this.selectedUnderlays();
    if (
      underlays.length &&
      !blocks.length &&
      !stairs.length &&
      !furniture.length &&
      !walls.length &&
      !openings.length
    ) {
      this.transact(
        "Nudge underlay",
        (tx) =>
          underlays.forEach(({ id, position: [x, y] }) => tx.update(id, { position: [x + dx, y + dy] })),
        { mergeKey: `nudge:${this.selection.join(",")}` },
      );
      return;
    }
    if (!blocks.length && !stairs.length && !furniture.length && !walls.length && !openings.length) return;
    const mergeKey = `nudge:${this.selection.join(",")}`;
    const wallLines: Map<string, WallLine> = walls.length
      ? planWallMove(this.walls(), wallIds)([dx, dy])
      : new Map();
    const follow = this.planOpenings()(wallLines);
    const slides = this.slideOpenings(openings, [dx, dy]);
    if (!blocks.length && !stairs.length && !furniture.length && !wallLines.size && !slides.size) return;
    this.transact(
      "Nudge",
      (tx) => {
        blocks.forEach(({ id, position: [x, y, z] }) => tx.update(id, { position: [x + dx, y + dy, z] }));
        stairs.forEach(({ id, start: [x, y] }) => tx.update(id, { start: [x + dx, y + dy] }));
        furniture.forEach(({ id, position: [x, y] }) => tx.update(id, { position: [x + dx, y + dy] }));
        wallLines.forEach((line, id) => tx.update(id, line));
        follow.forEach((offset, id) => tx.update(id, { offset }));
        slides.forEach((offset, id) => tx.update(id, { offset }));
      },
      { mergeKey },
    );
  }

  /** New offsets for openings slid along their walls by the part of `delta` along each wall, stopping at obstacles. */
  private slideOpenings(openings: readonly OpeningEntity[], delta: Vec2): Map<string, number> {
    const result = new Map<string, number>();
    const walls = this.walls();
    for (const opening of openings) {
      const host = walls.find((w) => w.id === opening.host);
      if (!host) continue;
      const along = dot(delta, wallFrame(host).u);
      if (Math.abs(along) < 0.5) continue;
      const current = this.openings().map((o) =>
        result.has(o.id) ? { ...o, offset: result.get(o.id)! } : o,
      );
      const ctx = hostContext(walls, current, opening.host, opening.id);
      const centre = ctx ? nearestFit(opening.offset + along, opening.width, ctx.segments) : null;
      if (centre !== null && Math.abs(centre - opening.offset) > 1e-9) result.set(opening.id, centre);
    }
    return result;
  }

  /** Fits the selection, or everything shown, in every view on screen. */
  frame(): void {
    const underlays = this.selectedUnderlays();
    if (underlays.length === this.selection.length && underlays.length) {
      this.frameUnderlay(underlays[0]!.id);
      return;
    }
    for (const view of this.visibleViews()) view.frame(this.selection);
  }

  // ── Views ─────────────────────────────────────────────────────

  /** Shows the 3D view, the plan, or both side by side. */
  setViewMode(mode: ViewMode): void {
    if (mode === this.viewMode) return;
    this.finishToolWork();
    this.tool.cancel?.();
    this.viewMode = mode;
    saveViewMode(mode);
    if (!this.showsView(this.view)) this.view = mode === "3d" ? this.sceneView : this.planView;
    this.setHover(null);
    this.refreshPlan();
    this.refresh();
  }

  /** P: between the plan and the 3D view. */
  togglePlan(): void {
    this.setViewMode(this.viewMode === "plan" ? "3d" : "plan");
  }

  /** Redraws the plan of the active level if the plan view is on screen; otherwise marks it stale. */
  private refreshPlan(): void {
    if (!this.showsView(this.planView) || !this.planView.visible) {
      this.planStale = true;
      return;
    }
    this.planStale = false;
    const drawing = buildPlanDrawing(this.planInput(this.level.id, this.showRoofs));
    this.planView.setDrawing(drawing);
    const pictures = this.shownUnderlays().flatMap((u) => underlayCorners(u));
    this.planView.setUnderlayBounds(pictures.length ? boundsOf(pictures) : null);
    this.planDrawing.set(drawing);
  }

  /** What a level's plan is drawn from, as the walls and everything else stand now (roofs overhead if asked). */
  planInput(levelId: string, roofs: boolean): PlanInput {
    const level = this.levels().find((l) => l.id === levelId) ?? this.level;
    const walls = this.levelWalls(level.id);
    const ids = new Set(walls.map((w) => w.id));
    const below = levelBelow(this.levels(), level.id);
    const outlines = this.sync.outlines;
    return {
      walls,
      types: new Map(this.wallTypes().map((t) => [t.id, t])),
      materials: (id) => this.material(id),
      outlines,
      openings: this.openings().filter((o) => ids.has(o.host)),
      cuts: this.sync.cuts,
      rooms: this.roomInfos(level.id),
      blocks: this.blocks().filter((b) => b.level === level.id),
      furniture: this.furniture()
        .filter((f) => f.level === level.id)
        .map((f) => ({
          id: f.id,
          footprint: furnitureFootprint(f),
          strokes: furnitureStrokes(f),
          high: f.elevation >= PLAN_CUT_HEIGHT,
        })),
      stairs: this.stairs()
        .filter((s) => s.level === level.id)
        .flatMap((s) => {
          const geometry = this.sync.stairs.get(s.id)?.geometry;
          return geometry ? [{ id: s.id, geometry }] : [];
        }),
      stairsBelow: below
        ? this.stairs()
            .filter((s) => s.level === below.id)
            .flatMap((s) => {
              const geometry = this.sync.stairs.get(s.id)?.geometry;
              return geometry ? [geometry] : [];
            })
        : [],
      roofs: roofs
        ? this.roofs()
            .filter((r) => r.level === level.id)
            .flatMap((r) => {
              const geometry = this.sync.roofs.get(r.id)?.geometry;
              return geometry ? [{ id: r.id, geometry }] : [];
            })
        : [],
      below: below
        ? this.levelWalls(below.id).flatMap((w) => {
            const outline = outlines.get(w.id);
            return outline ? [outline.polygon] : [];
          })
        : [],
      cutHeight: PLAN_CUT_HEIGHT,
    };
  }

  private setHover(id: string | null): void {
    this.viewport.setHover(id);
    this.hover.set(id);
  }

  togglePerf(): void {
    this.showPerf = !this.showPerf;
    if (!this.showPerf) this.stats.set(null);
    this.viewport.requestRender();
    this.refresh();
  }

  /** Starts a fresh project. Undoable, so nothing is lost by accident. */
  newProject(): void {
    this.stepsPaused = true;
    this.transact("New project", (tx) => {
      for (const e of this.store.all())
        if (isElement(e) || isRoom(e) || isLevel(e) || isDimension(e) || isUnderlay(e) || isModel(e))
          tx.delete(e.id);
      tx.put(createProject({ unitSystem: this.units }));
      tx.put(createLevel({ id: GROUND_LEVEL_ID }));
    });
    this.activeLevel = GROUND_LEVEL_ID;
    this.applyLevelView();
    this.fileHandle = null;
    this.select([]);
    this.viewport.frame();
    this.planView.frame();
    this.showNotice("New project started. Undo brings the previous one back.");
    this.resetSteps();
    this.track({ name: "project.new" });
  }

  // ── Onboarding (ADR 0014) ─────────────────────────────────────

  /**
   * Replaces the project with a sample, as one undo step (like New project): everything else goes and the
   * sample's entities come in, so undo brings back what was there. True if it opened.
   */
  async openSample(id: string): Promise<boolean> {
    const sample = SAMPLES.find((s) => s.id === id);
    if (!sample) return false;
    let entities: HouseEntity[];
    try {
      entities = prepareDocument(parseDocument<HouseEntity>(await loadSample(id), HOUSE_SCHEMA).entities);
    } catch (error) {
      console.error("Couldn't open the sample", error);
      this.showNotice(`Couldn't open the ${sample.name} sample.`, "error");
      return false;
    }
    this.finishToolWork();
    this.tool.cancel?.();
    this.setTool("select");
    this.setSelection([], false);
    this.stepsPaused = true;
    const ids = new Set(entities.map((e) => e.id));
    this.transact(`Open the ${sample.name} sample`, (tx) => {
      for (const e of this.store.all()) if (!ids.has(e.id)) tx.delete(e.id);
      for (const e of entities) tx.put(e);
    });
    this.activeLevel = this.levels()[0]!.id;
    this.applyLevelView();
    this.fileHandle = null;
    // Split already shows the 3D view.
    if (!(sample.view === "3d" && this.viewMode === "split")) this.setViewMode(sample.view);
    this.toggleSunlight(sample.sunlight);
    // The whole house, roof and all, as a first look.
    if (!this.showAllLevels) this.toggleAllLevels();
    if (!this.showRoofs) this.toggleRoofs();
    this.viewport.frame();
    this.planView.frame();
    this.resetSteps();
    this.showNotice(`Opened the ${sample.name} sample. Undo brings back what was there.`);
    this.track({ name: "sample.open", sample: id });
    return true;
  }

  /** Opens the Help dialog on a tab: Start (ways to begin and samples), Shortcuts or Privacy. */
  openHelp(tab: HelpTab = "start"): void {
    this.finishToolWork();
    this.help.set(tab);
  }

  closeHelp(): void {
    this.help.set(null);
  }

  /** Shows or hides the first-steps list, remembering it in the browser. */
  showFirstSteps(on: boolean): void {
    this.firstStepsShown.set(on);
    saveFirstSteps(on);
  }

  /** The six steps to a first house, ticked from the document as it is. */
  firstSteps(): FirstStep[] {
    return firstSteps(this.store.all(), this.exportedOnce);
  }

  /** Calls `listener` with each usage event (ADR 0014); the app decides whether it goes anywhere. */
  onUsage(listener: (event: UsageEvent) => void): () => void {
    this.usageListeners.add(listener);
    return () => this.usageListeners.delete(listener);
  }

  /** What a crash report says about the editor: renderer, view, tool, units and how many of each kind. */
  crashContext(): Record<string, string | number | boolean> {
    const context: Record<string, string | number | boolean> = {
      renderer: this.backend,
      view: this.viewMode,
      tool: this.tool.id,
      units: this.units,
      sunlight: this.sunlight,
    };
    for (const e of this.store.all()) context[e.kind] = ((context[e.kind] as number | undefined) ?? 0) + 1;
    return context;
  }

  private track(event: UsageEvent): void {
    for (const listener of this.usageListeners) listener(event);
  }

  /** Takes the steps the project has now as given, so only steps done from here on are told. */
  private resetSteps(): void {
    this.stepBaseline = new Set(
      this.firstSteps()
        .filter((s) => s.done)
        .map((s) => s.id),
    );
    this.stepsPaused = false;
  }

  /** Tells each first step done here for the first time this session, with the minutes it took. */
  private checkSteps(): void {
    if (this.stepsPaused) return;
    for (const step of this.firstSteps()) {
      if (!step.done || this.stepBaseline.has(step.id) || this.stepsTold.has(step.id)) continue;
      this.stepsTold.add(step.id);
      const minutes = Math.round((performance.now() - this.startedAt) / 6000) / 10;
      this.track({ name: "step", step: step.id, minutes });
    }
  }

  // ── Files ─────────────────────────────────────────────────────

  async saveToFile(saveAs = false): Promise<void> {
    this.finishToolWork();
    const name = this.project.name;
    try {
      const assets = new Map<string, Uint8Array>();
      let missing = 0;
      for (const id of documentAssets(this.store.all())) {
        const bytes = await this.assets.get(id);
        if (bytes) assets.set(id, bytes);
        else missing++;
      }
      if (missing)
        this.showNotice(
          `${plural(missing, "imported file")} couldn't be found, so the file won't have them.`,
          "error",
        );
      const bytes = encodeProject(serialize(this.store, HOUSE_SCHEMA), name, assets);
      const result = await saveFile(bytes, projectFileName(name), saveAs ? null : this.fileHandle);
      if (result.status === "saved") {
        this.fileHandle = result.handle;
        this.showNotice(`Saved to ${result.handle.name}`);
      } else if (result.status === "downloaded") {
        this.showNotice(`Downloaded ${projectFileName(name)}`);
      }
    } catch (error) {
      console.error("Save failed", error);
      this.showNotice("Couldn't save the file.", "error");
    }
  }

  // ── Exports (ADR 0013) ────────────────────────────────────────

  /** Opens the export dialog, on a format if given. */
  openExport(format?: ExportFormat): void {
    this.finishToolWork();
    if (format) this.updateExportSettings({ format });
    this.exportDialog.set(true);
  }

  closeExport(): void {
    this.exportDialog.set(false);
  }

  /** Changes the export dialog's choices, remembering them in the browser. */
  updateExportSettings(change: Partial<ExportSettings>): void {
    const next = { ...this.exportSettings.get(), ...change };
    this.exportSettings.set(next);
    saveExportSettings(next);
  }

  /**
   * Exports the project in a format with the dialog's choices: asks where to save first (browsers show their
   * save dialog only straight after a click), then makes the file. True if a file was saved or downloaded.
   */
  async exportFile(format: ExportFormat = this.exportSettings.get().format): Promise<boolean> {
    if (this.exporting.get()) return false;
    this.finishToolWork();
    const settings = this.exportSettings.get();
    const name = exportFileName(this.project.name, format);
    const type = EXPORT_FILES[format];
    const warnings: string[] = [];
    this.exporting.set(true);
    try {
      const empty = this.exportEmpty(format, settings);
      if (empty) {
        this.showNotice(empty, "error");
        return false;
      }
      const target = await chooseSaveTarget(name, type);
      if (target === "cancelled") return false;
      const bytes = await this.exportBytes(format, settings, warnings);
      const result = await writeSaveTarget(bytes, name, target, type);
      const done = result.status === "saved" ? `Exported ${result.handle.name}` : `Downloaded ${name}`;
      this.showNotice([done, ...warnings].join(". "), warnings.length ? "error" : "info");
      this.track({ name: "export", format, ok: true });
      if (!this.exportedOnce) {
        this.exportedOnce = true;
        saveExported();
        this.checkSteps();
        this.refresh();
      }
      return true;
    } catch (error) {
      console.error("Export failed", error);
      this.showNotice("Couldn't export the file.", "error");
      this.track({ name: "export", format, ok: false });
      return false;
    } finally {
      this.exporting.set(false);
    }
  }

  /** Why there's nothing to export in a format, or null if there is something. */
  private exportEmpty(format: ExportFormat, settings: ExportSettings): string | null {
    if (format === "pdf")
      return this.planSheets(settings.plan) ? null : "There's no plan to export yet: draw some walls first.";
    if (format === "png") return null;
    const levels = settings.model.levels === "active" ? [this.level] : this.levels();
    const ids = new Set(levels.map((l) => l.id));
    const any = this.sync.exportEntries().some((e) => ids.has(e.level));
    return any ? null : "There's nothing to export yet: draw some walls first.";
  }

  private async exportBytes(
    format: ExportFormat,
    settings: ExportSettings,
    warnings: string[],
  ): Promise<Uint8Array> {
    if (format === "pdf") {
      const sheets = this.planSheets(settings.plan)!;
      if (!sheets.fits)
        warnings.push(
          `The plan runs off ${sheets.paper.label} paper at ${scaleLabel(sheets.scale, this.units)}: choose bigger paper or a smaller scale`,
        );
      return encodePlanPdf(sheets, this.project.name, this.units);
    }
    if (format === "png") return this.renderPng(settings.render);
    const m = settings.model;
    const levels = m.levels === "active" ? [this.level] : this.levels();
    const ids = new Set(levels.map((l) => l.id));
    // Imported models show as boxes until they've loaded: wait for them.
    const assets = this.furniture()
      .filter((f) => ids.has(f.level))
      .flatMap((f) => furnitureItem(f.item).model?.asset ?? []);
    await this.modelLibrary.settled(assets);
    const tree = buildExportTree(this.exportLevels(levels, m), {
      materialName: (material) => this.exportMaterialName(material),
      lights: format === "glb" && m.lights,
    });
    return format === "glb"
      ? encodeGlb(tree, this.project.name)
      : encodeObjZip(tree, this.project.name, m.up);
  }

  /** Each level's elements in the scene, walls first, with their names, and its slabs and ceilings. */
  private exportLevels(levels: readonly LevelEntity[], m: ExportSettings["model"]): ExportLevel[] {
    const order = ["Wall", "Opening", "Room", "Stair", "Roof", "Block", "Furniture"];
    const rank = (kind: string) => (order.includes(kind) ? order.indexOf(kind) : order.length);
    const entries = this.sync.exportEntries();
    return levels.map((level) => {
      const elements = entries
        .filter((e) => e.level === level.id && (m.roofs || !e.roof))
        .flatMap((e) => {
          const entity = this.store.get(e.id);
          const object = this.viewport.get(e.id);
          if (!entity || !object || (!m.furniture && isFurniture(entity))) return [];
          const name = "name" in entity && typeof entity.name === "string" ? entity.name : entity.kind;
          return [{ kind: entity.kind, name: isRoom(entity) ? `${name} floor` : name, object }];
        })
        .sort(
          (a, b) => rank(a.kind) - rank(b.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }),
        );
      const slabs = this.sync.levelGroup(level.id);
      return { name: level.name, elements, ...(slabs ? { slabs } : {}) };
    });
  }

  /** A scene material's name for people: a library material by its name, a model's by its file's. */
  private exportMaterialName(material: Material): string {
    const named = material.userData.exportName;
    if (typeof named === "string") return named;
    if (typeof material.userData.glow === "number") return "Lamp diffuser";
    const id = material.name;
    if (!id) return "Material";
    const own = this.store.get(id);
    if (isMaterial(own)) return own.name;
    return libraryMaterial(id)?.name ?? id;
  }

  /** The 3D view rendered as a PNG at the size chosen, without drawing aids or underlays. */
  private async renderPng(r: ExportSettings["render"]): Promise<Uint8Array> {
    const canvas = this.viewport.canvas;
    const size = renderSize(r.size, { width: canvas.clientWidth, height: canvas.clientHeight });
    const underlays = new Set(
      this.store
        .all()
        .filter(isUnderlay)
        .map((u) => this.viewport.get(u.id)),
    );
    const transparent = r.transparent && !this.viewport.sunlit;
    const background = transparent
      ? null
      : getComputedStyle(document.documentElement).getPropertyValue("--viewport-bg").trim() || "#e8ebf0";
    const blob = await this.viewport.renderImage({
      ...size,
      background,
      hide: (node) =>
        underlays.has(node) || (isDrawingAid(node) && (!r.edges || !(node as { isLine?: boolean }).isLine)),
    });
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** The plan sheets a PDF export would print with these choices, or null if no level has a plan to print. */
  planSheets(p: ExportSettings["plan"]): PlanSheets | null {
    const units = this.units;
    const levels: SheetLevel[] = (p.levels === "active" ? [this.level] : this.levels())
      .map((level) => ({
        name: level.name,
        drawing: buildPlanDrawing(this.planInput(level.id, true)),
        rooms: this.roomInfos(level.id).map((r) => ({ name: r.name, area: r.area, label: r.label })),
        dimensions: this.dimensionGeometries(level.id).map((d) => d.geometry),
      }))
      .filter((level) => level.drawing.items.some((item) => item.style !== "under"));
    if (!levels.length) return null;
    const date = new Intl.DateTimeFormat(units === "metric" ? "en-GB" : "en-US", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date());
    return layoutSheets(
      levels,
      { ...p, paper: p.paper ?? defaultPaper(units) },
      { project: this.project.name, units, date, northTurn: northTurn(this.site.north) },
    );
  }

  async openFromFile(): Promise<void> {
    this.finishToolWork();
    if (!this.confirmReplace()) return;
    const file = await openFile().catch((error: unknown) => {
      console.error("Open failed", error);
      this.showNotice("Couldn't open the file.", "error");
      return null;
    });
    if (file) await this.openProject(file, "file");
  }

  /** Whether it's fine to replace the current project: it's empty, or the user says so. */
  private confirmReplace(): boolean {
    return (
      this.elements().length === 0 ||
      window.confirm(
        "Open another project? The current one will be replaced. Save it to a file first to keep it.",
      )
    );
  }

  /** Replaces the document with a project file's, putting its assets in the store first. */
  private async openProject(
    file: { name: string; bytes: Uint8Array; handle: FileSystemFileHandle | null },
    from: "file" | "import",
  ) {
    try {
      const { document, assets } = decodeProject(file.bytes);
      for (const bytes of assets.values()) await this.assets.put(bytes);
      this.finishToolWork();
      this.tool.cancel?.();
      this.setTool("select");
      this.setSelection([], false);
      this.stepsPaused = true;
      this.store.load(prepareDocument(document.entities));
      this.activeLevel = this.levels()[0]!.id;
      this.applyLevelView();
      this.fileHandle = file.handle;
      this.viewport.frame();
      this.planView.frame();
      this.showNotice(`Opened ${file.name}`);
      this.resetSteps();
      this.track({ name: "project.open", from });
    } catch (error) {
      console.error("Open failed", error);
      this.showNotice(
        error instanceof DocumentFormatError ? error.message : "Couldn't open the file.",
        "error",
      );
    }
  }

  // ── Notices ───────────────────────────────────────────────────

  showNotice(
    text: string,
    tone: Notice["tone"] = "info",
    options: { action?: Notice["action"]; duration?: number } = {},
  ): void {
    clearTimeout(this.noticeTimer);
    this.notice.set({
      id: ++this.noticeId,
      text,
      tone,
      ...(options.action ? { action: options.action } : {}),
    });
    const duration = options.duration ?? (tone === "error" ? 6000 : 3000);
    this.noticeTimer = setTimeout(() => this.notice.set(null), duration);
  }

  // ── Internals ─────────────────────────────────────────────────

  private async restore(): Promise<void> {
    let entities: HouseEntity[] = [];
    let text: string | null = null;
    try {
      text = await this.storage.read(AUTOSAVE_KEY);
      if (text) entities = parseDocument<HouseEntity>(JSON.parse(text), HOUSE_SCHEMA).entities;
    } catch (error) {
      console.error("Could not restore autosave", error);
      if (text) await this.storage.write("autosave.unreadable.json", text).catch(() => {});
      this.showNotice("Couldn't restore your last session, so a new project was started.", "error");
    }
    this.store.load(prepareDocument(entities));
    this.activeLevel = this.levels()[0]!.id;
    this.applyLevelView();
    this.applyLighting();
    this.setCursor(this.tool.cursor, true);
    // Pictures nothing uses any more (undo history doesn't outlive a session) are cleared away.
    void collectAssets(this.assets, documentAssets(this.store.all()), ASSET_GRACE_MS).catch(
      (error: unknown) => console.error("Couldn't clear unused assets", error),
    );
    this.autosave = startAutosave(this.store, {
      storage: this.storage,
      key: AUTOSAVE_KEY,
      serialize: () => JSON.stringify(serialize(this.store, HOUSE_SCHEMA)),
      onStateChange: (state, error) => {
        if (state === "error") console.error("Autosave failed", error);
        this.saveState = state;
        this.refresh();
      },
    });
    if (this.elements().length) this.viewport.frame();
    // Fits the restored plan if it's on screen; otherwise it is fitted when it first appears.
    this.planView.frame();
    this.resetSteps();
  }

  private onDocChange(event: ChangeEvent<HouseEntity>): void {
    // Imported models are furniture items for every lookup from here on (ADR 0012).
    if (event.changes.some((c) => isModel(c.before) || isModel(c.after)))
      setImportedModels(this.store.ofKind("Model"));
    this.sync.apply(event.changes);
    if (event.changes.some((c) => isUnderlay(c.before) || isUnderlay(c.after) || isLevel(c.after)))
      this.underlayScene.sync();
    if (event.changes.some((c) => isLevel(c.before) || isLevel(c.after))) {
      // Undo can remove the level being worked on; carry on with the nearest one left.
      if (!isLevel(this.store.get(this.activeLevel))) {
        const was = event.changes.find((c) => c.id === this.activeLevel)?.before;
        const levels = this.levels();
        const elevation = isLevel(was) ? was.elevation : 0;
        const nearest = [...levels].sort(
          (a, b) => Math.abs(a.elevation - elevation) - Math.abs(b.elevation - elevation),
        )[0];
        if (nearest) this.activeLevel = nearest.id;
      }
      this.applyLevelView();
    }
    if (event.changes.some((c) => c.id === PROJECT_ID)) this.applyLighting();
    const remaining = this.selection.filter((id) => this.store.has(id));
    if (remaining.length !== this.selection.length) this.setSelection(remaining, false);
    const hover = this.hover.get();
    if (hover && !this.store.has(hover)) this.setHover(null);
    if (event.source === "commit") this.checkSteps();
    this.refreshPlan();
    this.refresh();
  }

  private onStats(stats: ViewportStats): void {
    if (!this.showPerf) return;
    const now = performance.now();
    if (now - this.lastStatsAt < 250) return;
    this.lastStatsAt = now;
    this.stats.set(stats);
  }

  private buildState(): EditorState {
    return {
      tool: this.tool.id,
      selection: this.selection,
      docVersion: this.store.version,
      canUndo: this.store.canUndo,
      canRedo: this.store.canRedo,
      undoLabel: this.store.undoLabel,
      redoLabel: this.store.redoLabel,
      saveState: this.saveState,
      showPerf: this.showPerf,
      activeLevel: this.activeLevel,
      showAllLevels: this.showAllLevels,
      viewMode: this.viewMode,
      showRoofs: this.showRoofs,
      sunlight: this.sunlight,
      showUnderlays: this.showUnderlays,
    };
  }

  private refresh(): void {
    this.state.set(this.buildState());
  }

  /** Pointer input from one view. Presses a tool claims stop there; others reach the view's camera. */
  private attachInput(view: EditorView): void {
    const host = view.host;

    // Capture phase, so a tool can claim the press before the camera controls see it.
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || this.pointer) return;
      this.useView(view);
      const captured = this.tool.onPointerDown?.(toPointer(e)) ?? false;
      this.pointer = { id: e.pointerId, view, x: e.clientX, y: e.clientY, captured, moved: false };
      if (captured) {
        view.setControlsEnabled(false);
        host.setPointerCapture(e.pointerId);
        e.stopPropagation();
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = this.pointer;
      if (p && p.id !== e.pointerId) return;
      if (!p) this.useView(view);
      if (p && !p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > CLICK_SLOP) p.moved = true;
      this.pendingMove = e;
      if (!this.moveFrame) this.moveFrame = requestAnimationFrame(() => this.processMove());
    };
    const onUp = (e: PointerEvent) => {
      const p = this.pointer;
      if (!p || p.id !== e.pointerId) return;
      this.processMove();
      this.pointer = null;
      if (p.captured) {
        this.tool.onDragEnd?.(toPointer(e));
        view.setControlsEnabled(true);
        if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
      } else if (!p.moved) {
        this.tool.onClick?.(toPointer(e));
      }
    };
    const onCancel = (e: PointerEvent) => {
      const p = this.pointer;
      if (!p || p.id !== e.pointerId) return;
      this.pointer = null;
      if (p.captured) {
        this.tool.cancel?.();
        view.setControlsEnabled(true);
      }
    };
    const onLeave = () => {
      if (this.pointer) return;
      this.lastHover = null;
      this.cursor.set(null);
      this.setHover(null);
      this.tool.onHover?.(null);
    };
    const onContextMenu = (e: Event) => e.preventDefault();
    // Catalog cards dragged onto the view: the furniture tool shows the piece and places it on drop.
    const carriesFurniture = (e: DragEvent) => e.dataTransfer?.types.includes(FURNITURE_DRAG_TYPE) ?? false;
    // Files dragged onto the view: pictures and PDFs become underlays where they're dropped.
    const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (e: DragEvent) => {
      if (carriesFiles(e)) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        return;
      }
      if (!carriesFurniture(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      this.furnitureDragOver(view, e.clientX, e.clientY, e.altKey);
    };
    const onDragLeave = (e: DragEvent) => {
      if (carriesFurniture(e) && !host.contains(e.relatedTarget as Node | null)) this.furnitureDragLeave();
    };
    const onDrop = (e: DragEvent) => {
      if (carriesFiles(e)) {
        e.preventDefault();
        const files = [...(e.dataTransfer?.files ?? [])];
        const ground = view.groundAt(e.clientX, e.clientY, this.elevation);
        this.useView(view);
        void this.importFiles(files, ground ? [Math.round(ground[0]), Math.round(ground[1])] : undefined);
        return;
      }
      if (!carriesFurniture(e)) return;
      e.preventDefault();
      this.dropFurniture(view, e.clientX, e.clientY, e.altKey);
    };
    host.addEventListener("dragover", onDragOver);
    host.addEventListener("dragleave", onDragLeave);
    host.addEventListener("drop", onDrop);
    this.disposers.push(() => {
      host.removeEventListener("dragover", onDragOver);
      host.removeEventListener("dragleave", onDragLeave);
      host.removeEventListener("drop", onDrop);
    });

    host.addEventListener("pointerdown", onDown, { capture: true });
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerup", onUp);
    host.addEventListener("pointercancel", onCancel);
    host.addEventListener("pointerleave", onLeave);
    host.addEventListener("contextmenu", onContextMenu);
    this.disposers.push(() => {
      host.removeEventListener("pointerdown", onDown, { capture: true });
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerup", onUp);
      host.removeEventListener("pointercancel", onCancel);
      host.removeEventListener("pointerleave", onLeave);
      host.removeEventListener("contextmenu", onContextMenu);
    });
  }

  /** Makes a view the one tools take input from. */
  private useView(view: EditorView): void {
    if (this.view === view) return;
    this.view = view;
    this.setCursor(this.tool.cursor);
  }

  /** Handles the latest pointer move once per frame. */
  private processMove(): void {
    cancelAnimationFrame(this.moveFrame);
    cancelAnimationFrame(this.moveLoop);
    this.moveFrame = 0;
    const e = this.pendingMove;
    this.pendingMove = null;
    if (!e) return;
    const p = toPointer(e);
    if (this.pointer?.captured) {
      this.tool.onDrag?.(p);
    } else if (!this.pointer?.moved) {
      // Hover feedback, skipped while orbiting or panning.
      const picks = this.tool.id === "select" || this.tool.id === "paint";
      const hit = picks ? this.pick(e.clientX, e.clientY) : null;
      this.setHover(hit?.id ?? null);
      this.lastHover = p;
      this.tool.onHover?.(p);
    }
    this.cursor.set(this.view.groundAt(e.clientX, e.clientY, this.elevation));
  }

  /** Shift and Alt change snapping; re-run hover so the preview reacts without moving the mouse. */
  private onModifierChange(e: KeyboardEvent): void {
    if (e.key !== "Shift" && e.key !== "Alt") return;
    if (!this.lastHover || this.pointer) return;
    this.lastHover = { ...this.lastHover, shift: e.shiftKey, alt: e.altKey };
    this.tool.onHover?.(this.lastHover);
  }

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.moveFast = e.shiftKey;
    this.heldMoves.delete(e.code);
    this.onModifierChange(e);
  };

  /**
   * Starts moving the view under the pointer while a movement key is held, frame by frame, until every
   * movement key is let go (or the window loses focus).
   */
  private holdMove(code: string): void {
    this.heldMoves.add(code);
    if (this.moveLoop) return;
    let last = performance.now();
    const step = (now: number) => {
      if (!this.heldMoves.size) {
        this.moveLoop = 0;
        return;
      }
      // Clamped, so a stalled frame doesn't jump the view.
      const seconds = Math.min(0.05, (now - last) / 1000) * (this.moveFast ? 3 : 1);
      last = now;
      let [forward, right, up] = [0, 0, 0];
      for (const held of this.heldMoves) {
        const [f, r, u] = MOVE_KEYS[held] ?? [0, 0, 0];
        forward += f;
        right += r;
        up += u;
      }
      // Diagonals go no faster than straight.
      const across = Math.hypot(forward, right);
      if (across > 1) [forward, right] = [forward / across, right / across];
      if (forward || right || up) {
        this.view.fly(forward, right, up, seconds);
        // Previews under a still pointer follow the ground that moved under it.
        if (this.lastHover && !this.pointer) this.tool.onHover?.(this.lastHover);
      }
      this.moveLoop = requestAnimationFrame(step);
    };
    this.moveLoop = requestAnimationFrame(step);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (isEditable(e.target, e.key)) return;
    // The export and Help dialogs have the keyboard while they're open.
    if (this.exportDialog.get() || this.help.get()) return;
    this.onModifierChange(e);
    if (this.tool.onKeyDown?.(e)) {
      e.preventDefault();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod) {
      const actions: Record<string, () => void> = {
        z: () => (e.shiftKey ? this.redo() : this.undo()),
        y: () => this.redo(),
        s: () => void this.saveToFile(e.shiftKey),
        o: () => void this.openFromFile(),
        e: () => this.openExport(),
        a: () => this.selectAll(),
      };
      const action = actions[key];
      if (action) {
        e.preventDefault();
        action();
      }
      return;
    }
    if (e.altKey) {
      if (e.key === "Alt") e.preventDefault(); // keep the browser menu from taking focus
      return;
    }
    this.moveFast = e.shiftKey;
    if (MOVE_KEYS[e.code]) {
      e.preventDefault();
      this.holdMove(e.code);
      return;
    }
    const step = e.shiftKey ? 10 : 100;
    const actions: Record<string, () => void> = {
      v: () => this.setTool("select"),
      l: () => this.setTool("wall"),
      b: () => this.setTool("block"),
      o: () => this.setTool("door"),
      n: () => this.setTool("window"),
      m: () => this.setTool("dimension"),
      r: () => this.setTool("roof"),
      t: () => this.setTool("stair"),
      k: () => this.setTool("paint"),
      i: () => this.setTool("furniture"),
      " ": () => {
        const pieces = this.selectedFurniture();
        if (pieces.length) this.turnFurniture(pieces.map((f) => f.id));
      },
      p: () => this.togglePlan(),
      f: () => this.frame(),
      "?": () => this.openHelp("shortcuts"),
      pageup: () => this.stepLevel(1),
      pagedown: () => this.stepLevel(-1),
      escape: () => this.escape(),
      delete: () => this.deleteSelection(),
      backspace: () => this.deleteSelection(),
      arrowleft: () => this.nudge(-step, 0),
      arrowright: () => this.nudge(step, 0),
      arrowup: () => this.nudge(0, step),
      arrowdown: () => this.nudge(0, -step),
    };
    const action = actions[key];
    if (action) {
      e.preventDefault();
      action();
    }
  };

  private attachLifecycle(): void {
    const flush = () => void this.autosave?.flush();
    const onVisibility = () => document.visibilityState === "hidden" && flush();
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => {
      const { gridColor, gridMajorColor } = gridColors();
      this.viewport.setGridColors(gridColor, gridMajorColor);
      this.underlayScene.setLineColor(cssVar("--plan-thin", "#8a93a3"));
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    scheme.addEventListener("change", onScheme);
    this.disposers.push(() => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      scheme.removeEventListener("change", onScheme);
    });
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    void this.autosave?.flush();
    this.autosave?.stop();
    clearTimeout(this.noticeTimer);
    cancelAnimationFrame(this.moveFrame);
    this.tool.deactivate?.();
    this.sync.dispose();
    this.underlayScene.dispose();
    this.images.dispose();
    this.drawings.dispose();
    this.sceneView.detach();
    this.planView.dispose();
    this.viewport.dispose();
  }
}

/** A wall found in an underlay, in the plan: a drawing's, or a picture's with open passages too. */
type FoundOpeningIn = Omit<FoundOpening, "category"> & {
  readonly category: FoundOpening["category"] | "passage";
};
interface FoundWallIn {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thickness: number;
  readonly openings: readonly FoundOpeningIn[];
}

/** The opening type a found door, window or passage is made in. */
function foundOpeningType(o: FoundOpeningIn) {
  return openingType(
    o.category === "window"
      ? DEFAULT_OPENING_TYPE.window
      : o.category === "passage"
        ? "door-passage"
        : o.double
          ? "door-double"
          : DEFAULT_OPENING_TYPE.door,
  );
}

/**
 * Whether a found wall lies along a wall already drawn: the same line, within `near` mm, over half its
 * length.
 */
function coincides(existing: WallLine, wall: WallLine, near: number): boolean {
  const length = distance(existing.start, existing.end);
  const other = distance(wall.start, wall.end);
  if (length < 1e-6 || other < 1e-6) return false;
  const d: Vec2 = [
    (existing.end[0] - existing.start[0]) / length,
    (existing.end[1] - existing.start[1]) / length,
  ];
  const off = (p: Vec2) => Math.abs((p[0] - existing.start[0]) * d[1] - (p[1] - existing.start[1]) * d[0]);
  if (off(wall.start) > near || off(wall.end) > near) return false;
  const along = (p: Vec2) => (p[0] - existing.start[0]) * d[0] + (p[1] - existing.start[1]) * d[1];
  const [a, b] = [along(wall.start), along(wall.end)].sort((x, y) => x - y) as [number, number];
  return Math.min(b, length) - Math.max(a, 0) >= 0.5 * other;
}

/**
 * Whether a wall's outside is on its left: a point just past its right face is enclosed by walls (rays four
 * ways all hit one) and a point just past its left face isn't.
 */
function outsideOnLeft(wall: WallEntity, walls: readonly WallLine[]): boolean {
  const length = distance(wall.start, wall.end);
  if (length < 1e-6) return false;
  const n: Vec2 = [-(wall.end[1] - wall.start[1]) / length, (wall.end[0] - wall.start[0]) / length];
  const mid: Vec2 = [(wall.start[0] + wall.end[0]) / 2, (wall.start[1] + wall.end[1]) / 2];
  const reach = wall.thickness / 2 + 300;
  const enclosed = (p: Vec2) =>
    (
      [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as Vec2[]
    ).every((dir) =>
      walls.some((w) => {
        const e: Vec2 = [w.end[0] - w.start[0], w.end[1] - w.start[1]];
        const denom = dir[0] * e[1] - dir[1] * e[0];
        if (Math.abs(denom) < 1e-12) return false;
        const q: Vec2 = [w.start[0] - p[0], w.start[1] - p[1]];
        const s = (q[0] * e[1] - q[1] * e[0]) / denom;
        const t = (q[0] * dir[1] - q[1] * dir[0]) / denom;
        return s > 0 && t >= 0 && t <= 1;
      }),
    );
  const left: Vec2 = [mid[0] + n[0] * reach, mid[1] + n[1] * reach];
  const right: Vec2 = [mid[0] - n[0] * reach, mid[1] - n[1] * reach];
  return enclosed(right) && !enclosed(left);
}

/**
 * The openings found in a drawing's wall, moved onto a wall already drawn along it: offsets along its
 * reference line, hinge and swing turned if it runs the other way. Leaves out any that wouldn't fit on it or
 * would overlap an opening it has.
 */
function openingsOnto(
  host: WallEntity,
  wall: { start: Vec2; end: Vec2; openings: readonly FoundOpeningIn[] },
  openings: readonly OpeningEntity[],
): FoundOpeningIn[] {
  const length = distance(host.start, host.end);
  const u: Vec2 = [(host.end[0] - host.start[0]) / length, (host.end[1] - host.start[1]) / length];
  const foundLength = distance(wall.start, wall.end);
  const w: Vec2 = [(wall.end[0] - wall.start[0]) / foundLength, (wall.end[1] - wall.start[1]) / foundLength];
  const reversed = u[0] * w[0] + u[1] * w[1] < 0;
  const taken = openings
    .filter((o) => o.host === host.id)
    .map((o) => [o.offset - o.width / 2, o.offset + o.width / 2]);
  const out: FoundOpeningIn[] = [];
  for (const o of wall.openings) {
    const centre: Vec2 = [wall.start[0] + w[0] * o.offset, wall.start[1] + w[1] * o.offset];
    const offset = (centre[0] - host.start[0]) * u[0] + (centre[1] - host.start[1]) * u[1];
    const [a, b] = [offset - o.width / 2, offset + o.width / 2];
    if (a < 0 || b > length || taken.some(([c, d]) => a < d! + 50 && b > c! - 50)) continue;
    taken.push([a, b]);
    out.push({
      ...o,
      offset,
      ...(reversed
        ? { hinge: o.hinge === "start" ? "end" : "start", side: o.side === "left" ? "right" : "left" }
        : {}),
    });
  }
  return out;
}
