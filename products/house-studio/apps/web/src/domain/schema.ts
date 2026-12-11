import { createId, type Entity, type Schema } from "@keystone/doc-model";
import type { Vec2 } from "@keystone/geometry";
import type { UnitSystem } from "../units";
import { ensureMaterials } from "./materials";
import { DEFAULT_WALL_TYPE_ID, ensureWallTypes, libraryWallType, wallTypeThickness } from "./wallTypes";

export type { Vec2 };
export type Vec3 = readonly [number, number, number];

/** Where the house stands and which way it faces, for the sun (ADR 0009). */
export interface SiteSettings {
  /** What to call the place, e.g. "Bengaluru"; empty once a latitude or longitude is typed. */
  readonly place: string;
  /** Degrees, north positive. */
  readonly latitude: number;
  /** Degrees, east positive. */
  readonly longitude: number;
  /** The IANA time zone its clocks keep, e.g. "Asia/Kolkata". */
  readonly timeZone: string;
  /** Which way true north is in the plan, radians counter-clockwise from +x: π/2 when the plan's up is north. */
  readonly north: number;
}

/** How clear the sky is: a clear blue sky, a hazy one, or cloud that hides the sun. */
export type SkyKind = "clear" | "hazy" | "overcast";
/** Whether light fittings shine: always, never, or once the sun is low (`auto`). */
export type InteriorLights = "auto" | "on" | "off";

/** The moment and conditions the sun lighting shows; each unset field shows its default (ADR 0009). */
export interface LightingSettings {
  /** The day, `YYYY-MM-DD`. Unset: today at the site. */
  readonly date?: string;
  /** Clock time at the site, minutes after midnight. Unset: 15:00. */
  readonly time?: number;
  readonly sky?: SkyKind;
  /** Brighter or darker than the automatic exposure, stops. */
  readonly exposure?: number;
  readonly interior?: InteriorLights;
  /**
   * A photographed sky (an HDRI) in place of the procedural one (ADR 0012). Its sun sets the sun light, so
   * the date and time don't move it.
   */
  readonly hdri?: SkyPicture;
}

/** An HDRI panorama shown as the sky: an RGBE asset, what to call it, and how far it's turned. */
export interface SkyPicture {
  /** The asset holding the panorama as a Radiance `.hdr` (see `AssetStore`). */
  readonly asset: string;
  readonly name: string;
  /** Turn about the vertical, radians counter-clockwise seen from above. */
  readonly turn: number;
}

/** Project-wide settings. Exactly one per document, with a fixed id. */
export interface ProjectEntity extends Entity {
  readonly kind: "Project";
  readonly name: string;
  readonly unitSystem: UnitSystem;
  /** Where the house is. Unset: a place picked from this browser's time zone (ADR 0009). */
  readonly site?: SiteSettings;
  /** The moment and sky the sun lighting shows. */
  readonly lighting?: LightingSettings;
}

/**
 * A storey. Its elements stand on its floor at `elevation`; its floor slab hangs below that, and
 * the next level up normally starts `height` above it. Levels are ordered by elevation.
 */
export interface LevelEntity extends Entity {
  readonly kind: "Level";
  readonly name: string;
  /** Height of the finished floor above the project's zero, mm. */
  readonly elevation: number;
  /** Floor-to-floor height: where a level added above starts, mm. */
  readonly height: number;
  /** Thickness of the floor slab under the level's rooms and walls, mm. 0 for none. */
  readonly slabThickness: number;
}

/**
 * A simple massing block. The M0 stand-in element that proves the pipeline
 * (document → geometry → viewport → selection → undo → persistence).
 */
export interface BlockEntity extends Entity {
  readonly kind: "Block";
  readonly name: string;
  /** Id of the level it stands on. */
  readonly level: string;
  /** Centre of the base, mm, with z above the level's floor. */
  readonly position: Vec3;
  /** Width (x), depth (y), height (z), mm. */
  readonly size: Vec3;
  /** Rotation about the vertical axis, radians. */
  readonly rotation: number;
  /** Hex colour, e.g. "#d8d2c4". */
  readonly color: string;
}

/**
 * Which face the drawn reference line runs along, looking from start to end.
 * `center`: the line is the wall's centreline. `left`/`right`: the line is that face,
 * and the wall's thickness grows to the other side.
 */
export type WallJustify = "left" | "center" | "right";

/**
 * How a material is drawn where the plan cuts a wall layer of it. `solid` is plain poché (generic walls
 * look as they always did); `finish` is a light fill for plaster, render, boards and tiles; `air` is
 * left empty.
 */
export type LayerHatch =
  "solid" | "brick" | "block" | "concrete" | "insulation" | "timber" | "finish" | "air";

/** What a material is, for grouping in the picker. `core` materials sit inside walls (insulation, studs, air). */
export type MaterialCategory =
  | "paint"
  | "plaster"
  | "tile"
  | "wood"
  | "stone"
  | "masonry"
  | "concrete"
  | "metal"
  | "fabric"
  | "roofing"
  | "core";

