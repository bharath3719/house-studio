import type { Transaction } from "@keystone/doc-model";
import type { ModelPoint } from "@keystone/engine-3d";
import {
  add,
  angleOf,
  distance,
  equals,
  fromAngle,
  normalize,
  scale,
  signedArea,
  sub,
  type Vec2,
} from "@keystone/geometry";
import { offsetThrough } from "../domain/dimensions";
import { footprintAt, quarterTurn, type FurniturePlacement } from "../domain/furniture";
import { furnitureItem, type FurnitureCategory } from "../domain/furnitureCatalog";
import { furnitureMesh } from "../domain/furnitureModel";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
} from "three";
import { faceOffset, openingExtent, openingPlacement, sideAt, toLocal, toWorld } from "../domain/openings";
import { openingNamePrefix, openingType, type OpeningCategory } from "../domain/openingTypes";
import { blockFootprint } from "../domain/planDrawing";
import { roofGeometry, roofMesh, type RoofShapeName } from "../domain/roofs";
import { stairGeometry, stairMesh, stairRise } from "../domain/stairs";
import { underlayContains } from "../domain/underlays";
import {
  createBlock,
  createDimension,
  createOpening,
  createWall,
  isDimension,
  isElement,
  isFurniture,
  isOpening,
  isRoof,
  isRoom,
  isUnderlay,
  isWall,
  MIN_WALL_LENGTH,
  nextName,
  type DimensionAnchor,
  type DimensionEntity,
  type FurnitureEntity,
  type HouseEntity,
  type OpeningEntity,
  type StairShape,
  type UnderlayEntity,
  type Vec3,
  type WallEntity,
  type WallJustify,
  type WallSide,
} from "../domain/schema";
import { levelBelow } from "../domain/levels";
import {
  crossingsAlong,
  endsWithin,
  JOIN_TOLERANCE,
  planEndpointMove,
  planWallMove,
  wallLength,
  type WallLine,
} from "../domain/walls";
import { drawStep, formatLength, parseLength, parseSegmentEntry, snap } from "../units";
import type { Editor } from "./Editor";
import {
  centreForGap,
  gapDims,
  hostContext,
  nearerLimit,
  placeOpening,
  type HostContext,
  type Placement,
} from "./openingPlacement";
import { snapDimension, type DimensionSnap } from "./dimensionSnap";
import { createUnitBlockGeometry } from "./sceneSync";
import type { DimOverlay } from "./overlay";
import { reviewItemAt, reviewShapes, type ReviewItem } from "./planRecognition";
import type { SnapResult } from "./snapping";

export type ToolId =
  | "select"
  | "wall"
  | "block"
  | "door"
  | "window"
  | "dimension"
  | "roof"
  | "stair"
  | "paint"
  | "furniture"
  | "underlay"
  | "review";

export interface ToolPointer {
  clientX: number;
  clientY: number;
  shift: boolean;
  alt: boolean;
}

/**
 * Settings applied to newly drawn walls. A thickness other than the type's draws them with a variant
 * of the type, made when the first such wall is drawn.
 */
export interface WallToolSettings {
  typeId: string;
  thickness: number;
  height: number;
  justify: WallJustify;
}

/** Type and size for newly placed doors or windows. */
export interface OpeningToolSettings {
  typeId: string;
  width: number;
  height: number;
  sill: number;
}

/** Shape and settings for newly added roofs. Pitch is in radians. */
export interface RoofToolSettings {
  shape: RoofShapeName;
  pitch: number;
  overhang: number;
  thickness: number;
}

/** The catalog item the furniture tool places, and its turn when placed away from walls (radians). */
export interface FurnitureToolSettings {
  item: string;
  rotation: number;
  /** The catalog category shown, or null for all. */
  category: FurnitureCategory | null;
}

/** Shape and sizes for newly added stairs. Risers follow from the level's height. */
export interface StairToolSettings {
  shape: StairShape;
  width: number;
  going: number;
  gap: number;
}

/**
 * What the status line shows for a tool (docs/DESIGN.md): the next step in a few words, and the keys
 * that change what a click does, shown as key chips. How each gesture works is Help's job.
 */
export interface ToolHint {
  readonly step: string;
  readonly keys: readonly (readonly [key: string, action: string])[];
}

/**
 * A tool is a small state machine driven by the editor's pointer handling.
 * Returning true from `onPointerDown` captures the drag (the camera stays still);
 * otherwise a drag orbits the camera and a short press arrives as `onClick`.
 */
export interface Tool {
  readonly id: ToolId;
  readonly cursor: string;
  readonly hint: ToolHint;
  activate?(): void;
  deactivate?(): void;
  onPointerDown?(p: ToolPointer): boolean;
  onDrag?(p: ToolPointer): void;
  onDragEnd?(p: ToolPointer): void;
  onClick?(p: ToolPointer): void;
  onHover?(p: ToolPointer | null): void;
  /** A key press outside text fields. Return true to consume it before editor shortcuts run. */
  onKeyDown?(e: KeyboardEvent): boolean;
  /** Escape or interruption. Returns true if there was something to cancel. */
  cancel?(): boolean;
  /** Undo inside the tool's own work in progress (e.g. the last corner). Returns true if handled. */
  undoStep?(): boolean;
  /** Commits work in progress. Called before any other edit and when the tool is left. */
  finish?(): void;
}

/** Movement snap step in mm: Alt = free (1 mm), Shift = 100 mm, default 10 mm. */
const moveStep = (p: ToolPointer) => (p.alt ? 1 : p.shift ? 100 : 10);
/** Pointer travel (px) before a press on an object becomes a drag. */
const DRAG_START_PX = 3;
/** How close (px) to the middle between corners an opening snaps to it. */
const CENTRE_SNAP_PX = 12;

/** Deletes walls an edit has shrunk to nothing (and their openings), so they don't linger invisibly. */
function dropCollapsedWalls(editor: Editor, tx: Transaction<HouseEntity>, ids: Iterable<string>): void {
  const collapsed = [...ids].filter((id) => {
    const wall = tx.get(id);
    return isWall(wall) && wallLength(wall) < MIN_WALL_LENGTH;
  });
  if (collapsed.length) editor.deleteWithOpenings(tx, collapsed);
}

/**
 * Keeps openings on walls that are being dragged. Each frame applies the planned offsets and puts
 * back any opening that no longer needs to move.
 */
class OpeningFollow {
  private readonly original: Map<string, number>;
  private readonly moved = new Set<string>();

  constructor(
    private readonly plan: (patches: ReadonlyMap<string, Partial<WallEntity>>) => Map<string, number>,
    openings: readonly OpeningEntity[],
  ) {
    this.original = new Map(openings.map((o) => [o.id, o.offset]));
  }

  apply(tx: Transaction<HouseEntity>, lines: ReadonlyMap<string, WallLine>): void {
    const offsets = this.plan(lines);
    for (const id of [...this.moved]) {
      if (offsets.has(id)) continue;
      tx.update(id, { offset: this.original.get(id)! });
      this.moved.delete(id);
    }
    for (const [id, offset] of offsets) {
      tx.update(id, { offset });
      this.moved.add(id);
    }
  }
}

/** Placement options for openings near a point on a wall. */
function placementOptions(editor: Editor, ctx: HostContext, along: number, z: number, p: ToolPointer) {
  return {
    step: drawStep(editor.units),
    centreTolerance: CENTRE_SNAP_PX * editor.mmPerPixel(ctx.wall, along, z),
    free: p.alt,
  };
}

interface MoveDrag {
  kind: "move";
  startX: number;
  startY: number;
  start: ModelPoint;
  elevation: number;
  blocks: Map<string, Vec3>;
  stairs: Map<string, Vec2>;
  furniture: Map<string, Vec2>;
  walls: ((delta: Vec2) => Map<string, WallLine>) | null;
  follow: OpeningFollow;
  touched: Set<string>;
  tx: Transaction<HouseEntity> | null;
}

interface EndpointDrag {
  kind: "endpoint";
  startX: number;
  startY: number;
  wallId: string;
  /** The wall's other end, which stays put. */
  anchor: Vec2;
  plan: (point: Vec2) => Map<string, WallLine>;
  follow: OpeningFollow;
  /** Walls meeting at the dragged point; they must not snap to themselves. */
  moving: Set<string>;
  touched: Set<string>;
  tx: Transaction<HouseEntity> | null;
}

/** Moving a dimension's line nearer to or further from what it measures. */
interface DimensionDrag {
  kind: "dimension";
  startX: number;
  startY: number;
  dim: DimensionEntity;
  /** Its measured start as drawn when the drag began (its anchors don't move during the drag). */
  from: Vec2;
  /** Offset from the dimension line to where it was grabbed. */
  grab: number;
  tx: Transaction<HouseEntity> | null;
}

/** Dragging one piece of furniture: it snaps against walls and into corners as it goes. */
interface FurnitureDrag {
  kind: "furniture";
  startX: number;
  startY: number;
  piece: FurnitureEntity;
  /** Where the press landed on the level's floor plane. */
  start: Vec2;
  tx: Transaction<HouseEntity> | null;
}

