import type { ViewMode } from "../editor/views";
import cityFlat from "./city-flat.webp";
import familyHouse from "./family-house.webp";

/**
 * A sample project (ADR 0014): a saved house-studio document in this folder (`<id>.json`, built by a scripted
 * run of the editor, see the README here), with what the Start dialog shows and how to present it.
 */
export interface Sample {
  /** Permanent: usage events name samples by it. */
  readonly id: string;
  readonly name: string;
  /** One line of facts for its card. */
  readonly facts: string;
  readonly description: string;
  /** A 640 × 360 picture of it. */
  readonly thumbnail: string;
  /** The view it opens in, and whether the 3D view shows its sun. */
  readonly view: ViewMode;
  readonly sunlight: boolean;
}

export const SAMPLES: readonly Sample[] = [
  {
    id: "family-house",
    name: "Family house",
    facts: "2 storeys · 3 bedrooms · 143 m²",
    description:
      "Brick and tile, a U stair and a hip roof, every room finished, furnished and lit, on a summer evening in London.",
    thumbnail: familyHouse,
    view: "3d",
    sunlight: true,
  },
  {
    id: "city-flat",
    name: "City flat",
    facts: "1 level · 2 bedrooms · 80 m²",
    description:
      "An open living room and kitchen with an island, oak floors and a tiled bathroom, furnished, on a spring morning in New York.",
    thumbnail: cityFlat,
    view: "3d",
    sunlight: true,
  },
];

/** Each sample's document, loaded when it's opened: its own chunk, so the editor starts without them. */
const DOCUMENTS = import.meta.glob<unknown>("./*.json", { import: "default" });

/** A sample's saved document, as parsed JSON (to go through `parseDocument`). */
export async function loadSample(id: string): Promise<unknown> {
  const load = DOCUMENTS[`./${id}.json`];
  if (!load) throw new Error(`No sample ${id}`);
  return load();
}