/**
 * How a material's surface is laid out: one colour (`plain`), a grid (`tiles`), courses offset by half
 * (`brick`), boards with staggered ends (`planks`), courses of random lengths (`stone`), lapped courses
 * (`roofTiles`) or panels between raised ribs (`seams`). See `materialPatterns.ts`.
 */
export type MaterialPattern = "plain" | "tiles" | "brick" | "planks" | "stone" | "roofTiles" | "seams";

/**
 * A finish or building material: how it looks (a PBR colour, roughness and metalness, and a pattern of
 * units such as tiles, bricks or boards) and how it's drawn when a wall layer of it is cut. Surfaces and
 * wall layers refer to materials by id, so editing one changes every surface using it. See ADR 0007.
 */
export interface MaterialEntity extends Entity {
  readonly kind: "Material";
  readonly name: string;
  readonly category: MaterialCategory;
  /** Base colour, e.g. "#c49a6c". */
  readonly color: string;
  /** 0 (mirror) to 1 (matte). */
  readonly roughness: number;
  /** 0 (dielectric) to 1 (metal). */
  readonly metalness: number;
  readonly pattern: MaterialPattern;
  /**
   * One unit of the pattern, mm, along the surface and up it (or across a floor): a tile, a brick, a
   * board's length and width, a roof tile's width and course height, a metal panel's width. For `plain`,
   * the size of the texture's speckle repeat.
   */
  readonly patternSize: readonly [number, number];
  /** Gap between units (grout, mortar, the rib of a seam), mm. 0 for none. */
  readonly jointWidth: number;
  readonly jointColor: string;
  /** How much units differ in tone, 0 (identical) to 1. */
  readonly variation: number;
  readonly hatch: LayerHatch;
}

/** A wall's own finishes on each face; a face without one takes its room's, else its type's layer. */
export interface WallFinishes {
  readonly left?: string;
  readonly right?: string;
}
/** A room's floor, ceiling, and the finish of every wall face inside it. */
export interface RoomFinishes {
  readonly floor?: string;
  readonly ceiling?: string;
  readonly walls?: string;
}
export interface RoofFinishes {
  readonly covering?: string;
}
export interface StairFinishes {
  readonly treads?: string;
}
/** A light fitting's lamp where a piece differs from its catalog item: unset fields show the item's (ADR 0009). */
export interface FurnitureLight {
  /** False: switched off. */
  readonly on?: boolean;
  readonly lumens?: number;
  /** Colour temperature, kelvin. */
  readonly kelvin?: number;
}

/** A slot for one of an imported model's own materials, by its index: `m0`, `m1`, … (ADR 0012). */
export type ModelSlot = `m${number}`;

/**
 * A piece of furniture's finishes: its main material and its trim (legs, handles, frame, taps), or for a
 * piece of an imported model, one per material of the model.
 */
export interface FurnitureFinishes {
  readonly main?: string;
  readonly trim?: string;
  readonly [slot: ModelSlot]: string | undefined;
}

/** One layer of a wall type: a material (see `materials.ts`) and how thick it is. */
export interface WallLayer {
  readonly material: string;
  /** mm. */
  readonly thickness: number;
}

/**
 * What walls are built from: layers listed from the exterior face to the interior face. Walls refer
 * to a type, so changing it changes every wall of that type. See ADR 0004.
 */
export interface WallTypeEntity extends Entity {
  readonly kind: "WallType";
  readonly name: string;
  readonly layers: readonly WallLayer[];
}

/**
 * A straight wall. The document stores intent (a reference line, type, height);
 * its outline, joins with neighbours and mesh are derived (see `walls.ts`).
 * Walls whose endpoints coincide, or whose endpoint lies on another wall, join automatically.
 */
export interface WallEntity extends Entity {
  readonly kind: "Wall";
  readonly name: string;
  /** Id of the level it stands on. Walls join only walls on the same level. */
  readonly level: string;
  /** Reference line endpoints in plan, mm. */
  readonly start: Vec2;
  readonly end: Vec2;
  /** What it's built from: a `WallType` in the document. */
  readonly typeId: string;
  /**
   * Total thickness, mm: always its type's total, kept in step by the editor, so geometry code can
   * read it without looking the type up.
   */
  readonly thickness: number;
  /** mm, measured from its level's floor. */
  readonly height: number;
  readonly justify: WallJustify;
  /** False: the type's first (exterior) layer is on the right face, looking from start to end. True: on the left. */
  readonly flipped: boolean;
  /** Finishes painted on its faces, by material id (ADR 0007). Absent in documents from before v9. */
  readonly finishes?: WallFinishes;
}

/** Which end of an opening a door hangs from, towards the host wall's start or end. */
export type OpeningHinge = "start" | "end";
/** A face of the host wall, looking from its start to its end. */
export type WallSide = "left" | "right";

/**
 * A door or window cut into a wall. It stores where it sits on its host and how big it is;
 * the hole in the wall and the frame, leaf and glass are derived (see `openings.ts`).
 * Deleting the host deletes its openings, and edits that move a wall carry them along.
 */