/** Dragging the selected underlay by a press inside it where nothing else could be dragged. */
interface UnderlayDrag {
  kind: "underlay";
  startX: number;
  startY: number;
  underlay: UnderlayEntity;
  start: Vec2;
  tx: Transaction<HouseEntity> | null;
}

/** Sliding a door or window along its wall. */
interface OpeningDrag {
  kind: "opening";
  startX: number;
  startY: number;
  opening: OpeningEntity;
  ctx: HostContext;
  elevation: number;
  /** Where the press landed along the wall. */
  startAlong: number;
  label: string;
  tx: Transaction<HouseEntity> | null;
}

export class SelectTool implements Tool {
  readonly id = "select";
  readonly cursor = "default";
  readonly hint: ToolHint = {
    step: "Click to select, drag to move",
    keys: [
      ["Shift", "100 mm steps"],
      ["Alt", "Free"],
    ],
  };
  private drag: MoveDrag | EndpointDrag | OpeningDrag | DimensionDrag | FurnitureDrag | UnderlayDrag | null =
    null;

  constructor(private readonly editor: Editor) {}

  onPointerDown(p: ToolPointer): boolean {
    const { store } = this.editor;
    const handle = this.editor.wallHandleAt(p.clientX, p.clientY);
    if (handle) {
      const walls = store.ofKind("Wall");
      const wall = walls.find((w) => w.id === handle.wallId)!;
      const onLevel = walls.filter((w) => w.level === wall.level);
      const point = wall[handle.endpoint];
      const moving = new Set(
        onLevel
          .filter(
            (w) => distance(w.start, point) <= JOIN_TOLERANCE || distance(w.end, point) <= JOIN_TOLERANCE,
          )
          .map((w) => w.id),
      );
      this.drag = {
        kind: "endpoint",
        startX: p.clientX,
        startY: p.clientY,
        wallId: wall.id,
        anchor: handle.endpoint === "start" ? wall.end : wall.start,
        plan: planEndpointMove(walls, wall.id, handle.endpoint),
        follow: new OpeningFollow(this.editor.planOpenings(), store.ofKind("Opening")),
        moving,
        touched: new Set(),
        tx: null,
      };
      return true;
    }

    const hit = this.editor.pick(p.clientX, p.clientY);
    const entity = hit ? store.get(hit.id) : undefined;
    // Rooms and roofs are selected by a click (see onClick): they follow the walls, so dragging on
    // one orbits like empty space, or moves the selected underlay if the press is on it.
    if (!hit || !(isElement(entity) || isDimension(entity)) || isRoof(entity)) {
      const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
      const at: Vec2 | null = ground ? [ground[0], ground[1]] : null;
      const underlay =
        at && !p.shift ? this.editor.selectedUnderlays().find((u) => underlayContains(u, at)) : null;
      if (!underlay || !at) return false;
      this.drag = { kind: "underlay", startX: p.clientX, startY: p.clientY, underlay, start: at, tx: null };
      return true;
    }

    if (p.shift) {
      this.editor.toggleSelected(hit.id);
      return true;
    }
    if (isDimension(entity)) {
      this.editor.select([hit.id]);
      const drawn = this.editor.dimensionGeometries().find((g) => g.dim.id === entity.id)?.geometry;
      const from = drawn?.start ?? entity.start;
      const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
      this.drag = {
        kind: "dimension",
        startX: p.clientX,
        startY: p.clientY,
        dim: entity,
        from,
        grab: ground ? offsetThrough(from, entity.angle, [ground[0], ground[1]]) - entity.offset : 0,
        tx: null,
      };
      return true;
    }
    const alone = !this.editor.isSelected(hit.id) || this.editor.state.get().selection.length === 1;
    if (isOpening(entity) && alone) {
      // A door or window on its own slides along its wall.
      this.editor.select([hit.id]);
      const ctx = hostContext(store.ofKind("Wall"), store.ofKind("Opening"), entity.host, entity.id);
      const start = this.editor.groundAt(p.clientX, p.clientY, hit.point[2]);
      if (!ctx || !start) return true;
      this.drag = {
        kind: "opening",
        startX: p.clientX,
        startY: p.clientY,
        opening: entity,
        ctx,
        elevation: hit.point[2],
        startAlong: toLocal(ctx.frame, [start[0], start[1]])[0],
        label: `Move ${openingType(entity.typeId).category}`,
        tx: null,
      };
      return true;
    }
    if (isFurniture(entity) && alone) {
      // One piece on its own snaps against walls as it moves.
      this.editor.select([hit.id]);
      const start = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
      if (!start) return true;
      this.drag = {
        kind: "furniture",
        startX: p.clientX,
        startY: p.clientY,
        piece: entity,
        start: [start[0], start[1]],
        tx: null,
      };
      return true;
    }
    if (!this.editor.isSelected(hit.id)) this.editor.select([hit.id]);

    const elevation = hit.point[2];
    const start = this.editor.groundAt(p.clientX, p.clientY, elevation);
    if (!start) return true;
    const blocks = new Map<string, Vec3>();
    for (const block of this.editor.selectedBlocks()) blocks.set(block.id, block.position);
    const stairs = new Map<string, Vec2>();
    for (const stair of this.editor.selectedStairs()) stairs.set(stair.id, stair.start);
    const furniture = new Map<string, Vec2>();
    for (const piece of this.editor.selectedFurniture()) furniture.set(piece.id, piece.position);
    const wallIds = new Set(this.editor.selectedWalls().map((w) => w.id));
    this.drag = {
      kind: "move",
      startX: p.clientX,
      startY: p.clientY,
      start,
      elevation,
      blocks,
      stairs,
      furniture,
      walls: wallIds.size ? planWallMove(store.ofKind("Wall"), wallIds) : null,
      follow: new OpeningFollow(this.editor.planOpenings(), store.ofKind("Opening")),
      touched: new Set(),
      tx: null,
    };
    return true;
  }

  onDrag(p: ToolPointer): void {
    const drag = this.drag;
    if (!drag) return;
    if (!drag.tx) {
      if (Math.hypot(p.clientX - drag.startX, p.clientY - drag.startY) < DRAG_START_PX) return;
      drag.tx = this.editor.store.begin(
        drag.kind === "endpoint"
          ? "Move wall end"
          : drag.kind === "opening"
            ? drag.label
            : drag.kind === "dimension"
              ? "Move dimension"
              : drag.kind === "furniture"
                ? `Move ${drag.piece.name}`
                : drag.kind === "underlay"
                  ? "Move underlay"
                  : this.moveLabel(drag),
      );
    }
    if (drag.kind === "underlay") {
      const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
      if (!ground) return;
      const step = moveStep(p);
      const [x, y] = drag.underlay.position;
      drag.tx.update(drag.underlay.id, {
        position: [x + snap(ground[0] - drag.start[0], step), y + snap(ground[1] - drag.start[1], step)],
      });
      return;
    }
    if (drag.kind === "furniture") {
      const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
      if (!ground) return;
      const { piece } = drag;
      const want: Vec2 = [
        piece.position[0] + ground[0] - drag.start[0],
        piece.position[1] + ground[1] - drag.start[1],
      ];
      const placed = this.editor.snapFurniture(want, piece.item, piece.size, piece.rotation, p.alt, p, piece);
      drag.tx.update(piece.id, {
        position: placed.position,
        rotation: placed.rotation,
        // Ceiling fittings stay hung from the ceiling of the room they're dragged into.
        ...(furnitureItem(piece.item).mount === "ceiling"
          ? { elevation: this.editor.furnitureElevation(piece.item, piece.size, placed.position) }
          : {}),
      });
      return;
    }
    if (drag.kind === "dimension") {
      const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
      if (!ground) return;
      const offset = offsetThrough(drag.from, drag.dim.angle, [ground[0], ground[1]]) - drag.grab;
      drag.tx.update(drag.dim.id, { offset: p.alt ? Math.round(offset) : snap(offset, moveStep(p)) });
      return;
    }
    if (drag.kind === "opening") {
      this.slideOpening(drag, drag.tx, p);
      return;
    }
    if (drag.kind === "endpoint") {
      const walls = this.editor.levelWalls().filter((w) => !drag.moving.has(w.id));
      const result = this.editor.snapAt(p, { walls, anchor: drag.anchor });
      if (!result) return;
      const lines = drag.plan(result.point);
      for (const [id, line] of lines) {
        drag.tx.update(id, line);
        drag.touched.add(id);
      }
      drag.follow.apply(drag.tx, lines);
      this.editor.overlay.set({
        marker: { point: result.point, kind: result.kind, label: result.label, z: result.z },
        guides: result.guides,
        segment: { from: drag.anchor, to: result.point, typed: null, invalid: false },
      });
      return;
    }

    const now = this.editor.groundAt(p.clientX, p.clientY, drag.elevation);
    if (!now) return;
    const step = moveStep(p);
    const dx = snap(now[0] - drag.start[0], step);
    const dy = snap(now[1] - drag.start[1], step);
    for (const [id, [x, y, z]] of drag.blocks) drag.tx.update(id, { position: [x + dx, y + dy, z] });
    for (const [id, [x, y]] of drag.stairs) drag.tx.update(id, { start: [x + dx, y + dy] });
    for (const [id, [x, y]] of drag.furniture) drag.tx.update(id, { position: [x + dx, y + dy] });
    if (drag.walls) {
      const lines = drag.walls([dx, dy]);
      for (const [id, line] of lines) {
        drag.tx.update(id, line);
        drag.touched.add(id);
      }
      drag.follow.apply(drag.tx, lines);
    }
  }

