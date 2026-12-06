import { DocumentFormatError, parseDocument, type DocumentFile } from "@keystone/doc-model";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { HOUSE_SCHEMA, type HouseEntity } from "../domain/schema";

/**
 * `.hsproj` is a zip container:
 *   manifest.json   container metadata (readable without parsing the document)
 *   document.json   the versioned document (see HOUSE_SCHEMA)
 * Assets, underlays and thumbnails will join as further entries.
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
}

export interface DecodedProject {
  name: string;
  document: DocumentFile<HouseEntity>;
}

export function encodeProject(
  document: DocumentFile<HouseEntity>,
  name: string,
  now = new Date(),
): Uint8Array {
  const manifest: Manifest = {
    container: "hsproj",
    containerVersion: CONTAINER_VERSION,
    app: "house-studio",
    name,
    savedAt: now.toISOString(),
  };
  return zipSync(
    {
      "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
      "document.json": strToU8(JSON.stringify(document)),
    },
    { level: 6 },
  );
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
  return { name: typeof manifest.name === "string" ? manifest.name : "Untitled house", document };
}

/** A safe file name for a project, e.g. "Lake House.hsproj". */
export function projectFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Untitled house";
  return `${base}${HSPROJ_EXTENSION}`;
}