export interface OpeningEntity extends Entity {
  readonly kind: "Opening";
  readonly name: string;
  /** Id of the wall it is cut into. */
  readonly host: string;
  /** A starter-library type (`openingTypes.ts`): whether it is a door or window and how it looks. */
  readonly typeId: string;
  /** Distance along the host's reference line from its start to the opening's centre, mm. */
  readonly offset: number;
  /** Rough opening size, mm. The frame sits inside it. */
  readonly width: number;
  readonly height: number;
  /** Height of the opening's bottom above the wall base, mm. 0 for doors. */
  readonly sill: number;
  /** Doors: the jamb the leaf hangs from. */
  readonly hinge: OpeningHinge;
  /** The face a door opens towards. For any opening, the face its distances are measured along. */
  readonly side: WallSide;
}

/**
 * A room: an area enclosed by walls on one level. Its outline, area and floor are derived from
 * the walls around it (see `rooms.ts`); the room itself keeps what the user gives it, like a name.
 * The editor creates, keeps and removes rooms as walls close and open areas, in the same undo step.
 */
export interface RoomEntity extends Entity {
  readonly kind: "Room";
  readonly name: string;
  readonly level: string;
  /**
   * A point inside the room, in plan, mm: where its label goes and how it is told apart from
   * other rooms. Kept at the room's most open point as walls change.
   */
  readonly point: Vec2;
  /** Height of the ceiling above the level's floor, mm. */
  readonly ceilingHeight: number;
  /** Floor, ceiling and wall finishes, by material id; unset ones show the defaults (ADR 0007). */
  readonly finishes?: RoomFinishes;
}

/** A wall outline corner: where a face meets the neighbouring wall's face (or the square end). */
export type WallCorner = "rightStart" | "rightEnd" | "leftStart" | "leftEnd";

/**
 * What a dimension end is attached to, so it follows when walls move. Resolved against the walls
 * as they stand (see `dimensions.ts`). Deleting the wall or opening deletes the dimension.
 */
export type DimensionAnchor =
  /** A corner of a wall's outline. Follows joins, thickness and justification. */
  | { readonly kind: "corner"; readonly wall: string; readonly corner: WallCorner }
  /** An end of a wall's reference line. */
  | { readonly kind: "end"; readonly wall: string; readonly end: "start" | "end" }
  /** A point on a wall face, `distance` mm along the wall from its `from` end. */
  | {
      readonly kind: "face";
      readonly wall: string;
      readonly side: WallSide;
      readonly from: "start" | "end";
      readonly distance: number;
    }
  /** A jamb of a door or window, where it meets one face of its wall. */
  | {
      readonly kind: "jamb";
      readonly opening: string;
      readonly edge: "start" | "end";
      readonly side: WallSide;
    };

/**
 * A dimension on a level: the distance between two points, measured along a fixed direction and
 * drawn as a dimension line `offset` away from them. Ends can be attached to walls and openings,
 * and then move with them; `start` and `end` hold where they were last resolved.
 */
export interface DimensionEntity extends Entity {
  readonly kind: "Dimension";
  readonly level: string;
  /** The measured points in plan, mm. */
  readonly start: Vec2;
  readonly end: Vec2;
  /** Direction the distance is measured along, radians counter-clockwise from +x. */
  readonly angle: number;
  /** Distance of the dimension line from `start`, mm, to the left of the measuring direction (negative: right). */
  readonly offset: number;
  readonly startAnchor: DimensionAnchor | null;
  readonly endAnchor: DimensionAnchor | null;
}

/**
 * How a roof edge finishes: `slope` rises from an eave at the roof's pitch; `gable` ends the roof in
 * an upright gable, filled down to the wall below. A roof with no sloping edges is flat.
 */
export type RoofEdge = "slope" | "gable";

/**
 * A roof standing on one level's walls. It keeps its outline (where its underside meets the walls'
 * outer faces) and how each edge finishes; its faces, ridges, hips and valleys, eaves and gable ends
 * are derived (see `roofs.ts`, ADR 0005). Roofs made on a footprint follow it as the walls change.
 */
export interface RoofEntity extends Entity {
  readonly kind: "Roof";
  readonly name: string;
  /** Id of the level whose walls it stands on. */
  readonly level: string;
  /** Counter-clockwise, in plan, mm: the walls' outer faces at the height the roof sits at. */
  readonly outline: readonly Vec2[];
  /** One per outline edge: edge i runs from outline point i to point i + 1. */
  readonly edges: readonly RoofEdge[];
  /** Slope of every sloping face, radians from horizontal. */
  readonly pitch: number;
  /** How far the roof reaches out past its outline, at eaves and gable verges alike, mm. */
  readonly overhang: number;
  /** Depth of the roof build-up, square to its slope, mm. */
  readonly thickness: number;
  /** Height above the level's floor where the roof's underside meets the outline (the wall plate), mm. */
  readonly baseHeight: number;
  /** The covering's material, by id; unset shows the default (ADR 0007). */
  readonly finishes?: RoofFinishes;
}

/** The plan shapes a stair can take: one flight, or two with a landing between them. */
export type StairShape = "straight" | "L" | "U";

