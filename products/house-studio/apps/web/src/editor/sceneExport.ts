import type { ObjMaterial, ObjMesh } from "@keystone/file-io";
import { objName } from "@keystone/file-io";
import type {
  BufferAttribute,
  BufferGeometry,
  InterleavedBufferAttribute,
  Light,
  Object3D,
  Texture,
  Color,
  MeshStandardMaterial,
} from "three";
import {
  Group,
  Matrix3,
  Matrix4,
  Mesh,
  PointLight,
  SpotLight,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Material,
} from "three";

/**
 * 3D exports (ADR 0013): copies of the meshes and lamps scene sync built, without drawing aids, arranged as
 * project → levels → elements, sharing geometry and textures with the scene. glTF takes the tree as it is;
 * OBJ takes it flattened into metres.
 */

/** One element's object in the scene, and what to call it. */
export interface ExportElement {
  readonly name: string;
  readonly object: Object3D;
}

/** A level's elements, and its slabs and ceilings. */
export interface ExportLevel {
  readonly name: string;
  readonly elements: readonly ExportElement[];
  readonly slabs?: Object3D;
}

export interface ExportTreeOptions {
  /** A material's name for people (library materials by their name, not their id). */
  materialName(material: Material): string;
  /** Lamps that are on go out as lights, in candela. */
  readonly lights: boolean;
}

/** Whether an object is a drawing aid that never goes out: lines, points, sprites, red stand-ins. */
export function isDrawingAid(object: Object3D): boolean {
  const kind = object as Object3D & { isLine?: boolean; isPoints?: boolean; isSprite?: boolean };
  if (kind.isLine || kind.isPoints || kind.isSprite) return true;
  const mesh = object as Mesh;
  if (!mesh.isMesh) return false;
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return materials.some((m) => m.userData.aid);
}

/** Copies an object's transform onto a copy of it. */
function placeLike(copy: Object3D, source: Object3D): Object3D {
  copy.name = source.name;
  copy.position.copy(source.position);
  copy.quaternion.copy(source.quaternion);
  copy.scale.copy(source.scale);
  return copy;
}

/** A lamp as glTF's punctual lights see it: its candela as intensity, aimed down its local -z. */
function copyLamp(source: Light): Object3D | null {
  const candela = source.userData.candela;
  if (typeof candela !== "number" || candela <= 0) return null;
  const spot = source as SpotLight;
  if (spot.isSpotLight) {
    const lamp = new SpotLight(spot.color, candela, spot.distance, spot.angle, spot.penumbra, spot.decay);
    placeLike(lamp, source);
    // Scene sync aims spots at a target below them in their own frame; glTF aims them down -z.
    lamp.target.position.set(0, 0, -1);
    lamp.add(lamp.target);
    return lamp;
  }
  const point = source as PointLight;
  if (point.isPointLight) {
    const lamp = new PointLight(point.color, candela, point.distance, point.decay);
    return placeLike(lamp, source);
  }
  return null;
}

/**
 * Copies an object for export: meshes keep their geometry and get copies of their materials named for
 * people (one copy per material, so textures stay shared), lamps that are on become lights, groups keep
 * their transforms, and drawing aids, hidden children and empty groups are left out. The top object is
 * copied even if it's hidden (its level may be hidden in the view).
 */
export function copyForExport(
  source: Object3D,
  materials: Map<Material, Material>,
  options: ExportTreeOptions,
  top = true,
): Object3D | null {
  if (!top && !source.visible) return null;
  if (isDrawingAid(source)) return null;
  const light = source as Light;
  if (light.isLight) return options.lights ? copyLamp(light) : null;
  const mesh = source as Mesh;
  let copy: Object3D;
  if (mesh.isMesh) {
    const material = Array.isArray(mesh.material)
      ? mesh.material.map((m) => exportMaterial(m, materials, options))
      : exportMaterial(mesh.material, materials, options);
    copy = placeLike(new Mesh(mesh.geometry, material), source);
  } else copy = placeLike(new Group(), source);
  for (const child of source.children) {
    // A spot's target is only where it points.
    if ((source as SpotLight).isSpotLight && child === (source as SpotLight).target) continue;
    const childCopy = copyForExport(child, materials, options, false);
    if (childCopy) copy.add(childCopy);
  }
  if (!mesh.isMesh && !copy.children.length) return null;
  return copy;
}