  /** Slides an opening to where the pointer is along its wall, snapped and kept clear of obstacles. */
  private slideOpening(drag: OpeningDrag, tx: Transaction<HouseEntity>, p: ToolPointer): void {
    const ground = this.editor.groundAt(p.clientX, p.clientY, drag.elevation);
    if (!ground) return;
    const { opening, ctx } = drag;
    const want = opening.offset + toLocal(ctx.frame, [ground[0], ground[1]])[0] - drag.startAlong;
    const options = placementOptions(this.editor, ctx, want, drag.elevation, p);
    const placement = placeOpening(ctx, want, opening.width, opening.side, options);
    if (!placement.valid) return;
    tx.update(opening.id, { offset: placement.centre });
    const extent = openingExtent({ offset: placement.centre, width: opening.width });
    this.editor.overlay.set({
      marker: null,
      guides: [],
      segment: null,
      dims: gapDims(ctx, extent, placement.limits, opening.sill, this.editor.units),
    });
  }

  onDragEnd(p: ToolPointer): void {
    const drag = this.drag;
    this.drag = null;
    // A press on the selected underlay that didn't move is a click on what's there.
    if (drag?.kind === "underlay" && !drag.tx) {
      this.onClick(p);
      return;
    }
    if (drag?.kind === "endpoint" || drag?.kind === "opening") this.editor.overlay.set(null);
    if (!drag?.tx) return;
    if (drag.kind === "move" || drag.kind === "endpoint")
      dropCollapsedWalls(this.editor, drag.tx, drag.touched);
    drag.tx.commit();
  }

  onHover(p: ToolPointer | null): void {
    const overHandle = p ? this.editor.wallHandleAt(p.clientX, p.clientY) : null;
    this.editor.setCursor(overHandle ? "grab" : this.cursor);
  }

  onClick(p: ToolPointer): void {
    // Only reached for presses on floors, roofs or empty space (presses on other elements are captured).
    const hit = this.editor.pick(p.clientX, p.clientY);
    const entity = hit ? this.editor.store.get(hit.id) : undefined;
    if (hit && (isRoom(entity) || isRoof(entity))) {
      if (p.shift) this.editor.toggleSelected(hit.id);
      else this.editor.select([hit.id]);
    } else if (!p.shift) this.editor.select([]);
  }

  cancel(): boolean {
    const drag = this.drag;
    this.drag = null;
    if (drag?.kind === "endpoint" || drag?.kind === "opening") this.editor.overlay.set(null);
    if (!drag?.tx) return false;
    drag.tx.cancel();
    return true;
  }

  deactivate(): void {
    this.cancel();
  }

  private moveLabel(drag: MoveDrag): string {
    const walls = this.editor.selectedWalls().length;
    const n = drag.blocks.size + drag.stairs.size + drag.furniture.size + walls;
    if (n > 1) return `Move ${n} objects`;
    return walls
      ? "Move wall"
      : drag.stairs.size
        ? "Move stair"
        : drag.furniture.size
          ? "Move furniture"
          : "Move block";
  }
}

/**
 * Paints finishes. A click puts the paint material on what's under the pointer on the active level: a wall
 * face (the side clicked), a room's floor, a roof's covering or a stair's treads. Shift-click on a wall
 * paints every wall face in the room it looks into; Alt-click picks up the material under the pointer.
 */
export class PaintTool implements Tool {
  readonly id = "paint";
  readonly cursor = "crosshair";
  readonly hint: ToolHint = {
    step: "Click a surface to paint it",
    keys: [
      ["Shift", "Whole room"],
      ["Alt", "Pick up"],
      ["Esc", "Done"],
    ],
  };

  constructor(private readonly editor: Editor) {}

  deactivate(): void {
    this.editor.paintTarget.set(null);
  }

  onHover(p: ToolPointer | null): void {
    const next = p ? this.editor.paintTargetAt(p.clientX, p.clientY, p.shift) : null;
    // Only when it changes, so the inspector doesn't re-render on every move.
    if (JSON.stringify(next) !== JSON.stringify(this.editor.paintTarget.get()))
      this.editor.paintTarget.set(next);
  }

  onClick(p: ToolPointer): void {
    const target = this.editor.paintTargetAt(p.clientX, p.clientY, p.shift);
    if (!target) {
      this.editor.showNotice("Click a wall face, a floor, a roof or a stair to paint it.");
      return;
    }
    if (p.alt) {
      this.editor.setPaintMaterial(target.current);
      this.editor.showNotice(`Painting with ${this.editor.material(target.current).name}.`);
      return;
    }
    const material = this.editor.paintMaterial.get();
    this.editor.setFinish(target.targets, material, `Paint ${target.label}`);
    this.onHover(p);
  }
}

export class BlockTool implements Tool {
  readonly id = "block";
  readonly cursor = "crosshair";
  readonly hint: ToolHint = {
    step: "Click the ground to place a block",
    keys: [
      ["Alt", "Free"],
      ["Esc", "Done"],
    ],
  };
  private ghost: Mesh | null = null;

  constructor(private readonly editor: Editor) {}

  activate(): void {
    const geometry = createUnitBlockGeometry();
    const ghost = new Mesh(
      geometry,
      new MeshBasicMaterial({ color: "#2f6fed", transparent: true, opacity: 0.18, depthWrite: false }),
    );
    ghost.add(new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ color: "#2f6fed" })));
    ghost.scale.set(1000, 1000, 1000);
    ghost.visible = false;
    this.ghost = ghost;
    this.editor.viewport.setOverlay(ghost);
  }

  deactivate(): void {
    this.editor.viewport.setOverlay(null);
    this.ghost?.traverse((o) => {
      const node = o as Mesh;
      node.geometry?.dispose();
      (node.material as MeshBasicMaterial | undefined)?.dispose();
    });
    this.ghost = null;
    this.editor.overlay.set(null);
  }

  /** Where a block would go on the active level, with z above the level's floor. */
  private placementPoint(p: ToolPointer): Vec3 | null {
    const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
    if (!ground) return null;
    const step = p.alt ? 1 : 100;
    return [snap(ground[0], step), snap(ground[1], step), 0];
  }

  onHover(p: ToolPointer | null): void {
    if (!this.ghost) return;
    const point = p ? this.placementPoint(p) : null;
    this.ghost.visible = point !== null;
    if (point) this.ghost.position.set(point[0], point[1], this.editor.elevation);
    this.editor.viewport.requestRender();
    this.editor.overlay.set(
      point
        ? {
            marker: null,
            guides: [],
            segment: null,
            shapes: [{ points: blockFootprint(createBlock({ position: point })) }],
          }
        : null,
    );
  }

  onClick(p: ToolPointer): void {
    const position = this.placementPoint(p);
    if (!position) return;
    const names = this.editor.store.ofKind("Block").map((b) => b.name);
    const block = createBlock({ name: nextName("Block", names), position, level: this.editor.level.id });
    this.editor.transact("Add block", (tx) => tx.put(block));
    this.editor.select([block.id]);
  }
}

/** How close (px) a piece's back comes to a wall face before it snaps against it. */
export const FURNITURE_SNAP_PX = 28;

/**
 * Places furniture from the catalog. A ghost of the chosen piece follows the pointer; near a wall face it
 * turns its back to the wall and stands against it (into the corner near a second wall), elsewhere it keeps
 * its turn. A click places it; Space turns it a quarter; Alt places it freely. Pieces dragged from the
 * catalog onto a view arrive here too, as a hover and then a click.
 */
export class FurnitureTool implements Tool {
  readonly id = "furniture";
  readonly cursor = "crosshair";
  get hint(): ToolHint {
    return furnitureItem(this.editor.furnitureSettings.get().item).mount === "ceiling"
      ? {
          step: "Click a room to hang it",
          keys: [
            ["Alt", "Free"],
            ["Esc", "Done"],
          ],
        }
      : {
          step: "Click to place, near a wall to back onto it",
          keys: [
            ["Space", "Turn"],
            ["Alt", "Free"],
            ["Esc", "Done"],
          ],
        };
  }
  private ghost: Group | null = null;
  private ghostItem = "";
  private last: ToolPointer | null = null;

  constructor(private readonly editor: Editor) {}

  activate(): void {
    this.buildGhost();
  }

  deactivate(): void {
    this.clearGhost();
    this.last = null;
    this.editor.overlay.set(null);
  }

  /** The chosen item or turn changed: rebuild the ghost and show it where the pointer was. */
  refresh(): void {
    this.buildGhost();
    this.onHover(this.last);
  }