/**
 * A stair from one level's floor up to the next level's. It keeps where its foot is, which way it runs
 * and its sizes; its flights, landing, steps and the opening it cuts in the floor above are derived
 * (see `stairs.ts`, ADR 0006). It climbs to the floor of the level above, so it follows level heights.
 */
export interface StairEntity extends Entity {
  readonly kind: "Stair";
  readonly name: string;
  /** Id of the level it stands on. */
  readonly level: string;
  readonly shape: StairShape;
  /** Where the first riser meets the stair's outer side (the side away from any turn), in plan, mm. */
  readonly start: Vec2;
  /** Direction of travel up the first flight, radians counter-clockwise from +x. */
  readonly angle: number;
  /** Which side of its outer side the stair lies on, looking up it. L and U stairs turn that way. */
  readonly side: WallSide;
  /** Width of each flight, mm. */
  readonly width: number;
  /** Steps up from floor to floor, counting the last one onto the floor above. */
  readonly risers: number;
  /** Depth of each tread, from one riser to the next (the going), mm. */
  readonly going: number;
  /** L and U: risers up to the landing (the rest are after it). */
  readonly split: number;
  /** U: the gap between the two flights, mm. */
  readonly gap: number;
  /** The treads' material, by id; unset shows the default (ADR 0007). */
  readonly finishes?: StairFinishes;
}

/**
 * A piece of furniture or a fixture: a sofa, a bed, a kitchen cabinet, a toilet. It names an item in the
 * built-in catalog (`furnitureCatalog.ts`), whose code builds its parts for its size; it keeps where it
 * stands, which way it faces, its size and finishes. See ADR 0008.
 */
export interface FurnitureEntity extends Entity {
  readonly kind: "Furniture";
  readonly name: string;
  /** Id of the level it stands on. */
  readonly level: string;
  /** A catalog item id. One the app doesn't know shows as a plain box of its size. */
  readonly item: string;
  /** Centre of its footprint in plan, mm. */
  readonly position: Vec2;
  /** Height of its underside above the level's floor, mm: 0 for floor pieces, more for wall-hung ones. */
  readonly elevation: number;
  /** Turn about the vertical, radians counter-clockwise. At 0 its front faces −y. */
  readonly rotation: number;
  /** Width (across its front), depth (front to back) and height, mm. */
  readonly size: Vec3;
  /** Its main and trim materials, by id; unset ones show the item's defaults. */
  readonly finishes?: FurnitureFinishes;
  /** Light fittings: its lamp, where it differs from the item's. */
  readonly light?: FurnitureLight;
}

/**
 * A picture to trace over: a floor-plan photo, scan or PDF page, placed on a level at a scale. Its image
 * is an asset kept beside the document, not in it (ADR 0010). Underlays are never part of the model:
 * they aren't counted, moved with a selection or picked by clicking in a view.
 */
export interface UnderlayEntity extends Entity {
  readonly kind: "Underlay";
  readonly name: string;
  /** Id of the level it's shown on. */
  readonly level: string;
  /** The asset holding its image (see `AssetStore`). */
  readonly asset: string;
  /** The image's width and height, px. */
  readonly pixels: readonly [number, number];
  /** Where the image's centre is in plan, mm. */
  readonly position: Vec2;
  /** Model mm per image pixel. */
  readonly scale: number;
  /** Turn about its centre, radians counter-clockwise. */
  readonly rotation: number;
  /** 0 (invisible) to 1. */
  readonly opacity: number;
  /** For a PDF page: mm on paper per image pixel, so its drawing scale is 1:(scale / paper). */
  readonly paper?: number;
  /**
   * For a CAD drawing (a DXF file) rather than a picture (ADR 0011): its "pixels" are drawing units, and
   * this says where its coordinates sit and how its layers are used.
   */
  readonly drawing?: UnderlayDrawing;
}

/** The model file formats House Studio imports. */
export type ModelFormat = "glb" | "gltf" | "obj" | "fbx" | "stl";
/** Which of a model file's axes points up. */
export type ModelUp = "+y" | "-y" | "+z" | "-z" | "+x" | "-x";
/** Furniture stands against walls like catalog pieces; reference geometry stays where its file puts it. */
export type ModelUse = "furniture" | "reference";

/**
 * An imported 3D model (ADR 0012): the converted GLB is an asset beside the document, and pieces of
 * furniture show it with `item: "model:<id>"`. Its bounds and outline are measured from the asset at import,
 * facts about bytes that never change. Models are library entries: not elements, never picked in a view.
 */
export interface ModelEntity extends Entity {
  readonly kind: "Model";
  readonly name: string;
  /** The asset holding the model as a GLB, in the file's own units and axes. */
  readonly asset: string;
  /** The format it was imported from. */
  readonly format: ModelFormat;
  /** Model mm per unit of the file. */
  readonly unit: number;
  /** The file's axis that points up; the plan's frame has z up and the model's front facing −y. */
  readonly up: ModelUp;
  /** Its box at its own size in the plan's frame (after `up` and `unit`), mm, around the file's origin. */
  readonly bounds: { readonly min: Vec3; readonly max: Vec3 };
  /** Its outline seen from above at its own size: closed rings around the middle of its footprint, mm. */
  readonly outline: readonly (readonly Vec2[])[];
  /** Its materials' names; slot `m<i>` is material i. */
  readonly materials: readonly string[];
  readonly triangles: number;
  readonly use: ModelUse;
}