/** The copy of a material that goes out: named for people, a lit diffuser glowing at full strength. */
function exportMaterial(
  material: Material,
  materials: Map<Material, Material>,
  options: ExportTreeOptions,
): Material {
  let copy = materials.get(material);
  if (copy) return copy;
  copy = material.clone();
  copy.name = options.materialName(material);
  const standard = copy as MeshStandardMaterial;
  if (standard.isMeshStandardMaterial && typeof material.userData.glow === "number")
    standard.emissiveIntensity = material.userData.glow > 0 ? 1 : 0;
  materials.set(material, copy);
  return copy;
}

/**
 * The export tree, in the model's frame (mm, z up): one group per level named after it, holding its
 * elements by name and its slabs and ceilings. Levels with nothing to show are left out.
 */
export function buildExportTree(levels: readonly ExportLevel[], options: ExportTreeOptions): Group {
  const root = new Group();
  const materials = new Map<Material, Material>();
  for (const level of levels) {
    const group = new Group();
    group.name = level.name;
    if (level.slabs) {
      const slabs = copyForExport(level.slabs, materials, options);
      if (slabs) {
        slabs.name = "Slabs and ceilings";
        group.add(slabs);
      }
    }
    for (const element of level.elements) {
      const copy = copyForExport(element.object, materials, options);
      if (!copy) continue;
      copy.name = element.name;
      group.add(copy);
    }
    if (group.children.length) root.add(group);
  }
  return root;
}

/**
 * Makes the tree its glTF root: named after the project, turning millimetres, z up into metres, y up, as
 * glTF wants, with the levels straight under it.
 */
export function asGltfRoot(tree: Group, name: string): Group {
  tree.name = name;
  tree.rotation.set(-Math.PI / 2, 0, 0);
  tree.scale.setScalar(0.001);
  tree.updateMatrix();
  return tree;
}

// ── OBJ ────────────────────────────────────────────────────────

export type ObjUp = "y" | "z";

/** From the model's frame (mm, z up) to an OBJ's: metres, y or z up. */
export function objFrame(up: ObjUp): Matrix4 {
  const metres = new Matrix4().makeScale(0.001, 0.001, 0.001);
  if (up === "z") return metres;
  return metres.multiply(new Matrix4().makeRotationX(-Math.PI / 2));
}

/** A texture whose picture is to be written beside the OBJ. */
export interface ObjTexture {
  readonly file: string;
  readonly texture: Texture;
}

export interface FlatObj {
  readonly meshes: ObjMesh[];
  readonly materials: ObjMaterial[];
  readonly textures: ObjTexture[];
}

const srgb = (c: Color): [number, number, number] => {
  const out = { r: 0, g: 0, b: 0 };
  c.getRGB(out, SRGBColorSpace);
  return [out.r, out.g, out.b];
};

/**
 * Flattens the export tree for OBJ: every mesh's triangles in the frame given, with its texture's repeat
 * baked into the UVs (OBJ can't carry one) and pictures that put their first row at the top turned the OBJ
 * way up. Each mesh is named after its level and element.
 */
