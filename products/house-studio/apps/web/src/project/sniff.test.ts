import { describe, expect, it } from "vitest";
import { isCompressed, sniff } from "./sniff";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(values.flatMap((v) => (typeof v === "string" ? [...v].map((c) => c.charCodeAt(0)) : [v])));

describe("sniffing files", () => {
  it("knows images, PDFs and projects by their first bytes", () => {
    expect(sniff(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe("png");
    expect(sniff(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("jpeg");
    expect(sniff(bytes("RIFF", 0, 0, 0, 0, "WEBPVP8 "))).toBe("webp");
    expect(sniff(bytes("GIF89a"))).toBe("gif");
    expect(sniff(bytes("BM", ...new Array(14).fill(0)))).toBe("bmp");
    expect(sniff(bytes("%PDF-1.7"))).toBe("pdf");
    expect(sniff(bytes(0, 0, 0, 0x1c, "ftypavif"))).toBe("avif");
    expect(sniff(bytes(0, 0, 0, 0x18, "ftypheic"))).toBe("heic");
    expect(sniff(bytes("II", 0x2a, 0))).toBe("tiff");
    expect(sniff(bytes("PK", 3, 4))).toBe("hsproj");
  });

  it("knows DXF drawings, ASCII (after any comments) and binary", () => {
    expect(sniff(bytes("  0\nSECTION\n  2\nHEADER\n"))).toBe("dxf");
    expect(sniff(bytes("999\r\nwritten by a CAD program\r\n  0\r\nSECTION\r\n"))).toBe("dxf");
    expect(sniff(bytes("AutoCAD Binary DXF\r\n", 0x1a, 0))).toBe("dxfBinary");
    expect(isCompressed(bytes("  0\nSECTION\n"))).toBe(false);
  });

  it("knows 3D models and HDRI panoramas", () => {
    expect(sniff(bytes("glTF", 2, 0, 0, 0))).toBe("glb");
    expect(sniff(bytes('{"asset":{"version":"2.0"},"scenes":[]}'))).toBe("gltf");
    expect(sniff(bytes("# made by hand\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"))).toBe("obj");
    expect(sniff(bytes("newmtl Oak\nKd 0.6 0.4 0.2\n"))).toBe("mtl");
    expect(sniff(bytes("Kaydara FBX Binary  ", 0, 0x1a, 0))).toBe("fbx");
    expect(sniff(bytes("; FBX 7.4.0 project file\n"))).toBe("fbx");
    expect(sniff(bytes("solid part\n  facet normal 0 0 1\n"))).toBe("stl");
    // Binary STL has no magic: an 80-byte header, a triangle count, and 50 bytes a triangle.
    const stl = new Uint8Array(84 + 50);
    stl[80] = 1;
    expect(sniff(stl.subarray(0, 84), stl.length)).toBe("stl");
    expect(sniff(stl.subarray(0, 84), stl.length + 1)).toBe("unknown");
    expect(sniff(bytes("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n"))).toBe("hdr");
    expect(sniff(bytes(0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0))).toBe("exr");
  });

  it("doesn't trust anything else", () => {
    expect(sniff(bytes("hello world"))).toBe("unknown");
    expect(sniff(bytes())).toBe("unknown");
    expect(sniff(bytes("BM"))).toBe("unknown");
  });

  it("knows which files are compressed already", () => {
    expect(isCompressed(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(isCompressed(bytes("%PDF-1.7"))).toBe(false);
  });
});
