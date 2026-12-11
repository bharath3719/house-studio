import type { InstancedMesh } from "three";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  LoadingManager,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

/**
 * Imported 3D models (ADR 0012): any of the formats House Studio reads becomes one self-contained GLB with
 * metal-rough materials, and a GLB is read back as plain meshes per material. The loaders for the other
 * formats are loaded only while converting.
 */

/** A model file format this module converts. */
export type ModelSource = "glb" | "gltf" | "obj" | "fbx" | "stl";

/** A file handed in with a model: the model itself, or a file it refers to (a `.bin`, an `.mtl`, a texture). */
export interface ModelFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface ConvertOptions {
  /** Where Draco's decoder is (the WASM wrapper and the WASM), for compressed glTF; Three's own copy if not given. */
  readonly draco?: { readonly js: string; readonly wasm: string };
  /** Textures larger than this on a side are scaled down, px (default 2048). */
  readonly maxTextureSize?: number;
  /** More triangles than this are refused (default 2 million). */
  readonly maxTriangles?: number;
}

export interface ConvertedModel {
  /** The model as one GLB in the file's own units and axes. */
  readonly glb: Uint8Array;
  /** Files it refers to that weren't handed in (missing textures are left off). */
  readonly missing: readonly string[];
  /** For FBX: the file's unit in centimetres (FBX's `UnitScaleFactor`), if it says. */
  readonly unitCentimetres?: number;
  readonly triangles: number;
}

export type ModelErrorReason = "unsupported" | "missing" | "tooBig" | "empty" | "damaged";

export class ModelError extends Error {
  override name = "ModelError";
  constructor(
    readonly reason: ModelErrorReason,
    message: string,
  ) {
    super(message);
  }
}

/** A loading manager that resolves file references by name against the files handed in, and can be waited on. */
class FileManager extends LoadingManager {
  private pending = 0;
  private waiters: (() => void)[] = [];
  readonly missing = new Set<string>();
  private readonly urls = new Map<string, string>();

  constructor(files: readonly ModelFile[]) {
    super();
    for (const file of files) {
      const url = URL.createObjectURL(new Blob([new Uint8Array(file.bytes)]));
      this.urls.set(baseName(file.name), url);
    }
    this.setURLModifier((url) => {
      if (/^(?:data|blob):/i.test(url)) return url;
      const found = this.urls.get(baseName(url));
      if (found) return found;
      this.missing.add(decodeName(url));
      // A missing picture becomes a white pixel so the rest still loads; a missing buffer still fails.
      return /\.(?:png|jpe?g|webp|gif|bmp|tga|tiff?|dds|ktx2?|basis|avif)$/i.test(url) ? WHITE_PIXEL : url;
    });
    // LoadingManager's item methods are set on each instance, so wrap them rather than override.
    const start = this.itemStart;
    const end = this.itemEnd;
    const error = this.itemError;
    this.itemStart = (url) => {
      this.pending++;
      start(url);
    };
    this.itemEnd = (url) => {
      end(url);
      this.settle();
    };
    this.itemError = (url) => {
      error(url);
    };
  }

  private settle(): void {
    this.pending = Math.max(0, this.pending - 1);
    if (this.pending) return;
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }

