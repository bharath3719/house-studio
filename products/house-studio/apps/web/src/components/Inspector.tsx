import {
  Button,
  ChoiceList,
  ColorInput,
  CommitInput,
  Field,
  Icon,
  Kbd,
  Panel,
  Segmented,
  Select,
} from "@keystone/ui";
import { useEffect, useRef, useState } from "react";
import {
  FURNITURE_CATALOG,
  FURNITURE_CATEGORIES,
  furnitureItem,
  importedItems,
  itemSlots,
  slotSpec,
} from "../domain/furnitureCatalog";
import { MODEL_UNITS, MODEL_UPS, modelSlotIndex } from "../domain/models";
import { openingType, openingTypesOf, type OpeningCategory } from "../domain/openingTypes";
import { roofShapeOf, turnRoof, type RoofShapeName } from "../domain/roofs";
import { STAIR_LIMITS, stairRisersFor, stairWarnings, type StairWarning } from "../domain/stairs";
import { MATERIAL_CATEGORIES, type FinishTarget } from "../domain/materials";
import { MIN_LAYER_THICKNESS, wallTypeThickness } from "../domain/wallTypes";
import {
  isDimension,
  isElement,
  isFurniture,
  isOpening,
  isRoof,
  isRoom,
  isStair,
  isUnderlay,
  isWall,
  MAX_ROOF_PITCH,
  MIN_BLOCK_SIZE,
  MIN_CEILING_HEIGHT,
  MIN_FURNITURE_SIZE,
  MIN_OPENING_SIZE,
  MIN_ROOF_PITCH,
  MIN_ROOF_THICKNESS,
  MIN_STAIR_GOING,
  MIN_STAIR_RISERS,
  MIN_STAIR_WIDTH,
  MAX_STAIR_RISERS,
  MIN_WALL_HEIGHT,
  MIN_WALL_LENGTH,
  MIN_WALL_THICKNESS,
  type BlockEntity,
  type DimensionEntity,
  type FurnitureEntity,
  type LevelEntity,
  type MaterialCategory,
  type OpeningEntity,
  type RoofEdge,
  type RoofEntity,
  type RoomEntity,
  type StairEntity,
  type StairShape,
  type UnderlayEntity,
  type Vec3,
  type WallEntity,
  type WallJustify,
  type WallLayer,
  type WallSide,
  type WallTypeEntity,
} from "../domain/schema";
import {
  DRAWING_UNITS,
  drawingScale,
  isDrawingUnderlay,
  normalizeTurn,
  underlaySize,
  unitsOfScale,
  type DrawingUnderlay,
} from "../domain/underlays";
import { wallAngle, wallLength } from "../domain/walls";
import type { UnderlayStep } from "../editor/tools";
import type { Editor } from "../editor/Editor";
import { useEditor } from "../editor/context";
import { gapSides } from "../editor/openingPlacement";
import { useSignal } from "../lib/signal";
import { FurnitureCatalog } from "./FurnitureCatalog";
import { FinishField, MaterialGrid, Swatch, type FinishFieldProps } from "./MaterialPicker";
import { LightPanel, SunPanel } from "./SunAndSky";
import { formatAngle, formatArea, formatLength, parseAngle, parseLength, type UnitSystem } from "../units";

const JUSTIFY_OPTIONS = [
  { value: "left", label: "Left", title: "The drawn line is the wall's left face" },
  { value: "center", label: "Centre", title: "The drawn line is the wall's centreline" },
  { value: "right", label: "Right", title: "The drawn line is the wall's right face" },
] as const satisfies readonly { value: WallJustify; label: string; title: string }[];

const UNIT_HINT = (
  <p className="inspector__hint">
    Type any unit: <code>1.2m</code>, <code>120cm</code>, <code>4&apos; 6&quot;</code>
  </p>
);

const ROOF_SHAPES = [
  { value: "hip", label: "Hip", title: "Every edge slopes up to the ridge" },
  { value: "gable", label: "Gable", title: "Gable ends on the short ends of each wing" },
  { value: "shed", label: "Shed", title: "One slope, up from one edge" },
  { value: "flat", label: "Flat", title: "A level slab" },
] as const satisfies readonly { value: RoofShapeName; label: string; title: string }[];

const EDGE_KINDS = [
  { value: "slope", label: "Slope", title: "The roof slopes up from this edge" },
  { value: "gable", label: "Gable", title: "The wall goes up to the roof here, which ends square" },
] as const satisfies readonly { value: RoofEdge; label: string; title: string }[];

const STAIR_SHAPES = [
  { value: "straight", label: "Straight", title: "One straight flight" },
  { value: "L", label: "L", title: "Two flights at right angles, with a square landing between" },
  {
    value: "U",
    label: "U",
    title: "Two flights side by side, running opposite ways, with a landing across both",
  },
] as const satisfies readonly { value: StairShape; label: string; title: string }[];

/** Parses a pitch in degrees. Returns radians, or null to reject the input. */
function readPitch(text: string): number | null {
  const radians = parseAngle(text);
  return radians !== null && radians >= MIN_ROOF_PITCH - 1e-9 && radians <= MAX_ROOF_PITCH + 1e-9
    ? radians
    : null;
}

/** Parses a length field. Returns null to reject the input. */
function readLength(text: string, units: UnitSystem, min: number): number | null {
  const mm = parseLength(text, units);
  return mm !== null && Number.isFinite(mm) && mm >= min ? mm : null;
}

export function Inspector() {
  const editor = useEditor();
  const { selection, tool } = useSignal(editor.state);
  useSignal(editor.wallSettings);
  useSignal(editor.openingSettings);
  useSignal(editor.roofSettings);
  useSignal(editor.stairSettings);
  useSignal(editor.furnitureSettings);
  const elements = selection.map((id) => editor.store.get(id)).filter(isElement);
  const rooms = selection.map((id) => editor.store.get(id)).filter(isRoom);
  const dims = selection.map((id) => editor.store.get(id)).filter(isDimension);
  const underlays = selection.map((id) => editor.store.get(id)).filter(isUnderlay);

  // An underlay stays selected while tracing over it, but the drawing tool's settings matter more then.
  const tracing = tool !== "select" && tool !== "underlay";
  if (underlays.length && !elements.length && !rooms.length && !dims.length && !tracing) {
    return underlays.length === 1 ? (
      <UnderlayInspector underlay={underlays[0]!} />
    ) : (
      <UnderlaysInspector count={underlays.length} />
    );
  }
  if (dims.length && !elements.length && !rooms.length) {
    return dims.length === 1 ? (
      <DimensionInspector dim={dims[0]!} />
    ) : (
      <DimensionsInspector count={dims.length} />
    );
  }
  if (rooms.length && !elements.length && !dims.length) {
    return (
      <>
        {rooms.length === 1 ? <RoomInspector room={rooms[0]!} /> : <RoomsInspector rooms={rooms} />}
        <FinishesPanel items={rooms} />
      </>
    );
  }
  if (elements.length === 1 && !rooms.length && !dims.length) {
    const [element] = elements;
    if (isWall(element))
      return (
        <>
          <WallInspector wall={element} />
          <FinishesPanel items={[element]} />
          <WallLayersPanel walls={[element]} />
        </>
      );
    if (isOpening(element)) return <OpeningInspector opening={element} />;
    if (isRoof(element))
      return (
        <>
          <RoofInspector roof={element} />
          <FinishesPanel items={[element]} />
        </>
      );
    if (isStair(element))
      return (
        <>
          <StairInspector stair={element} />
          <FinishesPanel items={[element]} />
        </>
      );
    if (isFurniture(element))
      return (
        <>
          <FurnitureInspector pieces={[element]} />
          <ModelPanel pieces={[element]} />
          <LightPanel pieces={[element]} />
          <FinishesPanel items={[element]} />
        </>
      );
    return <BlockInspector block={element as BlockEntity} />;
  }
  if (elements.length + rooms.length + dims.length > 1) {
    const walls = elements.filter(isWall);
    if (walls.length === elements.length && !rooms.length && !dims.length)
      return (
        <>
          <WallsInspector walls={walls} />
          <FinishesPanel items={walls} />
          <WallLayersPanel walls={walls} />
        </>
      );
    const furniture = elements.filter(isFurniture);
    if (furniture.length === elements.length && !rooms.length && !dims.length)
      return (
        <>
          <FurnitureInspector pieces={furniture} />
          <ModelPanel pieces={furniture} />
          <LightPanel pieces={furniture} />
          <FinishesPanel items={furniture} />
        </>
      );
    const extras = [
      rooms.length ? `${rooms.length} ${rooms.length === 1 ? "room" : "rooms"}` : "",
      dims.length ? `${dims.length} ${dims.length === 1 ? "dimension" : "dimensions"}` : "",
    ].filter(Boolean);
    const deletable = elements.length + dims.length;
    return (
      <Panel title="Selection">
        <p className="inspector__text">
          {elements.length} {elements.length === 1 ? "object" : "objects"}
          {extras.length ? ` and ${extras.join(" and ")}` : ""} selected. Drag any of the objects to move them
          together.
        </p>
        <div>
          <Button variant="danger" icon="trash" onClick={() => editor.deleteSelection()}>
            Delete {deletable} {deletable === 1 ? "item" : "items"}
          </Button>
        </div>
      </Panel>
    );
  }
  if (tool === "wall") return <WallToolInspector />;
  if (tool === "door" || tool === "window") return <OpeningToolInspector category={tool} />;
  if (tool === "roof") return <RoofToolInspector />;
  if (tool === "stair") return <StairToolInspector />;
  if (tool === "paint") return <PaintToolInspector />;
  if (tool === "furniture") return <FurnitureCatalog />;
  return <ProjectInspector />;
}