  private buildGhost(): void {
    const { item } = this.editor.furnitureSettings.get();
    if (this.ghost && this.ghostItem === item) return;
    this.clearGhost();
    const catalog = furnitureItem(item);
    const mesh = furnitureMesh(catalog.parts(catalog.size));
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    const ghost = new Group();
    const body = new Mesh(
      geometry,
      new MeshBasicMaterial({ color: "#2f6fed", transparent: true, opacity: 0.22, depthWrite: false }),
    );
    body.add(new LineSegments(new EdgesGeometry(geometry, 25), new LineBasicMaterial({ color: "#2f6fed" })));
    ghost.add(body);
    ghost.visible = false;
    this.ghost = ghost;
    this.ghostItem = item;
    this.editor.viewport.setOverlay(ghost);
  }

  private clearGhost(): void {
    if (!this.ghost) return;
    this.editor.viewport.setOverlay(null);
    this.ghost.traverse((o) => {
      const node = o as Mesh;
      node.geometry?.dispose();
      (node.material as MeshBasicMaterial | undefined)?.dispose();
    });
    this.ghost = null;
    this.ghostItem = "";
  }

  /** Where the chosen piece would go for a pointer, or null off the floor plane. */
  private placementAt(p: ToolPointer): FurniturePlacement | null {
    const { item, rotation } = this.editor.furnitureSettings.get();
    return this.editor.furniturePlacementAt(p, item, furnitureItem(item).size, rotation);
  }

  onHover(p: ToolPointer | null): void {
    this.last = p;
    if (!this.ghost) return;
    const placed = p ? this.placementAt(p) : null;
    this.ghost.visible = placed !== null;
    const catalog = furnitureItem(this.editor.furnitureSettings.get().item);
    if (placed) {
      this.ghost.position.set(
        placed.position[0],
        placed.position[1],
        this.editor.elevation + this.editor.furnitureElevation(catalog.id, catalog.size, placed.position),
      );
      this.ghost.rotation.set(0, 0, placed.rotation);
    }
    this.editor.viewport.requestRender();
    this.editor.overlay.set(
      placed
        ? {
            marker: null,
            guides: [],
            segment: null,
            shapes: [{ points: footprintAt(placed.position, placed.rotation, catalog.size) }],
          }
        : null,
    );
  }

  onClick(p: ToolPointer): void {
    const placed = this.placementAt(p);
    if (!placed) return;
    this.editor.addFurniture(this.editor.furnitureSettings.get().item, placed.position, placed.rotation);
    this.onHover(p);
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (e.key !== " ") return false;
    const { rotation } = this.editor.furnitureSettings.get();
    this.editor.setFurnitureSettings({ rotation: quarterTurn(rotation) });
    return true;
  }
}

/**
 * Adds roofs. Hovering inside a house (a footprint: a group of joined walls enclosing rooms) previews a
 * roof over it with the settings for new roofs; a click adds it. Where a roof is already, the preview
 * shows red and a click selects that roof.
 */
