export type OpeningCategory = "door" | "window";

/** How an opening is built in 3D. */
export type OpeningStyle =
  "single" | "double" | "slidingDoor" | "passage" | "casement" | "fixed" | "slidingWindow";

/**
 * A starter-library opening type. Instances copy its sizes when placed and can change them;
 * the type decides what the opening is and how it looks. Later, project-level types will
 * live in the document and these become the built-in library.
 */
export interface OpeningType {
  readonly id: string;
  readonly name: string;
  readonly category: OpeningCategory;
  readonly style: OpeningStyle;
  /** Default rough opening, mm. */
  readonly width: number;
  readonly height: number;
  readonly sill: number;
  /** Whether the leaf hangs from one jamb, so hinge side matters. */
  readonly hinged: boolean;
}

export const OPENING_TYPES: readonly OpeningType[] = [
  {
    id: "door-single",
    name: "Single door",
    category: "door",
    style: "single",
    width: 900,
    height: 2100,
    sill: 0,
    hinged: true,
  },
  {
    id: "door-double",
    name: "Double door",
    category: "door",
    style: "double",
    width: 1500,
    height: 2100,
    sill: 0,
    hinged: false,
  },
  {
    id: "door-sliding",
    name: "Sliding glass door",
    category: "door",
    style: "slidingDoor",
    width: 2400,
    height: 2100,
    sill: 0,
    hinged: false,
  },
  {
    id: "door-passage",
    name: "Open passage",
    category: "door",
    style: "passage",
    width: 900,
    height: 2100,
    sill: 0,
    hinged: false,
  },
  {
    id: "window-casement",
    name: "Casement window",
    category: "window",
    style: "casement",
    width: 1200,
    height: 1200,
    sill: 900,
    hinged: false,
  },
  {
    id: "window-fixed",
    name: "Fixed window",
    category: "window",
    style: "fixed",
    width: 900,
    height: 1200,
    sill: 900,
    hinged: false,
  },
  {
    id: "window-sliding",
    name: "Sliding window",
    category: "window",
    style: "slidingWindow",
    width: 1800,
    height: 1200,
    sill: 900,
    hinged: false,
  },
];

const BY_ID = new Map(OPENING_TYPES.map((t) => [t.id, t]));

export const DEFAULT_OPENING_TYPE: Record<OpeningCategory, string> = {
  door: "door-single",
  window: "window-casement",
};

/** The type with this id. Unknown ids (e.g. from a newer file) fall back to a plain single door. */
export function openingType(id: string): OpeningType {
  return BY_ID.get(id) ?? BY_ID.get(DEFAULT_OPENING_TYPE.door)!;
}

export const openingTypesOf = (category: OpeningCategory): OpeningType[] =>
  OPENING_TYPES.filter((t) => t.category === category);

/** Name prefix for new instances: "Door 3", "Window 2", "Opening 1". */
export function openingNamePrefix(type: OpeningType): string {
  if (type.category === "window") return "Window";
  return type.style === "passage" ? "Opening" : "Door";
}