function WallInspector({ wall }: { wall: WallEntity }) {
  const editor = useEditor();
  const units = editor.units;
  return (
    <Panel title="Wall">
      <Field label="Name">
        {(id) => (
          <CommitInput
            id={id}
            testId="wall-name"
            value={wall.name}
            onCommit={(text) => {
              const name = text.trim();
              if (!name) return false;
              editor.updateWalls([wall.id], { name }, "Rename wall");
              return true;
            }}
          />
        )}
      </Field>
      <Field label="Length">
        {(id) => (
          <CommitInput
            id={id}
            testId="wall-length"
            value={formatLength(wallLength(wall), units)}
            onCommit={(text) => {
              const mm = readLength(text, units, MIN_WALL_LENGTH);
              if (mm === null) return false;
              editor.setWallLength(wall.id, mm);
              return true;
            }}
          />
        )}
      </Field>
      <Field label="Angle">
        {(id) => (
          <CommitInput
            id={id}
            testId="wall-angle"
            value={formatAngle(normalizeDegrees(wallAngle(wall)))}
            onCommit={(text) => {
              const radians = parseAngle(text);
              if (radians === null) return false;
              editor.setWallAngle(wall.id, radians);
              return true;
            }}
          />
        )}
      </Field>
      <WallTypeFields walls={[wall]} />
      {UNIT_HINT}
      <p className="inspector__hint">
        Drag the square handles at the wall&apos;s ends to reshape it. Doors and windows in it move with it.
      </p>
    </Panel>
  );
}

/** "900 × 2100 mm" in metric; feet and inches in imperial. */
function formatSize(width: number, height: number, units: UnitSystem): string {
  return units === "metric"
    ? `${Math.round(width)} × ${Math.round(height)} mm`
    : `${formatLength(width, units)} × ${formatLength(height, units)}`;
}

function OpeningInspector({ opening }: { opening: OpeningEntity }) {
  const editor = useEditor();
  const units = editor.units;
  const type = openingType(opening.typeId);
  const noun = type.category;
  const conflict = editor.isOpeningConflict(opening.id);
  const gaps = editor.openingGaps(opening.id);
  const sides = gapSides(opening.side);
  const swings = type.style === "single" || type.style === "double";

  const sizeField =
    (key: "width" | "height" | "sill", testId: string, words: string, min: number) => (id: string) => (
      <CommitInput
        id={id}
        testId={testId}
        value={formatLength(opening[key], units)}
        onCommit={(text) => {
          const mm = readLength(text, units, min);
          return mm !== null && editor.resizeOpening(opening.id, { [key]: mm }, `Change ${noun} ${words}`);
        }}
      />
    );
  const gapField = (which: "start" | "end", testId: string) => (id: string) => (
    <CommitInput
      id={id}
      testId={testId}
      value={gaps ? formatLength(gaps[which], units) : ""}
      onCommit={(text) => {
        const mm = readLength(text, units, 0);
        return mm !== null && editor.setOpeningGap(opening.id, which, mm);
      }}
    />
  );

  return (
    <Panel title={type.name}>
      {conflict ? (
        <p className="inspector__warning" role="status" data-testid="opening-conflict">
          This {noun} doesn&apos;t fit in its wall here, so no hole is cut. Make it narrower or move it.
        </p>
      ) : null}
      <Field label="Name">
        {(id) => (
          <CommitInput
            id={id}
            testId="opening-name"
            value={opening.name}
            onCommit={(text) => {
              const name = text.trim();
              if (!name) return false;
              editor.updateOpenings([opening.id], { name }, `Rename ${noun}`);
              return true;
            }}
          />
        )}
      </Field>
      <ChoiceList
        label={`${noun} type`}
        testId="opening-type"
        value={type.id}
        options={openingTypesOf(type.category).map((t) => ({ value: t.id, label: t.name }))}
        onChange={(typeId) => editor.setOpeningType(opening.id, typeId)}
      />
      <Field label="Width">{sizeField("width", "opening-width", "width", MIN_OPENING_SIZE)}</Field>
      <Field label="Height">{sizeField("height", "opening-height", "height", MIN_OPENING_SIZE)}</Field>
      <Field label="Sill height">{sizeField("sill", "opening-sill", "sill height", 0)}</Field>
      <Field label="Left gap">{gapField(sides.left, "opening-gap-left")}</Field>
      <Field label="Right gap">{gapField(sides.right, "opening-gap-right")}</Field>
      <div className="inspector__actions">
        {type.hinged ? (
          <Button
            onClick={() =>
              editor.updateOpenings(
                [opening.id],
                { hinge: opening.hinge === "start" ? "end" : "start" },
                "Swap door hinge",
              )
            }
          >
            Swap hinge
          </Button>
        ) : null}
        <Button
          onClick={() =>
            editor.updateOpenings(
              [opening.id],
              { side: opening.side === "left" ? "right" : "left" },
              swings ? "Swap door swing" : "Measure other face",
            )
          }
        >
          {swings ? "Open other way" : "Measure other face"}
        </Button>
      </div>
      <p className="inspector__hint">
        Gaps run along the wall face to the nearest corner, wall or opening, as seen from the side{" "}
        {swings ? "it opens to" : "it was placed from"}. Drag the {noun} to slide it along its wall.
      </p>
      {UNIT_HINT}
      <div>
        <Button variant="danger" icon="trash" onClick={() => editor.deleteSelection()}>
          Delete {noun}
        </Button>
      </div>
    </Panel>
  );
}

/** Type and size for the next doors or windows. */
function OpeningToolInspector({ category }: { category: OpeningCategory }) {
  const editor = useEditor();
  const settings = useSignal(editor.openingSettings)[category];
  const units = editor.units;
  const plural = category === "door" ? "doors" : "windows";
  const sizeField = (key: "width" | "height" | "sill", testId: string, min: number) => (id: string) => (
    <CommitInput
      id={id}
      testId={testId}
      value={formatLength(settings[key], units)}
      onCommit={(text) => {
        const mm = readLength(text, units, min);
        if (mm === null) return false;
        editor.setOpeningSettings(category, { [key]: mm });
        return true;
      }}
    />
  );
  return (
    <>
      <Panel title={`New ${plural}`}>
        <ChoiceList
          label={`${category} type`}
          testId="tool-opening-type"
          value={settings.typeId}
          options={openingTypesOf(category).map((t) => ({
            value: t.id,
            label: t.name,
            detail: formatSize(t.width, t.height, units),
          }))}
          onChange={(typeId) => editor.setOpeningSettings(category, { typeId })}
        />
        <Field label="Width">{sizeField("width", "tool-opening-width", MIN_OPENING_SIZE)}</Field>
        <Field label="Height">{sizeField("height", "tool-opening-height", MIN_OPENING_SIZE)}</Field>
        <Field label="Sill height">{sizeField("sill", "tool-opening-sill", 0)}</Field>
        {UNIT_HINT}
      </Panel>
      <Panel title={`Placing ${plural}`}>
        <ul className="shortcuts">
          <li>Hover a wall to preview, click to place</li>
          <li>Snaps to the middle between corners, or to round distances from the nearer one</li>
          <li>
            Type a distance from the nearer corner and press <Kbd>Enter</Kbd>, e.g. <code>600</code>
          </li>
          {category === "door" ? <li>Doors open towards the side of the wall you point at</li> : null}
          <li>
            <Kbd>Alt</Kbd> turns snapping off, <Kbd>Esc</Kbd> finishes
          </li>
        </ul>
      </Panel>
    </>
  );
}

/** Wall types to pick from: the project's own, then the starter library's, with their thickness. */
function wallTypeOptions(editor: Editor, units: UnitSystem) {
  const own = new Set(editor.wallTypes().map((t) => t.id));
  return editor.wallTypeChoices().map((t) => ({
    value: t.id,
    label: `${t.name} · ${formatLength(wallTypeThickness(t), units)}`,
    group: own.has(t.id) ? "In this project" : "Library",
  }));
}

/** Type, thickness, height and justification for one or more walls. Mixed values show blank. */
function WallTypeFields({ walls }: { walls: readonly WallEntity[] }) {
  const editor = useEditor();
  const units = editor.units;
  const ids = walls.map((w) => w.id);
  const shared = <K extends "typeId" | "thickness" | "height" | "justify">(key: K): WallEntity[K] | null =>
    walls.every((w) => w[key] === walls[0]![key]) ? walls[0]![key] : null;
  const noun = walls.length > 1 ? "walls" : "wall";
  const thickness = shared("thickness");
  const height = shared("height");

  const justify = shared("justify");
  return (
    <>
      <Field label="Type">
        {(id) => (
          <Select
            id={id}
            testId="wall-type"
            value={shared("typeId") ?? ""}
            placeholder="Mixed"
            options={wallTypeOptions(editor, units)}
            onChange={(typeId) => editor.setWallsType(ids, typeId)}
          />
        )}
      </Field>
      <Field label="Thickness">
        {(id) => (
          <CommitInput
            id={id}
            testId="wall-thickness"
            value={thickness === null ? "" : formatLength(thickness, units)}
            onCommit={(text) => {
              const mm = readLength(text, units, MIN_WALL_THICKNESS);
              return mm !== null && editor.setWallsThickness(ids, mm);
            }}
          />
        )}
      </Field>
      <Field label="Height">
        {(id) => (
          <CommitInput
            id={id}
            testId="wall-height"
            value={height === null ? "" : formatLength(height, units)}
            onCommit={(text) => {
              const mm = readLength(text, units, MIN_WALL_HEIGHT);
              if (mm === null) return false;
              editor.updateWalls(ids, { height: mm }, `Change ${noun} height`);
              return true;
            }}
          />
        )}
      </Field>
      <Field label="Line at">
        {() => (
          <Segmented
            label="Drawn line position"
            value={justify ?? ("" as WallJustify)}
            options={JUSTIFY_OPTIONS}
            onChange={(value) => editor.updateWalls(ids, { justify: value }, `Change ${noun} justification`)}
          />
        )}
      </Field>
    </>
  );
}

function WallsInspector({ walls }: { walls: WallEntity[] }) {
  const editor = useEditor();
  const total = walls.reduce((sum, w) => sum + wallLength(w), 0);
  return (
    <Panel title={`${walls.length} walls`}>
      <dl className="facts">
        <dt>Total length</dt>
        <dd data-testid="walls-total-length">{formatLength(total, editor.units)}</dd>
      </dl>
      <WallTypeFields walls={walls} />
      {UNIT_HINT}
      <div>
        <Button variant="danger" icon="trash" onClick={() => editor.deleteSelection()}>
          Delete {walls.length} walls
        </Button>
      </div>
    </Panel>
  );
}

/**
 * The layers of the type the given walls share, editable: material, thickness and order, plus the
 * type's name. Edits change every wall of the type. Also flips the walls and duplicates the type.
 */