/** What a CAD layer draws, where that matters for making walls from it. */
export type LayerRole = "walls" | "doors" | "windows";

export interface UnderlayDrawing {
  /**
   * The drawing's own coordinates (in its units, y up) at the underlay's top-left corner, so a drawing
   * point (x, y) is at "pixel" (x − origin x, origin y − y).
   */
  readonly origin: Vec2;
  /** Layers not shown, and not snapped to. */
  readonly hidden: readonly string[];
  /** Layers that draw walls, doors or windows; the rest are just linework. */
  readonly roles: Readonly<Record<string, LayerRole>>;
}

export type HouseEntity =
  | ProjectEntity
  | LevelEntity
  | MaterialEntity
  | WallTypeEntity
  | BlockEntity
  | WallEntity
  | OpeningEntity
  | RoomEntity
  | RoofEntity
  | StairEntity
  | FurnitureEntity
  | DimensionEntity
  | UnderlayEntity
  | ModelEntity;
/**
 * Entities the user places (counted and deletable), as opposed to settings, levels and rooms. All but
 * roofs can be moved; roofs follow the walls they stand on.
 */
export type ElementEntity =
  BlockEntity | WallEntity | OpeningEntity | RoofEntity | StairEntity | FurnitureEntity;
/** Notes on the drawing: selectable and deletable, but not part of the model or counted. */
export type AnnotationEntity = DimensionEntity;
/** Entities that can be picked in the viewport and selected. */
export type SelectableEntity = ElementEntity | RoomEntity | AnnotationEntity;

export const PROJECT_ID = "project";
/** The level every project starts with. Documents from before levels put everything on it. */
export const GROUND_LEVEL_ID = "level-ground";
export const MIN_BLOCK_SIZE = 10;
export const MIN_WALL_THICKNESS = 10;
export const MIN_WALL_HEIGHT = 10;
/** Walls shorter than this are dropped when an edit finishes. */
export const MIN_WALL_LENGTH = 1;

export const WALL_DEFAULTS = {
  typeId: DEFAULT_WALL_TYPE_ID,
  thickness: 200,
  height: 2700,
  justify: "center",
} as const satisfies Pick<WallEntity, "typeId" | "thickness" | "height" | "justify">;

/** Smallest opening width and height, mm. */
export const MIN_OPENING_SIZE = 100;

/**
 * A new level's floor-to-floor height and slab. 2.9 m less a 200 mm slab leaves 2.7 m, the default
 * wall height, so walls on one level meet the slab of the next.
 */
export const LEVEL_DEFAULTS = { height: 2900, slabThickness: 200 } as const satisfies Pick<
  LevelEntity,
  "height" | "slabThickness"
>;
export const MIN_CEILING_HEIGHT = 100;

/** Settings for new roofs: 35° pitch, 400 mm overhang, 250 mm deep. */
export const ROOF_DEFAULTS = {
  pitch: (35 * Math.PI) / 180,
  overhang: 400,
  thickness: 250,
} as const satisfies Pick<RoofEntity, "pitch" | "overhang" | "thickness">;
/** Pitches outside 1° to 75° are refused: flatter is a flat roof, steeper is a wall. */
export const MIN_ROOF_PITCH = Math.PI / 180;
export const MAX_ROOF_PITCH = (75 * Math.PI) / 180;
export const MIN_ROOF_THICKNESS = 10;

/** Settings for new stairs: 900 mm wide flights, 250 mm treads and a 100 mm gap between U flights. */
export const STAIR_DEFAULTS = {
  shape: "straight",
  width: 900,
  going: 250,
  gap: 100,
} as const satisfies Pick<StairEntity, "shape" | "width" | "going" | "gap">;
export const MIN_STAIR_WIDTH = 300;
export const MIN_STAIR_GOING = 100;
export const MIN_STAIR_RISERS = 2;
export const MAX_STAIR_RISERS = 60;

/** Smallest furniture width, depth and height, mm. */
export const MIN_FURNITURE_SIZE = 10;

/** New underlays show at 60% so the plan drawn over them reads clearly. */
export const UNDERLAY_DEFAULTS = { opacity: 0.6 } as const satisfies Pick<UnderlayEntity, "opacity">;
/** Underlay scales outside 0.01 to 1000 mm per pixel are refused: a pixel from 10 µm to a metre. */
export const MIN_UNDERLAY_SCALE = 0.01;
export const MAX_UNDERLAY_SCALE = 1000;
/** A drawing's scale (mm per drawing unit) goes from a micrometre to a kilometre. */
export const MIN_DRAWING_SCALE = 0.001;
export const MAX_DRAWING_SCALE = 1_000_000;
/** Linework shows at 85%: thin lines need more strength than a picture. */
export const DRAWING_OPACITY = 0.85;

