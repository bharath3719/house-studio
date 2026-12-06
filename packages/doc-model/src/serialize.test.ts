import { describe, expect, it } from "vitest";
import { DocumentFormatError, parseDocument, serialize, type Schema } from "./serialize";
import { DocStore } from "./store";
import type { Entity } from "./types";

interface Box extends Entity {
  kind: "Box";
  size: number;
}

const schema: Schema = {
  format: "test/doc",
  version: 3,
  migrations: {
    // v1 stored "width"; v2 renamed it to "size".
    1: (doc) => ({
      ...doc,
      entities: doc.entities.map((e) => {
        const { width, ...rest } = e as Entity & { width?: number };
        return { ...rest, size: width ?? 0 };
      }),
    }),
    // v3 doubled the unit precision (example of a value transform).
    2: (doc) => ({
      ...doc,
      entities: doc.entities.map((e) => ({ ...e, size: (e as Box).size * 2 })),
    }),
  },
};

describe("serialize / parseDocument", () => {
  it("round-trips a store through JSON", () => {
    const store = new DocStore<Box>();
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", size: 4 }));
    const json = JSON.stringify(serialize(store, schema));
    const parsed = parseDocument<Box>(JSON.parse(json), schema);

    const restored = new DocStore<Box>();
    restored.load(parsed.entities);
    expect(restored.all()).toEqual(store.all());
  });

  it("runs migrations in order up to the current version", () => {
    const old = { format: "test/doc", schemaVersion: 1, entities: [{ id: "a", kind: "Box", width: 5 }] };
    const doc = parseDocument<Box>(old, schema);
    expect(doc.schemaVersion).toBe(3);
    expect(doc.entities).toEqual([{ id: "a", kind: "Box", size: 10 }]);
  });

  it.each([
    ["not an object", 42, /not an object/],
    ["wrong format", { format: "other", schemaVersion: 1, entities: [] }, /Expected format/],
    ["missing version", { format: "test/doc", entities: [] }, /schemaVersion/],
    ["newer version", { format: "test/doc", schemaVersion: 9, entities: [] }, /newer version/],
    ["missing entities", { format: "test/doc", schemaVersion: 3 }, /entities/],
    [
      "entity without id",
      { format: "test/doc", schemaVersion: 3, entities: [{ kind: "Box" }] },
      /id and kind/,
    ],
    [
      "duplicate ids",
      {
        format: "test/doc",
        schemaVersion: 3,
        entities: [
          { id: "a", kind: "Box" },
          { id: "a", kind: "Box" },
        ],
      },
      /Duplicate/,
    ],
  ])("rejects %s", (_name, input, message) => {
    expect(() => parseDocument(input, schema)).toThrow(DocumentFormatError);
    expect(() => parseDocument(input, schema)).toThrow(message);
  });

  it("fails clearly when a migration step is missing", () => {
    const gap: Schema = { format: "test/doc", version: 2 };
    expect(() => parseDocument({ format: "test/doc", schemaVersion: 1, entities: [] }, gap)).toThrow(
      /No migration from schema 1 to 2/,
    );
  });
});