export class RoofTool implements Tool {
  readonly id = "roof";
  readonly cursor = "crosshair";
  readonly hint: ToolHint = { step: "Click inside a house to roof it", keys: [["Esc", "Done"]] };
  private ghost: Group | null = null;
  private readonly fill = new MeshBasicMaterial({
    color: "#2f6fed",
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  private readonly lines = new LineBasicMaterial({ color: "#2f6fed" });
  private shown = "";
  private last: ToolPointer | null = null;

  constructor(private readonly editor: Editor) {}

  activate(): void {
    this.ghost = new Group();
    this.editor.viewport.setOverlay(this.ghost);
  }

  deactivate(): void {
    this.editor.viewport.setOverlay(null);
    this.clearGhost();
    this.ghost = null;
    this.shown = "";
    this.last = null;
    this.editor.overlay.set(null);
  }

  /** Redraws the preview, e.g. after the settings for new roofs change. */
  refresh(): void {
    this.shown = "";
    this.onHover(this.last);
  }

  onHover(p: ToolPointer | null): void {
    this.last = p;
    const footprint = p ? this.editor.footprintUnder(p.clientX, p.clientY) : null;
    if (!footprint) {
      this.show("", null);
      this.editor.overlay.set(null);
      return;
    }
    const taken = this.editor.roofOver(footprint);
    const draft = this.editor.draftRoof(footprint);
    const geometry = taken ? null : roofGeometry(draft);
    this.editor.overlay.set({
      marker: null,
      guides: [],
      segment: null,
      shapes: [{ points: geometry?.eaves ?? footprint, invalid: !geometry }],
    });
    this.show(
      JSON.stringify([
        draft.outline,
        draft.edges,
        draft.pitch,
        draft.overhang,
        draft.thickness,
        draft.baseHeight,
        this.editor.elevation,
      ]),
      geometry,
    );
  }

  onClick(p: ToolPointer): void {
    const footprint = this.editor.footprintUnder(p.clientX, p.clientY);
    if (!footprint) {
      this.editor.showNotice("Click inside a house: a roof goes over walls that enclose rooms.");
      return;
    }
    this.editor.addRoof(footprint);
    this.refresh();
  }

  /** Shows a roof in the 3D view as a see-through ghost, rebuilding it only when it changed. */
  private show(key: string, geometry: ReturnType<typeof roofGeometry>): void {
    const ghost = this.ghost;
    if (!ghost) return;
    if (!geometry) key = "";
    if (key !== this.shown) {
      this.shown = key;
      this.clearGhost();
      if (geometry) {
        const mesh = roofMesh(geometry);
        const body = new BufferGeometry();
        body.setAttribute("position", new BufferAttribute(mesh.positions, 3));
        body.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
        const ghostMesh = new Mesh(body, this.fill);
        ghostMesh.renderOrder = 2;
        ghostMesh.add(new LineSegments(new EdgesGeometry(body, 20), this.lines));
        ghost.add(ghostMesh);
        ghost.position.z = this.editor.elevation;
      }
    }
    ghost.visible = geometry !== null;
    this.editor.viewport.requestRender();
  }

  private clearGhost(): void {
    this.ghost?.traverse((node) => {
      if (node !== this.ghost) (node as Mesh).geometry?.dispose();
    });
    this.ghost?.clear();
  }
}

/**
 * Adds stairs. Click where the foot goes (it snaps to wall corners and faces, door and window edges and
 * the grid), then click the way it runs up (0/45/90° snap; Shift: 15° steps; Alt: free). A straight
 * stair is as long as its steps make it; an L or U turns where the second click is, so a click on the
 * far wall puts the landing against it. The stair lies on the side of its line that keeps it out of
 * walls. Before the first click, the stair shows at the pointer running the way the last one did.
 */
export class StairTool implements Tool {
  readonly id = "stair";
  readonly cursor = "crosshair";
  readonly hint: ToolHint = {
    step: "Click the foot, then the way up",
    keys: [
      ["Shift", "15°"],
      ["Alt", "No snap"],
      ["Esc", "Cancel"],
    ],
  };
  private foot: Vec2 | null = null;
  /** Direction of the last stair added, for the preview before the first click. */
  private angle = Math.PI / 2;
  private last: ToolPointer | null = null;
  private ghost: Group | null = null;
  private readonly fill = new MeshBasicMaterial({
    color: "#2f6fed",
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  private readonly lines = new LineBasicMaterial({ color: "#2f6fed" });
  private shown = "";

  constructor(private readonly editor: Editor) {}

  activate(): void {
    this.ghost = new Group();
    this.editor.viewport.setOverlay(this.ghost);
  }

  deactivate(): void {
    this.editor.viewport.setOverlay(null);
    this.clearGhost();
    this.ghost = null;
    this.shown = "";
    this.foot = null;
    this.last = null;
    this.editor.overlay.set(null);
  }

  /** Redraws the preview, e.g. after the settings for new stairs change. */
  refresh(): void {
    this.shown = "";
    this.onHover(this.last);
  }

  onHover(p: ToolPointer | null): void {
    this.last = p;
    this.update();
  }

  onClick(p: ToolPointer): void {
    this.last = p;
    const s = this.snap(p);
    if (!s) return;
    if (!this.foot) {
      this.foot = s.point;
      this.update();
      return;
    }
    const draft = this.draft(s.point);
    if (!draft) return;
    if (this.editor.addStair(draft)) {
      this.angle = draft.angle;
      this.foot = null;
    }
    this.refresh();
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (e.key !== "Backspace" || e.ctrlKey || e.metaKey || e.altKey) return false;
    return this.undoStep();
  }

  cancel(): boolean {
    if (!this.foot) return false;
    this.foot = null;
    this.update();
    return true;
  }

  undoStep(): boolean {
    return this.cancel();
  }

  private snap(p: ToolPointer): DimensionSnap | null {
    const editor = this.editor;
    const base = editor.elevation;
    return snapDimension({
      cursor: { x: p.clientX, y: p.clientY },
      cursorAt: (z) => {
        const g = editor.groundAt(p.clientX, p.clientY, base + z);
        return g ? [g[0], g[1]] : null;
      },
      toScreen: (point, z) => editor.toScreen([point[0], point[1], base + z]),
      targets: editor.dimensionTargets(),
      from: this.foot,
      step: drawStep(editor.units),
      constrain: p.shift,
      free: p.alt,
    });
  }

  /** The stair the next click adds: from the foot towards `to`, or at `to` before the foot is placed. */
  private draft(to: Vec2) {
    if (!this.foot) return this.editor.draftStair(to, this.angle);
    const reach = distance(this.foot, to);
    if (reach < 1) return null;
    return this.editor.draftStair(this.foot, angleOf(sub(to, this.foot)), reach);
  }

  private update(): void {
    const p = this.last;
    const s = p ? this.snap(p) : null;
    const stair = s ? this.draft(s.point) : null;
    const geometry = stair
      ? stairGeometry({ ...stair, rise: stairRise(this.editor.levels(), stair.level) })
      : null;
    if (!s) {
      this.editor.overlay.set(null);
      this.show("", null);
      return;
    }
    const turns = this.editor.stairSettings.get().shape !== "straight";
    this.editor.overlay.set({
      marker: { point: s.point, kind: s.kind, label: s.label, z: s.z },
      guides: s.guides,
      segment: this.foot && turns ? { from: this.foot, to: s.point, typed: null, invalid: false } : null,
      shapes: geometry ? [{ points: geometry.outline }] : [],
    });
    this.show(geometry ? JSON.stringify([stair, this.editor.elevation]) : "", geometry);
  }

  /** Shows a stair in the 3D view as a see-through ghost, rebuilding it only when it changed. */
  private show(key: string, geometry: ReturnType<typeof stairGeometry>): void {
    const ghost = this.ghost;
    if (!ghost) return;
    if (key !== this.shown) {
      this.shown = key;
      this.clearGhost();
      if (geometry) {
        const mesh = stairMesh(geometry);
        const body = new BufferGeometry();
        body.setAttribute("position", new BufferAttribute(mesh.positions, 3));
        body.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
        const ghostMesh = new Mesh(body, this.fill);
        ghostMesh.renderOrder = 2;
        ghostMesh.add(new LineSegments(new EdgesGeometry(body, 20), this.lines));
        ghost.add(ghostMesh);
        ghost.position.z = this.editor.elevation;
      }
    }
    ghost.visible = geometry !== null;
    this.editor.viewport.requestRender();
  }

  private clearGhost(): void {
    this.ghost?.traverse((node) => {
      if (node !== this.ghost) (node as Mesh).geometry?.dispose();
    });
    this.ghost?.clear();
  }
}

/** A chain of walls being drawn. Everything lives in one open transaction until it finishes. */
interface Chain {
  tx: Transaction<HouseEntity>;
  /** First corner, for closing the loop. */
  start: Vec2;
  /** Last placed corner: the fixed end of the wall following the pointer. */
  anchor: Vec2;
  /** Walls placed so far, in order. */
  placed: string[];
  /** Placed walls that continue the one before them: a segment split where it crossed other walls. */
  continues: Set<string>;
  /** The wall following the pointer. A real wall, so joins preview live. */
  previewId: string;
  /** Wall types this chain put in the document; any no wall uses are taken out when it finishes. */
  addedTypes: Set<string>;
}

/**
 * Draws connected walls, corner by corner, with snapping and exact entry.
 *
 * Click to place corners. Clicking the first corner closes the loop and finishes; clicking the last
 * corner again (a double-click), Enter or Esc finishes. Typing a length (optionally `<angle`) and
 * Enter places the next corner exactly. Backspace or Ctrl+Z removes the last corner. A wall placed
 * across other walls is split where it crosses them, so it joins them and rooms form on both sides.
 * The whole chain commits as a single undo step.
 */
export class WallTool implements Tool {
  readonly id = "wall";
  readonly cursor = "crosshair";
  readonly hint: ToolHint = {
    step: "Click corners, or type a length",
    keys: [
      ["Shift", "15°"],
      ["Alt", "No snap"],
      ["Backspace", "Undo corner"],
      ["Esc", "Finish"],
    ],
  };
  private chain: Chain | null = null;
  private typed = "";
  private typedInvalid = false;
  private pointer: ToolPointer | null = null;
  private snapped: SnapResult | null = null;
  private lastDir: Vec2 = [1, 0];

  constructor(private readonly editor: Editor) {}

  get drawing(): boolean {
    return this.chain !== null;
  }

  deactivate(): void {
    this.finish();
    this.pointer = null;
    this.snapped = null;
    this.editor.overlay.set(null);
  }

  onHover(p: ToolPointer | null): void {
    this.pointer = p;
    this.snapped = p ? this.snap(p) : null;
    this.updatePreview();
  }

  onClick(p: ToolPointer): void {
    const result = this.snap(p);
    if (!result) return;
    if (!this.chain) this.startChain(result.point);
    else this.placeCorner(result.point);
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (!this.chain || e.ctrlKey || e.metaKey || e.altKey) return false;
    const { key } = e;
    if (this.typed) {
      if (key === "Enter") this.applyTyped();
      else if (key === "Backspace") this.setTyped(this.typed.slice(0, -1));
      else if (key.length === 1) this.setTyped(this.typed + key);
      else return false;
      return true;
    }
    if (/^[0-9.]$/.test(key)) this.setTyped(key);
    else if (key === "Enter") this.finish();
    else if (key === "Backspace") this.undoStep();
    else return false;
    return true;
  }

  /** Esc: clear typed text first, then finish the chain (keeping what's drawn). */
  cancel(): boolean {
    if (this.typed) {
      this.setTyped("");
      return true;
    }
    if (!this.chain) return false;
    this.finish();
    return true;
  }

  undoStep(): boolean {
    const chain = this.chain;
    if (!chain) return false;
    if (this.typed) {
      this.setTyped("");
      return true;
    }
    let last = chain.placed.pop();
    if (!last) {
      chain.tx.cancel();
      this.chain = null;
      this.updatePreview();
      return true;
    }
    chain.tx.delete(chain.previewId);
    // A wall that was split where it crossed others comes off whole.
    while (chain.continues.delete(last)) {
      chain.tx.delete(last);
      last = chain.placed.pop()!;
    }
    chain.previewId = last;
    const wall = chain.tx.get(last);
    chain.anchor = isWall(wall) ? wall.start : chain.start;
    if (this.pointer) this.snapped = this.snap(this.pointer);
    this.updatePreview();
    return true;
  }

  finish(): void {
    const chain = this.chain;
    if (!chain) return;
    this.chain = null;
    this.typed = "";
    this.typedInvalid = false;
    // After closing a loop the last placed wall is still the current one; keep it.
    if (!chain.placed.includes(chain.previewId)) chain.tx.delete(chain.previewId);
    const n = chain.placed.length;
    if (n === 0) chain.tx.cancel();
    else {
      const used = new Set(this.editor.walls().map((w) => w.typeId));
      for (const id of chain.addedTypes) if (!used.has(id)) chain.tx.delete(id);
      // New joins can move existing walls' corners; keep their openings clear of them.
      this.editor.fitOpeningsIn(chain.tx);
      chain.tx.commit({ label: n === 1 ? "Draw wall" : `Draw ${n} walls` });
    }
    if (this.pointer) this.snapped = this.snap(this.pointer);
    this.updatePreview();
  }

  /** New settings apply to the wall being drawn too. */
  applySettings(): void {
    const chain = this.chain;
    if (!chain) return;
    chain.tx.update(chain.previewId, this.wallFields(chain.tx, chain.addedTypes));
    this.updatePreview();
  }

  private startChain(point: Vec2): void {
    const tx = this.editor.store.begin("Draw wall");
    const addedTypes = new Set<string>();
    const preview = this.newWall(point, tx, addedTypes);
    tx.put(preview);
    this.chain = {
      tx,
      start: point,
      anchor: point,
      placed: [],
      continues: new Set(),
      previewId: preview.id,
      addedTypes,
    };
    this.updatePreview();
  }

  private placeCorner(point: Vec2): void {
    const chain = this.chain!;
    if (distance(point, chain.anchor) < MIN_WALL_LENGTH) {
      this.finish(); // clicked the last corner again: a double-click
      return;
    }
    chain.tx.update(chain.previewId, { end: point });
    chain.placed.push(chain.previewId);
    this.splitAtCrossings(chain, chain.anchor, point);
    this.typed = "";
    this.typedInvalid = false;
    if (chain.placed.length >= 3 && equals(point, chain.start, JOIN_TOLERANCE)) {
      // Exterior layers go on the right of each wall, which is outside a loop drawn counter-clockwise.
      // A loop drawn clockwise is flipped so they face out too.
      const corners = chain.placed.map((id) => chain.tx.get(id)).flatMap((w) => (isWall(w) ? [w.start] : []));
      if (signedArea(corners) < 0) for (const id of chain.placed) chain.tx.update(id, { flipped: true });
      this.finish(); // closed the loop
      return;
    }
    chain.anchor = point;
    const next = this.newWall(point, chain.tx, chain.addedTypes);
    chain.tx.put(next);
    chain.previewId = next.id;
    this.updatePreview();
  }

  /**
   * Splits the wall just placed from `from` to `to` where it crosses other walls on the level, so
   * it joins each of them: walls only join where they share a point or one ends on another. Free ends of
   * walls just short of it, or just past it, are moved onto it (`endsWithin`).
   */
  private splitAtCrossings(chain: Chain, from: Vec2, to: Vec2): void {
    const placed = chain.tx.get(chain.previewId);
    if (!isWall(placed)) return;
    const others = () => this.editor.levelWalls().filter((w) => w.id !== placed.id);
    const stubs = endsWithin(from, to, others(), placed.thickness / 2);
    if (stubs.length) {
      const patches = new Map(stubs.map((m) => [m.id, { [m.end]: m.to }]));
      const offsets = this.editor.planOpenings()(patches);
      patches.forEach((patch, id) => chain.tx.update(id, patch));
      offsets.forEach((offset, id) => chain.tx.update(id, { offset }));
    }
    const cuts = crossingsAlong(from, to, others());
    if (!cuts.length) return;
    const dir = normalize(sub(to, from));
    const corners = [...cuts.map((d) => add(from, scale(dir, d))), to];
    chain.tx.update(placed.id, { end: corners[0]! });
    const { level, typeId, thickness, height, justify } = placed;
    for (let i = 1; i < corners.length; i++) {
      const names = this.editor.store.ofKind("Wall").map((w) => w.name);
      const piece = createWall({
        name: nextName("Wall", names),
        level,
        start: corners[i - 1]!,
        end: corners[i]!,
        typeId,
        thickness,
        height,
        justify,
      });
      chain.tx.put(piece);
      chain.placed.push(piece.id);
      chain.continues.add(piece.id);
    }
  }

  /** Type, thickness, height and justification from the settings, putting the type in the document if needed. */
  private wallFields(tx: Transaction<HouseEntity>, addedTypes: Set<string>) {
    const settings = this.editor.wallSettings.get();
    const type = this.editor.newWallType(tx, settings);
    if (type.added) addedTypes.add(type.id);
    return {
      typeId: type.id,
      thickness: settings.thickness,
      height: settings.height,
      justify: settings.justify,
    };
  }

  private newWall(at: Vec2, tx: Transaction<HouseEntity>, addedTypes: Set<string>): WallEntity {
    const names = this.editor.store.ofKind("Wall").map((w) => w.name);
    return createWall({
      name: nextName("Wall", names),
      level: this.editor.level.id,
      start: at,
      end: at,
      ...this.wallFields(tx, addedTypes),
    });
  }

  private setTyped(text: string): void {
    this.typed = text;
    this.typedInvalid = false;
    this.updatePreview();
  }

  private applyTyped(): void {
    const chain = this.chain;
    const entry = parseSegmentEntry(this.typed, this.editor.units);
    if (!chain || !entry) {
      this.typedInvalid = true;
      this.updatePreview();
      return;
    }
    const dir = entry.angle === null ? this.direction() : fromAngle(entry.angle);
    this.placeCorner(add(chain.anchor, scale(dir, entry.length)));
  }

  /** The current drawing direction: towards the snapped pointer, else the last one used. */
  private direction(): Vec2 {
    const chain = this.chain;
    if (chain && this.snapped) {
      const v = sub(this.snapped.point, chain.anchor);
      if (Math.hypot(v[0], v[1]) > 1e-6) this.lastDir = normalize(v);
    }
    return this.lastDir;
  }

  private snap(p: ToolPointer): SnapResult | null {
    const chain = this.chain;
    const walls = this.editor.levelWalls().filter((w) => w.id !== chain?.previewId);
    // Corners of the level below line up with guides, for stacking walls.
    const below = levelBelow(this.editor.levels(), this.editor.level.id);
    const under = below ? this.editor.levelWalls(below.id).flatMap((w) => [w.start, w.end]) : [];
    return this.editor.snapAt(p, {
      walls,
      points: chain ? [chain.start, ...under] : under,
      anchor: chain?.anchor ?? null,
      trace: true,
    });
  }

  /** Moves the preview wall to the pointer (or the typed length) and refreshes the overlay. */
  private updatePreview(): void {
    const chain = this.chain;
    const snapped = this.snapped;
    if (!chain) {
      this.editor.overlay.set(
        snapped
          ? {
              marker: { point: snapped.point, kind: snapped.kind, label: snapped.label, z: snapped.z },
              guides: snapped.guides,
              segment: null,
              dims: this.alongWall(snapped),
            }
          : null,
      );
      return;
    }
    const entry = this.typed ? parseSegmentEntry(this.typed, this.editor.units) : null;
    let end: Vec2 | null = snapped?.point ?? null;
    if (entry) {
      const dir = entry.angle === null ? this.direction() : fromAngle(entry.angle);
      end = add(chain.anchor, scale(dir, entry.length));
    } else if (snapped) {
      this.direction(); // remember it for typed entry
    }
    if (end) chain.tx.update(chain.previewId, { end });
    else {
      const preview = chain.tx.get(chain.previewId);
      end = isWall(preview) ? preview.end : chain.anchor;
    }
    const typing = this.typed !== "";
    this.editor.overlay.set({
      marker:
        end && snapped
          ? typing
            ? { point: end, kind: "free", label: null }
            : { point: end, kind: snapped.kind, label: snapped.label, z: snapped.z }
          : null,
      guides: typing || !snapped ? [] : snapped.guides,
      segment: { from: chain.anchor, to: end, typed: typing ? this.typed : null, invalid: this.typedInvalid },
      dims: typing || !snapped ? [] : this.alongWall(snapped),
    });
  }

  /** For a point on a wall, its distance from the nearer end of that wall. */
  private alongWall(snapped: SnapResult): DimOverlay[] {
    const { from, point, z } = snapped;
    if (!from) return [];
    return [{ from, to: point, z, text: formatLength(distance(from, point), this.editor.units) }];
  }
}

/** Where the next opening would go: the wall under the pointer and the snapped position on it. */
interface OpeningTarget {
  ctx: HostContext;
  placement: Placement;
  /** Where the pointer is along the wall. */
  want: number;
  /** Height of the pointer on the wall, for screen-size tolerances. */
  z: number;
}

/**
 * Places doors or windows in walls. Hover a wall: the opening previews where it will go, snapped to
 * the middle between corners or to round distances from the nearer one, kept clear of corners,
 * joining walls and other openings, with live distances either side. Click to place. Typing a
 * distance and Enter places it that far from the nearer corner. The side of the wall the pointer is
 * on is the side a door opens to, and the face distances are measured along.
 */
export class OpeningTool implements Tool {
  readonly cursor = "crosshair";
  readonly hint: ToolHint;
  private ghost: Mesh | null = null;
  private pointer: ToolPointer | null = null;
  private target: OpeningTarget | null = null;
  private typed = "";
  private typedInvalid = false;

  constructor(
    private readonly editor: Editor,
    readonly id: OpeningCategory,
  ) {
    this.hint = {
      step: "Click a wall, or type a distance",
      keys: [
        ["Alt", "No snap"],
        ["Esc", "Done"],
      ],
    };
  }

  private get settings(): OpeningToolSettings {
    return this.editor.openingSettings.get()[this.id];
  }

  activate(): void {
    const geometry = new BoxGeometry(1, 1, 1);
    const ghost = new Mesh(
      geometry,
      new MeshBasicMaterial({ color: "#2f6fed", transparent: true, opacity: 0.22, depthWrite: false }),
    );
    ghost.add(new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ color: "#2f6fed" })));
    ghost.visible = false;
    ghost.renderOrder = 2;
    this.ghost = ghost;
    this.editor.viewport.setOverlay(ghost);
  }

  deactivate(): void {
    this.editor.viewport.setOverlay(null);
    this.ghost?.traverse((o) => {
      const node = o as Mesh;
      node.geometry?.dispose();
      (node.material as MeshBasicMaterial | undefined)?.dispose();
    });
    this.ghost = null;
    this.pointer = null;
    this.target = null;
    this.typed = "";
    this.typedInvalid = false;
    this.editor.overlay.set(null);
  }

  /** Re-runs the preview, e.g. after the settings change. */
  refresh(): void {
    this.update();
  }

  onHover(p: ToolPointer | null): void {
    this.pointer = p;
    this.update();
  }

  onClick(p: ToolPointer): void {
    this.pointer = p;
    this.update();
    const target = this.target;
    if (target?.placement.valid) this.place(target.ctx.wall, target.placement.centre, target.placement.side);
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const { key } = e;
    if (this.typed) {
      if (key === "Enter") this.applyTyped();
      else if (key === "Backspace") this.setTyped(this.typed.slice(0, -1));
      else if (key.length === 1) this.setTyped(this.typed + key);
      else return false;
      return true;
    }
    if (this.target && /^[0-9.]$/.test(key)) {
      this.setTyped(key);
      return true;
    }
    return false;
  }

  /** Esc clears a typed distance first; otherwise there is nothing in progress. */
  cancel(): boolean {
    if (!this.typed) return false;
    this.setTyped("");
    return true;
  }

  undoStep(): boolean {
    return this.cancel();
  }

  private setTyped(text: string): void {
    this.typed = text;
    this.typedInvalid = false;
    this.update();
  }

  private applyTyped(): void {
    const placed = this.typedPlacement();
    if (!placed || placed.centre === null) {
      this.typedInvalid = true;
      this.update();
      return;
    }
    const target = this.target!;
    this.typed = "";
    this.typedInvalid = false;
    this.place(target.ctx.wall, placed.centre, target.placement.side);
  }

  /** The centre a typed distance asks for, measured from the limit nearer the pointer. */
  private typedPlacement(): { which: "start" | "end"; centre: number | null } | null {
    const target = this.target;
    if (!target || !this.typed) return null;
    const which = nearerLimit(target.placement.limits, target.want);
    const gap = parseLength(this.typed, this.editor.units);
    if (gap === null || !Number.isFinite(gap) || gap < 0) return { which, centre: null };
    return {
      which,
      centre: centreForGap(target.ctx, target.placement.limits, which, gap, this.settings.width),
    };
  }

  private place(wall: WallEntity, centre: number, side: WallSide): void {
    const settings = this.settings;
    const type = openingType(settings.typeId);
    const names = this.editor.openings().map((o) => o.name);
    const opening = createOpening({
      name: nextName(openingNamePrefix(type), names),
      host: wall.id,
      typeId: type.id,
      offset: centre,
      width: settings.width,
      height: settings.height,
      sill: settings.sill,
      side,
    });
    this.editor.transact(`Add ${type.category}`, (tx) => tx.put(opening));
    this.update();
  }

  /** Finds the wall under the pointer and previews the opening on it. */
  private update(): void {
    const p = this.pointer;
    const hit = p ? this.editor.wallAt(p.clientX, p.clientY) : null;
    const ctx = hit ? hostContext(this.editor.walls(), this.editor.openings(), hit.wall.id) : null;
    if (!p || !hit || !ctx) {
      this.target = null;
      if (this.ghost) this.ghost.visible = false;
      this.editor.overlay.set(null);
      this.editor.viewport.requestRender();
      return;
    }
    const { width, height, sill } = this.settings;
    const side = sideAt(ctx.frame, hit.across);
    const placement = placeOpening(
      ctx,
      hit.along,
      width,
      side,
      placementOptions(this.editor, ctx, hit.along, hit.z, p),
    );
    this.target = { ctx, placement, want: hit.along, z: hit.z };

    const typed = this.typedPlacement();
    const centre = typed?.centre ?? placement.centre;
    const valid = typed ? typed.centre !== null : placement.valid;
    this.showGhost(ctx.wall, centre, width, height, sill, valid);
    const extent = openingExtent({ offset: centre, width });
    const [vRight, vLeft] = [faceOffset(ctx.frame, "right"), faceOffset(ctx.frame, "left")];
    this.editor.overlay.set({
      marker: null,
      guides: [],
      segment: null,
      shapes: [
        {
          points: [
            toWorld(ctx.frame, extent[0], vRight),
            toWorld(ctx.frame, extent[1], vRight),
            toWorld(ctx.frame, extent[1], vLeft),
            toWorld(ctx.frame, extent[0], vLeft),
          ],
          invalid: !valid,
        },
      ],
      dims: placement.valid
        ? gapDims(
            ctx,
            extent,
            placement.limits,
            sill,
            this.editor.units,
            typed
              ? { which: typed.which, text: this.typed, invalid: this.typedInvalid || typed.centre === null }
              : undefined,
          )
        : [],
    });
  }

  private showGhost(
    wall: WallEntity,
    centre: number,
    width: number,
    height: number,
    sill: number,
    valid: boolean,
  ) {
    const ghost = this.ghost;
    if (!ghost) return;
    const z0 = Math.min(sill, wall.height);
    const z1 = Math.min(sill + height, wall.height);
    const { point, angle } = openingPlacement(wall, centre);
    ghost.visible = true;
    ghost.position.set(point[0], point[1], this.editor.elevation + (z0 + z1) / 2);
    ghost.rotation.set(0, 0, angle);
    ghost.scale.set(width, wall.thickness + 60, Math.max(1, z1 - z0));
    const color = valid ? "#2f6fed" : "#e5484d";
    (ghost.material as MeshBasicMaterial).color.set(color);
    ((ghost.children[0] as LineSegments).material as LineBasicMaterial).color.set(color);
    this.editor.viewport.requestRender();
  }
}

/** A dimension end placed so far: where it is and what it is attached to. */
interface DimensionEnd {
  point: Vec2;
  anchor: DimensionAnchor | null;
}

/** Points closer than this (mm) can't be dimensioned. */
const MIN_DIMENSION = 1;

/**
 * Places dimensions. Click a first and a second point, then where the dimension line goes. Wall
 * corners, ends and faces and door and window edges snap, and the dimension stays attached to
 * them as walls change. The distance is measured along the line between the two points.
 * Backspace or Ctrl+Z steps back; Esc cancels the dimension in progress.
 */
export class DimensionTool implements Tool {
  readonly id = "dimension";
  readonly cursor = "crosshair";
  readonly hint: ToolHint = {
    step: "Click two points, then the line",
    keys: [
      ["Shift", "15°"],
      ["Alt", "No snap"],
      ["Backspace", "Back"],
      ["Esc", "Cancel"],
    ],
  };
  private first: DimensionEnd | null = null;
  private second: DimensionEnd | null = null;
  private pointer: ToolPointer | null = null;

