import {
  bestAvailableStorage,
  createId,
  DocStore,
  DocumentFormatError,
  parseDocument,
  serialize,
  startAutosave,
  type Autosave,
  type ChangeEvent,
  type CommitOptions,
  type Command,
  type KeyValueStorage,
  type SaveState,
  type Transaction,
} from "@keystone/doc-model";
import {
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
  dot,
  fromAngle,
  intersectPolygons,
  regionArea,
  scale,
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
import { furnitureItem } from "../domain/furnitureCatalog";
import {
  EXPOSURE_LIMITS,
  LAMP_LIMITS,
  lampsOn,
  lightingOf,
  siteAt,
  siteOf,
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
import { DEFAULT_OPENING_TYPE, openingType, type OpeningCategory } from "../domain/openingTypes";
import { buildPlanDrawing, EMPTY_PLAN, PLAN_CUT_HEIGHT, type PlanDrawing } from "../domain/planDrawing";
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
import { planRooms, reconcileRooms } from "../domain/rooms";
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
  createProject,
  createRoof,
  createStair,
  createWallType,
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
  type FurnitureLight,
  type HouseEntity,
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
  type Vec3,
  type WallEntity,
  type WallSide,
  type WallTypeEntity,
} from "../domain/schema";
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
  planEndpointMove,
  planWallMove,
  solveWallGraph,
  solveWalls,
  wallAngle,
  type Endpoint,
  type WallLine,
} from "../domain/walls";
import { Signal } from "../lib/signal";
import { openFile, saveFile } from "../project/files";
import { decodeProject, encodeProject, projectFileName } from "../project/hsproj";
import { drawStep, type UnitSystem } from "../units";
import { hitsDimension, layoutDimension } from "./dimensionLayout";
import { dimensionTargets, type DimensionTargets } from "./dimensionSnap";
import { centreForGap, gapDims, hostContext } from "./openingPlacement";
import type { DimOverlay, DrawOverlay } from "./overlay";
import { PlanView } from "./planView";
import { SceneSync, type RoofInfo, type RoomInfo, type StairInfo } from "./sceneSync";
import { snapPoint, type SnapResult } from "./snapping";
import {
  BlockTool,
  DimensionTool,
  FURNITURE_SNAP_PX,
  FurnitureTool,
  OpeningTool,
  PaintTool,
  RoofTool,
  SelectTool,
  StairTool,
  WallTool,
  type FurnitureToolSettings,
  type OpeningToolSettings,
  type RoofToolSettings,
  type StairToolSettings,
  type Tool,
  type ToolId,
  type ToolPointer,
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

const AUTOSAVE_KEY = "autosave.json";
/** Pointer travel (px) below which a press counts as a click, not a drag. */
const CLICK_SLOP = 4;
/** How close (px) the pointer must be to a wall end handle to grab it. */
const HANDLE_PX = 10;
/** How far (mm) two pieces' heights must overlap for one to stand beside the other when placed. */
const NEIGHBOUR_OVERLAP = 50;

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
}

export interface Notice {
  id: number;
  text: string;
  tone: "info" | "error";
}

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

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT");

