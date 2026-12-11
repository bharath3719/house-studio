import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { beforeAll, describe, expect, it } from "vitest";
import { convertModel, ModelError, modelPositions, readGlb, type ModelFile } from "./models";

// GLTFExporter writes GLB through a FileReader, which Node lacks.
beforeAll(() => {
  if (typeof globalThis.FileReader !== "undefined") return;
  class Reader {
    result: ArrayBuffer | string | null = null;
    onloadend: (() => void) | null = null;
    readAsArrayBuffer(blob: Blob) {
      void blob.arrayBuffer().then((buffer) => {
        this.result = buffer;
        this.onloadend?.();
      });
    }
    readAsDataURL(blob: Blob) {
      void blob.arrayBuffer().then((buffer) => {
        this.result = `data:${blob.type};base64,${btoa(String.fromCharCode(...new Uint8Array(buffer)))}`;
        this.onloadend?.();
      });
    }
  }
  (globalThis as unknown as { FileReader: unknown }).FileReader = Reader;
});

const file = (name: string, text: string): ModelFile => ({ name, bytes: new TextEncoder().encode(text) });

const CUBE_STL = `solid cube
${[
  [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
  ],
  [
    [0, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
  ],
  [
    [0, 0, 2],
    [1, 1, 2],
    [1, 0, 2],
  ],
  [
    [0, 0, 2],
    [0, 1, 2],
    [1, 1, 2],
  ],
]
  .map(
    (t) =>
      `facet normal 0 0 0\nouter loop\n${t.map((p) => `vertex ${p.join(" ")}`).join("\n")}\nendloop\nendfacet`,
  )
  .join("\n")}
endsolid cube
`;

/** A chair-ish OBJ: two quads with their own materials from an MTL. */
const OBJ = `# test
mtllib chair.mtl
o Chair
v 0 0 0
v 10 0 0
v 10 0 10
v 0 0 10
v 0 5 0
v 10 5 0
usemtl Wood
f 1 2 3 4
usemtl Fabric
f 1 2 6 5
`;
const MTL = `newmtl Wood
Kd 0.6 0.4 0.2
Ns 50
newmtl Fabric
Kd 0.2 0.3 0.6
Ns 4
`;

function bounds(positions: Float32Array[]) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions)
    for (let i = 0; i < p.length; i += 3)
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c]!, p[i + c]!);
        max[c] = Math.max(max[c]!, p[i + c]!);
      }
  return { min, max };
}

async function reason(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof ModelError ? error.reason : `other: ${(error as Error).message}`;
  }
}

describe("convertModel and readGlb", () => {
  it("turns an ASCII STL into a GLB with one material, read back as flat triangles", async () => {
    const stl = file("cube.stl", CUBE_STL);
    const converted = await convertModel("stl", stl, [stl]);
    expect(String.fromCharCode(...converted.glb.subarray(0, 4))).toBe("glTF");
    expect(converted.triangles).toBe(4);
    const model = await readGlb(converted.glb);
    expect(model.triangles).toBe(4);
    expect(model.materials.map((m) => m.name)).toEqual(["Body"]);
    expect(model.parts).toHaveLength(1);
    const b = bounds(modelPositions(model));
    expect(b.min).toEqual([0, 0, 0]);
    expect(b.max).toEqual([1, 1, 2]);
  });

  it("reads an OBJ's materials from its MTL as metal-rough slots, in the GLB's order", async () => {
    const obj = file("chair.obj", OBJ);
    const converted = await convertModel("obj", obj, [obj, file("Chair.MTL", MTL)]);
    expect(converted.missing).toEqual([]);
    const model = await readGlb(converted.glb);
    expect(model.materials.map((m) => m.name).sort()).toEqual(["Fabric", "Wood"]);
    expect(model.triangles).toBe(4);
    const wood = model.materials.find((m) => m.name === "Wood")!.material as MeshStandardMaterial;
    expect(wood.isMeshStandardMaterial).toBe(true);
    expect(wood.metalness).toBe(0);
    // Ns 50 is fairly glossy; Ns 4 is matte.
    const fabric = model.materials.find((m) => m.name === "Fabric")!.material as MeshStandardMaterial;
    expect(wood.roughness).toBeLessThan(fabric.roughness);
    expect(new Set(model.parts.map((p) => p.slot)).size).toBe(2);
  });

  it("converts an OBJ whose MTL is missing, and says so", async () => {
    const obj = file("chair.obj", OBJ);
    const converted = await convertModel("obj", obj, [obj]);
    expect(converted.missing).toEqual(["chair.mtl"]);
    expect((await readGlb(converted.glb)).triangles).toBe(4);
  });

  it("bakes node transforms into the flattened geometry", async () => {
    const group = new Group();
    const mesh = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardMaterial({ name: "Paint" }));
    mesh.position.set(10, 0, 0);
    mesh.scale.set(2, 1, 1);
    group.add(mesh);
    const glb = new Uint8Array((await new GLTFExporter().parseAsync(group, { binary: true })) as ArrayBuffer);
    const model = await readGlb(glb);
    const b = bounds(modelPositions(model));
    expect(b.min.map((v) => +v.toFixed(4))).toEqual([8, -1, -1]);
    expect(b.max.map((v) => +v.toFixed(4))).toEqual([12, 1, 1]);
    // Converting a GLB again keeps it the same.
    const again = await convertModel("glb", { name: "box.glb", bytes: glb }, []);
    expect(again.triangles).toBe(12);
  });

  it("refuses empty models, ones over the limit and KTX2 textures, with reasons", async () => {
    const empty = file("empty.obj", "# nothing\no Empty\n");
    expect(await reason(convertModel("obj", empty, [empty]))).toBe("empty");
    const stl = file("cube.stl", CUBE_STL);
    expect(await reason(convertModel("stl", stl, [stl], { maxTriangles: 3 }))).toBe("tooBig");
    const gltf = file(
      "basis.gltf",
      JSON.stringify({ asset: { version: "2.0" }, extensionsUsed: ["KHR_texture_basisu"] }),
    );
    expect(await reason(convertModel("gltf", gltf, [gltf]))).toBe("unsupported");
    const broken = file("broken.gltf", "{ not json");
    expect(await reason(convertModel("gltf", broken, [broken]))).toBe("damaged");
  });

  it("names a missing .bin a .gltf needs", async () => {
    const gltf = file(
      "box.gltf",
      JSON.stringify({
        asset: { version: "2.0" },
        buffers: [{ uri: "box.bin", byteLength: 36 }],
        bufferViews: [{ buffer: 0, byteLength: 36 }],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
      }),
    );
    expect(await reason(convertModel("gltf", gltf, [gltf]))).toBe("missing");
  });
});