function WallLayersPanel({ walls }: { walls: readonly WallEntity[] }) {
  const editor = useEditor();
  const units = editor.units;
  const ids = walls.map((w) => w.id);
  const typeId = walls.every((w) => w.typeId === walls[0]!.typeId) ? walls[0]!.typeId : null;
  const type = typeId ? editor.wallType(typeId) : undefined;
  const flip = (
    <Button
      variant="ghost"
      icon="flip"
      data-testid="wall-flip"
      title="Swap which side of the wall is the exterior"
      onClick={() => editor.flipWalls(ids)}
    >
      Flip
    </Button>
  );
  if (!type) {
    return (
      <Panel title="Layers" actions={flip}>
        <p className="inspector__text">
          The selected walls are of different types. Pick one type above to edit its layers.
        </p>
      </Panel>
    );
  }
  const usage = editor.wallTypeUsage(type.id);
  const setLayers = (layers: WallLayer[], label: string) => editor.updateWallType(type.id, { layers }, label);
  return (
    <Panel title="Layers" actions={flip}>
      <Field label="Type name">
        {(id) => (
          <CommitInput
            id={id}
            testId="wall-type-name"
            value={type.name}
            onCommit={(text) => editor.updateWallType(type.id, { name: text }, "Rename wall type")}
          />
        )}
      </Field>
      <LayerList type={type} units={units} caption="Exterior first" onChange={setLayers} />
      <p className="inspector__hint" data-testid="wall-type-usage">
        {usage === 1
          ? "Changes apply to this wall only: it's the only one of this type."
          : `Changes apply to all ${usage} walls of this type.`}{" "}
        Editing a wall&apos;s thickness above makes a variant just for it.
      </p>
      <div>
        <Button
          icon="copy"
          data-testid="wall-type-duplicate"
          onClick={() => editor.duplicateWallType(type.id, ids)}
        >
          Duplicate type for {walls.length > 1 ? "these walls" : "this wall"}
        </Button>
      </div>
    </Panel>
  );
}

/**
 * A type's layers as rows: a swatch, the material, the thickness, and buttons to move or remove the
 * layer. Read-only when `onChange` is omitted.
 */
