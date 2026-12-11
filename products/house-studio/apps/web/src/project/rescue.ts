import {
  bestAssetStore,
  bestAvailableStorage,
  parseDocument,
  type KeyValueStorage,
} from "@keystone/doc-model";
import type { CrashReport } from "@keystone/telemetry";
import { documentAssets } from "../domain/models";
import { HOUSE_SCHEMA, isProject, type HouseEntity } from "../domain/schema";
import { saveFile, type SaveType } from "./files";
import { encodeProject, projectFileName } from "./hsproj";

/**
 * Getting a project back after a crash (ADR 0014), straight from browser storage, without the editor: the
 * project autosave kept, as a `.hsproj` with its assets, and setting a project that won't open aside.
 */

/** Where autosave keeps the project (the editor's `AUTOSAVE_KEY`). */
export const AUTOSAVE_KEY = "autosave.json";
/** Where a project that wouldn't open is set aside; never deleted by the app. */
export const SET_ASIDE_KEY = "autosave.set-aside.json";

const JSON_TYPE: SaveType = { description: "JSON", mime: "application/json", extension: ".json" };

const storage = (): KeyValueStorage => bestAvailableStorage("house-studio:");

/** Downloads (or saves) a project kept in browser storage as a `.hsproj` file. False if there was none. */
export async function downloadKeptProject(key: string = AUTOSAVE_KEY): Promise<boolean> {
  const text = await storage().read(key);
  if (!text) return false;
  let entities: HouseEntity[];
  try {
    entities = parseDocument<HouseEntity>(JSON.parse(text), HOUSE_SCHEMA).entities;
  } catch {
    // Not a document this build can read: hand over the text as it is.
    await saveFile(new TextEncoder().encode(text), "House Studio project.json", null, JSON_TYPE);
    return true;
  }
  const name = entities.find(isProject)?.name ?? "Untitled";
  const assets = new Map<string, Uint8Array>();
  const store = bestAssetStore();
  for (const id of documentAssets(entities)) {
    const bytes = await store.get(id).catch(() => null);
    if (bytes) assets.set(id, bytes);
  }
  const bytes = encodeProject(
    { format: HOUSE_SCHEMA.format, schemaVersion: HOUSE_SCHEMA.version, entities },
    name,
    assets,
  );
  await saveFile(bytes, projectFileName(name), null);
  return true;
}

/** Moves the project autosave keeps aside, so the editor starts empty; an earlier one set aside is replaced. */
export async function setProjectAside(): Promise<void> {
  const kept = storage();
  const text = await kept.read(AUTOSAVE_KEY);
  if (!text) return;
  await kept.write(SET_ASIDE_KEY, text);
  await kept.remove(AUTOSAVE_KEY);
}

/** Whether a project was set aside after a crash. */
export async function hasProjectSetAside(): Promise<boolean> {
  return !!(await storage()
    .read(SET_ASIDE_KEY)
    .catch(() => null));
}

/** Downloads a crash report as JSON, to send by hand. */
export async function downloadReport(report: CrashReport): Promise<void> {
  const bytes = new TextEncoder().encode(`${JSON.stringify(report, null, 2)}\n`);
  await saveFile(
    bytes,
    `House Studio crash ${report.at.slice(0, 19).replace(/:/g, "-")}.json`,
    null,
    JSON_TYPE,
  );
}
