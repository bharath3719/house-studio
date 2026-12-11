import { describe, expect, it } from "vitest";
import { guessLayerRole, layerRoles } from "./drawingLayers";

describe("guessLayerRole", () => {
  it("knows the AIA names and plain words in several languages", () => {
    expect(guessLayerRole("A-WALL")).toBe("walls");
    expect(guessLayerRole("A-WALL-FULL")).toBe("walls");
    expect(guessLayerRole("Walls")).toBe("walls");
    expect(guessLayerRole("Wände")).toBe("walls");
    expect(guessLayerRole("MUR_EXT")).toBe("walls");
    expect(guessLayerRole("A-DOOR")).toBe("doors");
    expect(guessLayerRole("Türen")).toBe("doors");
    expect(guessLayerRole("A-GLAZ")).toBe("windows");
    expect(guessLayerRole("Fenster")).toBe("windows");
    expect(guessLayerRole("0")).toBeNull();
    expect(guessLayerRole("A-FURN")).toBeNull();
  });
  it("leaves out annotations of walls, doors and windows", () => {
    expect(guessLayerRole("A-WALL-PATT")).toBeNull();
    expect(guessLayerRole("A-DOOR-IDEN")).toBeNull();
    expect(guessLayerRole("Wall text")).toBeNull();
    expect(guessLayerRole("A-GLAZ-SILL")).toBeNull();
  });
});

describe("layerRoles", () => {
  it("prefers what was chosen before, and skips empty layers", () => {
    const layers = [
      { name: "A-WALL", count: 12 },
      { name: "Struct", count: 4 },
      { name: "A-DOOR", count: 3 },
      { name: "A-GLAZ", count: 0 },
    ];
    expect(layerRoles(layers, { struct: "walls", "a-door": "none" })).toEqual({
      "A-WALL": "walls",
      Struct: "walls",
    });
  });
});