function LayerList({
  type,
  units,
  caption,
  onChange,
}: {
  type: WallTypeEntity;
  units: UnitSystem;
  caption: string;
  onChange?: (layers: WallLayer[], label: string) => boolean;
}) {
  const layers = type.layers;
  const replace = (i: number, layer: WallLayer | null) =>
    layer === null ? layers.filter((_, k) => k !== i) : layers.map((l, k) => (k === i ? layer : l));
  const move = (i: number, by: -1 | 1) => {
    const next = [...layers];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    return next;
  };
  const editor = useEditor();
  const rank = (c: MaterialCategory) => {
    const i = LAYER_CATEGORIES.indexOf(c);
    return i >= 0 ? i : LAYER_CATEGORIES.length + MATERIAL_CATEGORIES.findIndex((m) => m.id === c);
  };
  const materials = [...editor.materialChoices()]
    .sort((a, b) => rank(a.category) - rank(b.category))
    .map((m) => ({
      value: m.id,
      label: m.name,
      group: MATERIAL_CATEGORIES.find((c) => c.id === m.category)?.name,
    }));
  return (
    <div className="layers" data-testid="wall-layers">
      <div className="layers__caption">
        <span>{caption}</span>
        <span data-testid="wall-type-total">{formatLength(wallTypeThickness(type), units)}</span>
      </div>
      <ol className="layers__list">
        {layers.map((layer, i) => (
          <li key={i} className="layers__row" data-testid={`wall-layer-${i}`}>
            <span
              className="layers__swatch"
              style={{ background: editor.material(layer.material).color }}
              aria-hidden
            />
            {onChange ? (
              <>
                <Select
                  ariaLabel={`Layer ${i + 1} material`}
                  testId={`wall-layer-material-${i}`}
                  value={layer.material}
                  options={materials}
                  onChange={(material) =>
                    onChange(replace(i, { ...layer, material }), "Change layer material")
                  }
                />
                <span className="layers__thickness">
                  <CommitInput
                    ariaLabel={`Layer ${i + 1} thickness`}
                    testId={`wall-layer-thickness-${i}`}
                    value={formatLength(layer.thickness, units)}
                    onCommit={(text) => {
                      const mm = readLength(text, units, MIN_LAYER_THICKNESS);
                      return (
                        mm !== null &&
                        onChange(replace(i, { ...layer, thickness: mm }), "Change layer thickness")
                      );
                    }}
                  />
                </span>
                <span className="layers__actions">
                  <button
                    type="button"
                    className="layers__button"
                    aria-label={`Move layer ${i + 1} out`}
                    title="Move towards the exterior"
                    disabled={i === 0}
                    onClick={() => onChange(move(i, -1), "Reorder layers")}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="layers__button"
                    aria-label={`Move layer ${i + 1} in`}
                    title="Move towards the interior"
                    disabled={i === layers.length - 1}
                    onClick={() => onChange(move(i, 1), "Reorder layers")}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="layers__button"
                    aria-label={`Remove layer ${i + 1}`}
                    title="Remove layer"
                    data-testid={`wall-layer-remove-${i}`}
                    disabled={layers.length === 1}
                    onClick={() => onChange(replace(i, null), "Remove layer")}
                  >
                    ×
                  </button>
                </span>
              </>
            ) : (
              <>
                <span className="layers__name">{editor.material(layer.material).name}</span>
                <span className="layers__value">{formatLength(layer.thickness, units)}</span>
              </>
            )}
          </li>
        ))}
      </ol>
      {onChange ? (
        <div>
          <Button
            variant="ghost"
            icon="plus"
            data-testid="wall-layer-add"
            onClick={() => onChange([...layers, { material: "plaster", thickness: 15 }], "Add layer")}
          >
            Add layer
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Material categories listed first for wall layers: what walls are built of before what finishes them. */
const LAYER_CATEGORIES: readonly MaterialCategory[] = ["masonry", "concrete", "core", "plaster", "wood"];

/** Categories listed first when picking each finish. */
const PREFER: Record<
  "floor" | "walls" | "ceiling" | "covering" | "treads" | "furniture",
  readonly MaterialCategory[]
> = {
  floor: ["wood", "tile", "stone", "concrete"],
  walls: ["paint", "plaster", "tile", "wood"],
  ceiling: ["paint", "plaster", "wood"],
  covering: ["roofing", "metal"],
  treads: ["wood", "stone", "tile", "concrete"],
  furniture: ["fabric", "wood", "metal", "tile", "stone"],
};

/** Labels for a wall's two faces: the rooms each looks into, "Outside", or left and right for a free wall. */
function faceLabels(editor: Editor, wall: WallEntity): Record<WallSide, string> {
  const left = editor.faceRooms(wall.id, "left");
  const right = editor.faceRooms(wall.id, "right");
  if (!left.length && !right.length) return { left: "Left face", right: "Right face" };
  const name = (rooms: string[]) => (rooms.length ? `${rooms.join(" and ")} side` : "Outside");
  const labels = { left: name(left), right: name(right) };
  return labels.left === labels.right
    ? { left: `${labels.left} (left)`, right: `${labels.right} (right)` }
    : labels;
}

type Finishable = WallEntity | RoomEntity | RoofEntity | StairEntity | FurnitureEntity;

/** The finish fields for a selection of one kind. */
function finishFields(editor: Editor, items: readonly Finishable[]): FinishFieldProps[] {
  const on = (slot: FinishTarget["slot"]): FinishTarget[] => items.map((e) => ({ id: e.id, slot }));
  const first = items[0];
  if (!first) return [];
  switch (first.kind) {
    case "Wall": {
      if (items.length > 1)
        return [
          {
            label: "All faces",
            testId: "finish-faces",
            targets: [...on("left"), ...on("right")],
            prefer: PREFER.walls,
          },
        ];
      const labels = faceLabels(editor, first);
      return (["left", "right"] as const).map((side) => ({
        label: labels[side],
        testId: `finish-${side}`,
        targets: on(side),
        prefer: PREFER.walls,
      }));
    }
    case "Room":
      return [
        { label: "Floor", testId: "finish-floor", targets: on("floor"), prefer: PREFER.floor },
        {
          label: "Walls",
          testId: "finish-walls",
          targets: on("walls"),
          prefer: PREFER.walls,
          emptyText: "Each wall’s own",
        },
        { label: "Ceiling", testId: "finish-ceiling", targets: on("ceiling"), prefer: PREFER.ceiling },
      ];
    case "Roof":
      return [
        { label: "Covering", testId: "finish-covering", targets: on("covering"), prefer: PREFER.covering },
      ];
    case "Stair":
      return [{ label: "Treads", testId: "finish-treads", targets: on("treads"), prefer: PREFER.treads }];
    case "Furniture": {
      // The slots every piece has: main and trim for catalog items, a slot per material for a model.
      const catalogs = items.map((f) => furnitureItem((f as FurnitureEntity).item));
      const same = new Set(items.map((f) => (f as FurnitureEntity).item)).size === 1;
      const slots = itemSlots(catalogs[0]!).filter((slot) =>
        catalogs.every((c) => itemSlots(c).includes(slot)),
      );
      const imported = catalogs.every((c) => c.model);
      return slots.map((slot) => {
        const spec = slotSpec(catalogs[0]!, slot);
        const index = modelSlotIndex(slot);
        const generic = slot === "main" ? "Main" : slot === "trim" ? "Trim" : `Material ${(index ?? 0) + 1}`;
        return {
          label: same && spec ? spec.label : generic,
          testId: `finish-${slot}`,
          targets: on(slot),
          prefer: PREFER.furniture,
          ...(imported ? { emptyText: "As imported" } : {}),
        };
      });
    }
  }
}

const FINISH_HINTS: Record<Finishable["kind"], string> = {
  Wall: "A face shows its room’s wall finish, else its wall type’s outer layer, unless it’s set here.",
  Room: "Walls finishes every wall face in the room; a face set on its own wall keeps that.",
  Roof: "The covering is on the roof’s top and eaves; the gable walls under it keep the walls’ finish.",
  Stair: "Treads, risers and landings all take the stair’s finish.",
  Furniture:
    "Each piece shows its catalog finishes unless they’re set here; metal and glass parts keep theirs.",
};

const MODEL_FINISH_HINT =
  "An imported model shows its own materials and textures until one is set here; a material set here is laid true to scale.";

/** The surfaces of the selected walls, rooms, roof or stair and what they're finished with. */
function FinishesPanel({ items }: { items: readonly Finishable[] }) {
  const editor = useEditor();
  const fields = finishFields(editor, items);
  if (!fields.length) return null;
  return (
    <Panel title="Finishes">
      <div className="finishes">
        {fields.map((f) => (
          <FinishField key={f.testId} {...f} />
        ))}
      </div>
      <p className="inspector__hint">
        {items.every((e) => e.kind === "Furniture" && furnitureItem(e.item).model)
          ? MODEL_FINISH_HINT
          : FINISH_HINTS[items[0]!.kind]}{" "}
        Or press <Kbd>K</Kbd> and click surfaces to paint them.
      </p>
    </Panel>
  );
}

/** The paint tool's material and what a click would paint. */
function PaintToolInspector() {
  const editor = useEditor();
  const id = useSignal(editor.paintMaterial);
  const target = useSignal(editor.paintTarget);
  const material = editor.material(id);
  return (
    <>
      <Panel title="Paint">
        <div className="paint-current" data-testid="paint-material">
          <Swatch material={material} size={28} />
          <span>{material.name}</span>
        </div>
        <p className="inspector__text paint-target" data-testid="paint-target">
          {target
            ? `Click to paint ${target.label}.`
            : "Point at a wall face, floor, roof, stair or piece of furniture."}
        </p>
        <MaterialGrid
          value={id}
          prefer={PREFER.walls}
          testId="paint-grid"
          onPick={(next) => editor.setPaintMaterial(next)}
        />
      </Panel>
      <Panel title="Painting">
        <ul className="shortcuts">
          <li>Click a wall face, floor, roof, stair or piece of furniture to finish it</li>
          <li>
            <Kbd>Shift</Kbd>-click a wall to paint every wall in the room it faces
          </li>
          <li>
            <Kbd>Alt</Kbd>-click to pick up a surface’s material
          </li>
          <li>
            <Kbd>Esc</Kbd> finishes
          </li>
        </ul>
      </Panel>
    </>
  );
}

/** Settings for the next walls drawn. Changes apply to the wall being drawn as well. */
function WallToolInspector() {
  const editor = useEditor();
  const settings = useSignal(editor.wallSettings);
  const units = editor.units;
  const type = editor.wallType(settings.typeId);
  const lengthField = (key: "thickness" | "height", min: number, testId: string) => (id: string) => (
    <CommitInput
      id={id}
      testId={testId}
      value={formatLength(settings[key], units)}
      onCommit={(text) => {
        const mm = readLength(text, units, min);
        if (mm === null) return false;
        editor.setWallSettings({ [key]: mm });
        return true;
      }}
    />
  );
  return (
    <>
      <Panel title="New walls">
        <Field label="Type">
          {(id) => (
            <Select
              id={id}
              testId="tool-wall-type"
              value={settings.typeId}
              options={wallTypeOptions(editor, units)}
              onChange={(typeId) => editor.setWallSettings({ typeId })}
            />
          )}
        </Field>
        <Field label="Thickness">{lengthField("thickness", MIN_WALL_THICKNESS, "tool-wall-thickness")}</Field>
        <Field label="Height">{lengthField("height", MIN_WALL_HEIGHT, "tool-wall-height")}</Field>
        <Field label="Line at">
          {() => (
            <Segmented
              label="Drawn line position"
              value={settings.justify}
              options={JUSTIFY_OPTIONS}
              onChange={(justify) => editor.setWallSettings({ justify })}
            />
          )}
        </Field>
        {UNIT_HINT}
        {type ? (
          <LayerList
            type={type}
            units={units}
            caption={
              Math.abs(settings.thickness - wallTypeThickness(type)) < 1e-6
                ? "Exterior first"
                : `Exterior first; drawn at ${formatLength(settings.thickness, units)} as a variant`
            }
          />
        ) : null}
      </Panel>
      <Panel title="Drawing walls">
        <ul className="shortcuts">
          <li>Click to place each corner; click the first corner to close the room</li>
          <li>
            Type a length and press <Kbd>Enter</Kbd>, e.g. <code>3.6m</code> or <code>4000&lt;90</code> for an
            angle
          </li>
          <li>
            <Kbd>Shift</Kbd> locks 15° steps, <Kbd>Alt</Kbd> turns snapping off
          </li>
          <li>
            <Kbd>Backspace</Kbd> removes the last corner
          </li>
          <li>
            Double-click, <Kbd>Enter</Kbd> or <Kbd>Esc</Kbd> finishes
          </li>
        </ul>
      </Panel>
    </>
  );
}

/** Catalog items for the type list, under their categories. */
const FURNITURE_OPTIONS = FURNITURE_CATALOG.map((i) => ({
  value: i.id,
  label: i.name,
  group: FURNITURE_CATEGORIES.find((c) => c.id === i.category)?.name,
}));

/** The same value across pieces, or null when they differ. */
function common<T>(values: readonly T[]): T | null {
  return values.every((v) => v === values[0]) ? (values[0] ?? null) : null;
}

/** One piece of furniture, or several: what they are, their size and height off the floor, and turning. */
function FurnitureInspector({ pieces }: { pieces: readonly FurnitureEntity[] }) {
  const editor = useEditor();
  const units = editor.units;
  const ids = pieces.map((f) => f.id);
  const single = pieces.length === 1 ? pieces[0]! : null;
  const item = common(pieces.map((f) => f.item));
  const known = item !== null && furnitureItem(item).id === item;
  const catalogs = pieces.map((f) => furnitureItem(f.item));
  const imported = catalogs.every((c) => c.model);
  const reference = catalogs.every((c) => c.model?.use === "reference");
  const [keepShape, setKeepShape] = useState(true);
  const options = [
    ...FURNITURE_OPTIONS,
    ...importedItems().map((i) => ({ value: i.id, label: i.name, group: "Imported" })),
  ];
  const sizeField = (axis: 0 | 1 | 2, testId: string) => (id: string) => {
    const value = common(pieces.map((f) => f.size[axis]));
    return (
      <CommitInput
        id={id}
        testId={testId}
        value={value === null ? "" : formatLength(value, units)}
        onCommit={(text) => {
          const mm = readLength(text, units, MIN_FURNITURE_SIZE);
          return mm !== null && editor.resizeFurniture(ids, axis, mm, imported && keepShape);
        }}
      />
    );
  };
  const elevation = common(pieces.map((f) => f.elevation));
  return (
    <Panel title={single ? "Furniture" : `${pieces.length} pieces of furniture`}>
      {single ? (
        <Field label="Name">
          {(id) => (
            <CommitInput
              id={id}
              testId="furniture-name"
              value={single.name}
              onCommit={(text) => editor.updateFurniture(ids, { name: text.trim() }, "Rename furniture")}
            />
          )}
        </Field>
      ) : null}
      <Field label="Type">
        {(id) => (
          <Select
            id={id}
            testId="furniture-type"
            value={known ? item : ""}
            placeholder={item === null ? "Mixed" : "Unknown piece"}
            options={options}
            onChange={(next) => editor.setFurnitureItem(ids, next)}
          />
        )}
      </Field>
      {single
        ? ([0, 1] as const).map((axis) => (
            <Field key={axis} label={axis ? "Position Y" : "Position X"}>
              {(id) => (
                <CommitInput
                  id={id}
                  testId={axis ? "furniture-y" : "furniture-x"}
                  value={formatLength(single.position[axis], units)}
                  onCommit={(text) => {
                    const mm = parseLength(text, units);
                    if (mm === null || !Number.isFinite(mm)) return false;
                    const position: [number, number] = [...single.position];
                    position[axis] = mm;
                    return editor.updateFurniture(ids, { position }, "Move furniture");
                  }}
                />
              )}
            </Field>
          ))
        : null}
      <Field label="Width">{sizeField(0, "furniture-width")}</Field>
      <Field label="Depth">{sizeField(1, "furniture-depth")}</Field>
      <Field label="Height">{sizeField(2, "furniture-height")}</Field>
      {imported ? (
        <label className="inspector__check">
          <input
            type="checkbox"
            data-testid="furniture-keep-shape"
            checked={keepShape}
            onChange={(e) => setKeepShape(e.currentTarget.checked)}
          />
          Keep proportions
        </label>
      ) : null}
      <Field label={reference ? "Base height" : "Off the floor"}>
        {(id) => (
          <CommitInput
            id={id}
            testId="furniture-elevation"
            value={elevation === null ? "" : formatLength(elevation, units)}
            onCommit={(text) => {
              // Reference geometry keeps its file's height, which may be below the floor.
              const mm = readLength(text, units, reference ? -1e7 : 0);
              return mm !== null && editor.updateFurniture(ids, { elevation: mm }, "Raise furniture");
            }}
          />
        )}
      </Field>
      {single ? (
        <Field label="Rotation">
          {(id) => (
            <CommitInput
              id={id}
              testId="furniture-rotation"
              value={formatAngle(normalizeDegrees(single.rotation))}
              onCommit={(text) => {
                const radians = parseAngle(text);
                return (
                  radians !== null && editor.updateFurniture(ids, { rotation: radians }, "Rotate furniture")
                );
              }}
            />
          )}
        </Field>
      ) : null}
      <div className="inspector__actions">
        <Button
          icon="rotate"
          data-testid="furniture-turn"
          title="Turn a quarter anticlockwise (Space)"
          onClick={() => editor.turnFurniture(ids)}
        >
          Turn
        </Button>
      </div>
      {UNIT_HINT}
      <p className="inspector__hint">
        {reference
          ? "Reference geometry: it stays where it’s put, never stands against walls and can go below the floor."
          : imported
            ? "An imported model stretches to the size it’s given. Drag a piece to move it; near a wall it stands against it."
            : single && furnitureItem(single.item).mount === "ceiling"
              ? "Hangs from the ceiling: it goes to the middle of a room, and keeps to the ceiling as it moves."
              : "Parts follow the size: a wider sofa gets more seat, not thicker arms. Drag a piece to move it; near a wall it stands against it."}
      </p>
    </Panel>
  );
}

const MODEL_UNIT_OPTIONS = MODEL_UNITS.map((u) => ({ value: u.id, label: u.name }));
const MODEL_UP_OPTIONS = MODEL_UPS.map((u) => ({ value: u.id, label: u.name }));
const MODEL_USES = [
  { value: "furniture", label: "Furniture", title: "Stands on floors and against walls" },
  { value: "reference", label: "Reference", title: "Stays where it's put, may go below the floor" },
] as const;

/** The imported model the selected pieces show (ADR 0012): its file's units and up axis, and its use. */
function ModelPanel({ pieces }: { pieces: readonly FurnitureEntity[] }) {
  const editor = useEditor();
  const model = pieces[0] ? editor.modelOf(pieces[0]) : null;
  if (!model || !pieces.every((f) => editor.modelOf(f)?.id === model.id)) return null;
  const unit = MODEL_UNITS.find((u) => Math.abs(u.mm - model.unit) < 1e-9);
  const count = editor.piecesOf(model.id).length;
  return (
    <Panel title="Imported model">
      <Field label="File units">
        {(id) => (
          <Select
            id={id}
            testId="model-unit"
            value={unit?.id ?? ""}
            placeholder={`${model.unit} mm`}
            options={MODEL_UNIT_OPTIONS}
            onChange={(next) => {
              const mm = MODEL_UNITS.find((u) => u.id === next)?.mm;
              if (mm !== undefined) editor.setModelUnit(model.id, mm);
            }}
          />
        )}
      </Field>
      <Field label="Up axis">
        {(id) => (
          <Select
            id={id}
            testId="model-up"
            value={model.up}
            options={MODEL_UP_OPTIONS}
            onChange={(up) => editor.setModelUp(model.id, up)}
          />
        )}
      </Field>
      <Field label="Use">
        {() => (
          <Segmented
            label="Use"
            testId="model-use"
            value={model.use}
            options={MODEL_USES}
            onChange={(use) => editor.setModelUse(model.id, use)}
          />
        )}
      </Field>
      <dl className="facts" data-testid="model-facts">
        <dt>File</dt>
        <dd>
          {model.name}, {model.format.toUpperCase()}
        </dd>
        <dt>Triangles</dt>
        <dd>{model.triangles.toLocaleString()}</dd>
        <dt>Materials</dt>
        <dd>{model.materials.length || 1}</dd>
        <dt>Pieces</dt>
        <dd>{count}</dd>
      </dl>
      <p className="inspector__hint">
        {count > 1
          ? `These settings change all ${count} pieces of ${model.name}.`
          : "If it comes in the wrong size or lying down, its file uses other units or another up axis: set them here."}
      </p>
    </Panel>
  );
}

function BlockInspector({ block }: { block: BlockEntity }) {
  const editor = useEditor();
  const units = editor.units;

  const lengthField = (key: "position" | "size", axis: 0 | 1 | 2, label: string) => ({
    value: formatLength(block[key][axis], units),
    onCommit: (text: string) => {
      const mm = parseLength(text, units);
      if (mm === null || !Number.isFinite(mm)) return false;
      if (key === "size" && mm < MIN_BLOCK_SIZE) return false;
      const next = [...block[key]] as [number, number, number];
      next[axis] = mm;
      editor.updateBlock(block.id, { [key]: next as Vec3 }, label);
      return true;
    },
  });

  return (
    <Panel title="Block">
      <Field label="Name">
        {(id) => (
          <CommitInput
            id={id}
            testId="block-name"
            value={block.name}
            onCommit={(text) => {
              const name = text.trim();
              if (!name) return false;
              editor.updateBlock(block.id, { name }, "Rename block");
              return true;
            }}
          />
        )}
      </Field>
      <Field label="Position X">
        {(id) => <CommitInput id={id} testId="block-x" {...lengthField("position", 0, "Move block")} />}
      </Field>
      <Field label="Position Y">
        {(id) => <CommitInput id={id} testId="block-y" {...lengthField("position", 1, "Move block")} />}
      </Field>
      <Field label="Elevation">
        {(id) => <CommitInput id={id} testId="block-z" {...lengthField("position", 2, "Move block")} />}
      </Field>
      <Field label="Width">
        {(id) => <CommitInput id={id} testId="block-width" {...lengthField("size", 0, "Resize block")} />}
      </Field>
      <Field label="Depth">
        {(id) => <CommitInput id={id} testId="block-depth" {...lengthField("size", 1, "Resize block")} />}
      </Field>
      <Field label="Height">
        {(id) => <CommitInput id={id} testId="block-height" {...lengthField("size", 2, "Resize block")} />}
      </Field>
      <Field label="Rotation">
        {(id) => (
          <CommitInput
            id={id}
            testId="block-rotation"
            value={formatAngle(block.rotation)}
            onCommit={(text) => {
              const radians = parseAngle(text);
              if (radians === null) return false;
              editor.updateBlock(block.id, { rotation: radians }, "Rotate block");
              return true;
            }}
          />
        )}
      </Field>
      <Field label="Colour">
        {(id) => (
          <ColorInput
            id={id}
            value={block.color}
            onChange={(color) =>
              editor.updateBlock(block.id, { color }, "Change colour", `color:${block.id}`)
            }
          />
        )}
      </Field>
      {UNIT_HINT}
    </Panel>
  );
}

function RoofInspector({ roof }: { roof: RoofEntity }) {
  const editor = useEditor();
  const units = editor.units;
  const info = editor.roofInfo(roof.id);
  const geometry = info?.geometry ?? null;
  const edges = info?.params.edges ?? roof.edges;
  const outline = info?.params.outline ?? roof.outline;
  const shape = roofShapeOf(edges);
  const turnable = info ? turnRoof(info.params) !== null : false;
  const level = editor.levels().find((l) => l.id === roof.level);
  const lengthField =
    (key: "overhang" | "thickness" | "baseHeight", min: number, label: string, testId: string) =>
    (id: string) => (
      <CommitInput
        id={id}
        testId={testId}
        value={formatLength(roof[key], units)}
        onCommit={(text) => {
          const mm = readLength(text, units, min);
          return mm !== null && editor.updateRoofs([roof.id], { [key]: mm }, label);
        }}
      />
    );
  return (
    <>
      <Panel title="Roof">
        <Field label="Name">
          {(id) => (
            <CommitInput
              id={id}
              testId="roof-name"
              value={roof.name}
              onCommit={(text) => editor.updateRoofs([roof.id], { name: text }, "Rename roof")}
            />
          )}
        </Field>
        <Field label="Shape">
          {() => (
            <Segmented
              label="Roof shape"
              value={shape}
              options={ROOF_SHAPES}
              onChange={(next) => {
                if (!editor.setRoofShape([roof.id], next))
                  editor.showNotice(`A ${next} roof can't be built over this outline.`, "error");
              }}
            />
          )}
        </Field>
        {turnable ? (
          <div className="inspector__actions">
            <Button
              icon="rotate"
              data-testid="roof-turn"
              title={shape === "gable" ? "Move the gables to the other ends" : "Slope up from the next edge"}
              onClick={() => {
                if (!editor.turnRoofs([roof.id])) editor.showNotice("This roof has no other way round.");
              }}
            >
              Turn {shape === "gable" ? "ridge" : "slope"}
            </Button>
          </div>
        ) : null}
        {shape !== "flat" ? (
          <Field label="Pitch">
            {(id) => (
              <CommitInput
                id={id}
                testId="roof-pitch"
                value={formatAngle(roof.pitch)}
                onCommit={(text) => {
                  const pitch = readPitch(text);
                  return pitch !== null && editor.updateRoofs([roof.id], { pitch }, "Change roof pitch");
                }}
              />
            )}
          </Field>
        ) : null}
        <Field label="Overhang">{lengthField("overhang", 0, "Change roof overhang", "roof-overhang")}</Field>
        <Field label="Thickness">
          {lengthField("thickness", MIN_ROOF_THICKNESS, "Change roof thickness", "roof-thickness")}
        </Field>
        <Field label="Base height">
          {lengthField("baseHeight", 0, "Change roof base height", "roof-base")}
        </Field>
        {geometry ? (
          <dl className="facts">
            <dt>Top</dt>
            <dd data-testid="roof-top">{formatLength(geometry.top, units)}</dd>
            <dt>Roof area</dt>
            <dd data-testid="roof-area">{formatArea(geometry.area, units)}</dd>
            <dt>Level</dt>
            <dd>{level?.name ?? "–"}</dd>
          </dl>
        ) : (
          <p className="inspector__warning" role="status" data-testid="roof-invalid">
            This roof can&apos;t be built as set: an edge must slope over every part of it, and the overhang
            can&apos;t fold the eaves over. Try another shape or a smaller overhang.
          </p>
        )}
        {UNIT_HINT}
        <p className="inspector__hint">
          The roof follows the walls under it. Its base height is where its underside meets the outside of the
          walls; the top is measured from the level&apos;s floor.
        </p>
      </Panel>
      <Panel title="Edges">
        <ol className="roof-edges" data-testid="roof-edges">
          {edges.map((kind, i) => {
            const a = outline[i]!;
            const b = outline[(i + 1) % outline.length]!;
            return (
              <li key={i} className="roof-edges__row">
                <span className="roof-edges__length">
                  {formatLength(Math.hypot(b[0] - a[0], b[1] - a[1]), units)}
                </span>
                <Segmented
                  label={`Edge ${i + 1}`}
                  value={kind}
                  options={EDGE_KINDS}
                  onChange={(next) => {
                    if (!editor.setRoofEdge(roof.id, i, next))
                      editor.showNotice("The roof can't be built with that edge changed.", "error");
                  }}
                />
              </li>
            );
          })}
        </ol>
        <p className="inspector__hint">Edges run anticlockwise round the roof, from its first corner.</p>
      </Panel>
    </>
  );
}

function RoofToolInspector() {
  const editor = useEditor();
  const settings = useSignal(editor.roofSettings);
  const units = editor.units;
  const lengthField = (key: "overhang" | "thickness", min: number, testId: string) => (id: string) => (
    <CommitInput
      id={id}
      testId={testId}
      value={formatLength(settings[key], units)}
      onCommit={(text) => {
        const mm = readLength(text, units, min);
        if (mm === null) return false;
        editor.setRoofSettings({ [key]: mm });
        return true;
      }}
    />
  );
  return (
    <>
      <Panel title="New roofs">
        <Field label="Shape">
          {() => (
            <Segmented
              label="New roof shape"
              value={settings.shape}
              options={ROOF_SHAPES}
              onChange={(shape) => editor.setRoofSettings({ shape })}
            />
          )}
        </Field>
        {settings.shape !== "flat" ? (
          <Field label="Pitch">
            {(id) => (
              <CommitInput
                id={id}
                testId="tool-roof-pitch"
                value={formatAngle(settings.pitch)}
                onCommit={(text) => {
                  const pitch = readPitch(text);
                  if (pitch === null) return false;
                  editor.setRoofSettings({ pitch });
                  return true;
                }}
              />
            )}
          </Field>
        ) : null}
        <Field label="Overhang">{lengthField("overhang", 0, "tool-roof-overhang")}</Field>
        <Field label="Thickness">{lengthField("thickness", MIN_ROOF_THICKNESS, "tool-roof-thickness")}</Field>
        {UNIT_HINT}
      </Panel>
      <Panel title="Adding roofs">
        <ul className="shortcuts">
          <li>Click inside a house to roof everything its outside walls enclose</li>
          <li>The roof sits on the walls and follows them when they move</li>
          <li>Change the shape, turn the ridge or make any edge a gable in the inspector after</li>
          <li>
            <Kbd>Esc</Kbd> finishes
          </li>
        </ul>
      </Panel>
    </>
  );
}

/** What's uncomfortable about a stair, in words. */
function stairWarningText(warning: StairWarning, units: UnitSystem): string {
  switch (warning.kind) {
    case "riser":
      return `Each riser is ${formatLength(warning.value, units)}: keep them to ${formatLength(STAIR_LIMITS.maxRiser, units)} or less by adding risers.`;
    case "going":
      return `Treads are ${formatLength(warning.value, units)} deep: ${formatLength(STAIR_LIMITS.minGoing, units)} or more is easier on the feet.`;
    case "pitch":
      return `It climbs at ${formatAngle(warning.value)}: keep it to ${formatAngle(STAIR_LIMITS.maxPitch)} or less.`;
    case "stride":
      return `Two risers and a going make ${formatLength(warning.value, units)}: a comfortable stride is ${formatLength(STAIR_LIMITS.minStride, units)} to ${formatLength(STAIR_LIMITS.maxStride, units)}.`;
  }
}

/** Parses a whole number of steps. Returns null to reject the input. */
function readCount(text: string, min: number, max: number): number | null {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function StairInspector({ stair }: { stair: StairEntity }) {
  const editor = useEditor();
  const units = editor.units;
  const geometry = editor.stairInfo(stair.id)?.geometry ?? null;
  const level = editor.levels().find((l) => l.id === stair.level);
  const warnings = geometry ? stairWarnings(geometry) : [];
  const comfortable = geometry ? stairRisersFor(geometry.rise) : stair.risers;
  const ids = [stair.id];
  const lengthField =
    (key: "width" | "going" | "gap", min: number, label: string, testId: string) => (id: string) => (
      <CommitInput
        id={id}
        testId={testId}
        value={formatLength(stair[key], units)}
        onCommit={(text) => {
          const mm = readLength(text, units, min);
          return mm !== null && editor.updateStairs(ids, { [key]: mm }, label);
        }}
      />
    );
  return (
    <Panel title="Stair">
      <Field label="Name">
        {(id) => (
          <CommitInput
            id={id}
            testId="stair-name"
            value={stair.name}
            onCommit={(text) => editor.updateStairs(ids, { name: text }, "Rename stair")}
          />
        )}
      </Field>
      <Field label="Shape">
        {() => (
          <Segmented
            label="Stair shape"
            value={stair.shape}
            options={STAIR_SHAPES}
            onChange={(shape) => {
              if (!editor.setStairShape(ids, shape))
                editor.showNotice(
                  `This stair can't be made ${shape === "straight" ? "straight" : `an ${shape}`}.`,
                  "error",
                );
            }}
          />
        )}
      </Field>
      <div className="inspector__actions">
        <Button
          icon="rotate"
          data-testid="stair-turn"
          title="Turn it a quarter anticlockwise"
          onClick={() => editor.turnStairs(ids, Math.PI / 2)}
        >
          Turn
        </Button>
        <Button
          icon="flip"
          data-testid="stair-flip"
          title={
            stair.shape === "straight"
              ? "Move it across to the other side of its edge"
              : "Make it turn the other way"
          }
          onClick={() => editor.flipStairs(ids)}
        >
          Flip
        </Button>
      </div>
      <Field label="Width">
        {lengthField("width", MIN_STAIR_WIDTH, "Change stair width", "stair-width")}
      </Field>
      <Field label="Risers">
        {(id) => (
          <CommitInput
            id={id}
            testId="stair-risers"
            value={String(stair.risers)}
            onCommit={(text) => {
              const risers = readCount(text, MIN_STAIR_RISERS, MAX_STAIR_RISERS);
              return risers !== null && editor.updateStairs(ids, { risers }, "Change stair risers");
            }}
          />
        )}
      </Field>
      <Field label="Going">
        {lengthField("going", MIN_STAIR_GOING, "Change stair going", "stair-going")}
      </Field>
      {stair.shape !== "straight" ? (
        <Field label="Risers to landing">
          {(id) => (
            <CommitInput
              id={id}
              testId="stair-split"
              value={String(geometry?.split ?? stair.split)}
              onCommit={(text) => {
                const split = readCount(text, 1, stair.risers - 1);
                return split !== null && editor.updateStairs(ids, { split }, "Move stair landing");
              }}
            />
          )}
        </Field>
      ) : null}
      {stair.shape === "U" ? (
        <Field label="Gap">{lengthField("gap", 0, "Change stair gap", "stair-gap")}</Field>
      ) : null}
      {geometry ? (
        <dl className="facts">
          <dt>Riser height</dt>
          <dd data-testid="stair-riser">{formatLength(geometry.riser, units)}</dd>
          <dt>Rise</dt>
          <dd data-testid="stair-rise">{formatLength(geometry.rise, units)}</dd>
          <dt>Pitch</dt>
          <dd data-testid="stair-pitch">{formatAngle(geometry.pitch)}</dd>
          <dt>Walking length</dt>
          <dd data-testid="stair-length">{formatLength(geometry.length, units)}</dd>
          <dt>Level</dt>
          <dd>{level?.name ?? "–"}</dd>
        </dl>
      ) : null}
      {warnings.length ? (
        <div className="inspector__warning" role="status" data-testid="stair-warnings">
          <ul>
            {warnings.map((w) => (
              <li key={w.kind}>{stairWarningText(w, units)}</li>
            ))}
          </ul>
          {comfortable !== stair.risers ? (
            <Button
              data-testid="stair-fit-risers"
              onClick={() => editor.updateStairs(ids, { risers: comfortable }, "Change stair risers")}
            >
              Use {comfortable} risers
            </Button>
          ) : null}
        </div>
      ) : null}
      {UNIT_HINT}
      <p className="inspector__hint">
        It climbs to the floor of the level above, cutting its footprint out of that floor. Drag it to move
        it; the arrow keys nudge it.
      </p>
    </Panel>
  );
}

function StairToolInspector() {
  const editor = useEditor();
  const settings = useSignal(editor.stairSettings);
  const units = editor.units;
  const lengthField = (key: "width" | "going" | "gap", min: number, testId: string) => (id: string) => (
    <CommitInput
      id={id}
      testId={testId}
      value={formatLength(settings[key], units)}
      onCommit={(text) => {
        const mm = readLength(text, units, min);
        if (mm === null) return false;
        editor.setStairSettings({ [key]: mm });
        return true;
      }}
    />
  );
  return (
    <>
      <Panel title="New stairs">
        <Field label="Shape">
          {() => (
            <Segmented
              label="New stair shape"
              value={settings.shape}
              options={STAIR_SHAPES}
              onChange={(shape) => editor.setStairSettings({ shape })}
            />
          )}
        </Field>
        <Field label="Width">{lengthField("width", MIN_STAIR_WIDTH, "tool-stair-width")}</Field>
        <Field label="Going">{lengthField("going", MIN_STAIR_GOING, "tool-stair-going")}</Field>
        {settings.shape === "U" ? <Field label="Gap">{lengthField("gap", 0, "tool-stair-gap")}</Field> : null}
        {UNIT_HINT}
      </Panel>
      <Panel title="Adding stairs">
        <ul className="shortcuts">
          <li>Click where the stair starts, then the way it goes up</li>
          <li>An L or U turns where you click; it lies on the side away from walls</li>
          <li>Risers are worked out to reach the floor of the level above, which opens over the stair</li>
          <li>
            <Kbd>Esc</Kbd> cancels the stair being placed
          </li>
        </ul>
      </Panel>
    </>
  );
}

/** What a dimension's ends are attached to, in words. */
function attachedText(dim: DimensionEntity): string {
  const n = (dim.startAnchor ? 1 : 0) + (dim.endAnchor ? 1 : 0);
  if (n === 2) return "Both ends";
  if (n === 1) return "One end";
  return "Neither end";
}

function DimensionInspector({ dim }: { dim: DimensionEntity }) {
  const editor = useEditor();
  const units = editor.units;
  const geometry = editor.dimensionGeometries().find((g) => g.dim.id === dim.id)?.geometry;
  return (
    <Panel title="Dimension">
      <dl className="facts">
        <dt>Length</dt>
        <dd data-testid="dimension-length">{geometry ? formatLength(geometry.value, units) : "–"}</dd>
        <dt>Attached</dt>
        <dd data-testid="dimension-attached">{attachedText(dim)}</dd>
        <dt>Angle</dt>
        <dd>{formatAngle(normalizeDegrees(dim.angle))}</dd>
      </dl>
      <div>
        <Button variant="danger" icon="trash" onClick={() => editor.deleteSelection()}>
          Delete dimension
        </Button>
      </div>
      <p className="inspector__hint">
        Ends placed on wall corners, faces or door and window edges stay attached and follow them as walls
        change. Drag the dimension to move its line.
      </p>
    </Panel>
  );
}

function DimensionsInspector({ count }: { count: number }) {
  const editor = useEditor();
  return (
    <Panel title={`${count} dimensions`}>
      <div>
        <Button variant="danger" icon="trash" onClick={() => editor.deleteSelection()}>
          Delete {count} dimensions
        </Button>
      </div>
    </Panel>
  );
}

function RoomInspector({ room }: { room: RoomEntity }) {
  const editor = useEditor();
  const units = editor.units;
  const info = editor.roomInfo(room.id);
  const level = editor.levels().find((l) => l.id === room.level);
  const renaming = useSignal(editor.renaming);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming !== room.id) return;
    nameInput.current?.focus();
    editor.renaming.set(null);
  }, [editor, renaming, room.id]);
  return (
    <Panel title="Room">
      <Field label="Name">
        {(id) => (
          <CommitInput
            id={id}
            inputRef={nameInput}
            testId="room-name"
            value={room.name}
            onCommit={(text) => editor.updateRooms([room.id], { name: text.trim() }, "Rename room")}
          />
        )}
      </Field>
      <dl className="facts">
        <dt>Area</dt>
        <dd data-testid="room-area">{info ? formatArea(info.area, units) : "–"}</dd>
        <dt>Perimeter</dt>
        <dd data-testid="room-perimeter">{info ? formatLength(info.perimeter, units) : "–"}</dd>
        <dt>Level</dt>
        <dd>{level?.name ?? "–"}</dd>
      </dl>
      <CeilingField rooms={[room]} />
      {UNIT_HINT}
      <p className="inspector__hint">
        Rooms follow the walls around them: move a wall and the room changes with it. Add a wall across a room
        to split it, or delete one to merge two rooms. Double-click a room&apos;s label to rename it.
      </p>
    </Panel>
  );
}

function RoomsInspector({ rooms }: { rooms: RoomEntity[] }) {
  const editor = useEditor();
  const area = rooms.reduce((sum, r) => sum + (editor.roomInfo(r.id)?.area ?? 0), 0);
  return (
    <Panel title={`${rooms.length} rooms`}>
      <dl className="facts">
        <dt>Total area</dt>
        <dd data-testid="rooms-area">{formatArea(area, editor.units)}</dd>
      </dl>
      <CeilingField rooms={rooms} />
      {UNIT_HINT}
    </Panel>
  );
}

function CeilingField({ rooms }: { rooms: readonly RoomEntity[] }) {
  const editor = useEditor();
  const units = editor.units;
  const heights = new Set(rooms.map((r) => r.ceilingHeight));
  return (
    <Field label="Ceiling height">
      {(id) => (
        <CommitInput
          id={id}
          testId="room-ceiling"
          value={heights.size === 1 ? formatLength(rooms[0]!.ceilingHeight, units) : ""}
          onCommit={(text) => {
            const mm = readLength(text, units, MIN_CEILING_HEIGHT);
            if (mm === null) return false;
            return editor.updateRooms(
              rooms.map((r) => r.id),
              { ceilingHeight: mm },
              "Change ceiling height",
            );
          }}
        />
      )}
    </Field>
  );
}

/** The active level: its name, where its floor is, how tall it is, its slab and rooms. */
function LevelInspector({ level }: { level: LevelEntity }) {
  const editor = useEditor();
  const units = editor.units;
  const levels = editor.levels();
  const rooms = editor.roomInfos(level.id);
  const area = rooms.reduce((sum, r) => sum + r.area, 0);
  const length =
    (field: "elevation" | "height" | "slabThickness", label: string, min: number) => (text: string) => {
      const mm = parseLength(text, units);
      if (mm === null || !Number.isFinite(mm) || mm < min) return false;
      return editor.updateLevel(level.id, { [field]: mm }, label);
    };
  return (
    <Panel title="Level">
      <Field label="Name">
        {(id) => (
          <CommitInput
            id={id}
            testId="level-name"
            value={level.name}
            onCommit={(text) => editor.updateLevel(level.id, { name: text.trim() }, "Rename level")}
          />
        )}
      </Field>
      <Field label="Floor at">
        {(id) => (
          <CommitInput
            id={id}
            testId="level-elevation"
            value={formatLength(level.elevation, units)}
            onCommit={length("elevation", "Change level elevation", -Infinity)}
          />
        )}
      </Field>
      <Field label="Floor to floor">
        {(id) => (
          <CommitInput
            id={id}
            testId="level-height"
            value={formatLength(level.height, units)}
            onCommit={length("height", "Change level height", MIN_WALL_HEIGHT)}
          />
        )}
      </Field>
      <Field label="Floor slab">
        {(id) => (
          <CommitInput
            id={id}
            testId="level-slab"
            value={formatLength(level.slabThickness, units)}
            onCommit={length("slabThickness", "Change slab thickness", 0)}
          />
        )}
      </Field>
      <dl className="facts">
        <dt>Rooms</dt>
        <dd data-testid="level-rooms">
          {rooms.length}
          {rooms.length ? ` · ${formatArea(area, units)}` : ""}
        </dd>
      </dl>
      <p className="inspector__hint">
        Changing where a level&apos;s floor is, or its height, moves the levels above it too.
      </p>
      <div>
        <Button
          variant="danger"
          icon="trash"
          disabled={levels.length < 2}
          title={levels.length < 2 ? "A project needs at least one level" : undefined}
          data-testid="delete-level"
          onClick={() => editor.deleteLevel(level.id)}
        >
          Delete level and its contents
        </Button>
      </div>
    </Panel>
  );
}

const UNDERLAY_STEPS: readonly {
  step: UnderlayStep;
  label: string;
  icon: "ruler" | "rotate" | "move";
  title: string;
}[] = [
  {
    step: "scale",
    label: "Set scale",
    icon: "ruler",
    title: "Click the two ends of a length you know, then type it",
  },
  {
    step: "straighten",
    label: "Straighten",
    icon: "rotate",
    title: "Click two points on a line that should be level or plumb",
  },
  {
    step: "move",
    label: "Move",
    icon: "move",
    title: "Click a point on the underlay, then where it belongs",
  },
];

/** Reads a drawing scale typed as `1:50`, `1/50` or `50`. */
function readDrawingScale(text: string): number | null {
  const match = /^\s*(?:1\s*[:/]\s*)?(\d+(?:\.\d+)?)\s*$/.exec(text);
  const n = match ? parseFloat(match[1]!) : NaN;
  return n >= 1 && n <= 100_000 ? n : null;
}

function UnderlayInspector({ underlay }: { underlay: UnderlayEntity }) {
  const editor = useEditor();
  useSignal(editor.images.version);
  useSignal(editor.drawings.version);
  const units = editor.units;
  const [width, height] = underlaySize(underlay);
  const ratio = drawingScale(underlay);
  const task = editor.underlayTask();
  const working = task?.id === underlay.id ? task : null;
  const missing = editor.underlayStatus(underlay) === "missing";
  const drawing = isDrawingUnderlay(underlay) ? underlay : null;
  const parsed = drawing ? editor.drawings.drawing(drawing.asset) : null;
  return (
    <Panel title="Underlay">
      <Field label="Name">
        {(id) => (
          <CommitInput
            id={id}
            testId="underlay-name"
            value={underlay.name}
            onCommit={(text) => editor.updateUnderlay(underlay.id, { name: text }, "Rename underlay")}
          />
        )}
      </Field>
      <Field label="Opacity">
        {(id) => (
          <input
            id={id}
            type="range"
            className="inspector__range"
            data-testid="underlay-opacity"
            min={10}
            max={100}
            step={5}
            value={Math.round(underlay.opacity * 100)}
            onChange={(e) =>
              editor.updateUnderlay(
                underlay.id,
                { opacity: Number(e.currentTarget.value) / 100 },
                "Change underlay opacity",
                `underlay-opacity:${underlay.id}`,
              )
            }
          />
        )}
      </Field>
      <Field label="Width">
        {(id) => (
          <CommitInput
            id={id}
            testId="underlay-width"
            value={formatLength(width, units)}
            onCommit={(text) => {
              const mm = readLength(text, units, 1);
              return mm !== null && editor.setUnderlayWidth(underlay.id, mm);
            }}
          />
        )}
      </Field>
      {drawing ? (
        <Field label="Units">
          {(id) => (
            <Select
              id={id}
              testId="underlay-units"
              value={unitsOfScale(drawing.scale)?.id ?? ""}
              placeholder="Calibrated"
              options={DRAWING_UNITS.map((u) => ({ value: u.id, label: u.name }))}
              onChange={(value) => {
                const unit = DRAWING_UNITS.find((u) => u.id === value);
                if (unit) editor.setUnderlayUnits(drawing.id, unit.mm);
              }}
            />
          )}
        </Field>
      ) : null}
      {ratio !== null ? (
        <Field label="Drawing scale">
          {(id) => (
            <CommitInput
              id={id}
              testId="underlay-drawing-scale"
              value={`1:${trimRatio(ratio)}`}
              onCommit={(text) => {
                const n = readDrawingScale(text);
                return n !== null && editor.setUnderlayDrawingScale(underlay.id, n);
              }}
            />
          )}
        </Field>
      ) : null}
      <Field label="Rotation">
        {(id) => (
          <CommitInput
            id={id}
            testId="underlay-rotation"
            value={formatAngle(normalizeTurn(underlay.rotation))}
            onCommit={(text) => {
              const radians = parseAngle(text);
              return (
                radians !== null &&
                editor.updateUnderlay(underlay.id, { rotation: normalizeTurn(radians) }, "Turn underlay")
              );
            }}
          />
        )}
      </Field>
      <dl className="facts">
        <dt>Size</dt>
        <dd data-testid="underlay-size">
          {formatLength(width, units)} × {formatLength(height, units)}
        </dd>
        {drawing ? (
          <>
            <dt>Drawing</dt>
            <dd data-testid="underlay-drawing">
              {missing
                ? "Missing"
                : parsed
                  ? `DXF${parsed.units ? `, ${parsed.units.name}` : ", no units given"}`
                  : "Loading…"}
            </dd>
          </>
        ) : (
          <>
            <dt>Picture</dt>
            <dd>{missing ? "Missing" : `${underlay.pixels[0]} × ${underlay.pixels[1]} px`}</dd>
          </>
        )}
      </dl>
      <div className="inspector__actions">
        {UNDERLAY_STEPS.map(({ step, label, icon, title }) => (
          <Button
            key={step}
            icon={icon}
            title={title}
            variant={working?.step === step ? "primary" : "default"}
            aria-pressed={working?.step === step}
            data-testid={`underlay-${step}`}
            onClick={() => editor.startUnderlayStep(underlay.id, step)}
          >
            {label}
          </Button>
        ))}
      </div>
      {working ? (
        <p className="inspector__hint" data-testid="underlay-task">
          {editor.activeTool.hint}
        </p>
      ) : (
        <p className="inspector__hint">
          {missing
            ? drawing
              ? "This drawing isn't in this browser, or can't be read. Open the project file that has it, or import the DXF again."
              : "This underlay's picture isn't in this browser. Open the project file that has it, or import the picture again."
            : drawing
              ? "The wall tool snaps exactly to the drawing: its walls' centrelines, corners and thickness, and any point or crossing of its lines."
              : "Set scale with a length you know, then trace: the wall tool snaps to the drawing's walls, their corners and their thickness. Drag the underlay to move it."}
        </p>
      )}
      {drawing && parsed ? <DrawingLayers underlay={drawing} /> : null}
      <div>
        <Button variant="danger" icon="trash" onClick={() => editor.deleteSelection()}>
          Delete underlay
        </Button>
      </div>
    </Panel>
  );
}

const ROLE_OPTIONS = [
  { value: "none", label: "Lines" },
  { value: "walls", label: "Walls" },
  { value: "doors", label: "Doors" },
  { value: "windows", label: "Windows" },
] as const;

/**
 * A drawing's layers (ADR 0011): each can be hidden, and marked as drawing walls, doors or windows, which
 * Make walls builds from. Roles start from the layers' names, or what was chosen for those names before.
 */
function DrawingLayers({ underlay }: { underlay: DrawingUnderlay }) {
  const editor = useEditor();
  const parsed = editor.drawings.drawing(underlay.asset);
  if (!parsed) return null;
  const hidden = new Set(underlay.drawing.hidden);
  const layers = parsed.layers.filter((l) => l.count).sort((a, b) => a.name.localeCompare(b.name));
  const walls = layers.filter((l) => underlay.drawing.roles[l.name] === "walls" && !hidden.has(l.name));
  return (
    <>
      <h4 className="inspector__subhead">Layers</h4>
      <ul className="drawing-layers" data-testid="drawing-layers">
        {layers.map((layer) => (
          <li
            key={layer.name}
            className="drawing-layers__item"
            data-testid="drawing-layer"
            data-name={layer.name}
          >
            <label
              className="drawing-layers__name"
              title={`${layer.count} object${layer.count === 1 ? "" : "s"}`}
            >
              <input
                type="checkbox"
                checked={!hidden.has(layer.name)}
                data-testid="drawing-layer-shown"
                onChange={(e) =>
                  editor.setDrawingLayer(underlay.id, layer.name, { shown: e.currentTarget.checked })
                }
              />
              <span className="drawing-layers__swatch" style={{ background: layer.color }} />
              <span className="drawing-layers__label">{layer.name}</span>
            </label>
            <Select
              ariaLabel={`What ${layer.name} draws`}
              testId="drawing-layer-role"
              value={underlay.drawing.roles[layer.name] ?? "none"}
              options={[...ROLE_OPTIONS]}
              onChange={(value) =>
                editor.setDrawingLayer(underlay.id, layer.name, { role: value === "none" ? null : value })
              }
            />
          </li>
        ))}
      </ul>
      <div>
        <Button
          variant="primary"
          icon="wall"
          data-testid="underlay-make-walls"
          title="Builds walls, doors and windows from the drawing on this underlay's level, as one undo step"
          onClick={() => editor.makeWallsFromDrawing(underlay.id)}
        >
          Make walls
        </Button>
      </div>
      <p className="inspector__hint">
        {walls.length
          ? `Walls come from ${walls.map((l) => l.name).join(", ")}, with doors and windows where the drawing shows them.`
          : "No layer is marked Walls, so walls come from every shown layer. Mark the wall layers for a cleaner result."}
      </p>
    </>
  );
}

/** A drawing scale's ratio without needless decimals: 100, 62.5. */
function trimRatio(n: number): string {
  return String(Math.round(n * 10) / 10);
}

function UnderlaysInspector({ count }: { count: number }) {
  const editor = useEditor();
  return (
    <Panel title={`${count} underlays`}>
      <div>
        <Button variant="danger" icon="trash" onClick={() => editor.deleteSelection()}>
          Delete {count} underlays
        </Button>
      </div>
    </Panel>
  );
}

/** The active level's underlays, to select one, and the way to import more. */
function UnderlaysPanel() {
  const editor = useEditor();
  const importing = useSignal(editor.importing);
  const underlays = editor.underlays();
  return (
    <Panel title="Underlays">
      {underlays.length ? (
        <ul className="underlay-list" data-testid="underlay-list">
          {underlays.map((u) => {
            const ratio = drawingScale(u);
            return (
              <li key={u.id}>
                <button
                  type="button"
                  className="underlay-list__item"
                  data-testid="underlay-item"
                  onClick={() => editor.select([u.id])}
                >
                  <Icon name={u.drawing ? "layers" : "image"} size={14} />
                  <span className="underlay-list__name">{u.name}</span>
                  <span className="underlay-list__meta">
                    {u.drawing
                      ? "DXF"
                      : ratio !== null
                        ? `1:${trimRatio(ratio)}`
                        : formatLength(underlaySize(u)[0], editor.units)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="inspector__hint">
          Trace an existing plan: import a picture, PDF or DXF of it, or drop or paste one on the view. It
          sits under this level, and walls drawn over it snap to its walls.
        </p>
      )}
      <div>
        <Button
          icon="import"
          disabled={importing}
          data-testid="import-underlay-panel"
          onClick={() => void editor.importFromFile()}
        >
          {importing ? "Importing…" : "Import picture, PDF or DXF"}
        </Button>
      </div>
    </Panel>
  );
}

function ProjectInspector() {
  const editor = useEditor();
  const walls = editor.walls();
  const blocks = editor.blocks().length;
  const roofs = editor.roofs().length;
  const stairs = editor.stairs().length;
  const furniture = editor.furniture().length;
  const openings = editor.openings();
  const doors = openings.filter((o) => openingType(o.typeId).category === "door").length;
  const totalLength = walls.reduce((sum, w) => sum + wallLength(w), 0);
  const levels = editor.levels();
  const rooms = levels.flatMap((l) => editor.roomInfos(l.id));
  const roomArea = rooms.reduce((sum, r) => sum + r.area, 0);
  return (
    <>
      <LevelInspector level={editor.level} />
      <UnderlaysPanel />
      <Panel title="Project">
        <dl className="facts">
          <dt>Levels</dt>
          <dd data-testid="level-count">{levels.length}</dd>
          <dt>Rooms</dt>
          <dd data-testid="room-count">
            {rooms.length}
            {rooms.length ? ` · ${formatArea(roomArea, editor.units)}` : ""}
          </dd>
          <dt>Walls</dt>
          <dd data-testid="wall-count">
            {walls.length}
            {walls.length ? ` · ${formatLength(totalLength, editor.units)}` : ""}
          </dd>
          <dt>Doors</dt>
          <dd data-testid="door-count">{doors}</dd>
          <dt>Windows</dt>
          <dd data-testid="window-count">{openings.length - doors}</dd>
          <dt>Roofs</dt>
          <dd data-testid="roof-count">{roofs}</dd>
          <dt>Stairs</dt>
          <dd data-testid="stair-count">{stairs}</dd>
          <dt>Furniture</dt>
          <dd data-testid="furniture-count">{furniture}</dd>
          <dt>Blocks</dt>
          <dd>{blocks}</dd>
          <dt>Units</dt>
          <dd>{editor.units === "metric" ? "Metric" : "Imperial"}</dd>
          <dt>Autosave</dt>
          <dd>{editor.storageName === "memory" ? "Unavailable" : "This browser"}</dd>
          <dt>Renderer</dt>
          <dd>{editor.backend}</dd>
        </dl>
      </Panel>
      <SunPanel />
      <Panel title="Controls">
        <ul className="shortcuts">
          <li>
            <Kbd>L</Kbd> Wall tool: click corners, type exact lengths
          </li>
          <li>
            <Kbd>O</Kbd> Door, <Kbd>N</Kbd> Window: click a wall to place
          </li>
          <li>
            <Kbd>M</Kbd> Dimension: click two points, then place the line
          </li>
          <li>
            <Kbd>R</Kbd> Roof: click inside a house
          </li>
          <li>
            <Kbd>T</Kbd> Stair: click its foot, then the way it goes up
          </li>
          <li>
            <Kbd>K</Kbd> Paint: click surfaces to finish them
          </li>
          <li>
            <Kbd>I</Kbd> Furniture: pick a piece, click or drag it in; <Kbd>Space</Kbd> turns it
          </li>
          <li>
            <Kbd>B</Kbd> Block tool, then click the ground
          </li>
          <li>Drop or paste a floor plan picture or PDF on the view to trace over it</li>
          <li>
            <Kbd>V</Kbd> Select; drag to move, drag wall ends to reshape
          </li>
          <li>
            <Kbd>W</Kbd>
            <Kbd>A</Kbd>
            <Kbd>S</Kbd>
            <Kbd>D</Kbd> Move the view, <Kbd>Q</Kbd> <Kbd>E</Kbd> down and up (<Kbd>Shift</Kbd> faster)
          </li>
          <li>
            The button at the top of the tool rail lists every wall, door, window, roof and stair type, and
            the furniture catalog
          </li>
          <li>
            <Kbd>←</Kbd>
            <Kbd>→</Kbd>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> Nudge 100 mm (<Kbd>Shift</Kbd> 10 mm)
          </li>
          <li>
            <Kbd>Ctrl</Kbd>+<Kbd>Z</Kbd> Undo, <Kbd>Ctrl</Kbd>+<Kbd>Shift</Kbd>+<Kbd>Z</Kbd> Redo
          </li>
          <li>
            <Kbd>F</Kbd> Zoom to fit
          </li>
          <li>
            <Kbd>P</Kbd> Plan or 3D view
          </li>
          <li>
            <Kbd>PgUp</Kbd>
            <Kbd>PgDn</Kbd> Level up or down
          </li>
          <li>
            The sun button in the top bar lights the 3D view with the site&apos;s sun and sky; drag the time
            along the bar under it
          </li>
          <li>Click a floor to select its room, a roof to select the roof</li>
          <li>Drag to orbit (pan in the plan), right-drag to pan, scroll to zoom</li>
        </ul>
      </Panel>
    </>
  );
}

/** Wall angles shown as 0° to 360° (counter-clockwise from east) rather than -180° to 180°. */
function normalizeDegrees(radians: number): number {
  const full = Math.PI * 2;
  const r = ((radians % full) + full) % full;
  return Math.abs(r - full) < 1e-9 ? 0 : r;
}
