import { describe, expect, it } from "vitest";
import { onlyComments, sniffModel } from "./models";

const text = (s: string) => new TextEncoder().encode(s);

describe("sniffModel", () => {
  it("knows GLB and binary FBX by their magic", () => {
    const glb = new Uint8Array(20);
    glb.set(text("glTF"));
    glb[4] = 2;
    expect(sniffModel(glb)).toBe("glb");
    expect(sniffModel(text("Kaydara FBX Binary  \0\x1a\0"))).toBe("fbx");
  });

  it("knows binary STL by its triangle count matching the size, even with a 'solid' header", () => {
    const head = new Uint8Array(84);
    head.set(text("solid exported by a CAD tool"));
    new DataView(head.buffer).setUint32(80, 12, true);
    expect(sniffModel(head, 84 + 12 * 50)).toBe("stl");
    expect(sniffModel(head, 84 + 12 * 50 + 1)).toBeNull();
  });

  it("knows ASCII STL, ASCII FBX and glTF JSON", () => {
    expect(sniffModel(text("solid cube\n  facet normal 0 0 1\n    outer loop\n"))).toBe("stl");
    expect(sniffModel(text("; FBX 7.4.0 project file\n; ----\n"))).toBe("fbx");
    expect(sniffModel(text('{\n  "asset": { "version": "2.0" },\n'))).toBe("gltf");
    expect(sniffModel(text('{"accessors":[{"bufferView":0'))).toBe("gltf");
  });

  it("knows OBJ by its statements, and MTL by its materials", () => {
    expect(sniffModel(text("# Blender\nmtllib chair.mtl\no Chair\nv 0 0 0\n"))).toBe("obj");
    expect(sniffModel(text("v 1.0 2.0 3.0\nv 1 2 3\nf 1 2 3\n"))).toBe("obj");
    expect(sniffModel(text("# Material file\nnewmtl Wood\nKd 0.5 0.3 0.1\n"))).toBe("mtl");
  });

  it("says OBJ files that start with only comments are only comments", () => {
    const head = text("# made by a tool\n# lots of notes\n# more\n#");
    expect(sniffModel(head)).toBeNull();
    expect(onlyComments(head)).toBe(true);
    expect(onlyComments(text("hello\nworld\n"))).toBe(false);
  });

  it("isn't fooled by other text or binary files", () => {
    expect(sniffModel(text("0\nSECTION\n2\nHEADER\n"))).toBeNull();
    expect(sniffModel(text("Dear reader,\nthis is a letter.\n"))).toBeNull();
    expect(sniffModel(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBeNull();
  });
});
