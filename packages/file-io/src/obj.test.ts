import { describe, expect, it } from "vitest";
import { objName, writeObj, type ObjMesh } from "./obj";

const quad: ObjMesh = {
  name: "Ground floor / Wall 1",
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  uvs: [0, 0, 2, 0, 2, 2, 0, 2],
  indices: [0, 1, 2, 0, 2, 3],
  groups: [
    { start: 0, count: 3, material: "oak" },
    { start: 3, count: 3, material: "paint" },
  ],
};

describe("writeObj", () => {
  it("writes vertices, texture coordinates, normals and faces counted from one", () => {
    const { obj } = writeObj([quad], [], { mtlFile: "house.mtl", comment: "House Studio" });
    const lines = obj.trim().split("\n");
    expect(lines[0]).toBe("# House Studio");
    expect(lines[1]).toBe("mtllib house.mtl");
    expect(lines[2]).toBe("o Ground floor / Wall 1");
    expect(lines.filter((l) => l.startsWith("v "))).toEqual(["v 0 0 0", "v 1 0 0", "v 1 1 0", "v 0 1 0"]);
    expect(lines.filter((l) => l.startsWith("vt "))[2]).toBe("vt 2 2");
    expect(lines.filter((l) => l.startsWith("vn ")).length).toBe(4);
    expect(lines.filter((l) => l.startsWith("f "))).toEqual(["f 1/1/1 2/2/2 3/3/3", "f 1/1/1 3/3/3 4/4/4"]);
  });

  it("switches material per group, with names cleaned up and unique", () => {
    const { obj, mtl, names } = writeObj(
      [quad],
      [
        {
          id: "oak",
          name: "Oak boards",
          color: [0.6, 0.45, 0.3],
          roughness: 0.6,
          texture: "textures/oak.png",
        },
        { id: "paint", name: "Oak boards", color: [0.9, 0.9, 0.88], opacity: 0.5, emissive: [0, 0, 0] },
      ],
      { mtlFile: "house.mtl" },
    );
    expect(names.get("oak")).toBe("Oak_boards");
    expect(names.get("paint")).toBe("Oak_boards_2");
    const uses = obj.split("\n").filter((l) => l.startsWith("usemtl"));
    expect(uses).toEqual(["usemtl Oak_boards", "usemtl Oak_boards_2"]);
    expect(mtl).toContain("newmtl Oak_boards\nKd 0.6 0.45 0.3");
    expect(mtl).toContain("map_Kd textures/oak.png");
    expect(mtl).toContain("Pr 0.6\nPm 0");
    // See-through materials say so both ways, and use the transparent illumination model.
    expect(mtl).toContain("d 0.5\nTr 0.5");
    expect(mtl).toContain("illum 4");
    expect(mtl).not.toContain("Ke ");
  });

  it("offsets later meshes' indices and leaves out what a mesh lacks", () => {
    const bare: ObjMesh = {
      name: "Block",
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
      groups: [{ start: 0, count: 3, material: "paint" }],
    };
    const normalsOnly: ObjMesh = { ...bare, name: "Rug", normals: [0, 0, 1, 0, 0, 1, 0, 0, 1] };
    const { obj } = writeObj([quad, bare, normalsOnly], [{ id: "paint", name: "Paint", color: [1, 1, 1] }], {
      mtlFile: "m.mtl",
    });
    const faces = obj.split("\n").filter((l) => l.startsWith("f "));
    expect(faces[2]).toBe("f 5 6 7");
    // Normals continue after the first mesh's four.
    expect(faces[3]).toBe("f 8//5 9//6 10//7");
  });

  it("skips empty meshes and keeps names on one line", () => {
    const { obj } = writeObj(
      [
        { name: "Nothing", positions: [], groups: [] },
        {
          name: "Two\nlines",
          positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
          groups: [{ start: 0, count: 3, material: "x" }],
        },
      ],
      [],
      { mtlFile: "m.mtl" },
    );
    expect(obj).not.toContain("Nothing");
    expect(obj).toContain("o Two lines\n");
  });

  it("rounds coordinates to a tenth of a millimetre in metres", () => {
    const { obj } = writeObj(
      [{ name: "a", positions: [1.23456, -0.00001, 2], groups: [{ start: 0, count: 0, material: "x" }] }],
      [],
      { mtlFile: "m.mtl" },
    );
    expect(obj).toContain("v 1.2346 0 2");
  });

  it("cleans names", () => {
    expect(objName("  Oak # boards ")).toBe("Oak_boards");
    expect(objName("")).toBe("material");
  });
});