const cssVar = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** Grid colours from the theme tokens. The canvas itself is transparent over --viewport-bg. */
const gridColors = () => ({
  gridColor: cssVar("--viewport-grid", "#9aa3b2"),
  gridMajorColor: cssVar("--viewport-grid-major", "#7d8796"),
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "door", "window" or "opening" for a set of openings. */
function openingNoun(openings: readonly OpeningEntity[]): string {
  const categories = new Set(openings.map((o) => openingType(o.typeId).category));
  return categories.size === 1 ? [...categories][0]! : "opening";
}

/** What to call a set of elements in an undo label: "wall", "door", "object"… */
function elementNoun(elements: readonly (ElementEntity | DimensionEntity)[]): string {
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
  private sunlight = loadSunlight();
  private autosave: Autosave | null = null;
  private fileHandle: FileSystemFileHandle | null = null;
  private readonly sync: SceneSync;
  private readonly disposers: (() => void)[] = [];
  private pointer: PointerSession | null = null;
  private pendingMove: PointerEvent | null = null;
  private lastHover: ToolPointer | null = null;
  private moveFrame = 0;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private noticeId = 0;
  private lastStatsAt = 0;

  /** Creates the editor with its 3D viewport in `sceneHost` and its plan view in `planHost`. */
  static async create(sceneHost: HTMLElement, planHost: HTMLElement): Promise<Editor> {
    const viewport = await Viewport.create(sceneHost, gridColors());
    const editor = new Editor(viewport, planHost, bestAvailableStorage("house-studio:"));
    await editor.restore();
    return editor;
  }

  private constructor(
    readonly viewport: Viewport,
    planHost: HTMLElement,
    private readonly storage: KeyValueStorage,
  ) {
    this.backend = viewport.backend;
    this.storageName = storage.name;
    this.sceneView = new SceneView(viewport);
    this.planView = new PlanView(planHost);
    this.view = this.viewMode === "plan" ? this.planView : this.sceneView;
    this.sync = new SceneSync(viewport, {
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
    });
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
    };
    this.tool = this.tools.select;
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

  /** Where each dimension on the active level is drawn, with its ends where their walls are now. */
  dimensionGeometries(): { dim: DimensionEntity; geometry: DimensionGeometry }[] {
    const dims = this.dimensions();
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
    // Placing openings or furniture, or painting, shows the tool's settings, not whatever was selected.
    if (id === "door" || id === "window" || id === "paint" || id === "furniture")
      this.setSelection([], false);
    // Roofs being added should be seen.
    if (id === "roof" && !this.showRoofs) this.toggleRoofs();
    this.tool.activate?.();
    this.setCursor(this.tool.cursor, true);
    this.setHover(null);
    if (this.lastHover) this.tool.onHover?.(this.lastHover);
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
    options: { walls: readonly WallEntity[]; points?: readonly Vec2[]; anchor?: Vec2 | null },
  ): SnapResult | null {
    const view = this.view;
    const base = this.elevation;
    return snapPoint({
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
    });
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
      const slots = furnitureItem(entity.item).slots;
      const slot: FinishSlot = hit.part === "trim" && slots.trim ? "trim" : "main";
      const spec = slot === "trim" ? slots.trim! : slots.main;
      return single(slot, `${entity.name}, ${spec.label.toLowerCase()}`);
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
    if (patch.elevation !== undefined && !(patch.elevation >= 0)) return false;
    if (patch.name !== undefined && !patch.name.trim()) return false;
    this.transact(
      label,
      (tx) => pieces.forEach((f) => tx.update(f.id, patch)),
      mergeKey ? { mergeKey } : undefined,
    );
    return true;
  }

  /** Changes width, depth or height of pieces, each keeping its other sizes. */
  resizeFurniture(ids: readonly string[], axis: 0 | 1 | 2, value: number): boolean {
    if (!(value >= MIN_FURNITURE_SIZE)) return false;
    const pieces = ids.map((id) => this.store.get(id)).filter(isFurniture);
    if (!pieces.length) return false;
    const name = ["width", "depth", "height"][axis];
    this.transact(`Change furniture ${name}`, (tx) =>
      pieces.forEach((f) => {
        const size = [...f.size] as [number, number, number];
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
        const finishes = { ...(f.finishes ?? {}) };
        if (!catalog.slots.trim) delete finishes.trim;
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

  /** Where the sun is for the site and moment, and when it rises and sets that day. */
  sunState(): SunState {
    return sunState(this.site, this.lighting);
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
    const settings: SunLighting = {
      direction: sun.direction,
      altitude: sun.altitude,
      sky: lighting.sky,
      exposure: lighting.exposure,
      interior: lampsOn(lighting.interior, sun.altitude),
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
    const level = this.level;
    const walls = this.levelWalls(level.id);
    const ids = new Set(walls.map((w) => w.id));
    const below = levelBelow(this.levels(), level.id);
    const outlines = this.sync.outlines;
    const drawing = buildPlanDrawing({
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
      roofs: this.showRoofs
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
    });
    this.planView.setDrawing(drawing);
    this.planDrawing.set(drawing);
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
    this.transact("New project", (tx) => {
      for (const e of this.store.all())
        if (isElement(e) || isRoom(e) || isLevel(e) || isDimension(e)) tx.delete(e.id);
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
  }

  // ── Files ─────────────────────────────────────────────────────

  async saveToFile(saveAs = false): Promise<void> {
    this.finishToolWork();
    const name = this.project.name;
    try {
      const bytes = encodeProject(serialize(this.store, HOUSE_SCHEMA), name);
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

  async openFromFile(): Promise<void> {
    this.finishToolWork();
    if (
      this.elements().length > 0 &&
      !window.confirm(
        "Open another project? The current one will be replaced. Save it to a file first to keep it.",
      )
    ) {
      return;
    }
    try {
      const file = await openFile();
      if (!file) return;
      const { document } = decodeProject(file.bytes);
      this.finishToolWork();
      this.tool.cancel?.();
      this.setSelection([], false);
      this.store.load(prepareDocument(document.entities));
      this.activeLevel = this.levels()[0]!.id;
      this.applyLevelView();
      this.fileHandle = file.handle;
      this.viewport.frame();
      this.planView.frame();
      this.showNotice(`Opened ${file.name}`);
    } catch (error) {
      console.error("Open failed", error);
      this.showNotice(
        error instanceof DocumentFormatError ? error.message : "Couldn't open the file.",
        "error",
      );
    }
  }

  // ── Notices ───────────────────────────────────────────────────

  showNotice(text: string, tone: Notice["tone"] = "info"): void {
    clearTimeout(this.noticeTimer);
    this.notice.set({ id: ++this.noticeId, text, tone });
    this.noticeTimer = setTimeout(() => this.notice.set(null), tone === "error" ? 6000 : 3000);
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
  }

  private onDocChange(event: ChangeEvent<HouseEntity>): void {
    this.sync.apply(event.changes);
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
    const onDragOver = (e: DragEvent) => {
      if (!carriesFurniture(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      this.furnitureDragOver(view, e.clientX, e.clientY, e.altKey);
    };
    const onDragLeave = (e: DragEvent) => {
      if (carriesFurniture(e) && !host.contains(e.relatedTarget as Node | null)) this.furnitureDragLeave();
    };
    const onDrop = (e: DragEvent) => {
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
    if (isEditable(e.target)) return;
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
    this.sceneView.detach();
    this.planView.dispose();
    this.viewport.dispose();
  }
}
