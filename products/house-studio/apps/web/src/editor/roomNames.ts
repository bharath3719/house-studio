/**
 * Room names as plans letter them (M4 slice 5, ADR 0016): the words a reader of a drawing's lettering may
 * take for part of a room's name, the phrases they make, and the names the editor gives those rooms.
 *
 * Only words in this vocabulary are read: lettering that isn't a room name or a dimension is left alone, and
 * knowing what a word may be is what lets a few letters drawn unevenly still be read right. Other common
 * plan words are listed too, so a fixture's or an appliance's label isn't forced into a room name.
 */

/** Phrases as lettered (capitals, words separated by spaces), with the name a room gets from each. */
const ROOM_PHRASES: readonly (readonly [string, string])[] = [
  ["LIVING ROOM", "Living room"],
  ["LIVING", "Living room"],
  ["LIVING AREA", "Living area"],
  ["FAMILY ROOM", "Family room"],
  ["DINING ROOM", "Dining room"],
  ["DINING", "Dining"],
  ["DINING AREA", "Dining area"],
  ["KITCHEN", "Kitchen"],
  ["KITCHEN AND DINING ROOM", "Kitchen and dining room"],
  ["KITCHEN & DINING ROOM", "Kitchen and dining room"],
  ["KITCHEN AND DINING AREA", "Kitchen and dining area"],
  ["KITCHEN & DINING AREA", "Kitchen and dining area"],
  ["KITCHEN AND DINING", "Kitchen and dining"],
  ["KITCHEN & DINING", "Kitchen and dining"],
  ["BREAKFAST", "Breakfast"],
  ["NOOK", "Nook"],
  ["BEDROOM", "Bedroom"],
  ["BED ROOM", "Bedroom"],
  ["MASTER BEDROOM", "Master bedroom"],
  ["MASTER BED ROOM", "Master bedroom"],
  ["BED ALCOVE", "Bed alcove"],
  ["GUEST ROOM", "Guest room"],
  ["NURSERY", "Nursery"],
  ["BATH", "Bath"],
  ["BATHROOM", "Bathroom"],
  ["BATH ROOM", "Bathroom"],
  ["TOILET", "Toilet"],
  ["LAV", "Toilet"],
  ["POWDER ROOM", "Powder room"],
  ["SHOWER", "Shower"],
  ["HALL", "Hall"],
  ["HALLWAY", "Hall"],
  ["ENTRY", "Entry"],
  ["FOYER", "Foyer"],
  ["VESTIBULE", "Vestibule"],
  ["PORCH", "Porch"],
  ["CLOSET", "Closet"],
  ["CLO", "Closet"],
  ["LINEN", "Linen"],
  ["LIN", "Linen"],
  ["COATS", "Coats"],
  ["PANTRY", "Pantry"],
  ["STORAGE", "Storage"],
  ["STORE", "Store"],
  ["UTILITY", "Utility"],
  ["LAUNDRY", "Laundry"],
  ["MUD ROOM", "Mud room"],
  ["DEN", "Den"],
  ["STUDY", "Study"],
  ["OFFICE", "Office"],
  ["LIBRARY", "Library"],
  ["PLAYROOM", "Playroom"],
  ["GAME ROOM", "Game room"],
  ["RECREATION ROOM", "Recreation room"],
  ["SUN ROOM", "Sun room"],
  ["SUNROOM", "Sun room"],
  ["GARAGE", "Garage"],
  ["CARPORT", "Carport"],
  ["WORKSHOP", "Workshop"],
  ["PATIO", "Patio"],
  ["TERRACE", "Terrace"],
  ["DECK", "Deck"],
  ["BALCONY", "Balcony"],
  ["ATTIC", "Attic"],
  ["BASEMENT", "Basement"],
  ["CELLAR", "Cellar"],
  ["FURNACE ROOM", "Furnace room"],
  ["MECHANICAL", "Mechanical"],
];

/** Other words plans letter often, which a room name mustn't be read from. */
const OTHER_WORDS: readonly string[] = [
  "AND",
  "AREA",
  "ROOM",
  "HEATER",
  "WASHER",
  "WASH",
  "DRYER",
  "DRY",
  "STOVE",
  "RANGE",
  "OVEN",
  "SINK",
  "REFR",
  "VENT",
  "HOOD",
  "FAN",
  "CHINA",
  "UP",
  "DN",
  "DOWN",
  "HW",
  "WH",
  "BR",
  "DW",
  "ST",
  "PLAN",
  "FLOOR",
  "SCALE",
  "NOTE",
  "BEAM",
  "POST",
  "SLAB",
  "FOOTING",
  "CONCRETE",
  "WALL",
  "BLOCK",
  "DOOR",
  "WINDOW",
  "SCHEDULE",
  "SHEET",
  "HOUSE",
  "PLATFORM",
  "HATCH",
  "COUNTER",
  "SHELF",
  "SHELVES",
  "CABINET",
  "TUB",
  "DRAIN",
  "ANGLE",
  "SLOPE",
  "HIGHWAY",
  "COURT",
  "FARM",
  "DRIVE",
  "VIEW",
  "SQ",
  "FT",
];

/** Every word the reader looks for, with whether it can be part of a room's name. */
export const PLAN_WORDS: ReadonlyMap<string, boolean> = (() => {
  const words = new Map<string, boolean>();
  for (const w of OTHER_WORDS) words.set(w, false);
  for (const [phrase] of ROOM_PHRASES) for (const w of phrase.split(" ")) words.set(w, true);
  // Joining words, and words that only name a room with another.
  for (const w of ["AND", "&", "ROOM", "AREA"]) words.set(w, true);
  return words;
})();

const NAMES = new Map(ROOM_PHRASES);
const LONGEST = Math.max(...ROOM_PHRASES.map(([p]) => p.split(" ").length));

/**
 * The room names in a run of words read from a plan, in order: the longest phrases first, so "LIVING ROOM"
 * is one name, not "Living room" and a stray "ROOM". Each comes with the words it was read from, by index.
 */
export function roomPhrases(words: readonly string[]): { name: string; from: number; to: number }[] {
  const out: { name: string; from: number; to: number }[] = [];
  let i = 0;
  while (i < words.length) {
    let found = false;
    for (let n = Math.min(LONGEST, words.length - i); n >= 1; n--) {
      const name = NAMES.get(words.slice(i, i + n).join(" "));
      if (name) {
        out.push({ name, from: i, to: i + n - 1 });
        i += n;
        found = true;
        break;
      }
    }
    if (!found) i++;
  }
  return out;
}

/**
 * Whether rooms of a name are numbered where a plan has several, as the sample houses number them ("Bedroom 1",
 * "Bedroom 2"). Closets, linen cupboards and the like aren't: a plan has many, and numbering them says nothing.
 */
export function numberedName(name: string): boolean {
  return !UNNUMBERED.has(name);
}

const UNNUMBERED = new Set(["Closet", "Linen", "Coats", "Storage", "Store", "Pantry", "Porch"]);
