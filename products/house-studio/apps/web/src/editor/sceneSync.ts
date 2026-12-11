import type { EntityChange } from "@keystone/doc-model";
import type { Viewport } from "@keystone/engine-3d";
import { kelvinToRgb, lightReach } from "@keystone/engine-3d/light";
import {
  extrudePolygon,
  extrudeRegion,
  planarUVs,
  subtractPolygons,
  triangulate,
  triangulateRegion,
  type Region,
  type Vec2,
} from "@keystone/geometry";
import type { Object3D } from "three";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  SpotLight,
  SRGBColorSpace,
  type Material,
} from "three";
import { furnitureItem, UNKNOWN_ITEM, type FurnitureItem } from "../domain/furnitureCatalog";
import { furnitureMesh } from "../domain/furnitureModel";
import { defaultCeilingHeight, levelAbove } from "../domain/levels";
import { modelFitMatrix, modelSlot } from "../domain/models";
import { fittingLight, glowLuminance, type FittingLight } from "../domain/lighting";
import {
  cutColor,
  faceParts,
  FINISH_DEFAULTS,
  GLOW_MATERIAL_ID,
  isMaterial,
  shownFinish,
  type FaceParts,
  type FaceStretch,
} from "../domain/materials";
import { openingModel, type PartMaterial } from "../domain/openingModel";
import { openingsByHost, openingPlacement, resolveOpenings, type OpeningCut } from "../domain/openings";
import { openingType } from "../domain/openingTypes";
import {
  followFootprint,
  gableInfillMesh,
  gableProfile,
  roofGeometry,
  roofMesh,
  wallUnderEdge,
  type InfillSurface,
  type RoofGeometry,
  type RoofParams,
  type RoofSurface,
} from "../domain/roofs";
import { matchRooms, planRooms, type PreviousRoom, type RoomFace } from "../domain/rooms";
import {
  stairGeometry,
  stairMesh,
  stairRise,
  type StairGeometry,
  type StairParams,
  type StairSurface,
} from "../domain/stairs";
import {
  isBlock,
  isDimension,
  isFurniture,
  isModel,
  isLevel,
  isOpening,
  isRoof,
  isRoom,
  isStair,
  isWall,
  type BlockEntity,
  type FurnitureEntity,
  type HouseEntity,
  type LevelEntity,
  type MaterialEntity,
  type OpeningEntity,
  type RoofEntity,
  type RoomEntity,
  type StairEntity,
  type WallEntity,
  type WallSide,
  type WallTypeEntity,
} from "../domain/schema";
import { buildWallMesh, type WallSurface } from "../domain/wallMesh";
import { faceMaterials, isWallType, layerBands, type LayerBand } from "../domain/wallTypes";
import { solveWallGraph, wallLength, wallOffsets, wallsByLevel, type WallOutline } from "../domain/walls";
import { FinishMaterials } from "./materialTextures";
import type { ModelLibrary } from "./modelLibrary";

const noRaycast = () => {};

/** Frees geometry created for one object (not the shared unit shapes). */
function disposeOwned(object: Object3D): void {
  object.traverse((node) => {
    if (node.userData.owned || node.userData.ownsGeometry) (node as Mesh | LineSegments).geometry.dispose();
  });
}
/** Room floors sit just above the slab and the grid, so neither flickers through. */
const FLOOR_Z = 2;
/** Door swings float just above the floor. */
const SWING_Z = 6;
/** Ceilings sit just under the slab above, which they would otherwise fight with. */
const CEILING_GAP = 2;
/** Gable infill under a gable end with no wall found beneath it, mm. */
const DEFAULT_INFILL_DEPTH = 200;

/** The document as scene sync reads it. */
export interface SceneSource {
  walls(): WallEntity[];
  /** A wall type by id (the document's, or the starter library's). */
  wallType(id: string): WallTypeEntity | undefined;
  /** A material by id: the document's, else the library's, else generic. */
  material(id: string): MaterialEntity;
  openings(): OpeningEntity[];
  levels(): LevelEntity[];
  rooms(): RoomEntity[];
  roofs(): RoofEntity[];
  stairs(): StairEntity[];
  blocks(): BlockEntity[];
  furniture(): FurnitureEntity[];
}

/** One mesh's worth of a piece of furniture: the triangles of one surface (a slot or a fixed material). */
interface FurniturePiece {
  readonly surface: string;
  readonly geometry: BufferGeometry;
  readonly edges: EdgesGeometry;
}

/** A piece's geometry for an item at a size, shared by every piece like it. */
interface SharedFurniture {
  readonly pieces: readonly FurniturePiece[];
  users: number;
}

/** A room as found from the walls right now, for labels and the inspector. */
export interface RoomInfo extends RoomFace {
  /** The room this area is, or null while an edit is in progress and it has none yet. */
  readonly id: string | null;
  readonly name: string;
  readonly level: string;
}

/** A roof as shown: on the footprint it stands over right now (mid-edit too), and its shape there. */
export interface RoofInfo {
  readonly params: RoofParams;
  /** Null if it can't be built as set (an overhang too big, or edges that leave part unreached). */
  readonly geometry: RoofGeometry | null;
}

/** A stair as shown: its fields, how far it climbs and its shape (null if it can't be built as set). */
export interface StairInfo {
  readonly level: string;
  readonly params: StairParams;
  readonly geometry: StairGeometry | null;
}

/** Gives a geometry world-scale texture coordinates (metres) from its positions and face normals. */
function addUVs(geometry: BufferGeometry, positions: Float32Array, normals: Float32Array): void {
  geometry.setAttribute("uv", new BufferAttribute(planarUVs(positions, normals), 2));
}

/**
 * A flat, upward-facing (or downward-facing) floor at height z, as a non-indexed mesh: a polygon, less
 * any openings cut through it (each piece left is triangulated with its holes). Textured in plan x and y.
 */
