import { Icon, Kbd, ToolButton, Toolbar, ToolbarSeparator, type IconName } from "@keystone/ui";
import { useState, type MouseEvent } from "react";
import { FURNITURE_CATEGORIES, searchCatalog } from "../domain/furnitureCatalog";
import { openingTypesOf, type OpeningCategory } from "../domain/openingTypes";
import type { RoofShapeName } from "../domain/roofs";
import type { StairShape } from "../domain/schema";
import { wallTypeThickness } from "../domain/wallTypes";
import type { Editor } from "../editor/Editor";
import { useEditor } from "../editor/context";
import type { ToolId } from "../editor/tools";
import { useSignal } from "../lib/signal";
import { formatLength, type UnitSystem } from "../units";

/** Browser storage key for whether the rail lists tool types: a per-viewer preference, kept out of the document. */
const RAIL_KEY = "house-studio:tool-rail";

function loadExpanded(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === "expanded";
  } catch {
    return false;
  }
}

function saveExpanded(expanded: boolean): void {
  try {
    localStorage.setItem(RAIL_KEY, expanded ? "expanded" : "icons");
  } catch {
    // A preference only: fine to lose.
  }
}

export interface ToolEntry {
  readonly tool: ToolId;
  readonly icon: IconName;
  /** One of it, for the icon rail's tooltip. */
  readonly label: string;
  /** The group heading in the expanded rail. */
  readonly group: string;
  readonly shortcut: string;
}

/** The drawing tools, in rail order. */
export const TOOLS: readonly ToolEntry[] = [
  { tool: "select", icon: "cursor", label: "Select", group: "Select", shortcut: "V" },
  { tool: "wall", icon: "wall", label: "Wall", group: "Walls", shortcut: "L" },
  { tool: "door", icon: "door", label: "Door", group: "Doors", shortcut: "O" },
  { tool: "window", icon: "window", label: "Window", group: "Windows", shortcut: "N" },
  { tool: "dimension", icon: "dimension", label: "Dimension", group: "Dimensions", shortcut: "M" },
  { tool: "roof", icon: "roof", label: "Roof", group: "Roofs", shortcut: "R" },
  { tool: "stair", icon: "stair", label: "Stair", group: "Stairs", shortcut: "T" },
  { tool: "furniture", icon: "sofa", label: "Furniture", group: "Furniture", shortcut: "I" },
  { tool: "paint", icon: "paint", label: "Paint", group: "Paint", shortcut: "K" },
  { tool: "block", icon: "cube", label: "Block", group: "Blocks", shortcut: "B" },
];

const ROOF_SHAPES: readonly { id: RoofShapeName; name: string }[] = [
  { id: "hip", name: "Hip roof" },
  { id: "gable", name: "Gable roof" },
  { id: "shed", name: "Shed roof" },
  { id: "flat", name: "Flat roof" },
];

const STAIR_SHAPES: readonly { id: StairShape; name: string }[] = [
  { id: "straight", name: "Straight stair" },
  { id: "L", name: "L-shaped stair" },
  { id: "U", name: "U-shaped stair" },
];

/** One type a tool can place: picking it chooses it for the tool and starts the tool. */
interface TypeChoice {
  readonly id: string;
  readonly name: string;
  readonly detail?: string;
  /** The tool's current choice. */
  readonly current: boolean;
  readonly pick: () => void;
}

/** "900 × 2100" in metric; feet and inches in imperial. */
function sizeText(width: number, height: number, units: UnitSystem): string {
  return units === "metric"
    ? `${Math.round(width)} × ${Math.round(height)}`
    : `${formatLength(width, units)} × ${formatLength(height, units)}`;
}

/** The types each tool offers, from the project and the starter libraries. */
function typeChoices(editor: Editor, tool: ToolId): TypeChoice[] {
  const units = editor.units;
  const start = (choose: () => void) => () => {
    choose();
    editor.setTool(tool);
  };
  switch (tool) {
    case "wall": {
      const settings = editor.wallSettings.get();
      return editor.wallTypeChoices().map((t) => ({
        id: t.id,
        name: t.name,
        detail: formatLength(wallTypeThickness(t), units),
        current: settings.typeId === t.id,
        pick: start(() => editor.setWallSettings({ typeId: t.id })),
      }));
    }
    case "door":
    case "window": {
      const category: OpeningCategory = tool;
      const settings = editor.openingSettings.get()[category];
      return openingTypesOf(category).map((t) => ({
        id: t.id,
        name: t.name,
        detail: sizeText(t.width, t.height, units),
        current: settings.typeId === t.id,
        pick: start(() => editor.setOpeningSettings(category, { typeId: t.id })),
      }));
    }
    case "roof": {
      const settings = editor.roofSettings.get();
      return ROOF_SHAPES.map((s) => ({
        id: s.id,
        name: s.name,
        current: settings.shape === s.id,
        pick: start(() => editor.setRoofSettings({ shape: s.id })),
      }));
    }
    case "stair": {
      const settings = editor.stairSettings.get();
      return STAIR_SHAPES.map((s) => ({
        id: s.id,
        name: s.name,
        current: settings.shape === s.id,
        pick: start(() => editor.setStairSettings({ shape: s.id })),
      }));
    }
    case "furniture": {
      // The catalog's categories: picking one shows it in the catalog and chooses its first piece,
      // unless the chosen piece is already one of them.
      const settings = editor.furnitureSettings.get();
      return FURNITURE_CATEGORIES.map((c) => {
        const items = searchCatalog("", c.id);
        return {
          id: c.id,
          name: c.name,
          detail: String(items.length),
          current: settings.category === c.id,
          pick: start(() =>
            editor.setFurnitureSettings({
              category: c.id,
              ...(items.some((i) => i.id === settings.item) ? {} : { item: items[0]!.id }),
            }),
          ),
        };
      });
    }
    default:
      return [];
  }
}