export function flattenForObj(tree: Group, frame: Matrix4): FlatObj {
  tree.updateMatrixWorld(true);
  const meshes: ObjMesh[] = [];
  const materials = new Map<Material, ObjMaterial>();
  const textures = new Map<Texture, ObjTexture>();
  const files = new Set<string>();
  const matrix = new Matrix4();
  const normalMatrix = new Matrix3();
  const v = new Vector3();
  const uv = new Vector2();

  const materialFor = (material: Material): ObjMaterial => {
    let entry = materials.get(material);
    if (entry) return entry;
    const m = material as MeshStandardMaterial;
    const map = m.map ?? null;
    let texture: ObjTexture | undefined;
    if (map?.image) {
      texture = textures.get(map);
      if (!texture) {
        const base = `textures/${objName(material.name || "texture")}`;
        let file = `${base}.png`;
        for (let n = 2; files.has(file); n++) file = `${base}_${n}.png`;
        files.add(file);
        texture = { file, texture: map };
        textures.set(map, texture);
      }
    }
    entry = {
      id: material.uuid,
      name: material.name || "Material",
      color: m.color ? srgb(m.color) : [0.8, 0.8, 0.8],
      opacity: material.transparent ? material.opacity : 1,
      ...(typeof m.roughness === "number" ? { roughness: m.roughness } : {}),
      ...(typeof m.metalness === "number" ? { metalness: m.metalness } : {}),
      ...(m.emissive && m.emissiveIntensity > 0
        ? { emissive: srgb(m.emissive.clone().multiplyScalar(Math.min(1, m.emissiveIntensity))) }
        : {}),
      ...(texture ? { texture: texture.file } : {}),
    };
    materials.set(material, entry);
    return entry;
  };

  const nameOf = (mesh: Object3D) => {
    const path: string[] = [];
    for (let node: Object3D | null = mesh; node && node !== tree; node = node.parent)
      if (node.name) path.unshift(node.name);
    // Level / element: parts inside an element share its name.
    return path.slice(0, 2).join(" / ") || "Mesh";
  };

  tree.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry as BufferGeometry;
    const position = geometry.getAttribute("position");
    if (!position) return;
    const normal = geometry.getAttribute("normal");
    const uvs = geometry.getAttribute("uv");
    const count = position.count;
    matrix.multiplyMatrices(frame, mesh.matrixWorld);
    normalMatrix.getNormalMatrix(matrix);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix);
      positions.set([v.x, v.y, v.z], i * 3);
    }
    let normals: Float32Array | undefined;
    if (normal) {
      normals = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
        normals.set([v.x, v.y, v.z], i * 3);
      }
    }
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const index = geometry.index;
    const total = index ? index.count : count;
    const groups = geometry.groups.length
      ? geometry.groups.flatMap((g) => {
          const material = list[g.materialIndex ?? 0];
          return material ? [{ start: g.start, count: Math.min(g.count, total - g.start), material }] : [];
        })
      : [{ start: 0, count: total, material: list[0]! }];
    // UVs are per vertex, but a vertex could be drawn with two materials' repeats: such meshes get a copy
    // of their vertices per material.
    const repeats = new Set(groups.map((g) => uvKey(g.material)));
    if (repeats.size <= 1 || !uvs) {
      meshes.push({
        name: nameOf(mesh),
        positions,
        ...(normals ? { normals } : {}),
        ...(uvs ? { uvs: bakeUVs(uvs, groups[0]?.material, uv) } : {}),
        ...(index ? { indices: index.array } : {}),
        groups: groups.map((g) => ({ start: g.start, count: g.count, material: materialFor(g.material).id })),
      });
      return;
    }
    for (const g of groups) {
      const baked = bakeUVs(uvs, g.material, uv);
      const ids = index ? Array.from({ length: g.count }, (_, k) => index.getX(g.start + k)) : null;
      meshes.push({
        name: nameOf(mesh),
        positions,
        ...(normals ? { normals } : {}),
        uvs: baked,
        ...(ids ? { indices: ids } : {}),
        groups: [{ start: ids ? 0 : g.start, count: g.count, material: materialFor(g.material).id }],
      });
    }
  });
  return { meshes, materials: [...materials.values()], textures: [...textures.values()] };
}

/** What decides a material's UVs: its colour texture's transform and which way up its picture is. */
function uvKey(material: Material): string {
  const map = (material as MeshStandardMaterial).map;
  if (!map) return "plain";
  map.updateMatrix();
  return `${map.matrix.elements.map((e) => e.toFixed(6)).join(",")}|${map.flipY}`;
}

/** UVs with a material's colour texture transform baked in, v counted from the bottom of the picture. */
function bakeUVs(
  uvs: BufferAttribute | InterleavedBufferAttribute,
  material: Material | undefined,
  uv: Vector2,
): Float32Array {
  const out = new Float32Array(uvs.count * 2);
  const map = material ? (material as MeshStandardMaterial).map : null;
  if (map) map.updateMatrix();
  for (let i = 0; i < uvs.count; i++) {
    uv.set(uvs.getX(i), uvs.getY(i));
    if (map) {
      uv.applyMatrix3(map.matrix);
      // Pictures whose first row is the top of the UV square (glTF's way) are the other way up in OBJ.
      if (!map.flipY) uv.y = 1 - uv.y;
    }
    out[i * 2] = uv.x;
    out[i * 2 + 1] = uv.y;
  }
  return out;
}

/** A texture's picture as PNG bytes, at most `max` px on a side. */
export async function texturePng(texture: Texture, max = 2048): Promise<Uint8Array | null> {
  const image = texture.image as CanvasImageSource & { width?: number; height?: number };
  const width = Number(image?.width ?? 0);
  const height = Number(image?.height ?? 0);
  if (!width || !height) return null;
  const scale = Math.min(1, max / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, w, h);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}
