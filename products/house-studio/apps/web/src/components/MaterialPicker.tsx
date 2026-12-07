import { Button, ColorInput, CommitInput, Field, Icon, Segmented, Select } from "@keystone/ui";
import { useState } from "react";
import {
  MATERIAL_CATEGORIES,
  MATERIAL_PATTERNS,
  MAX_PATTERN_SIZE,
  MIN_PATTERN_SIZE,
  type FinishTarget,
} from "../domain/materials";
import type { MaterialCategory, MaterialEntity, MaterialPattern } from "../domain/schema";
import type { FinishSource } from "../editor/Editor";
import { useEditor } from "../editor/context";
import { materialSwatch } from "../editor/materialTextures";
import { formatLength, parseLength, type UnitSystem } from "../units";

/** How shiny a material is, as three steps of roughness. */
const FINISHES = [
  { value: "matte", label: "Matte", roughness: 0.9, title: "No sheen: plaster, emulsion, unglazed tile" },
  { value: "satin", label: "Satin", roughness: 0.5, title: "A soft sheen: eggshell paint, oiled wood" },
  { value: "gloss", label: "Gloss", roughness: 0.15, title: "Shiny: glazed tile, lacquer, polished stone" },
] as const;

type FinishName = (typeof FINISHES)[number]["value"];

/** The finish step nearest a roughness. */
function finishOf(roughness: number): FinishName {
  let best: (typeof FINISHES)[number] = FINISHES[0];
  for (const f of FINISHES)
    if (Math.abs(f.roughness - roughness) < Math.abs(best.roughness - roughness)) best = f;
  return best.value;
}

/** Where a surface's material comes from, in words, or null when it's set on the surface itself. */
const SOURCE_NOTES: Record<FinishSource, string | null> = {
  own: null,
  room: "from the room",
  type: "from the wall type",
  default: "default",
};

/** "600 × 300 mm" in metric; feet and inches in imperial. */
function formatUnit(size: readonly [number, number], units: UnitSystem): string {
  return units === "metric"
    ? `${Math.round(size[0])} × ${Math.round(size[1])} mm`
    : `${formatLength(size[0], units)} × ${formatLength(size[1], units)}`;
}

/** Parses "600 × 300", "600x300 mm" or one length for a square. Returns null to reject the input. */
function parseUnit(text: string, units: UnitSystem): [number, number] | null {
  const parts = text
    .replace(/\s*mm\s*$/i, "")
    .split(/[×x*]/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 1 || parts.length > 2) return null;
  const values = parts.map((p) => parseLength(p, units));
  const [w, h = w] = values;
  const ok = (v: number | null | undefined): v is number =>
    v != null && Number.isFinite(v) && v >= MIN_PATTERN_SIZE && v <= MAX_PATTERN_SIZE;
  return ok(w) && ok(h) ? [w, h] : null;
}

/** A material shown as a small square of its texture; a hatched square for none. */
export function Swatch({ material, size = 20 }: { material: MaterialEntity | null; size?: number }) {
  return (
    <span
      className={material ? "swatch" : "swatch swatch--none"}
      style={{
        width: size,
        height: size,
        backgroundImage: material ? `url(${materialSwatch(material, size * 2)})` : undefined,
      }}
      aria-hidden
    />
  );
}

/**
 * Every material to choose from as swatches, grouped by category. `prefer` puts some categories first
 * (floors list wood, tile and stone first); the core layer materials (insulation, studs, air) are left
 * out unless one is chosen.
 */
