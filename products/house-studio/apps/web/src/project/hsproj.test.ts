import { DocumentFormatError } from "@keystone/doc-model";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createBlock, createProject, HOUSE_SCHEMA, type HouseEntity } from "../domain/schema";
import { decodeProject, encodeProject, projectFileName } from "./hsproj";

const doc = {
  format: HOUSE_SCHEMA.format,
  schemaVersion: HOUSE_SCHEMA.version,
  entities: [
    createProject({ name: "Lake House", unitSystem: "metric" }),
    createBlock({ id: "block_a", name: "Block 1", position: [100, 200, 0] }),
  ] as HouseEntity[],
};

describe(".hsproj", () => {
  it("round-trips a document", () => {
    const decoded = decodeProject(encodeProject(doc, "Lake House"));
    expect(decoded.name).toBe("Lake House");
    expect(decoded.document).toEqual(doc);
  });

  it("rejects bytes that aren't a zip", () => {
    expect(() => decodeProject(strToU8("hello"))).toThrow(DocumentFormatError);
  });

  it("rejects a zip without the expected entries", () => {
    expect(() => decodeProject(zipSync({ "other.txt": strToU8("x") }))).toThrow(
      /isn't a House Studio project/,
    );
  });

  it("rejects projects from a newer container version", () => {
    const bytes = zipSync({
      "manifest.json": strToU8(JSON.stringify({ container: "hsproj", containerVersion: 99 })),
      "document.json": strToU8(JSON.stringify(doc)),
    });
    expect(() => decodeProject(bytes)).toThrow(/newer version/);
  });

  it("reports a damaged document", () => {
    const bytes = zipSync({
      "manifest.json": strToU8(JSON.stringify({ container: "hsproj", containerVersion: 1 })),
      "document.json": strToU8("{not json"),
    });
    expect(() => decodeProject(bytes)).toThrow(/damaged/);
  });

  it("builds safe file names", () => {
    expect(projectFileName("Lake House")).toBe("Lake House.hsproj");
    expect(projectFileName('a/b:c*"d')).toBe("a b c d.hsproj");
    expect(projectFileName("  ")).toBe("Untitled house.hsproj");
  });
});