  /** Resolves once everything started so far (textures) has loaded or failed. */
  idle(): Promise<void> {
    if (!this.pending) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  dispose(): void {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
  }
}

const WHITE_PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function decodeName(url: string): string {
  const last = url.split(/[\\/]/).pop() ?? url;
  try {
    return decodeURIComponent(last.split(/[?#]/)[0]!);
  } catch {
    return last;
  }
}

/** A file reference reduced to its lower-case file name, for matching (FBX files often carry full paths). */
const baseName = (url: string) => decodeName(url).toLowerCase();

const decodeText = (bytes: Uint8Array) => new TextDecoder("utf-8").decode(bytes);
const arrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

/** The glTF JSON of a GLB or `.gltf` file, or null if it can't be read. */
function gltfJson(
  format: "glb" | "gltf",
  bytes: Uint8Array,
): { extensionsRequired?: string[]; extensionsUsed?: string[] } | null {
  try {
    if (format === "gltf") return JSON.parse(decodeText(bytes));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const length = view.getUint32(12, true);
    return JSON.parse(decodeText(bytes.subarray(20, 20 + length)));
  } catch {
    return null;
  }
}

/** Reads a model with Three's loader for its format, resolving the files it refers to among `files`. */
async function readSource(
  format: ModelSource,
  main: ModelFile,
  manager: FileManager,
  options: ConvertOptions,
): Promise<{ root: Object3D; unitCentimetres?: number }> {
  if (format === "glb" || format === "gltf") {
    const json = gltfJson(format, main.bytes);
    if (!json) throw new ModelError("damaged", `${main.name} couldn't be read.`);
    const extensions = [...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])];
    if (extensions.includes("KHR_texture_basisu"))
      throw new ModelError(
        "unsupported",
        `${main.name} has KTX2 textures, which House Studio can't read yet. Export it with PNG or JPEG textures.`,
      );
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const loader = new GLTFLoader(manager);
    if (extensions.includes("EXT_meshopt_compression")) {
      const { MeshoptDecoder } = await import("three/addons/libs/meshopt_decoder.module.js");
      loader.setMeshoptDecoder(MeshoptDecoder);
    }
    let draco: { dispose(): void } | null = null;
    if (extensions.includes("KHR_draco_mesh_compression")) {
      const { DRACOLoader } = await import("three/addons/loaders/DRACOLoader.js");
      const d = new DRACOLoader(manager);
      // Three's loader finds its own decoder next to it unless told where it is.
      if (options.draco) d.setDecoderPath(options.draco as unknown as string);
      loader.setDRACOLoader(d);
      draco = d;
    }
    try {
      const data = format === "glb" ? arrayBuffer(main.bytes) : decodeText(main.bytes);
      const gltf = await new Promise<GLTF>((resolve, reject) => loader.parse(data, "", resolve, reject));
      return { root: gltf.scene };
    } catch (error) {
      const missing = [...manager.missing].find((n) => !/\.(?:png|jpe?g|webp|gif|bmp|ktx2?)$/i.test(n));
      if (missing)
        throw new ModelError(
          "missing",
          `${main.name} needs ${missing}. Drop or pick it together with the model.`,
        );
      throw new ModelError(
        "damaged",
        `${main.name} couldn't be read. ${(error as Error)?.message ?? ""}`.trim(),
      );
    } finally {
      draco?.dispose();
    }
  }
  if (format === "obj") {
    const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
    const text = decodeText(main.bytes);
    const loader = new OBJLoader(manager);
    const library = /^mtllib\s+(.+?)\s*$/m.exec(text)?.[1];
    if (library) {
      const mtl = await fetchText(manager, library);
      if (mtl !== null) {
        const { MTLLoader } = await import("three/addons/loaders/MTLLoader.js");
        const materials = new MTLLoader(manager).parse(mtl, "");
        materials.preload();
        loader.setMaterials(materials);
      }
    }
    return { root: loader.parse(text) };
  }
  if (format === "fbx") {
    const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
    const root = new FBXLoader(manager).parse(arrayBuffer(main.bytes), "");
    const factor = root.userData.unitScaleFactor as number | undefined;
    return { root, ...(typeof factor === "number" && factor > 0 ? { unitCentimetres: factor } : {}) };
  }
  const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
  const geometry = new STLLoader(manager).parse(arrayBuffer(main.bytes));
  const material = new MeshStandardMaterial({
    name: "Body",
    color: geometry.hasAttribute("color") ? "#ffffff" : "#d8d4cc",
    roughness: 0.7,
    metalness: 0,
    vertexColors: geometry.hasAttribute("color"),
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = main.name.replace(/\.[^.]+$/, "");
  return { root: mesh };
}

/** Reads a text file the model refers to (an `.mtl`), or null if it wasn't handed in. */
async function fetchText(manager: FileManager, name: string): Promise<string | null> {
  const url = manager.resolveURL(name);
  if (!/^blob:/.test(url)) return null;
  return (await fetch(url)).text();
}

/** A metal-rough material standing in for a Phong, Lambert, Toon or unlit one, keeping its colours and maps. */
function toStandard(material: Material): Material {
  if ((material as MeshStandardMaterial).isMeshStandardMaterial) return material;
  const m = material as Material & {
    color?: Color;
    map?: Texture | null;
    normalMap?: Texture | null;
    bumpMap?: Texture | null;
    alphaMap?: Texture | null;
    aoMap?: Texture | null;
    emissive?: Color;
    emissiveMap?: Texture | null;
    emissiveIntensity?: number;
    shininess?: number;
    vertexColors?: boolean;
  };
  const shininess = typeof m.shininess === "number" ? m.shininess : 10;
  const standard = new MeshStandardMaterial({
    name: material.name,
    color: m.color ?? new Color("#ffffff"),
    map: m.map ?? null,
    normalMap: m.normalMap ?? null,
    bumpMap: m.bumpMap ?? null,
    alphaMap: m.alphaMap ?? null,
    aoMap: m.aoMap ?? null,
    emissive: m.emissive ?? new Color("#000000"),
    emissiveMap: m.emissiveMap ?? null,
    emissiveIntensity: m.emissiveIntensity ?? 1,
    // Blinn-Phong's exponent as GGX roughness.
    roughness: Math.min(1, Math.max(0.05, Math.sqrt(2 / (shininess + 2)))),
    metalness: 0,
    opacity: material.opacity,
    transparent: material.transparent,
    alphaTest: material.alphaTest,
    side: material.side,
    vertexColors: m.vertexColors ?? false,
  });
  return standard;
}

/** Triangles a mesh draws (instances included). */
function trianglesOf(mesh: Mesh): number {
  const g = mesh.geometry;
  const per = g.index ? g.index.count / 3 : (g.getAttribute("position")?.count ?? 0) / 3;
  return Math.floor(per) * ((mesh as InstancedMesh).isInstancedMesh ? (mesh as InstancedMesh).count : 1);
}

/**
 * Prepares a loaded model for export: only meshes stay (cameras, lights, lines and points go), skinned and
 * morphing meshes keep their resting shape, and every material becomes metal-rough.
 */
function cleanUp(root: Object3D): number {
  const drop: Object3D[] = [];
  let triangles = 0;
  root.traverse((node) => {
    const mesh = node as Mesh;
    if (mesh.isMesh) {
      const geometry = mesh.geometry;
      for (const name of ["skinIndex", "skinWeight"]) geometry.deleteAttribute(name);
      geometry.morphAttributes = {};
      if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(toStandard);
      else mesh.material = toStandard(mesh.material);
      triangles += trianglesOf(mesh);
      return;
    }
    const kind = node as Object3D & {
      isCamera?: boolean;
      isLight?: boolean;
      isLine?: boolean;
      isPoints?: boolean;
    };
    if (kind.isCamera || kind.isLight || kind.isLine || kind.isPoints) drop.push(node);
  });
  for (const node of drop) node.removeFromParent();
  root.animations = [];
  return triangles;
}

/**
 * Converts a model file, with the files it refers to, into one GLB (ADR 0012). Throws {@link ModelError}
 * with a message for the user.
 */
export async function convertModel(
  format: ModelSource,
  main: ModelFile,
  files: readonly ModelFile[],
  options: ConvertOptions = {},
): Promise<ConvertedModel> {
  const manager = new FileManager(files);
  try {
    let source: { root: Object3D; unitCentimetres?: number };
    try {
      source = await readSource(format, main, manager, options);
    } catch (error) {
      if (error instanceof ModelError) throw error;
      throw new ModelError(
        "damaged",
        `${main.name} couldn't be read. ${(error as Error)?.message ?? ""}`.trim(),
      );
    }
    await manager.idle();
    const triangles = cleanUp(source.root);
    if (!triangles) throw new ModelError("empty", `${main.name} has no surfaces to show.`);
    const max = options.maxTriangles ?? 2_000_000;
    if (triangles > max)
      throw new ModelError(
        "tooBig",
        `${main.name} has ${Math.round(triangles / 1000)}k triangles; House Studio takes up to ${Math.round(max / 1_000_000)} million. Simplify it first.`,
      );
    const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
    const result = await new GLTFExporter().parseAsync(source.root, {
      binary: true,
      maxTextureSize: options.maxTextureSize ?? 2048,
      animations: [],
    });
    return {
      glb: new Uint8Array(result as ArrayBuffer),
      missing: [...manager.missing].sort(),
      ...(source.unitCentimetres !== undefined ? { unitCentimetres: source.unitCentimetres } : {}),
      triangles,
    };
  } finally {
    manager.dispose();
  }
}

// ── Reading GLB back ─────────────────────────────────────────────

/** One mesh's worth of a flattened model: triangles in the model's own frame, with one material. */
export interface ModelPart {
  readonly geometry: BufferGeometry;
  /** Index of its material in {@link FlatModel.materials}. */
  readonly slot: number;
}

/** A model as plain meshes: node transforms baked into the geometry, grouped by material. */
export interface FlatModel {
  readonly parts: readonly ModelPart[];
  /** The model's materials by slot: glTF material order, names from the file. */
  readonly materials: readonly { readonly name: string; readonly material: Material }[];
  readonly triangles: number;
}

/**
 * Reads a GLB and flattens it: every mesh's triangles in the scene's frame (instances expanded), split by
 * material. Slots follow the GLB's material order, so they match from one load to the next.
 */
export async function readGlb(bytes: Uint8Array): Promise<FlatModel> {
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  const loader = new GLTFLoader();
  let gltf: GLTF;
  try {
    gltf = await new Promise<GLTF>((resolve, reject) =>
      loader.parse(arrayBuffer(bytes), "", resolve, reject),
    );
  } catch (error) {
    throw new ModelError("damaged", `The model couldn't be read. ${(error as Error)?.message ?? ""}`.trim());
  }
  const parser = gltf.parser;
  const json = parser.json as { materials?: { name?: string }[] };
  const named = (json.materials ?? []).map((m, i) => m.name?.trim() || `Material ${i + 1}`);
  const materials: { name: string; material: Material }[] = named.map((name) => ({
    name,
    material: new MeshStandardMaterial({ name }),
  }));
  const slotOf = (material: Material): number => {
    const index = (parser.associations.get(material) as { materials?: number } | undefined)?.materials;
    if (typeof index === "number" && index < materials.length) {
      // The first material seen for a slot is the one shown (glTF may make variants for vertex colours).
      if (!materials[index]!.material.userData.loaded) {
        materials[index] = { name: named[index]!, material };
        material.userData.loaded = true;
      }
      return index;
    }
    let slot = materials.findIndex((m) => m.material === material);
    if (slot < 0) {
      slot = materials.length;
      materials.push({ name: material.name || `Material ${slot + 1}`, material });
      material.userData.loaded = true;
    }
    return slot;
  };

  const parts: ModelPart[] = [];
  let triangles = 0;
  gltf.scene.updateMatrixWorld(true);
  const instance = new Matrix4();
  const world = new Matrix4();
  gltf.scene.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh || !node.visible) return;
    const source = mesh.geometry;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups =
      Array.isArray(mesh.material) && source.groups.length
        ? source.groups
        : [{ start: 0, count: Infinity, materialIndex: 0 }];
    const instances = (mesh as InstancedMesh).isInstancedMesh ? (mesh as InstancedMesh).count : 1;
    for (let k = 0; k < instances; k++) {
      world.copy(mesh.matrixWorld);
      if (instances > 1 || (mesh as InstancedMesh).isInstancedMesh) {
        (mesh as InstancedMesh).getMatrixAt(k, instance);
        world.multiply(instance);
      }
      for (const group of groups) {
        const material = list[group.materialIndex ?? 0];
        if (!material) continue;
        const geometry = bakedPart(source, group.start, group.count, world);
        if (!geometry) continue;
        triangles += geometry.getAttribute("position").count / 3;
        parts.push({ geometry, slot: slotOf(material) });
      }
    }
  });
  // Merge parts of one slot, so a model draws in one call per material.
  const merged = new Map<number, BufferGeometry[]>();
  for (const part of parts) {
    const list = merged.get(part.slot) ?? [];
    list.push(part.geometry);
    merged.set(part.slot, list);
  }
  const flat: ModelPart[] = [...merged].map(([slot, list]) => ({ slot, geometry: mergeTriangles(list) }));
  for (const g of parts) g.geometry.dispose();
  return { parts: flat, materials, triangles };
}

/** A non-indexed copy of part of a geometry (a draw group) with a transform baked in: positions, normals, uvs and colours. */
function bakedPart(
  source: BufferGeometry,
  start: number,
  count: number,
  matrix: Matrix4,
): BufferGeometry | null {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  const position = geometry.getAttribute("position");
  if (!position) return null;
  const from = Math.max(0, start);
  const to = Math.min(position.count, Number.isFinite(count) ? start + count : position.count);
  const n = Math.floor((to - from) / 3) * 3;
  if (n <= 0) return null;
  const out = new BufferGeometry();
  for (const name of ["position", "normal", "uv", "color"]) {
    const attribute = geometry.getAttribute(name);
    if (!attribute) continue;
    const size = attribute.itemSize;
    const array = new Float32Array(n * size);
    for (let i = 0; i < n; i++)
      for (let c = 0; c < size; c++) array[i * size + c] = attribute.getComponent(from + i, c);
    out.setAttribute(name, new BufferAttribute(array, size, false));
  }
  geometry.dispose();
  out.applyMatrix4(matrix);
  if (!out.getAttribute("normal")) out.computeVertexNormals();
  return out;
}

/** Joins non-indexed geometries with the same attributes into one; attributes some lack are dropped. */
function mergeTriangles(list: readonly BufferGeometry[]): BufferGeometry {
  if (list.length === 1) return list[0]!.clone();
  const names = ["position", "normal", "uv", "color"].filter((n) => list.every((g) => g.getAttribute(n)));
  const out = new BufferGeometry();
  for (const name of names) {
    const size = list[0]!.getAttribute(name).itemSize;
    if (!list.every((g) => g.getAttribute(name).itemSize === size)) continue;
    const total = list.reduce((s, g) => s + g.getAttribute(name).count, 0);
    const array = new Float32Array(total * size);
    let offset = 0;
    for (const g of list) {
      const a = g.getAttribute(name).array as Float32Array;
      array.set(a, offset);
      offset += a.length;
    }
    out.setAttribute(name, new BufferAttribute(array, size));
  }
  return out;
}

/** Every triangle corner of a flattened model in its own frame: x, y, z per corner, for measuring it. */
export function modelPositions(model: FlatModel): Float32Array[] {
  return model.parts.map((p) => p.geometry.getAttribute("position").array as Float32Array);
}