  constructor(private readonly editor: Editor) {}

  deactivate(): void {
    this.first = null;
    this.second = null;
    this.pointer = null;
    this.editor.overlay.set(null);
  }

  onHover(p: ToolPointer | null): void {
    this.pointer = p;
    this.update();
  }

  onClick(p: ToolPointer): void {
    this.pointer = p;
    if (this.first && this.second) this.place(p, this.first, this.second);
    else {
      const s = this.snap(p);
      if (!s) return;
      const end = { point: s.point, anchor: s.anchor };
      if (!this.first) this.first = end;
      else if (distance(s.point, this.first.point) >= MIN_DIMENSION) this.second = end;
    }
    this.update();
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (e.key !== "Backspace" || e.ctrlKey || e.metaKey || e.altKey) return false;
    return this.undoStep();
  }

  cancel(): boolean {
    if (!this.first) return false;
    this.first = null;
    this.second = null;
    this.update();
    return true;
  }

  undoStep(): boolean {
    if (this.second) this.second = null;
    else if (this.first) this.first = null;
    else return false;
    this.update();
    return true;
  }

  private snap(p: ToolPointer): DimensionSnap | null {
    const editor = this.editor;
    const base = editor.elevation;
    return snapDimension({
      cursor: { x: p.clientX, y: p.clientY },
      cursorAt: (z) => {
        const g = editor.groundAt(p.clientX, p.clientY, base + z);
        return g ? [g[0], g[1]] : null;
      },
      toScreen: (point, z) => editor.toScreen([point[0], point[1], base + z]),
      targets: editor.dimensionTargets(),
      from: this.first?.point ?? null,
      step: drawStep(editor.units),
      constrain: p.shift,
      free: p.alt,
    });
  }