export const HOUSE_SCHEMA: Schema = {
  format: "house-studio/document",
  // v2 (M1 slice 1): adds Wall entities. v3 (M1 slice 2): adds Opening entities; older documents
  // contain neither, so they upgrade unchanged. v4 (M1 slice 3): adds Level and Room entities and
  // puts walls and blocks on a level, so v3 documents get a ground level holding everything.
  // v5 (M1 slice 4): adds Dimension entities; v4 documents have none, so they upgrade unchanged.
  // v6 (M1 close-out): adds WallType entities and gives walls a type; each distinct thickness in a
  // v5 document becomes a generic type, so walls keep their shape (ADR 0004).
  // v7 (M2 slice 1): adds Roof entities; v6 documents have none, so they upgrade unchanged (ADR 0005).
  // v8 (M2 slice 2): adds Stair entities; v7 documents have none, so they upgrade unchanged (ADR 0006).
  // v9 (M2 slice 3): adds Material entities and finishes on walls, rooms, roofs and stairs. The built-in
  // layer materials keep their ids as library materials, so v8 documents copy in the ones their wall
  // types use and otherwise load unchanged (ADR 0007).
  // v10 (M2 slice 4): adds Furniture entities; v9 documents have none, so they upgrade unchanged (ADR 0008).
  // v11 (M2 slice 5): adds the project's site and lighting and a lamp on light fittings, all optional, so v10
  // documents upgrade unchanged (ADR 0009).
  // v12 (M3 slice 1): adds Underlay entities, whose images are assets beside the document; v11 documents
  // have none, so they upgrade unchanged (ADR 0010).
  // v13 (M3 slice 2): underlays can be CAD drawings (DXF files) with layer settings; the field is optional,
  // so v12 documents upgrade unchanged (ADR 0011).
  // v14 (M3 slice 3): adds Model entities for imported models, pieces of furniture showing them, finishes
  // on their materials, and an HDRI sky in the lighting; v13 documents have none, so they upgrade unchanged
  // (ADR 0012).
  version: 14,
  migrations: {
    1: (doc) => doc,
    2: (doc) => doc,
    3: (doc) => ({
      ...doc,
      entities: [
        ...(doc.entities.some((e) => e.kind === "Level") ? [] : [createLevel({ id: GROUND_LEVEL_ID })]),
        ...doc.entities.map((e) =>
          (e.kind === "Wall" || e.kind === "Block") && !("level" in e) ? { ...e, level: GROUND_LEVEL_ID } : e,
        ),
      ],
    }),
    4: (doc) => doc,
    5: (doc) => ({ ...doc, entities: ensureWallTypes(doc.entities as HouseEntity[]) }),
    6: (doc) => doc,
    7: (doc) => doc,
    8: (doc) => ({ ...doc, entities: ensureMaterials(doc.entities as HouseEntity[]) }),
    9: (doc) => doc,
    10: (doc) => doc,
    11: (doc) => doc,
    12: (doc) => doc,
    13: (doc) => doc,
  },
};

export const isLevel = (e: Entity | undefined): e is LevelEntity => e?.kind === "Level";
export const isRoom = (e: Entity | undefined): e is RoomEntity => e?.kind === "Room";
export const isBlock = (e: Entity | undefined): e is BlockEntity => e?.kind === "Block";
export const isWall = (e: Entity | undefined): e is WallEntity => e?.kind === "Wall";
export { isWallType } from "./wallTypes";
export { isMaterial } from "./materials";
export const isOpening = (e: Entity | undefined): e is OpeningEntity => e?.kind === "Opening";
export const isRoof = (e: Entity | undefined): e is RoofEntity => e?.kind === "Roof";
export const isStair = (e: Entity | undefined): e is StairEntity => e?.kind === "Stair";
export const isFurniture = (e: Entity | undefined): e is FurnitureEntity => e?.kind === "Furniture";
export const isElement = (e: Entity | undefined): e is ElementEntity =>
  isBlock(e) || isWall(e) || isOpening(e) || isRoof(e) || isStair(e) || isFurniture(e);
export const isDimension = (e: Entity | undefined): e is DimensionEntity => e?.kind === "Dimension";
export const isAnnotation = (e: Entity | undefined): e is AnnotationEntity => isDimension(e);
export const isUnderlay = (e: Entity | undefined): e is UnderlayEntity => e?.kind === "Underlay";
export const isModel = (e: Entity | undefined): e is ModelEntity => e?.kind === "Model";
export const isSelectable = (e: Entity | undefined): e is SelectableEntity =>
  isElement(e) || isRoom(e) || isAnnotation(e);
/** Entities the user can delete directly: elements, annotations and underlays (rooms follow their walls). */
export const isDeletable = (e: Entity | undefined): e is ElementEntity | AnnotationEntity | UnderlayEntity =>
  isElement(e) || isAnnotation(e) || isUnderlay(e);
export const isProject = (e: Entity | undefined): e is ProjectEntity => e?.kind === "Project";

export function createProject(init: Partial<Omit<ProjectEntity, "id" | "kind">> = {}): ProjectEntity {
  return {
    id: PROJECT_ID,
    kind: "Project",
    name: init.name ?? "Untitled house",
    unitSystem: init.unitSystem ?? defaultUnitSystem(),
    ...(init.site ? { site: init.site } : {}),
    ...(init.lighting ? { lighting: init.lighting } : {}),
  };
}

