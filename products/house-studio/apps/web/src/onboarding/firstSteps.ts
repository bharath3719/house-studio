import { OPENING_TYPES } from "../domain/openingTypes";
import type { HouseEntity } from "../domain/schema";
import type { ToolId } from "../editor/tools";

export type StepId = "walls" | "room" | "openings" | "roof" | "furniture" | "export";

/** One step to a first house (ADR 0014): ticked when the document has it, never stored. */
export interface FirstStep {
  readonly id: StepId;
  readonly label: string;
  /** How to do it, in a few words. */
  readonly detail: string;
  /** The tool its button starts; null for the export step, which opens the export dialog. */
  readonly tool: ToolId | null;
  readonly done: boolean;
}

/**
 * The six steps from an empty project to an exported house, each ticked when the document has it: walls, a
 * room, a door and a window, a roof, a piece of furniture, and an export (which isn't in the document, so
 * whether this browser has exported anything is passed in). Undo unticks them.
 */
export function firstSteps(entities: readonly HouseEntity[], exported: boolean): FirstStep[] {
  const has = { Wall: false, Room: false, Roof: false, Furniture: false, door: false, window: false };
  const category = new Map(OPENING_TYPES.map((t) => [t.id, t.category]));
  for (const e of entities) {
    if (e.kind === "Wall" || e.kind === "Room" || e.kind === "Roof" || e.kind === "Furniture")
      has[e.kind] = true;
    else if (e.kind === "Opening") {
      const c = category.get(e.typeId);
      if (c) has[c] = true;
    }
  }
  return [
    {
      id: "walls",
      label: "Draw walls",
      detail: "Press L and click corners, or type a length and Enter",
      tool: "wall",
      done: has.Wall,
    },
    {
      id: "room",
      label: "Close a room",
      detail: "Click the first corner again; the room gets its area",
      tool: "wall",
      done: has.Room,
    },
    {
      id: "openings",
      label: "Add a door and a window",
      detail: "O for doors, N for windows, then click a wall",
      tool: has.door ? "window" : "door",
      done: has.door && has.window,
    },
    {
      id: "roof",
      label: "Put a roof on",
      detail: "Press R and click inside the house",
      tool: "roof",
      done: has.Roof,
    },
    {
      id: "furniture",
      label: "Furnish a room",
      detail: "Press I, pick a piece and click it into a room",
      tool: "furniture",
      done: has.Furniture,
    },
    {
      id: "export",
      label: "Export it",
      detail: "A plan PDF, a picture or the 3D model (Ctrl+E)",
      tool: null,
      done: exported,
    },
  ];
}