  /** The offset that puts the dimension line through the pointer, on the drawing step unless Alt is held. */
  private offsetAt(p: ToolPointer, from: Vec2, angle: number): number | null {
    const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
    if (!ground) return null;
    const offset = offsetThrough(from, angle, [ground[0], ground[1]]);
    return p.alt ? Math.round(offset) : snap(offset, drawStep(this.editor.units));
  }

  private place(p: ToolPointer, first: DimensionEnd, second: DimensionEnd): void {
    const angle = angleOf(sub(second.point, first.point));
    const offset = this.offsetAt(p, first.point, angle);
    if (offset === null) return;
    const dim = createDimension({
      level: this.editor.level.id,
      start: first.point,
      end: second.point,
      angle,
      offset,
      startAnchor: first.anchor,
      endAnchor: second.anchor,
    });
    this.first = null;
    this.second = null;
    this.editor.transact("Add dimension", (tx) => tx.put(dim));
  }

  private update(): void {
    const { first, second, pointer: p } = this;
    if (!p) {
      this.editor.overlay.set(null);
      return;
    }
    if (first && second) {
      const angle = angleOf(sub(second.point, first.point));
      const offset = this.offsetAt(p, first.point, angle) ?? 0;
      this.editor.overlay.set({
        marker: null,
        guides: [],
        segment: null,
        dimension: { start: first.point, end: second.point, angle, offset },
      });
      return;
    }
    const s = this.snap(p);
    this.editor.overlay.set(
      s
        ? {
            marker: { point: s.point, kind: s.kind, label: s.label, z: s.z },
            guides: s.guides,
            segment: first ? { from: first.point, to: s.point, typed: null, invalid: false } : null,
          }
        : null,
    );
  }
}

/** What the underlay tool does with its two clicks (ADR 0010). */
export type UnderlayStep = "scale" | "straighten" | "move";

const UNDERLAY_HINTS: Record<UnderlayStep, readonly [string, string]> = {
  scale: ["Set scale: click one end of a known length", "Set scale: click the other end"],
  straighten: ["Straighten: click a point on a level line", "Straighten: click another point on it"],
  move: ["Move: click a point on the underlay", "Move: click where it belongs"],
};

/**
 * Sets an underlay's scale, straightens it or moves it, with two clicks each (ADR 0010).
 *
 * - Set scale: click the two ends of a length you know, type the length, Enter. The underlay scales about
 *   the first click.
 * - Straighten: click two points along a line that should be level or plumb; the underlay turns about the
 *   first so the line lies on the nearest axis. It stays still until then, so both clicks can snap onto
 *   the line.
 * - Move: click a point on the underlay, then where it belongs; the underlay follows the pointer.
 *
 * Points snap to walls already drawn and, except where the underlay itself is moving, to walls drawn in
 * the underlays. When done, or on Esc, the select tool comes back with the underlay selected.
 */
export class UnderlayTool implements Tool {
  readonly id = "underlay";
  readonly cursor = "crosshair";
  private target: string | null = null;
  private step: UnderlayStep = "scale";
  private first: Vec2 | null = null;
  /** Set scale: the second end, while waiting for the typed length. */
  private second: Vec2 | null = null;
  private typed = "";
  private typedInvalid = false;
  private pointer: ToolPointer | null = null;
  private snapped: SnapResult | null = null;
  /** Straighten and Move: the underlay following the pointer between the clicks, and where it started. */
  private tx: Transaction<HouseEntity> | null = null;
  private start: UnderlayEntity | null = null;