/** Clicked buttons let go of focus, so Enter and Space go to the tool, not back to the button. */
const release = (e: MouseEvent<HTMLButtonElement>) => e.currentTarget.blur();

/**
 * The tool rail: icons, or, expanded, every tool with the types it can place (wall types, door and
 * window types, roof and stair shapes, furniture categories). Picking a type starts its tool with that type. Whether it's
 * expanded is remembered in this browser.
 */
export function ToolRail() {
  const [expanded, setExpanded] = useState(loadExpanded);
  const toggle = (next: boolean) => {
    setExpanded(next);
    saveExpanded(next);
  };
  return expanded ? (
    <ToolLibrary onCollapse={() => toggle(false)} />
  ) : (
    <ToolIcons onExpand={() => toggle(true)} />
  );
}

function ToolIcons({ onExpand }: { onExpand: () => void }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  return (
    <Toolbar label="Tools" orientation="vertical">
      <ToolButton icon="sidebar" label="Show tool types" testId="tool-rail-toggle" onClick={onExpand} />
      <ToolbarSeparator />
      {TOOLS.map((t) => (
        <ToolButton
          key={t.tool}
          icon={t.icon}
          label={t.label}
          shortcut={t.shortcut}
          active={state.tool === t.tool}
          testId={`tool-${t.tool}`}
          onClick={() => editor.setTool(t.tool)}
        />
      ))}
      <ToolbarSeparator />
      <ToolButton icon="frame" label="Zoom to fit" shortcut="F" onClick={() => editor.frame()} />
      <ToolButton
        icon="trash"
        label="Delete selection"
        shortcut="Delete"
        disabled={state.selection.length === 0}
        onClick={() => editor.deleteSelection()}
      />
    </Toolbar>
  );
}

function ToolLibrary({ onCollapse }: { onCollapse: () => void }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  // Re-render when a tool's choice changes from the inspector.
  useSignal(editor.wallSettings);
  useSignal(editor.openingSettings);
  useSignal(editor.roofSettings);
  useSignal(editor.stairSettings);
  useSignal(editor.furnitureSettings);
  const [closed, setClosed] = useState<ReadonlySet<ToolId>>(new Set());
  const flip = (tool: ToolId) => {
    const next = new Set(closed);
    if (!next.delete(tool)) next.add(tool);
    setClosed(next);
  };
  return (
    <div className="tool-library" data-testid="tool-library">
      <div className="tool-library__header">
        <span className="tool-library__title">Tools</span>
        <button
          type="button"
          className="tool-library__icon-button"
          aria-label="Hide tool types"
          title="Hide tool types"
          data-testid="tool-rail-toggle"
          onClick={onCollapse}
        >
          <Icon name="sidebarClose" />
        </button>
      </div>
      <div className="tool-library__body" role="toolbar" aria-label="Tools" aria-orientation="vertical">
        {TOOLS.map((t) => {
          const choices = typeChoices(editor, t.tool);
          const active = state.tool === t.tool;
          const open = choices.length > 0 && !closed.has(t.tool);
          return (
            <section key={t.tool} className="tool-library__group" aria-label={t.group}>
              <div className="tool-library__row">
                <button
                  type="button"
                  className={`tool-library__tool${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  aria-keyshortcuts={t.shortcut}
                  data-testid={`tool-${t.tool}`}
                  onClick={(e) => {
                    editor.setTool(t.tool);
                    release(e);
                  }}
                >
                  <Icon name={t.icon} />
                  <span className="tool-library__name">{t.group}</span>
                  <Kbd>{t.shortcut}</Kbd>
                </button>
                {choices.length ? (
                  <button
                    type="button"
                    className="tool-library__icon-button tool-library__chevron"
                    aria-expanded={open}
                    aria-label={`${open ? "Hide" : "Show"} ${t.label.toLowerCase()} types`}
                    onClick={(e) => {
                      flip(t.tool);
                      release(e);
                    }}
                  >
                    <Icon name={open ? "chevronDown" : "chevronRight"} size={16} />
                  </button>
                ) : null}
              </div>
              {open ? (
                <ul className="tool-library__types">
                  {choices.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className={`tool-library__type${c.current ? " is-current" : ""}${active && c.current ? " is-active" : ""}`}
                        aria-pressed={active && c.current}
                        data-testid={`tool-type-${t.tool}-${c.id}`}
                        title={`${c.name}: ${t.label.toLowerCase()} tool`}
                        onClick={(e) => {
                          c.pick();
                          release(e);
                        }}
                      >
                        <span className="tool-library__type-name">{c.name}</span>
                        {c.detail ? <span className="tool-library__detail">{c.detail}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>
      <div className="tool-library__footer">
        <ToolButton icon="frame" label="Zoom to fit" shortcut="F" showLabel onClick={() => editor.frame()} />
        <ToolButton
          icon="trash"
          label="Delete"
          shortcut="Delete"
          showLabel
          disabled={state.selection.length === 0}
          onClick={() => editor.deleteSelection()}
        />
      </div>
    </div>
  );
}
