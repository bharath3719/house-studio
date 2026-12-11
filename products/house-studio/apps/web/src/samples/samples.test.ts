import { parseDocument } from "@keystone/doc-model";
import { describe, expect, it } from "vitest";
import { prepareDocument } from "../domain/document";
import { furnitureItem, UNKNOWN_ITEM } from "../domain/furnitureCatalog";
import { libraryMaterial } from "../domain/materials";
import { documentAssets } from "../domain/models";
import {
  HOUSE_SCHEMA,
  isLevel,
  isOpening,
  isProject,
  isRoom,
  isWall,
  isWallType,
  type HouseEntity,
} from "../domain/schema";
import { wallTypeThickness } from "../domain/wallTypes";
import { SAMPLES } from ".";

const documents = import.meta.glob<unknown>("./*.json", { import: "default", eager: true });
const entitiesOf = (id: string) =>
  parseDocument<HouseEntity>(documents[`./${id}.json`], HOUSE_SCHEMA).entities;

describe("sample projects", () => {
  it("each has a document, and each document a sample", () => {
    expect(Object.keys(documents).sort()).toEqual(SAMPLES.map((s) => `./${s.id}.json`).sort());
    expect(new Set(SAMPLES.map((s) => s.id)).size).toBe(SAMPLES.length);
  });

  describe.each(SAMPLES.map((s) => [s.id, s] as const))("%s", (id, sample) => {
    const entities = entitiesOf(id);
    const byId = new Map(entities.map((e) => [e.id, e]));

    it("opens in this build, named as its card", () => {
      expect(entities.find(isProject)?.name).toBe(sample.name);
      expect(entities.filter(isLevel).length).toBeGreaterThan(0);
    });

    it("is whole: preparing it changes nothing, so its rooms match its walls", () => {
      const prepared = prepareDocument(entities);
      const rooms = (list: readonly HouseEntity[]) =>
        list
          .filter(isRoom)
          .map((r) => ({ id: r.id, name: r.name, level: r.level }))
          .sort((a, b) => a.id.localeCompare(b.id));
      expect(rooms(prepared)).toEqual(rooms(entities));
      expect(prepared.length).toBe(entities.length);
    });

    it("keeps every wall's thickness to its type's, and every opening on a wall", () => {
      for (const wall of entities.filter(isWall)) {
        const type = byId.get(wall.typeId);
        expect(type && isWallType(type), `${wall.name}'s type`).toBe(true);
        if (type && isWallType(type)) expect(wall.thickness).toBeCloseTo(wallTypeThickness(type), 6);
        expect(isLevel(byId.get(wall.level)!)).toBe(true);
      }
      for (const opening of entities.filter(isOpening)) expect(isWall(byId.get(opening.host)!)).toBe(true);
    });

    it("uses catalog furniture and materials it has", () => {
      const materials = new Set(entities.filter((e) => e.kind === "Material").map((e) => e.id));
      const known = (id: string) => materials.has(id) || !!libraryMaterial(id);
      for (const e of entities) {
        if (e.kind === "Furniture") expect(furnitureItem(e.item), e.item).not.toBe(UNKNOWN_ITEM);
        const finishes = (e as { finishes?: Record<string, string | undefined> }).finishes ?? {};
        for (const material of Object.values(finishes))
          if (material) expect(known(material), material).toBe(true);
        if (isWallType(e))
          for (const layer of e.layers) expect(known(layer.material), layer.material).toBe(true);
      }
    });

    it("needs no imported files", () => {
      expect(documentAssets(entities).size).toBe(0);
    });
  });
});