export function createLevel(init: Partial<Omit<LevelEntity, "kind">> = {}): LevelEntity {
  return {
    id: init.id ?? createId("level"),
    kind: "Level",
    name: init.name ?? "Ground floor",
    elevation: init.elevation ?? 0,
    height: init.height ?? LEVEL_DEFAULTS.height,
    slabThickness: init.slabThickness ?? LEVEL_DEFAULTS.slabThickness,
  };
}

export function createRoom(
  init: Partial<Omit<RoomEntity, "kind">> & Pick<RoomEntity, "point" | "level">,
): RoomEntity {
  return {
    id: init.id ?? createId("room"),
    kind: "Room",
    name: init.name ?? "Room",
    level: init.level,
    point: init.point,
    ceilingHeight: init.ceilingHeight ?? LEVEL_DEFAULTS.height - LEVEL_DEFAULTS.slabThickness,
    ...(init.finishes ? { finishes: init.finishes } : {}),
  };
}

export function createBlock(init: Partial<Omit<BlockEntity, "kind">> = {}): BlockEntity {
  return {
    id: init.id ?? createId("block"),
    kind: "Block",
    name: init.name ?? "Block",
    level: init.level ?? GROUND_LEVEL_ID,
    position: init.position ?? [0, 0, 0],
    size: init.size ?? [1000, 1000, 1000],
    rotation: init.rotation ?? 0,
    color: init.color ?? "#d9d3c7",
  };
}

/**
 * A wall. Its thickness defaults to its type's total when the type is a library one; pass both
 * `typeId` and `thickness` for document types.
 */
export function createWall(
  init: Partial<Omit<WallEntity, "kind">> & Pick<WallEntity, "start" | "end">,
): WallEntity {
  const typeId = init.typeId ?? WALL_DEFAULTS.typeId;
  const library = libraryWallType(typeId);
  return {
    id: init.id ?? createId("wall"),
    kind: "Wall",
    name: init.name ?? "Wall",
    level: init.level ?? GROUND_LEVEL_ID,
    start: init.start,
    end: init.end,
    typeId,
    thickness: init.thickness ?? (library ? wallTypeThickness(library) : WALL_DEFAULTS.thickness),
    height: init.height ?? WALL_DEFAULTS.height,
    justify: init.justify ?? WALL_DEFAULTS.justify,
    flipped: init.flipped ?? false,
    ...(init.finishes ? { finishes: init.finishes } : {}),
  };
}

export function createWallType(
  init: Partial<Omit<WallTypeEntity, "kind">> & Pick<WallTypeEntity, "layers">,
): WallTypeEntity {
  return {
    id: init.id ?? createId("walltype"),
    kind: "WallType",
    name: init.name ?? "Wall type",
    layers: init.layers,
  };
}

export function createOpening(
  init: Partial<Omit<OpeningEntity, "kind">> &
    Pick<OpeningEntity, "host" | "typeId" | "offset" | "width" | "height" | "sill">,
): OpeningEntity {
  return {
    id: init.id ?? createId("opening"),
    kind: "Opening",
    name: init.name ?? "Opening",
    host: init.host,
    typeId: init.typeId,
    offset: init.offset,
    width: init.width,
    height: init.height,
    sill: init.sill,
    hinge: init.hinge ?? "start",
    side: init.side ?? "right",
  };
}

export function createRoof(
  init: Partial<Omit<RoofEntity, "kind">> & Pick<RoofEntity, "outline" | "edges" | "level">,
): RoofEntity {
  return {
    id: init.id ?? createId("roof"),
    kind: "Roof",
    name: init.name ?? "Roof",
    level: init.level,
    outline: init.outline,
    edges: init.edges,
    pitch: init.pitch ?? ROOF_DEFAULTS.pitch,
    overhang: init.overhang ?? ROOF_DEFAULTS.overhang,
    thickness: init.thickness ?? ROOF_DEFAULTS.thickness,
    baseHeight: init.baseHeight ?? WALL_DEFAULTS.height,
    ...(init.finishes ? { finishes: init.finishes } : {}),
  };
}

/** A stair. Pass `risers` for its level's height (see `stairRisersFor`); `split` defaults to half way. */
export function createStair(
  init: Partial<Omit<StairEntity, "kind">> & Pick<StairEntity, "start" | "level" | "risers">,
): StairEntity {
  return {
    id: init.id ?? createId("stair"),
    kind: "Stair",
    name: init.name ?? "Stair",
    level: init.level,
    shape: init.shape ?? STAIR_DEFAULTS.shape,
    start: init.start,
    angle: init.angle ?? Math.PI / 2,
    side: init.side ?? "left",
    width: init.width ?? STAIR_DEFAULTS.width,
    risers: init.risers,
    going: init.going ?? STAIR_DEFAULTS.going,
    split: init.split ?? Math.ceil(init.risers / 2),
    gap: init.gap ?? STAIR_DEFAULTS.gap,
    ...(init.finishes ? { finishes: init.finishes } : {}),
  };
}