export function MaterialGrid({
  value,
  prefer = [],
  onPick,
  testId,
}: {
  value: string | null;
  prefer?: readonly MaterialCategory[];
  onPick: (id: string) => void;
  testId?: string;
}) {
  const editor = useEditor();
  const choices = editor.materialChoices();
  const order = [...prefer, ...MATERIAL_CATEGORIES.map((c) => c.id).filter((c) => !prefer.includes(c))];
  const groups = order
    .map((id) => ({
      id,
      name: MATERIAL_CATEGORIES.find((c) => c.id === id)?.name ?? id,
      materials: choices.filter((m) => m.category === id && (id !== "core" || m.id === value)),
    }))
    .filter((g) => g.materials.length);
  return (
    <div className="material-grid" data-testid={testId}>
      {groups.map((group) => (
        <div key={group.id} className="material-grid__group" role="group" aria-label={group.name}>
          <div className="material-grid__heading">{group.name}</div>
          <div className="material-grid__swatches">
            {group.materials.map((m) => (
              <button
                key={m.id}
                type="button"
                className="material-grid__option"
                aria-pressed={m.id === value}
                aria-label={m.name}
                title={m.name}
                data-testid={`material-option-${m.id}`}
                onClick={() => onPick(m.id)}
              >
                <Swatch material={m} size={26} />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A material's look, editable: name, colour, sheen, pattern, unit size and joint colour. Edits change
 * every surface and wall layer using it, which the usage line says; "Duplicate" makes a copy just for
 * `targets` instead.
 */
export function MaterialEditor({ id, targets }: { id: string; targets: readonly FinishTarget[] }) {
  const editor = useEditor();
  const units = editor.units;
  const material = editor.material(id);
  const usage = editor.materialUsage(id);
  const update = (patch: Partial<MaterialEntity>, label: string, mergeKey?: string) =>
    editor.updateMaterial(id, patch, label, mergeKey);
  const places = [
    usage.surfaces ? `${usage.surfaces} ${usage.surfaces === 1 ? "surface" : "surfaces"}` : "",
    usage.walls ? `the layers of ${usage.walls} ${usage.walls === 1 ? "wall" : "walls"}` : "",
  ].filter(Boolean);
  return (
    <div className="material-editor" data-testid="material-editor">
      <Field label="Name">
        {(fieldId) => (
          <CommitInput
            id={fieldId}
            testId="material-name"
            value={material.name}
            onCommit={(text) => update({ name: text }, "Rename material")}
          />
        )}
      </Field>
      <Field label="Colour">
        {(fieldId) => (
          <ColorInput
            id={fieldId}
            testId="material-color"
            value={material.color}
            onChange={(color) => update({ color }, "Change material colour", `material-color:${id}`)}
          />
        )}
      </Field>
      <Field label="Finish">
        {() => (
          <Segmented
            label="Material finish"
            testId="material-finish"
            value={finishOf(material.roughness)}
            options={FINISHES}
            onChange={(name) =>
              update(
                { roughness: FINISHES.find((f) => f.value === name)!.roughness },
                "Change material finish",
              )
            }
          />
        )}
      </Field>
      <Field label="Pattern">
        {(fieldId) => (
          <Select
            id={fieldId}
            testId="material-pattern"
            value={material.pattern}
            options={MATERIAL_PATTERNS.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(pattern: MaterialPattern) =>
              update(
                {
                  pattern,
                  jointWidth:
                    pattern === "plain" || pattern === "planks" || pattern === "seams"
                      ? material.jointWidth
                      : Math.max(material.jointWidth, 2),
                },
                "Change material pattern",
              )
            }
          />
        )}
      </Field>
      {material.pattern !== "plain" ? (
        <>
          <Field label="Unit size">
            {(fieldId) => (
              <CommitInput
                id={fieldId}
                testId="material-size"
                value={formatUnit(material.patternSize, units)}
                onCommit={(text) => {
                  const size = parseUnit(text, units);
                  return size !== null && update({ patternSize: size }, "Change material unit size");
                }}
              />
            )}
          </Field>
          <Field label="Joints">
            {(fieldId) => (
              <ColorInput
                id={fieldId}
                testId="material-joint-color"
                value={material.jointColor}
                onChange={(jointColor) =>
                  update({ jointColor }, "Change joint colour", `material-joint:${id}`)
                }
              />
            )}
          </Field>
        </>
      ) : null}
      <p className="inspector__hint" data-testid="material-usage">
        {places.length
          ? `Used on ${places.join(" and ")}: changes apply to all of them.`
          : "Not used anywhere yet."}
      </p>
      <div>
        <Button
          icon="copy"
          variant="ghost"
          data-testid="material-duplicate"
          onClick={() => editor.duplicateMaterial(id, targets)}
        >
          Duplicate for {targets.length > 1 ? "these surfaces" : "this surface"}
        </Button>
      </div>
    </div>
  );
}

export interface FinishFieldProps {
  /** What the surface is, e.g. "Floor" or "Kitchen side". */
  label: string;
  testId: string;
  /** The surfaces this field sets together. */
  targets: readonly FinishTarget[];
  /** Categories to list first in the grid. */
  prefer?: readonly MaterialCategory[];
  /** What to say when none of the surfaces has a material of its own and there's no default. */
  emptyText?: string;
}

/**
 * One finish: a row with the material the surfaces show now and where it comes from, which opens a
 * grid to pick another and the chosen material's editor. Mixed values show "Mixed".
 */
export function FinishField({ label, testId, targets, prefer, emptyText = "None" }: FinishFieldProps) {
  const editor = useEditor();
  const [open, setOpen] = useState(false);
  const shown = targets.map((t) => editor.shownFinish(t));
  const ids = shown.map((s) => s?.material ?? null);
  const same = ids.every((id) => id === ids[0]);
  const value = same ? (ids[0] ?? null) : null;
  const sources = new Set(shown.map((s) => s?.source ?? null));
  const source = sources.size === 1 ? [...sources][0]! : null;
  const anyOwn = shown.some((s) => s?.source === "own");
  const material = value ? editor.material(value) : null;
  const name = !same ? "Mixed" : (material?.name ?? emptyText);
  const note = same && source ? SOURCE_NOTES[source] : null;
  return (
    <div className={open ? "finish is-open" : "finish"} data-testid={testId}>
      <button
        type="button"
        className="finish__row"
        aria-expanded={open}
        data-testid={`${testId}-toggle`}
        onClick={() => setOpen(!open)}
      >
        <Swatch material={material} />
        <span className="finish__text">
          <span className="finish__label">{label}</span>
          <span className="finish__name" data-testid={`${testId}-name`}>
            {name}
            {note ? <span className="finish__note"> · {note}</span> : null}
          </span>
        </span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open ? (
        <div className="finish__body">
          <MaterialGrid
            value={value}
            prefer={prefer}
            onPick={(id) => editor.setFinish(targets, id, `Finish ${label.toLowerCase()}`)}
          />
          {anyOwn ? (
            <div>
              <Button
                variant="ghost"
                data-testid="finish-reset"
                title="Go back to the material from the room, wall type or default"
                onClick={() => editor.setFinish(targets, null, `Reset ${label.toLowerCase()}`)}
              >
                Reset
              </Button>
            </div>
          ) : null}
          {value ? <MaterialEditor id={value} targets={targets} /> : null}
        </div>
      ) : null}
    </div>
  );
}
