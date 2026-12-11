import { DocumentFormatError } from "@keystone/doc-model";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createBlock, createProject, createUnderlay, HOUSE_SCHEMA, type HouseEntity } from "../domain/schema";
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

  it("carries assets, storing photos as they are", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(0)]);
    const text = strToU8("o".repeat(5000));
    const assets = new Map([
      ["a".repeat(64), png],
      ["b".repeat(64), text],
    ]);
    const bytes = encodeProject(doc, "Lake House", assets);
    const decoded = decodeProject(bytes);
    expect(decoded.assets).toEqual(assets);
    // The 5000 characters of text compress; the PNG's zeros don't, because it's stored.
    const added = bytes.length - encodeProject(doc, "Lake House").length;
    expect(added).toBeGreaterThan(png.length);
    expect(added).toBeLessThan(png.length + 600);
    const manifest = JSON.parse(strFromU8(unzipSync(bytes)["manifest.json"]!)) as { assets: string[] };
    expect(manifest.assets).toEqual(["a".repeat(64), "b".repeat(64)]);
  });

  it("carries a DXF drawing underlay with its layer settings, and deflates the drawing", () => {
    const dxf = strToU8(
      `  0\nSECTION\n  2\nENTITIES\n${"  0\nLINE\n  8\nA-WALL\n 10\n0\n 20\n0\n 11\n100\n 21\n0\n".repeat(200)}  0\nENDSEC\n  0\nEOF\n`,
    );
    const id = "c".repeat(64);
    const withDrawing = {
      ...doc,
      entities: [
        ...doc.entities,
        createUnderlay({
          id: "underlay_d",
          asset: id,
          pixels: [100, 1],
          scale: 1,
          drawing: { origin: [0, 1], hidden: ["A-FURN"], roles: { "A-WALL": "walls" } },
        }),
      ] as HouseEntity[],
    };
    const bytes = encodeProject(withDrawing, "Lake House", new Map([[id, dxf]]));
    const decoded = decodeProject(bytes);
    expect(decoded.document).toEqual(withDrawing);
    expect(decoded.assets.get(id)).toEqual(dxf);
    expect(bytes.length - encodeProject(withDrawing, "Lake House").length).toBeLessThan(dxf.length / 4);
  });

  it("ignores entries that aren't asset ids", () => {
    const bytes = zipSync({
      "manifest.json": strToU8(JSON.stringify({ container: "hsproj", containerVersion: 1 })),
      "document.json": strToU8(JSON.stringify(doc)),
      "assets/../../evil": strToU8("x"),
      "assets/readme.txt": strToU8("x"),
    });
    expect(decodeProject(bytes).assets.size).toBe(0);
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