/** A piece of furniture. Pass its item's size (see `furnitureCatalog.ts`). */
export function createFurniture(
  init: Partial<Omit<FurnitureEntity, "kind">> & Pick<FurnitureEntity, "item" | "position" | "size">,
): FurnitureEntity {
  return {
    id: init.id ?? createId("furniture"),
    kind: "Furniture",
    name: init.name ?? "Furniture",
    level: init.level ?? GROUND_LEVEL_ID,
    item: init.item,
    position: init.position,
    elevation: init.elevation ?? 0,
    rotation: init.rotation ?? 0,
    size: init.size,
    ...(init.finishes ? { finishes: init.finishes } : {}),
    ...(init.light ? { light: init.light } : {}),
  };
}

export function createDimension(
  init: Partial<Omit<DimensionEntity, "kind">> & Pick<DimensionEntity, "start" | "end">,
): DimensionEntity {
  const { start, end } = init;
  return {
    id: init.id ?? createId("dim"),
    kind: "Dimension",
    level: init.level ?? GROUND_LEVEL_ID,
    start,
    end,
    angle: init.angle ?? Math.atan2(end[1] - start[1], end[0] - start[0]),
    offset: init.offset ?? 0,
    startAnchor: init.startAnchor ?? null,
    endAnchor: init.endAnchor ?? null,
  };
}

export function createUnderlay(
  init: Partial<Omit<UnderlayEntity, "kind">> & Pick<UnderlayEntity, "asset" | "pixels" | "scale">,
): UnderlayEntity {
  return {
    id: init.id ?? createId("underlay"),
    kind: "Underlay",
    name: init.name ?? "Underlay",
    level: init.level ?? GROUND_LEVEL_ID,
    asset: init.asset,
    pixels: init.pixels,
    position: init.position ?? [0, 0],
    scale: init.scale,
    rotation: init.rotation ?? 0,
    opacity: init.opacity ?? UNDERLAY_DEFAULTS.opacity,
    ...(init.paper !== undefined ? { paper: init.paper } : {}),
    ...(init.drawing !== undefined ? { drawing: init.drawing } : {}),
  };
}

export function createModel(
  init: Partial<Omit<ModelEntity, "kind">> &
    Pick<ModelEntity, "asset" | "format" | "unit" | "up" | "bounds" | "outline" | "materials" | "triangles">,
): ModelEntity {
  return {
    id: init.id ?? createId("model"),
    kind: "Model",
    name: init.name ?? "Model",
    asset: init.asset,
    format: init.format,
    unit: init.unit,
    up: init.up,
    bounds: init.bounds,
    outline: init.outline,
    materials: init.materials,
    triangles: init.triangles,
    use: init.use ?? "furniture",
  };
}

/**
 * Makes a loaded document well-formed: adds a Project entity and a level if there are none, puts
 * walls, blocks, rooms, roofs, stairs, furniture, dimensions and underlays whose level is missing on the lowest level, drops openings
 * whose host wall is missing (they could never be shown or selected) and roofs whose outline and edges
 * don't match up, and gives every wall a type that
 * matches its thickness (see `ensureWallTypes`). Rooms are settled separately (`prepareDocument`),
 * since that needs the wall graph.
 */
export function ensureProject(entities: readonly HouseEntity[]): HouseEntity[] {
  let levels = entities.filter(isLevel);
  const extra: HouseEntity[] = [];
  if (!levels.length) {
    const ground = createLevel({ id: GROUND_LEVEL_ID });
    levels = [ground];
    extra.push(ground);
  }
  const levelIds = new Set(levels.map((l) => l.id));
  const lowest = levels.reduce((a, b) => (b.elevation < a.elevation ? b : a)).id;
  const walls = new Set(entities.filter(isWall).map((w) => w.id));
  const kept = entities
    .filter((e) => !isOpening(e) || walls.has(e.host))
    .filter((e) => !isRoof(e) || (e.outline.length >= 3 && e.edges.length === e.outline.length))
    .map((e) =>
      (isWall(e) ||
        isBlock(e) ||
        isRoom(e) ||
        isRoof(e) ||
        isStair(e) ||
        isFurniture(e) ||
        isDimension(e) ||
        isUnderlay(e)) &&
      !levelIds.has(e.level)
        ? { ...e, level: lowest }
        : e,
    );
  if (!kept.some(isProject)) extra.unshift(createProject());
  return ensureMaterials(ensureWallTypes([...extra, ...kept]));
}

/** "Block 3" if "Block 1" and "Block 2" exist. */
export function nextName(prefix: string, existing: Iterable<string>): string {
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+)$`);
  let max = 0;
  for (const name of existing) {
    const n = Number(pattern.exec(name)?.[1] ?? 0);
    if (n > max) max = n;
  }
  return `${prefix} ${max + 1}`;
}

/** Imperial for US, Liberia and Myanmar locales; metric elsewhere. */
export function defaultUnitSystem(
  locale = typeof navigator !== "undefined" ? navigator.language : "en",
): UnitSystem {
  const region = locale.split("-")[1]?.toUpperCase();
  return region === "US" || region === "LR" || region === "MM" ? "imperial" : "metric";
}
