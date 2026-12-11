import { DocumentFormatError, isAssetId, parseDocument, type DocumentFile } from "@keystone/doc-model";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { HOUSE_SCHEMA, type HouseEntity } from "../domain/schema";
import { isCompressed } from "./sniff";

/**
 * `.hsproj` is a zip container:
 *   manifest.json   container metadata (readable without parsing the document)
 *   document.json   the versioned document (see HOUSE_SCHEMA)
 *   assets/<id>     each asset the document uses (underlay images…), named by its SHA-256 (ADR 0010)
 * Thumbnails will join as further entries. Assets were added without a new container version: builds
 * from before them refuse the document's newer schema anyway.
 */
export const HSPROJ_EXTENSION = ".hsproj";
export const HSPROJ_MIME = "application/vnd.house-studio.project+zip";
const CONTAINER_VERSION = 1;

interface Manifest {
  container: "hsproj";
  containerVersion: number;
  app: "house-studio";
  name: string;
  savedAt: string;
  /** Ids of the assets in `assets/`. */
  assets?: string[];
}

export interface DecodedProject {
  name: string;
  document: DocumentFile<HouseEntity>;
  /** Asset bytes by id. */
  assets: Map<string, Uint8Array>;
}

const ASSET_PREFIX = "assets/";

export function encodeProject(
  document: DocumentFile<HouseEntity>,
  name: string,
  assets: ReadonlyMap<string, Uint8Array> = new Map(),
  now = new Date(),
): Uint8Array {
  const manifest: Manifest = {
    container: "hsproj",
    containerVersion: CONTAINER_VERSION,
    app: "house-studio",
    name,
    savedAt: now.toISOString(),
    ...(assets.size ? { assets: [...assets.keys()] } : {}),
  };
  const files: Zippable = {
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    "document.json": strToU8(JSON.stringify(document)),
  };
  // Photos are already compressed: store them as they are.
  for (const [id, bytes] of assets)
    files[ASSET_PREFIX + id] = [bytes, { level: isCompressed(bytes) ? 0 : 6 }];
  return zipSync(files, { level: 6 });
}

const readJson = (bytes: Uint8Array, what: string): unknown => {
  try {
    return JSON.parse(strFromU8(bytes));
  } catch {
    throw new DocumentFormatError(`The project's ${what} is damaged`);
  }
};

export function decodeProject(bytes: Uint8Array): DecodedProject {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new DocumentFormatError("This isn't a House Studio project file");
  }
  const manifestBytes = files["manifest.json"];
  const documentBytes = files["document.json"];
  if (!manifestBytes || !documentBytes)
    throw new DocumentFormatError("This isn't a House Studio project file");

  const manifest = readJson(manifestBytes, "manifest") as Partial<Manifest>;
  if (manifest.container !== "hsproj")
    throw new DocumentFormatError("This isn't a House Studio project file");
  if (typeof manifest.containerVersion !== "number" || manifest.containerVersion > CONTAINER_VERSION) {
    throw new DocumentFormatError("This project was saved by a newer version of House Studio");
  }
  const document = parseDocument<HouseEntity>(readJson(documentBytes, "document"), HOUSE_SCHEMA);
  const assets = new Map<string, Uint8Array>();
  for (const [path, bytes] of Object.entries(files)) {
    const id = path.startsWith(ASSET_PREFIX) ? path.slice(ASSET_PREFIX.length) : "";
    if (isAssetId(id)) assets.set(id, bytes);
  }
  return { name: typeof manifest.name === "string" ? manifest.name : "Untitled house", document, assets };
}

/** A safe file name for a project, e.g. "Lake House.hsproj". */
export function projectFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Untitled house";
  return `${base}${HSPROJ_EXTENSION}`;
}
