import type { DocStore } from "./store";
import type { Entity } from "./types";

/** The JSON shape a document is saved as. */
export interface DocumentFile<E extends Entity = Entity> {
  format: string;
  schemaVersion: number;
  entities: E[];
}

/** Upgrades a document from version N to N+1. Keyed by N. */
export type Migrations = Record<number, (doc: DocumentFile) => DocumentFile>;

export interface Schema {
  /** Identifies the document type, e.g. "house-studio/document". */
  format: string;
  /** Current schema version written by this build. */
  version: number;
  migrations?: Migrations;
}

export class DocumentFormatError extends Error {
  override name = "DocumentFormatError";
}

export function serialize<E extends Entity>(store: DocStore<E>, schema: Schema): DocumentFile<E> {
  return { format: schema.format, schemaVersion: schema.version, entities: store.all() };
}

/** Validates a parsed document and migrates it to the current schema version. */
export function parseDocument<E extends Entity>(input: unknown, schema: Schema): DocumentFile<E> {
  if (typeof input !== "object" || input === null) throw new DocumentFormatError("Document is not an object");
  const doc = input as Partial<DocumentFile>;
  if (doc.format !== schema.format) {
    throw new DocumentFormatError(`Expected format "${schema.format}", got "${String(doc.format)}"`);
  }
  if (typeof doc.schemaVersion !== "number" || !Number.isInteger(doc.schemaVersion)) {
    throw new DocumentFormatError("Missing schemaVersion");
  }
  if (doc.schemaVersion > schema.version) {
    throw new DocumentFormatError(
      `Document was saved by a newer version (schema ${doc.schemaVersion}, this build supports ${schema.version})`,
    );
  }
  if (!Array.isArray(doc.entities)) throw new DocumentFormatError("Missing entities");

  let current = doc as DocumentFile;
  for (let v = current.schemaVersion; v < schema.version; v++) {
    const migrate = schema.migrations?.[v];
    if (!migrate) throw new DocumentFormatError(`No migration from schema ${v} to ${v + 1}`);
    current = { ...migrate(current), schemaVersion: v + 1 };
  }

  const seen = new Set<string>();
  for (const entity of current.entities) {
    if (typeof entity?.id !== "string" || typeof entity?.kind !== "string") {
      throw new DocumentFormatError("Every entity needs a string id and kind");
    }
    if (seen.has(entity.id)) throw new DocumentFormatError(`Duplicate entity id ${entity.id}`);
    seen.add(entity.id);
  }
  return current as DocumentFile<E>;
}
