import type { LayerRole } from "./schema";

/**
 * What a CAD layer draws, guessed from its name (ADR 0011): the AIA standard (A-WALL, A-DOOR, A-GLAZ), plain
 * English, and the words used in German, French, Spanish, Italian, Dutch and Polish drawings. Layers of
 * annotations about walls, doors and windows (hatches, tags, dimensions, text) draw nothing to build from.
 */

const ROLE_WORDS: Readonly<Record<LayerRole, readonly string[]>> = {
  walls: [
    "wall",
    "walls",
    "wand",
    "waende",
    "wände",
    "wande",
    "mauer",
    "mauerwerk",
    "mur",
    "murs",
    "muro",
    "muros",
    "pared",
    "paredes",
    "parete",
    "pareti",
    "muur",
    "muren",
    "wanden",
    "sciana",
    "sciany",
    "ściana",
    "ściany",
  ],
  doors: [
    "door",
    "doors",
    "tuer",
    "tür",
    "tueren",
    "türen",
    "tur",
    "turen",
    "porte",
    "portes",
    "puerta",
    "puertas",
    "porta",
    "deur",
    "deuren",
    "drzwi",
  ],
  windows: [
    "window",
    "windows",
    "wind",
    "glaz",
    "glazing",
    "glass",
    "fenster",
    "fenetre",
    "fenêtre",
    "fenetres",
    "fenêtres",
    "ventana",
    "ventanas",
    "finestra",
    "finestre",
    "raam",
    "ramen",
    "okno",
    "okna",
  ],
};

/** Words that make a layer an annotation of walls, doors or windows rather than their linework. */
const ANNOTATION = new Set([
  "patt",
  "pattern",
  "hatch",
  "hatching",
  "schraffur",
  "schraff",
  "hachure",
  "text",
  "txt",
  "iden",
  "tag",
  "tags",
  "dims",
  "dim",
  "anno",
  "note",
  "notes",
  "nplt",
  "symb",
  "elev",
  "head",
  "sill",
]);

const words = (name: string) =>
  name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** The role a layer's name suggests, or null for anything else. */
export function guessLayerRole(name: string): LayerRole | null {
  const list = words(name);
  if (list.some((w) => ANNOTATION.has(w))) return null;
  for (const role of ["walls", "doors", "windows"] as const)
    if (list.some((w) => ROLE_WORDS[role].includes(w))) return role;
  return null;
}

/** Roles a person chose for layer names before, by lower-cased name ("none" for a layer they cleared). */
export type RememberedRoles = Readonly<Record<string, LayerRole | "none">>;

/**
 * The roles of a new drawing's layers: what the person chose for a layer of that name before, else the guess
 * from its name. Layers with nothing on them get none.
 */
export function layerRoles(
  layers: readonly { name: string; count: number }[],
  remembered: RememberedRoles,
): Record<string, LayerRole> {
  const roles: Record<string, LayerRole> = {};
  for (const { name, count } of layers) {
    if (!count) continue;
    const chosen = remembered[name.toLowerCase()];
    const role = chosen === "none" ? null : (chosen ?? guessLayerRole(name));
    if (role) roles[name] = role;
  }
  return roles;
}

const STORAGE_KEY = "house-studio:drawing-layer-roles";

/** The roles remembered in this browser (ADR 0011: "remembered per user"). */
export function loadRememberedRoles(): RememberedRoles {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, LayerRole | "none"> = {};
    for (const [k, v] of Object.entries(parsed))
      if (v === "walls" || v === "doors" || v === "windows" || v === "none") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** Remembers the role a person chose for a layer name, for the next drawing with that layer. */
export function rememberRole(layer: string, role: LayerRole | null): void {
  try {
    const next = { ...loadRememberedRoles(), [layer.toLowerCase()]: role ?? "none" };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be unavailable (private windows); the choice still holds for this drawing.
  }
}