function flatGeometry(
  polygon: readonly Vec2[],
  z: number,
  down = false,
  openings: readonly (readonly Vec2[])[] = [],
): BufferGeometry {
  const pieces: { points: readonly Vec2[]; triangles: readonly number[] }[] = openings.length
    ? subtractPolygons([polygon], openings).map((r) => triangulateRegion(r))
    : [{ points: polygon, triangles: triangulate(polygon) }];
  const count = pieces.reduce((n, p) => n + p.triangles.length, 0);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  let v = 0;
  for (const { points, triangles } of pieces) {
    for (let t = 0; t < triangles.length; t += 3) {
      const order = down
        ? [triangles[t]!, triangles[t + 2]!, triangles[t + 1]!]
        : [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
      for (const i of order) {
        positions[v * 3] = points[i]![0];
        positions[v * 3 + 1] = points[i]![1];
        positions[v * 3 + 2] = z;
        normals[v * 3 + 2] = down ? -1 : 1;
        v++;
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  addUVs(geometry, positions, normals);
  geometry.computeBoundingSphere();
  return geometry;
}

/** A slab edge standing on a wall below, and the finish it is dressed in to match that wall's outside. */
interface SlabBand {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly material: string;
}

/** How far a slab edge's dressing stands proud of the slab, so the two don't flicker, mm. */
const BAND_PROUD = 2;

/**
 * An upright strip along a slab's outer edge from `a` to `b` (a counter-clockwise outline's edge, so the
 * outside is on its right), from `bottom` to `top`: the slab edge dressed in a wall finish. Textured like
 * wall faces, so a pattern runs on from the wall under it.
 */
function bandGeometry(a: Vec2, b: Vec2, bottom: number, top: number): BufferGeometry {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n: Vec2 = [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
  const p = (q: Vec2, z: number) => [q[0] + n[0] * BAND_PROUD, q[1] + n[1] * BAND_PROUD, z];
  // Two triangles, counter-clockwise seen from outside.
  const positions = new Float32Array(
    [p(a, bottom), p(b, bottom), p(b, top), p(a, bottom), p(b, top), p(a, top)].flat(),
  );
  const normals = new Float32Array(Array.from({ length: 6 }, () => [n[0], n[1], 0]).flat());
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  addUVs(geometry, positions, normals);
  geometry.computeBoundingSphere();
  return geometry;
}

/** A slab: its footprint extruded, less any openings cut through it. */
function slabMeshes(
  footprint: readonly Vec2[],
  bottom: number,
  top: number,
  openings: readonly (readonly Vec2[])[],
) {
  const regions: Region[] = openings.length
    ? subtractPolygons([footprint], openings)
    : [{ outer: footprint, holes: [] }];
  return regions.map((r) =>
    openings.length ? extrudeRegion(r, bottom, top) : extrudePolygon(r.outer, bottom, top),
  );
}

/** Unit cube with its base on z = 0, scaled per block. Shared by every block. */
export function createUnitBlockGeometry(): BoxGeometry {
  return new BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
}

/** Mesh data split into runs by surface, as the domain builds it. */
interface SurfaceMeshData<S extends string> {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly groups: readonly { readonly surface: S; readonly start: number; readonly count: number }[];
}

/**
 * A lamp's colour as eyes used to lamplight see it: its colour temperature halfway to white. A camera set
 * for daylight shows 2700 K as orange; a room lit by it looks warm white.
 */
function lampColour(kelvin: number): [number, number, number] {
  const [r, g, b] = kelvinToRgb(kelvin);
  return [(r + 1) / 2, (g + 1) / 2, (b + 1) / 2];
}

/**
 * Keeps viewport objects in step with the document. Geometry is derived from entities and
 * never edited directly.
 *
 * Blocks are independent, so each change touches only its own object. Walls depend on their
 * neighbours (joins) and their openings, so any wall, opening, room, roof, stair or level change
 * re-solves every level's outlines, decides which openings can be cut, traces the rooms, lays out the
 * stairs, places the roofs, and rebuilds just the objects whose inputs changed. Stairs cut openings in
 * the slab and room floors of the level above and the ceilings of their own level. Everything stands at
 * its level's elevation; levels can be hidden, and roofs hidden on their own.
 *
 * Room floors are pickable viewport objects under the room's id. Slabs and ceilings are not:
 * they live in one group per level beside the entities.
 */
export class SceneSync {
  private readonly unitBox = createUnitBlockGeometry();
  private readonly unitEdges = new EdgesGeometry(this.unitBox);
  /** Centred unit cube, scaled per opening part. */
  private readonly unitCube = new BoxGeometry(1, 1, 1);
  private readonly unitCubeEdges = new EdgesGeometry(this.unitCube);
  private readonly edgeMaterial = new LineBasicMaterial({
    color: "#2a303b",
    transparent: true,
    opacity: 0.32,
  });
  private readonly materials = new Map<string, MeshStandardMaterial>();
  /** Wall materials by colour and finish, shared by every wall that shows them. */
  private readonly wallMaterials = new Map<string, MeshStandardMaterial>();
  private readonly partMaterials: Record<PartMaterial, Material> = {
    doorFrame: new MeshStandardMaterial({ color: "#f6f4ef", roughness: 0.6, metalness: 0 }),
    windowFrame: new MeshStandardMaterial({ color: "#454b54", roughness: 0.55, metalness: 0.1 }),
    leaf: new MeshStandardMaterial({ color: "#c09a6b", roughness: 0.7, metalness: 0 }),
    glass: new MeshStandardMaterial({
      color: "#a9cbe0",
      roughness: 0.05,
      metalness: 0,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    }),
    handle: new MeshStandardMaterial({ color: "#9aa0a8", roughness: 0.35, metalness: 0.8 }),
  };
  private readonly conflictMaterial = new MeshBasicMaterial({
    color: "#e5484d",
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  private readonly conflictEdgeMaterial = new LineBasicMaterial({ color: "#e5484d" });
  private readonly swingMaterial = new LineBasicMaterial({
    color: "#59606b",
    transparent: true,
    opacity: 0.6,
  });
  /** Lit diffusers of light fittings, by colour temperature and brightness (ADR 0009). */
  private readonly glowMaterials = new Map<string, MeshStandardMaterial>();
  /** The soffit under a roof and the fascias and verges around its edge (the covering is a finish). */
  private readonly roofMaterials: Record<Exclude<RoofSurface, "top">, MeshStandardMaterial> = {
    under: new MeshStandardMaterial({ color: "#e9e4da", roughness: 0.9, metalness: 0 }),
    edge: new MeshStandardMaterial({ color: "#f3f1ec", roughness: 0.7, metalness: 0 }),
  };
  /** A stair's body under its treads (the treads are a finish). */
  private readonly stairBodyMaterial = new MeshStandardMaterial({
    color: "#ebe7df",
    roughness: 0.9,
    metalness: 0,
  });
  /** Slab bottom, top and edges. */
  private readonly slabMaterials = [
    new MeshStandardMaterial({ color: "#b9b2a6", roughness: 0.95, metalness: 0 }),
    new MeshStandardMaterial({ color: "#d3ccc0", roughness: 0.95, metalness: 0 }),
    new MeshStandardMaterial({ color: "#a39c90", roughness: 0.95, metalness: 0 }),
  ];
  /**
   * Finishes (wall faces and layers, floors, ceilings, roof coverings, treads), one textured material per
   * material id. Ceilings face down only (front side), so they hide nothing when looking in from above.
   */
  private readonly finishes = new FinishMaterials();
  /** Where rooms touch each wall face, by `wallId:side`, as last traced. */
  private stretchMap: ReadonlyMap<string, FaceStretch[]> = new Map();
  /** Last built inputs per wall, opening, room floor and roof, to skip rebuilding unchanged ones. */
  private readonly wallKeys = new Map<string, string>();
  private readonly openingKeys = new Map<string, string>();
  private readonly floorKeys = new Map<string, string>();
  private readonly roofKeys = new Map<string, string>();
  private readonly stairKeys = new Map<string, string>();
  /** Furniture geometry by item and size, shared (ADR 0008), and which shape each piece uses. */
  private readonly furnitureShapes = new Map<string, SharedFurniture>();
  private readonly furnitureKeys = new Map<string, { shape: string; look: string }>();
  /** Slabs, ceilings and not-yet-named floors, one group per level. */
  private readonly levelGroups = new Map<string, { group: Group; key: string }>();
  /** The level each object stands on, for hiding levels. */
  private readonly objectLevels = new Map<string, string>();
  /** What each room enclosed when last seen, to follow rooms through an edit in progress. */
  private readonly roomMemory = new Map<string, PreviousRoom>();
  private conflictIds = new Set<string>();
  private roomInfos: RoomInfo[] = [];
  private outlineMap: ReadonlyMap<string, WallOutline> = new Map();
  private cutMap: ReadonlyMap<string, OpeningCut> = new Map();
  private footprintMap: ReadonlyMap<string, Vec2[][]> = new Map();
  private roofMap: ReadonlyMap<string, RoofInfo> = new Map();
  private stairMap: ReadonlyMap<string, StairInfo> = new Map();
  private visible: (levelId: string) => boolean = () => true;
  private roofsShown = true;

  private readonly stopModels: () => void;

  constructor(
    private readonly viewport: Viewport,
    private readonly source: SceneSource,
    /** Imported models' meshes (ADR 0012), shared by their pieces. */
    private readonly models: ModelLibrary,
  ) {
    // Names for exports (ADR 0013), kept out of `name`, which holds library material ids.
    const exportNames: [Material, string][] = [
      [this.partMaterials.doorFrame, "Door frame"],
      [this.partMaterials.windowFrame, "Window frame"],
      [this.partMaterials.leaf, "Door leaf"],
      [this.partMaterials.glass, "Glass"],
      [this.partMaterials.handle, "Handle"],
      [this.roofMaterials.under, "Roof soffit"],
      [this.roofMaterials.edge, "Fascia"],
      [this.stairBodyMaterial, "Stair"],
      [this.slabMaterials[0]!, "Slab underside"],
      [this.slabMaterials[1]!, "Slab top"],
      [this.slabMaterials[2]!, "Slab edge"],
    ];
    for (const [material, name] of exportNames) material.userData.exportName = name;
    // A door or window that doesn't fit shows as a red stand-in, which is a drawing aid.
    this.conflictMaterial.userData.aid = true;
    // A model that finishes loading takes the place of its pieces' placeholder boxes.
    this.stopModels = models.onLoaded((asset) => {
      for (const piece of this.source.furniture())
        if (furnitureItem(piece.item).model?.asset === asset) this.upsertFurniture(piece);
    });
  }

  /** Openings that don't fit in their wall as placed, so aren't cut. */
  get conflicts(): ReadonlySet<string> {
    return this.conflictIds;
  }

  /** The rooms the walls enclose right now, on every level. */
  get rooms(): readonly RoomInfo[] {
    return this.roomInfos;
  }

  /** Every wall's solved outline as the walls stand now. */
  get outlines(): ReadonlyMap<string, WallOutline> {
    return this.outlineMap;
  }

  /** The holes cut for openings that fit, by opening id. */
  get cuts(): ReadonlyMap<string, OpeningCut> {
    return this.cutMap;
  }

  /** Every roof as shown now, by id. */
  get roofs(): ReadonlyMap<string, RoofInfo> {
    return this.roofMap;
  }

  /** Every stair as shown now, by id. */
  get stairs(): ReadonlyMap<string, StairInfo> {
    return this.stairMap;
  }

  /** Outlines of each group of joined walls enclosing rooms on a level: where slabs and roofs go. */
  footprints(levelId: string): readonly Vec2[][] {
    return this.footprintMap.get(levelId) ?? [];
  }

  /** Where rooms touch a wall face, along the wall from its start (none: the face is outside). */
  faceStretches(wallId: string, side: WallSide): readonly FaceStretch[] {
    return this.stretchMap.get(`${wallId}:${side}`) ?? [];
  }

  /**
   * The ids of the materials an object's mesh shows, in the order its parts were built: for tests to
   * check that a finish reached the 3D view.
   */
  meshMaterials(id: string): string[] {
    const names: string[] = [];
    this.viewport.get(id)?.traverse((node) => {
      const mesh = node as Mesh;
      if (!mesh.isMesh || node.userData.helper) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
        if (m.name && !names.includes(m.name)) names.push(m.name);
    });
    return names;
  }

  /** The textured material for a material id. */
  private finish(id: string): MeshStandardMaterial {
    return this.finishes.get(this.source.material(id));
  }

  /**
   * Every entity object in the scene with the level it stands on (walls, doors and windows, room floors,
   * roofs, stairs, blocks and furniture), whatever is hidden, for exports (ADR 0013).
   */
  exportEntries(): { readonly id: string; readonly level: string; readonly roof: boolean }[] {
    return [...this.objectLevels].map(([id, level]) => ({ id, level, roof: this.roofKeys.has(id) }));
  }

  /** A level's slabs, ceilings and floors not yet in a room, if it has any. */
  levelGroup(levelId: string): Group | undefined {
    return this.levelGroups.get(levelId)?.group;
  }

  /** Shows only the levels the predicate accepts. */
  setVisibleLevels(visible: (levelId: string) => boolean): void {
    this.visible = visible;
    this.applyVisibility();
  }

  /** Shows or hides every roof, to see into the rooms under them. */
  setRoofsShown(shown: boolean): void {
    this.roofsShown = shown;
    this.applyVisibility();
  }

  apply(changes: readonly EntityChange<HouseEntity>[]): void {
    let modelChanged = false;
    let levelsChanged = false;
    for (const { id, before, after } of changes) {
      if (isLevel(before) || isLevel(after)) levelsChanged = true;
      else if (isMaterial(before) || isMaterial(after)) {
        // Textures update in place; walls rebuild for their cut colours, and the plan for hatches.
        this.finishes.refresh(this.source.material(id));
        modelChanged = true;
      } else if (isWallType(before) || isWallType(after)) modelChanged = true;
      else if (isWall(before) || isWall(after) || isOpening(before) || isOpening(after)) modelChanged = true;
      else if (isRoom(before) || isRoom(after)) modelChanged = true;
      else if (isRoof(before) || isRoof(after)) modelChanged = true;
      else if (isStair(before) || isStair(after)) modelChanged = true;
      else if (isDimension(before) || isDimension(after))
        continue; // drawn as overlays
      else if (isFurniture(before) || isFurniture(after)) {
        if (isFurniture(after)) this.upsertFurniture(after);
        else this.removeFurniture(id);
      } else if (isModel(before) || isModel(after)) {
        // A model's units, up axis or size changed: its pieces show it anew.
        const item = `model:${id}`;
        for (const piece of this.source.furniture()) if (piece.item === item) this.upsertFurniture(piece);
      } else if (isBlock(after)) this.upsertBlock(after);
      else if (!after) this.removeBlock(id);
    }
    if (levelsChanged) {
      for (const block of this.source.blocks()) this.upsertBlock(block);
      for (const piece of this.source.furniture()) this.upsertFurniture(piece);
    }
    if (modelChanged || levelsChanged) this.syncModel();
  }

  private elevationOf(levelId: string): number {
    return this.source.levels().find((l) => l.id === levelId)?.elevation ?? 0;
  }

  private applyVisibility(): void {
    for (const [id, level] of this.objectLevels) {
      const object = this.viewport.get(id);
      if (object) object.visible = this.visible(level) && (this.roofsShown || !this.roofKeys.has(id));
    }
    for (const [level, { group }] of this.levelGroups) group.visible = this.visible(level);
    this.viewport.requestRender();
  }

  // ── Blocks ────────────────────────────────────────────────────

  private upsertBlock(block: BlockEntity): void {
    let mesh = this.viewport.get(block.id) as Mesh | undefined;
    if (!mesh) {
      const material = new MeshStandardMaterial({ color: block.color, roughness: 0.88, metalness: 0 });
      material.userData.exportName = "Block";
      mesh = new Mesh(this.unitBox, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.add(this.helperLines(this.unitEdges, this.edgeMaterial));
      this.materials.set(block.id, material);
      this.viewport.add(block.id, mesh);
    }
    const [x, y, z] = block.position;
    mesh.position.set(x, y, z + this.elevationOf(block.level));
    mesh.scale.set(...block.size);
    this.objectLevels.set(block.id, block.level);
    mesh.visible = this.visible(block.level);
    mesh.rotation.set(0, 0, block.rotation);
    this.materials.get(block.id)?.color.set(block.color);
    this.viewport.contentChanged();
  }

  private removeBlock(id: string): void {
    if (!this.materials.has(id)) return;
    this.objectLevels.delete(id);
    this.viewport.remove(id);
    this.materials.get(id)?.dispose();
    this.materials.delete(id);
  }

  // ── Furniture ─────────────────────────────────────────────────

  /** A piece's shape for its item and size, built once and shared by every piece like it. */
  private furnitureShape(key: string, piece: FurnitureEntity, item: FurnitureItem): SharedFurniture {
    let shared = this.furnitureShapes.get(key);
    if (shared) return shared;
    const mesh = furnitureMesh(item.parts(piece.size));
    const pieces = mesh.groups.map((group): FurniturePiece => {
      const positions = mesh.positions.slice(group.start * 3, (group.start + group.count) * 3);
      const normals = mesh.normals.slice(group.start * 3, (group.start + group.count) * 3);
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(positions, 3));
      geometry.setAttribute("normal", new BufferAttribute(normals, 3));
      addUVs(geometry, positions, normals);
      geometry.computeBoundingSphere();
      return { surface: group.surface, geometry, edges: new EdgesGeometry(geometry, 25) };
    });
    shared = { pieces, users: 0 };
    this.furnitureShapes.set(key, shared);
    return shared;
  }

  private releaseFurnitureShape(key: string): void {
    const shared = this.furnitureShapes.get(key);
    if (!shared || --shared.users > 0) return;
    for (const piece of shared.pieces) {
      piece.geometry.dispose();
      piece.edges.dispose();
    }
    this.furnitureShapes.delete(key);
  }

  /**
   * The material a piece's surface shows: its slot's finish, or the part's fixed material. A light fitting's
   * opal glass glows with its lamp's colour while the lamp shines.
   */
  private furnitureMaterial(
    piece: FurnitureEntity,
    surface: string,
    light: FittingLight | null,
  ): MeshStandardMaterial {
    if (light && surface === `material:${GLOW_MATERIAL_ID}`) return this.glowMaterial(light);
    if (surface.startsWith("material:")) return this.finish(surface.slice("material:".length));
    return this.finish(shownFinish(piece, surface === "trim" ? "trim" : "main") ?? "generic");
  }

  /**
   * The glowing diffuser for a lamp: its emissive colour is the lamp's, and `userData.glow` (cd/m²) tells the
   * viewport how bright it is when lamps shine; the viewport sets its intensity.
   */
  private glowMaterial(light: FittingLight): MeshStandardMaterial {
    const glow = glowLuminance(light);
    const key = `${light.kelvin}:${glow}`;
    let material = this.glowMaterials.get(key);
    if (!material) {
      const [r, g, b] = lampColour(light.kelvin);
      material = new MeshStandardMaterial({
        color: this.source.material(GLOW_MATERIAL_ID).color,
        roughness: 0.35,
        metalness: 0,
        emissiveIntensity: 0,
      });
      material.emissive.setRGB(r, g, b, SRGBColorSpace);
      material.userData.glow = glow;
      this.glowMaterials.set(key, material);
    }
    return material;
  }

  /**
   * The lamp in a light fitting, in the piece's frame: a spot shining down its cone, or a point lamp. Its
   * candela go in `userData`; the viewport turns them into intensity when lamps shine. Lamps cast no shadows,
   * so any number can be added without recompiling materials (ADR 0009).
   */
  private lamp(light: FittingLight): Object3D {
    const [r, g, b] = lampColour(light.kelvin);
    const reach = lightReach(light.candela);
    const lamp =
      light.kind === "spot"
        ? new SpotLight(0xffffff, 0, reach, Math.min(Math.PI / 2, (light.cone ?? Math.PI / 2) / 2), 0.5, 2)
        : new PointLight(0xffffff, 0, reach, 2);
    lamp.color.setRGB(r, g, b, SRGBColorSpace);
    lamp.castShadow = false;
    lamp.position.set(...light.position);
    lamp.userData.candela = light.on ? light.candela : 0;
    if (lamp instanceof SpotLight) {
      lamp.target.position.set(0, 0, -1000);
      lamp.add(lamp.target);
    }
    return lamp;
  }

  /**
   * Shows a piece: one mesh per surface (main, trim, fixed materials), each knowing its slot so the paint
   * tool can tell which was clicked. Moving or turning only moves the object; a new size or item swaps in
   * the shared shape for it.
   */
  private upsertFurniture(piece: FurnitureEntity): void {
    const item = furnitureItem(piece.item);
    if (item.model && this.models.status(item.model.asset) === "ready") {
      this.upsertModelPiece(piece, item);
      return;
    }
    // A piece of a model still loading, or whose model is missing, shows as a box of its size.
    const shown = item.model || item.id === "model:missing" ? "placeholder" : piece.item;
    const shape = `${shown}:${piece.size.map((v) => Math.round(v * 10) / 10).join("x")}`;
    const light = fittingLight(piece);
    const look = JSON.stringify([piece.finishes ?? {}, light && [light.on, light.lumens, light.kelvin]]);
    const previous = this.furnitureKeys.get(piece.id);
    let group = this.viewport.get(piece.id) as Group | undefined;
    if (!group || previous?.shape !== shape || previous.look !== look) {
      const shared = this.furnitureShape(shape, piece, shown === "placeholder" ? UNKNOWN_ITEM : item);
      shared.users++;
      const next = new Group();
      for (const part of shared.pieces) {
        const mesh = new Mesh(part.geometry, this.furnitureMaterial(piece, part.surface, light));
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.part = part.surface;
        mesh.add(this.helperLines(part.edges, this.edgeMaterial));
        next.add(mesh);
      }
      if (light) next.add(this.lamp(light));
      this.viewport.add(piece.id, next);
      if (previous) this.releaseFurnitureShape(previous.shape);
      this.furnitureKeys.set(piece.id, { shape, look });
      group = next;
    }
    group.position.set(piece.position[0], piece.position[1], this.elevationOf(piece.level) + piece.elevation);
    group.rotation.set(0, 0, piece.rotation);
    this.objectLevels.set(piece.id, piece.level);
    group.visible = this.visible(piece.level);
    this.viewport.contentChanged();
  }

  /**
   * Shows a piece of an imported model: the model's parts, shared with every piece of it, in a group fitted
   * to the piece's size. A material given a library finish shows that, on UVs in metres; the rest show the
   * model's own. Each mesh knows its slot, for the paint tool, and its outline, for selection.
   */
  private upsertModelPiece(piece: FurnitureEntity, item: FurnitureItem): void {
    const model = item.model!;
    const loaded = this.models.model(model.asset)!;
    const shape = `model:${model.id}|${model.asset}|${model.unit}|${model.up}|${JSON.stringify(model.bounds)}|${piece.size.join("x")}`;
    const look = JSON.stringify(piece.finishes ?? {});
    const previous = this.furnitureKeys.get(piece.id);
    let group = this.viewport.get(piece.id) as Group | undefined;
    if (!group || previous?.shape !== shape || previous.look !== look) {
      const next = new Group();
      const fit = new Group();
      fit.matrixAutoUpdate = false;
      fit.matrix.fromArray(modelFitMatrix(model, piece.size));
      loaded.flat.parts.forEach((part, index) => {
        const slot = modelSlot(part.slot);
        const own = shownFinish(piece, slot);
        const geometry = own ? (this.models.metricPart(model, index) ?? part.geometry) : part.geometry;
        const material = own ? this.finish(own) : loaded.flat.materials[part.slot]!.material;
        const mesh = new Mesh(geometry, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.part = slot;
        mesh.userData.outline = loaded.outlines[index];
        const edges = loaded.edges[index];
        if (edges) mesh.add(this.helperLines(edges, this.edgeMaterial));
        fit.add(mesh);
      });
      next.add(fit);
      this.viewport.add(piece.id, next);
      if (previous) this.releaseFurnitureShape(previous.shape);
      this.furnitureKeys.set(piece.id, { shape, look });
      group = next;
    }
    group.position.set(piece.position[0], piece.position[1], this.elevationOf(piece.level) + piece.elevation);
    group.rotation.set(0, 0, piece.rotation);
    this.objectLevels.set(piece.id, piece.level);
    group.visible = this.visible(piece.level);
    this.viewport.contentChanged();
  }

  private removeFurniture(id: string): void {
    const previous = this.furnitureKeys.get(id);
    if (!previous) return;
    this.furnitureKeys.delete(id);
    this.objectLevels.delete(id);
    this.viewport.remove(id);
    this.releaseFurnitureShape(previous.shape);
  }

  // ── Walls and openings ────────────────────────────────────────

  private syncModel(): void {
    const walls = this.source.walls();
    const openings = this.source.openings();
    const levels = this.source.levels();
    const elevations = new Map(levels.map((l) => [l.id, l.elevation]));
    const outlines = new Map<string, WallOutline>();
    const plans = new Map<string, RoomFace[]>();
    const footprints = new Map<string, Vec2[][]>();
    for (const [level, list] of wallsByLevel(walls)) {
      const graph = solveWallGraph(list);
      graph.outlines.forEach((outline, id) => outlines.set(id, outline));
      const plan = planRooms(list, graph);
      plans.set(level, plan.rooms);
      footprints.set(level, plan.footprints);
    }
    // Which room each traced area is, and so which room each stretch of wall face looks into.
    const rooms = this.source.rooms();
    const roomsById = new Map(rooms.map((r) => [r.id, r]));
    const matches = new Map<string, readonly (string | undefined)[]>();
    const stretches = new Map<string, FaceStretch[]>();
    for (const level of levels) {
      const faces = plans.get(level.id) ?? [];
      const onLevel = rooms.filter((r) => r.level === level.id);
      const { byFace } = matchRooms(faces, onLevel, (id) => this.roomMemory.get(id));
      matches.set(level.id, byFace);
      faces.forEach((face, f) => {
        for (const span of face.spans) {
          const key = `${span.wall}:${span.side}`;
          const list = stretches.get(key) ?? [];
          list.push({ from: span.from, to: span.to, room: byFace[f] ?? null });
          stretches.set(key, list);
        }
      });
    }
    this.stretchMap = stretches;

    const byHost = openingsByHost(openings);
    const cuts = new Map<string, OpeningCut>();
    const conflicts = new Set<string>();
    const present = new Set<string>();

    for (const wall of walls) {
      present.add(wall.id);
      this.objectLevels.set(wall.id, wall.level);
      const elevation = elevations.get(wall.level) ?? 0;
      const existing = this.viewport.get(wall.id);
      if (existing) existing.position.z = elevation;
      const outline = outlines.get(wall.id);
      const hosted = byHost.get(wall.id) ?? [];
      const resolved = outline
        ? resolveOpenings(wall, outline, hosted)
        : { cuts: [], conflicts: hosted.map((o) => o.id) };
      resolved.cuts.forEach((c) => cuts.set(c.id, c));
      resolved.conflicts.forEach((id) => conflicts.add(id));
      const type = this.source.wallType(wall.typeId);
      const lookup = (id: string) => this.source.material(id);
      const bands = layerBands(wall, wallOffsets(wall), type, lookup);
      const typeFaces = faceMaterials(wall, type, lookup);
      const length = wallLength(wall);
      // Each face: the wall's own finish, else the finish of the room it looks into, else its layer.
      const parts = (side: WallSide): FaceParts =>
        faceParts(stretches.get(`${wall.id}:${side}`) ?? [], length, (room) => {
          const roomFinish = room ? roomsById.get(room)?.finishes?.walls : undefined;
          return wall.finishes?.[side] ?? roomFinish ?? typeFaces[side].id;
        });
      const faceFinishes = { left: parts("left"), right: parts("right") };
      const key = outline
        ? [
            wall.start,
            wall.end,
            wall.thickness,
            wall.justify,
            wall.height,
            wall.flipped,
            JSON.stringify(type?.layers ?? null),
            JSON.stringify(faceFinishes),
            bands.map((b) => b.material.color),
            outline.polygon.flat(),
            outline.startJoint,
            outline.endJoint,
            resolved.cuts.map((c) => [c.u0, c.u1, c.z0, c.z1]),
          ].join("|")
        : "";
      if (this.wallKeys.get(wall.id) === key) continue;
      this.wallKeys.set(wall.id, key);
      if (!outline) {
        // Too short to have a body (e.g. a wall being drawn that hasn't left its start yet).
        this.disposeObject(wall.id);
        continue;
      }
      const mesh = buildWallMesh(wall, outline, resolved.cuts, bands, {
        left: faceFinishes.left.splits,
        right: faceFinishes.right.splits,
      });
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
      geometry.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
      addUVs(geometry, mesh.positions, mesh.normals);
      const materials: Material[] = [];
      for (const group of mesh.groups) {
        const material = this.wallSurfaceMaterial(group.surface, faceFinishes, bands);
        let index = materials.indexOf(material);
        if (index < 0) index = materials.push(material) - 1;
        geometry.addGroup(group.start, group.count, index);
      }
      geometry.computeBoundingSphere();
      this.setWallGeometry(wall.id, geometry, materials);
      this.viewport.get(wall.id)!.position.z = elevation;
    }
    for (const id of [...this.wallKeys.keys()]) {
      if (present.has(id)) continue;
      this.wallKeys.delete(id);
      this.objectLevels.delete(id);
      this.disposeObject(id);
    }

    const wallsById = new Map(walls.map((w) => [w.id, w]));
    const openingIds = new Set<string>();
    for (const opening of openings) {
      openingIds.add(opening.id);
      const host = wallsById.get(opening.host);
      const cut = cuts.get(opening.id);
      if (host) this.objectLevels.set(opening.id, host.level);
      const elevation = host ? (elevations.get(host.level) ?? 0) : 0;
      const key = host
        ? [
            host.start,
            host.end,
            host.thickness,
            host.justify,
            opening.typeId,
            opening.offset,
            opening.width,
            opening.height,
            opening.sill,
            opening.hinge,
            opening.side,
            elevation,
            cut ? [cut.u0, cut.u1, cut.z0, cut.z1] : "conflict",
          ].join("|")
        : "";
      if (this.openingKeys.get(opening.id) === key) continue;
      this.openingKeys.set(opening.id, key);
      if (!host) {
        this.disposeObject(opening.id);
        continue;
      }
      // Rebuild in place so selection and hover highlights carry over.
      const existing = this.viewport.get(opening.id) as Group | undefined;
      const group = existing ?? new Group();
      for (const child of [...group.children]) {
        disposeOwned(child);
        group.remove(child);
      }
      this.buildOpening(group, opening, host, cut);
      group.position.z += elevation;
      if (existing) this.viewport.refresh(opening.id);
      else this.viewport.add(opening.id, group);
    }
    for (const id of [...this.openingKeys.keys()]) {
      if (openingIds.has(id)) continue;
      this.openingKeys.delete(id);
      this.objectLevels.delete(id);
      this.disposeObject(id);
    }

    this.conflictIds = conflicts;
    this.outlineMap = outlines;
    this.cutMap = cuts;
    this.footprintMap = footprints;
    const stairs = this.syncStairs(levels, elevations);
    // Each stair cuts the floor of the level above it, and the ceilings of the rooms it rises from.
    const floorOpenings = new Map<string, Vec2[][]>();
    const ceilingOpenings = new Map<string, Vec2[][]>();
    const push = (map: Map<string, Vec2[][]>, level: string, outline: readonly Vec2[]) => {
      const list = map.get(level);
      if (list) list.push([...outline]);
      else map.set(level, [[...outline]]);
    };
    for (const info of stairs.values()) {
      if (!info.geometry) continue;
      push(ceilingOpenings, info.level, info.geometry.outline);
      const above = levelAbove(levels, info.level);
      if (above) push(floorOpenings, above.id, info.geometry.outline);
    }
    this.syncRooms(levels, plans, matches, footprints, floorOpenings, ceilingOpenings);
    this.syncRoofs(walls, elevations, footprints);
    this.applyVisibility();
  }

  /**
   * Builds floors, ceilings and slabs per level for the traced areas (matched to rooms in `matches`),
   * in each room's floor and ceiling finishes, with the openings stairs cut in each level's floor and in
   * its rooms' ceilings.
   */
  private syncRooms(
    levels: readonly LevelEntity[],
    plans: ReadonlyMap<string, RoomFace[]>,
    matches: ReadonlyMap<string, readonly (string | undefined)[]>,
    footprints: ReadonlyMap<string, Vec2[][]>,
    floorOpenings: ReadonlyMap<string, Vec2[][]>,
    ceilingOpenings: ReadonlyMap<string, Vec2[][]>,
  ): void {
    const rooms = this.source.rooms();
    const infos: RoomInfo[] = [];
    const floors = new Set<string>();
    for (const level of levels) {
      const faces = plans.get(level.id) ?? [];
      const onLevel = rooms.filter((r) => r.level === level.id);
      const byFace = matches.get(level.id) ?? [];
      const loose: RoomFace[] = [];
      const ceilings: { polygon: Vec2[]; height: number; material: string }[] = [];
      const openings = floorOpenings.get(level.id) ?? [];
      faces.forEach((face, f) => {
        const room = onLevel.find((r) => r.id === byFace[f]);
        infos.push({ ...face, id: room?.id ?? null, name: room?.name ?? "Room", level: level.id });
        ceilings.push({
          polygon: face.polygon,
          height: room?.ceilingHeight ?? defaultCeilingHeight(levels, level.id),
          material: room ? shownFinish(room, "ceiling")! : FINISH_DEFAULTS.ceiling,
        });
        if (!room) {
          loose.push(face);
          return;
        }
        this.roomMemory.set(room.id, { sides: face.sides, area: face.area });
        floors.add(room.id);
        this.objectLevels.set(room.id, level.id);
        const material = shownFinish(room, "floor")!;
        const key = [level.elevation, face.polygon.flat(), JSON.stringify(openings), material].join("|");
        if (this.floorKeys.get(room.id) === key) return;
        this.floorKeys.set(room.id, key);
        this.setFloor(
          room.id,
          flatGeometry(face.polygon, level.elevation + FLOOR_Z, false, openings),
          this.finish(material),
        );
      });
      const footprint = footprints.get(level.id) ?? [];
      this.syncLevelGroup(
        level,
        footprint,
        this.slabBands(level, levels, footprint),
        loose,
        ceilings,
        openings,
        ceilingOpenings.get(level.id) ?? [],
      );
    }
    for (const id of [...this.floorKeys.keys()]) {
      if (floors.has(id)) continue;
      this.floorKeys.delete(id);
      this.objectLevels.delete(id);
      this.disposeObject(id);
    }
    for (const id of [...this.roomMemory.keys()])
      if (!rooms.some((r) => r.id === id)) this.roomMemory.delete(id);
    for (const [id, entry] of [...this.levelGroups]) {
      if (levels.some((l) => l.id === id)) continue;
      this.clearGroup(entry.group);
      this.viewport.modelRoot.remove(entry.group);
      this.levelGroups.delete(id);
    }
    this.roomInfos = infos;
  }

  /**
   * Rebuilds a level's slabs, ceilings and unnamed floors when any of them changed. `openings` are cut
   * through its slabs and floors (stairs coming up from below), `ceilingOpenings` through its ceilings
   * (stairs going up from it).
   */
  private syncLevelGroup(
    level: LevelEntity,
    footprints: readonly Vec2[][],
    bands: readonly SlabBand[],
    loose: readonly RoomFace[],
    ceilings: readonly { polygon: Vec2[]; height: number; material: string }[],
    openings: readonly Vec2[][],
    ceilingOpenings: readonly Vec2[][],
  ): void {
    const key = JSON.stringify([
      level.elevation,
      level.slabThickness,
      footprints,
      bands,
      loose.map((f) => f.polygon),
      ceilings,
      openings,
      ceilingOpenings,
    ]);
    let entry = this.levelGroups.get(level.id);
    if (entry?.key === key) return;
    if (!entry) {
      entry = { group: new Group(), key };
      entry.group.name = `level:${level.id}`;
      this.viewport.modelRoot.add(entry.group);
      this.levelGroups.set(level.id, entry);
    }
    entry.key = key;
    const { group } = entry;
    this.clearGroup(group);
    if (level.slabThickness > 0) {
      const slabs = footprints.flatMap((footprint) =>
        slabMeshes(footprint, level.elevation - level.slabThickness, level.elevation, openings),
      );
      for (const prism of slabs) {
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(prism.positions, 3));
        geometry.setAttribute("normal", new BufferAttribute(prism.normals, 3));
        geometry.addGroup(prism.groups.bottom[0], prism.groups.bottom[1], 0);
        geometry.addGroup(prism.groups.top[0], prism.groups.top[1], 1);
        geometry.addGroup(prism.groups.sides[0], prism.groups.sides[1], 2);
        geometry.computeBoundingSphere();
        const slab = new Mesh(geometry, this.slabMaterials);
        slab.castShadow = true;
        slab.receiveShadow = true;
        slab.add(this.helperLines(new EdgesGeometry(geometry), this.edgeMaterial));
        group.add(slab);
      }
      for (const band of bands) {
        const top = level.elevation;
        const dressing = new Mesh(
          bandGeometry(band.a, band.b, top - level.slabThickness, top),
          this.finish(band.material),
        );
        dressing.castShadow = true;
        dressing.receiveShadow = true;
        group.add(dressing);
      }
    }
    for (const face of loose) {
      const floor = new Mesh(
        flatGeometry(face.polygon, level.elevation + FLOOR_Z, false, openings),
        this.finish(FINISH_DEFAULTS.floor),
      );
      floor.receiveShadow = true;
      group.add(floor);
    }
    for (const { polygon, height, material } of ceilings) {
      group.add(
        new Mesh(
          flatGeometry(polygon, level.elevation + height - CEILING_GAP, true, ceilingOpenings),
          this.finish(material),
        ),
      );
    }
    group.traverse((node) => {
      node.raycast = noRaycast;
      node.userData.helper = true;
    });
    group.visible = this.visible(level.id);
    this.viewport.requestRender();
  }

  /**
   * The edges of a level's slab that stand on a wall of the level below, each with the finish that wall
   * shows outside (its own, else its outer layer, as gable ends do). The slab edge is dressed in it, so
   * brick or render runs on up past the floor instead of a band of slab showing between storeys.
   */
  private slabBands(
    level: LevelEntity,
    levels: readonly LevelEntity[],
    footprints: readonly Vec2[][],
  ): SlabBand[] {
    if (!(level.slabThickness > 0) || !footprints.length) return [];
    let below: LevelEntity | null = null;
    for (const l of levels)
      if (l.elevation < level.elevation && (!below || l.elevation > below.elevation)) below = l;
    if (!below) return [];
    const walls = this.source.walls().filter((w) => w.level === below.id);
    const lookup = (id: string) => this.source.material(id);
    const bands: SlabBand[] = [];
    for (const footprint of footprints) {
      footprint.forEach((a, edge) => {
        const under = wallUnderEdge(footprint, edge, walls);
        if (!under) return;
        const material =
          under.wall.finishes?.[under.side] ??
          faceMaterials(under.wall, this.source.wallType(under.wall.typeId), lookup)[under.side].id;
        bands.push({ a, b: footprint[(edge + 1) % footprint.length]!, material });
      });
    }
    return bands;
  }

  private clearGroup(group: Group): void {
    group.traverse((node) => {
      if (node !== group) (node as Mesh).geometry?.dispose();
    });
    group.clear();
  }

  private setFloor(id: string, geometry: BufferGeometry, material: Material): void {
    const existing = this.viewport.get(id) as Mesh | undefined;
    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geometry;
      existing.material = material;
      this.viewport.refresh(id);
      return;
    }
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.userData.ownsGeometry = true;
    this.viewport.add(id, mesh);
  }

  // ── Stairs ────────────────────────────────────────────────────

  /** Lays out every stair for the height its level climbs and rebuilds the ones that changed. */
  private syncStairs(
    levels: readonly LevelEntity[],
    elevations: ReadonlyMap<string, number>,
  ): Map<string, StairInfo> {
    const infos = new Map<string, StairInfo>();
    for (const stair of this.source.stairs()) {
      this.objectLevels.set(stair.id, stair.level);
      const params: StairParams = {
        shape: stair.shape,
        start: stair.start,
        angle: stair.angle,
        side: stair.side,
        width: stair.width,
        risers: stair.risers,
        going: stair.going,
        split: stair.split,
        gap: stair.gap,
        rise: stairRise(levels, stair.level),
      };
      const geometry = stairGeometry(params);
      infos.set(stair.id, { level: stair.level, params, geometry });
      const elevation = elevations.get(stair.level) ?? 0;
      const existing = this.viewport.get(stair.id) as Group | undefined;
      if (existing) existing.position.z = elevation;
      const treads = shownFinish(stair, "treads")!;
      const key = JSON.stringify([params, treads]);
      if (this.stairKeys.get(stair.id) === key) continue;
      this.stairKeys.set(stair.id, key);
      // Rebuild in place so selection and hover highlights carry over.
      const group = existing ?? new Group();
      for (const child of [...group.children]) {
        disposeOwned(child);
        group.remove(child);
      }
      if (geometry)
        group.add(
          this.surfaceMesh(stairMesh(geometry), (surface: StairSurface) =>
            surface === "tread" ? this.finish(treads) : this.stairBodyMaterial,
          ),
        );
      group.position.z = elevation;
      if (existing) this.viewport.refresh(stair.id);
      else this.viewport.add(stair.id, group);
    }
    for (const id of [...this.stairKeys.keys()]) {
      if (infos.has(id)) continue;
      this.stairKeys.delete(id);
      this.objectLevels.delete(id);
      this.disposeObject(id);
    }
    this.stairMap = infos;
    return infos;
  }

  // ── Roofs ─────────────────────────────────────────────────────

  /**
   * Builds each roof on the footprint it stands over now, so it follows walls being dragged before
   * the edit commits (the editor's commit hook then stores the new outline), with each gable end
   * filled down to the wall plate, as deep as the wall under it and in its finishes.
   */
  private syncRoofs(
    walls: readonly WallEntity[],
    elevations: ReadonlyMap<string, number>,
    footprints: ReadonlyMap<string, Vec2[][]>,
  ): void {
    const infos = new Map<string, RoofInfo>();
    const present = new Set<string>();
    for (const roof of this.source.roofs()) {
      present.add(roof.id);
      this.objectLevels.set(roof.id, roof.level);
      const elevation = elevations.get(roof.level) ?? 0;
      const placed = followFootprint(roof, footprints.get(roof.level) ?? []);
      const params: RoofParams = {
        outline: placed?.outline ?? roof.outline,
        edges: placed?.edges ?? roof.edges,
        pitch: roof.pitch,
        overhang: roof.overhang,
        thickness: roof.thickness,
        baseHeight: roof.baseHeight,
      };
      const geometry = roofGeometry(params);
      infos.set(roof.id, { params, geometry });
      const onLevel = walls.filter((w) => w.level === roof.level);
      const lookup = (id: string) => this.source.material(id);
      // Gable ends show the faces of the wall under them: its own finish on that face, else its layer.
      const infills = geometry
        ? params.edges.flatMap((kind, edge) => {
            if (kind !== "gable") return [];
            const profile = gableProfile(params, geometry, edge);
            if (!profile) return [];
            const under = wallUnderEdge(params.outline, edge, onLevel);
            if (!under)
              return [{ edge, profile, depth: DEFAULT_INFILL_DEPTH, outside: "generic", inside: "generic" }];
            const faces = faceMaterials(under.wall, this.source.wallType(under.wall.typeId), lookup);
            const inner = under.side === "left" ? "right" : "left";
            return [
              {
                edge,
                profile,
                depth: under.wall.thickness,
                outside: under.wall.finishes?.[under.side] ?? faces[under.side].id,
                inside: under.wall.finishes?.[inner] ?? faces[inner].id,
              },
            ];
          })
        : [];
      const covering = shownFinish(roof, "covering")!;
      const key = JSON.stringify([params, infills, covering]);
      const existing = this.viewport.get(roof.id) as Group | undefined;
      if (existing) existing.position.z = elevation;
      if (this.roofKeys.get(roof.id) === key) continue;
      this.roofKeys.set(roof.id, key);
      // Rebuild in place so selection and hover highlights carry over.
      const group = existing ?? new Group();
      for (const child of [...group.children]) {
        disposeOwned(child);
        group.remove(child);
      }
      if (geometry) {
        group.add(
          this.surfaceMesh(roofMesh(geometry), (surface: RoofSurface) =>
            surface === "top" ? this.finish(covering) : this.roofMaterials[surface],
          ),
        );
        for (const infill of infills) {
          const panel = gableInfillMesh(params, infill.edge, infill.profile, infill.depth);
          group.add(
            this.surfaceMesh(panel, (surface: InfillSurface) =>
              this.finish(surface === "inside" ? infill.inside : infill.outside),
            ),
          );
        }
      }
      group.position.z = elevation;
      if (existing) this.viewport.refresh(roof.id);
      else this.viewport.add(roof.id, group);
    }
    for (const id of [...this.roofKeys.keys()]) {
      if (present.has(id)) continue;
      this.roofKeys.delete(id);
      this.objectLevels.delete(id);
      this.disposeObject(id);
    }
    this.roofMap = infos;
  }

  /** A mesh owning its geometry, one material per surface run, with outline edges. */
  private surfaceMesh<S extends string>(data: SurfaceMeshData<S>, material: (surface: S) => Material): Mesh {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
    geometry.setAttribute("normal", new BufferAttribute(data.normals, 3));
    addUVs(geometry, data.positions, data.normals);
    const materials: Material[] = [];
    for (const group of data.groups) {
      const m = material(group.surface);
      let index = materials.indexOf(m);
      if (index < 0) index = materials.push(m) - 1;
      geometry.addGroup(group.start, group.count, index);
    }
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, materials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.owned = true;
    const edges = this.helperLines(new EdgesGeometry(geometry, 20), this.edgeMaterial);
    edges.userData.owned = true;
    mesh.add(edges);
    return mesh;
  }

  /** A plain matte colour, shared by every wall top cut in it. */
  private colorMaterial(color: string): MeshStandardMaterial {
    const key = `${color}|0.95`;
    let material = this.wallMaterials.get(key);
    if (!material) {
      material = new MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 });
      material.userData.exportName = "Wall top";
      this.wallMaterials.set(key, material);
    }
    return material;
  }

  /** Frame, leaves, glass and swing for an opening that's cut; a red stand-in for one that doesn't fit. */
  private buildOpening(
    group: Group,
    opening: OpeningEntity,
    host: WallEntity,
    cut: OpeningCut | undefined,
  ): void {
    if (!cut) {
      const { point, angle } = openingPlacement(host, opening.offset);
      group.position.set(point[0], point[1], opening.sill);
      group.rotation.z = angle;
      const mesh = new Mesh(this.unitCube, this.conflictMaterial);
      mesh.position.set(0, 0, opening.height / 2);
      mesh.scale.set(opening.width, host.thickness + 40, opening.height);
      mesh.add(this.helperLines(this.unitCubeEdges, this.conflictEdgeMaterial));
      group.add(mesh);
      return;
    }
    const { point, angle } = openingPlacement(host, (cut.u0 + cut.u1) / 2);
    group.position.set(point[0], point[1], cut.z0);
    group.rotation.z = angle;
    const model = openingModel(openingType(opening.typeId), {
      width: cut.u1 - cut.u0,
      height: cut.z1 - cut.z0,
      depth: host.thickness,
      hinge: opening.hinge,
      side: opening.side,
    });
    for (const part of model.parts) {
      const mesh = new Mesh(this.unitCube, this.partMaterials[part.material]);
      mesh.position.set(...part.center);
      mesh.scale.set(...part.size);
      const glass = part.material === "glass";
      mesh.castShadow = !glass;
      mesh.receiveShadow = !glass;
      if (!glass) mesh.add(this.helperLines(this.unitCubeEdges, this.edgeMaterial));
      group.add(mesh);
    }
    if (model.swings.length) {
      const points: number[] = [];
      for (const line of model.swings) {
        for (let k = 0; k + 1 < line.length; k++) {
          points.push(line[k]![0], line[k]![1], SWING_Z, line[k + 1]![0], line[k + 1]![1], SWING_Z);
        }
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
      const swings = this.helperLines(geometry, this.swingMaterial);
      swings.userData.owned = true;
      group.add(swings);
    }
  }

  /**
   * The material for one surface of a wall: each part of a long face shows its finish, the top shows each
   * layer in a darker plain colour (like a section cut), and ends and reveals show each layer's material.
   */
  private wallSurfaceMaterial(
    surface: WallSurface,
    faces: { readonly left: FaceParts; readonly right: FaceParts },
    bands: readonly LayerBand[],
  ): MeshStandardMaterial {
    if (surface.kind === "face") {
      const parts = faces[surface.side];
      return this.finish(parts.materials[surface.part] ?? parts.materials[0]!);
    }
    const band = bands[surface.band]!;
    return surface.kind === "cut"
      ? this.colorMaterial(cutColor(band.material.color))
      : this.finish(band.material.id);
  }

  private setWallGeometry(id: string, geometry: BufferGeometry, materials: Material[]): void {
    const existing = this.viewport.get(id) as Mesh | undefined;
    const edges = this.helperLines(new EdgesGeometry(geometry), this.edgeMaterial);
    edges.userData.owned = true;
    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geometry;
      existing.material = materials;
      for (const child of [...existing.children]) {
        if (child.userData.owned) {
          (child as LineSegments).geometry.dispose();
          existing.remove(child);
        }
      }
      existing.add(edges);
      this.viewport.refresh(id);
      return;
    }
    const mesh = new Mesh(geometry, materials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.ownsGeometry = true;
    mesh.add(edges);
    this.viewport.add(id, mesh);
  }

  /** Non-pickable lines that highlights ignore. Lines marked `owned` have their own geometry to dispose. */
  private helperLines(geometry: BufferGeometry, material: LineBasicMaterial): LineSegments {
    const lines = new LineSegments(geometry, material);
    lines.userData.helper = true;
    lines.raycast = noRaycast;
    return lines;
  }

  /** Removes a wall's, opening's, roof's or stair's object and frees the geometry it owns. */
  private disposeObject(id: string): void {
    const object = this.viewport.get(id);
    if (!object) return;
    this.viewport.remove(id);
    disposeOwned(object);
  }

  dispose(): void {
    this.stopModels();
    for (const id of [...this.materials.keys()]) this.removeBlock(id);
    for (const id of [...this.furnitureKeys.keys()]) this.removeFurniture(id);
    for (const id of [
      ...this.wallKeys.keys(),
      ...this.openingKeys.keys(),
      ...this.floorKeys.keys(),
      ...this.roofKeys.keys(),
      ...this.stairKeys.keys(),
    ])
      this.disposeObject(id);
    this.wallKeys.clear();
    this.openingKeys.clear();
    this.floorKeys.clear();
    this.roofKeys.clear();
    this.stairKeys.clear();
    for (const { group } of this.levelGroups.values()) {
      this.clearGroup(group);
      this.viewport.modelRoot.remove(group);
    }
    this.levelGroups.clear();
    this.finishes.dispose();
    for (const material of this.glowMaterials.values()) material.dispose();
    this.glowMaterials.clear();
    this.stairBodyMaterial.dispose();
    for (const material of this.slabMaterials) material.dispose();
    for (const material of Object.values(this.roofMaterials)) material.dispose();
    this.unitBox.dispose();
    this.unitEdges.dispose();
    this.unitCube.dispose();
    this.unitCubeEdges.dispose();
    this.edgeMaterial.dispose();
    this.conflictMaterial.dispose();
    this.conflictEdgeMaterial.dispose();
    this.swingMaterial.dispose();
    for (const material of this.wallMaterials.values()) material.dispose();
    this.wallMaterials.clear();
    for (const material of Object.values(this.partMaterials)) material.dispose();
  }
}