  constructor(private readonly editor: Editor) {}

  get hint(): ToolHint {
    const keys = this.first
      ? ([
          ["Backspace", "Back"],
          ["Esc", "Stop"],
        ] as const)
      : ([["Esc", "Stop"]] as const);
    if (this.step === "scale" && this.second)
      return { step: "Set scale: type the real length, then Enter", keys };
    return { step: UNDERLAY_HINTS[this.step][this.first ? 1 : 0], keys };
  }

  /** The underlay being worked on and what's being done to it. */
  get task(): { id: string; step: UnderlayStep; stage: "first" | "second" | "length" } | null {
    if (!this.target) return null;
    return {
      id: this.target,
      step: this.step,
      stage: this.second ? "length" : this.first ? "second" : "first",
    };
  }

  /** Starts a step on an underlay; the editor switches to this tool. */
  begin(id: string, step: UnderlayStep): void {
    this.cancelPreview();
    this.target = id;
    this.step = step;
    this.first = null;
    this.second = null;
    this.typed = "";
    this.typedInvalid = false;
  }

  deactivate(): void {
    this.cancelPreview();
    this.target = null;
    this.first = null;
    this.second = null;
    this.typed = "";
    this.pointer = null;
    this.snapped = null;
    this.editor.overlay.set(null);
  }

  onHover(p: ToolPointer | null): void {
    this.pointer = p;
    this.snapped = p ? this.snap(p) : null;
    this.preview();
    this.update();
  }

  onClick(p: ToolPointer): void {
    const underlay = this.underlay();
    if (!underlay) {
      this.done();
      return;
    }
    const s = this.snap(p);
    if (!s) return;
    if (!this.first) {
      this.first = s.point;
      if (this.step === "move") {
        this.start = underlay;
        this.tx = this.editor.store.begin("Move underlay");
      }
      this.refresh();
      return;
    }
    if (this.step === "scale") {
      if (this.second) return;
      if (distance(this.first, s.point) < 1) return;
      this.second = s.point;
      this.refresh();
      return;
    }
    if (this.step === "straighten") {
      if (!this.editor.straightenUnderlay(underlay.id, this.first, s.point)) return;
      this.done();
      return;
    }
    // Move: the preview shows where it goes; commit it.
    this.preview(s.point);
    const tx = this.tx;
    this.tx = null;
    this.start = null;
    if (tx) tx.commit();
    this.done();
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (!this.target || e.ctrlKey || e.metaKey || e.altKey) return false;
    const { key } = e;
    if (this.step === "scale" && this.second) {
      if (key === "Enter") this.applyLength();
      else if (key === "Backspace") {
        if (this.typed) this.setTyped(this.typed.slice(0, -1));
        else this.undoStep();
      } else if (key.length === 1) this.setTyped(this.typed + key);
      else return false;
      return true;
    }
    // Never let Backspace or Delete fall through to deleting the selection: that's the underlay itself.
    if (key === "Backspace" || key === "Delete") {
      this.undoStep();
      return true;
    }
    return false;
  }

  cancel(): boolean {
    if (!this.target) return false;
    this.cancelPreview();
    this.done();
    return true;
  }

  undoStep(): boolean {
    if (this.typed) {
      this.setTyped("");
      return true;
    }
    if (this.second) {
      this.second = null;
    } else if (this.first) {
      this.cancelPreview();
      this.first = null;
    } else return false;
    this.refresh();
    return true;
  }

  private underlay() {
    const u = this.target ? this.editor.store.get(this.target) : undefined;
    return isUnderlay(u) ? u : null;
  }

  private snap(p: ToolPointer): SnapResult | null {
    // The underlay can't be traced while it's following the pointer.
    const moving = this.first !== null && this.step === "move";
    // Set scale: plans are dimensioned to outside faces, so the corners of faces are offered too.
    return this.editor.snapAt(p, {
      walls: this.editor.levelWalls(),
      trace: !moving,
      faces: this.step === "scale",
    });
  }

  /** Move: puts the underlay where the second click at `to` would. */
  private preview(to: Vec2 | null = this.snapped?.point ?? null): void {
    const tx = this.tx;
    const first = this.first;
    const before = this.start;
    if (!tx || !first || !to || !before) return;
    tx.update(before.id, { position: add(before.position, sub(to, first)) });
  }

  private cancelPreview(): void {
    const tx = this.tx;
    this.tx = null;
    this.start = null;
    tx?.cancel();
  }

  private setTyped(text: string): void {
    this.typed = text;
    this.typedInvalid = false;
    this.update();
  }

  private applyLength(): void {
    const length = parseLength(this.typed, this.editor.units);
    const id = this.target;
    if (!id || !this.first || !this.second || length === null || !(length > 0)) {
      this.typedInvalid = true;
      this.update();
      return;
    }
    if (!this.editor.calibrateUnderlay(id, this.first, this.second, length)) {
      this.typedInvalid = true;
      this.update();
      return;
    }
    this.done();
  }

  /** Back to the select tool, with the underlay selected. */
  private done(): void {
    const id = this.target;
    this.target = null;
    this.editor.setTool("select");
    if (id && this.editor.store.has(id)) this.editor.select([id]);
  }

  private refresh(): void {
    this.editor.refreshTool();
    this.update();
  }

  private update(): void {
    const s = this.snapped;
    const from = this.first;
    const to = this.second ?? s?.point ?? null;
    const typing = this.second !== null;
    this.editor.overlay.set({
      marker: !typing && s ? { point: s.point, kind: s.kind, label: s.label, z: s.z } : null,
      guides: !typing && s ? s.guides : [],
      segment:
        from && to && this.step !== "move"
          ? { from, to, typed: typing ? this.typed : null, invalid: this.typedInvalid }
          : from && to
            ? { from, to, typed: null, invalid: false }
            : null,
    });
  }
}

/** How near a found wall (px past its faces) a click picks it in the review. */
const REVIEW_PICK_PX = 6;

/**
 * Find walls' review (ADR 0015): what was found in a picture is drawn over it in the plan, and a click on a
 * wall or an opening leaves it out or puts it back. Enter makes the walls; Escape, or leaving the tool,
 * drops them. The review itself is the editor's (`editor.review`); this tool only takes the clicks.
 */
export class ReviewTool implements Tool {
  readonly id = "review";
  readonly cursor = "pointer";
  private hover: ReviewItem | null = null;

  constructor(private readonly editor: Editor) {}

  get hint(): ToolHint {
    if (this.editor.review.get()?.status !== "ready")
      return { step: "Finding walls…", keys: [["Esc", "Cancel"]] };
    return {
      step: "Click to leave out or put back",
      keys: [
        ["Enter", "Make walls"],
        ["Esc", "Cancel"],
      ],
    };
  }

  activate(): void {
    this.hover = null;
    this.update();
  }

  deactivate(): void {
    this.hover = null;
    this.editor.dropReview();
    this.editor.overlay.set(null);
  }

  onHover(p: ToolPointer | null): void {
    const hover = p ? this.itemAt(p) : null;
    if (hover?.wall === this.hover?.wall && hover?.opening === this.hover?.opening) return;
    this.hover = hover;
    this.editor.setCursor(hover ? "pointer" : "default");
    this.update();
  }

  onClick(p: ToolPointer): void {
    const item = this.itemAt(p);
    if (item) this.editor.toggleReviewed(item);
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === "Enter") {
      this.editor.makeReviewedWalls();
      return true;
    }
    // Never let Backspace or Delete fall through to deleting the selection: that's the picture.
    return e.key === "Backspace" || e.key === "Delete";
  }

  cancel(): boolean {
    this.editor.cancelReview();
    return true;
  }

  /** Draws the review again: the editor calls this when it changes. */
  update(): void {
    const review = this.editor.review.get();
    this.editor.overlay.set(
      review ? { marker: null, guides: [], segment: null, found: reviewShapes(review, this.hover) } : null,
    );
  }

  private itemAt(p: ToolPointer): ReviewItem | null {
    const review = this.editor.review.get();
    if (review?.status !== "ready") return null;
    const ground = this.editor.groundAt(p.clientX, p.clientY, this.editor.elevation);
    if (!ground) return null;
    const at: Vec2 = [ground[0], ground[1]];
    const slack = REVIEW_PICK_PX * this.editor.mmPerPixelAt(at, this.editor.elevation);
    return reviewItemAt(review.walls, at, Number.isFinite(slack) ? slack : 0);
  }
}
