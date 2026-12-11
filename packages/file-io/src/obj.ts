/**
 * Wavefront OBJ and MTL writing (ADR 0013): triangle meshes with normals and texture coordinates, one `o`
 * group per mesh and `usemtl` runs per material, and a material library with colours, opacity, a texture
 * and the PBR extension's roughness and metalness. Coordinates are written as given: the caller chooses the
 * units and axes.
 */

export type ObjColor = readonly [r: number, g: number, b: number];

export interface ObjMaterial {
  /** How meshes refer to it. */
  readonly id: string;
  /** Its name for people; written cleaned up and made unique. */
  readonly name: string;
  /** sRGB, each channel 0 to 1. */
  readonly color: ObjColor;
  readonly opacity?: number;
  readonly roughness?: number;
  readonly metalness?: number;
  /** sRGB; left out when black. */
  readonly emissive?: ObjColor;
  /** The colour texture's path from the MTL file, such as `textures/oak.png`. */
  readonly texture?: string;
}

export interface ObjMesh {
  readonly name: string;
  /** x, y, z per vertex. */
  readonly positions: ArrayLike<number>;
  /** x, y, z per vertex, if it has normals. */
  readonly normals?: ArrayLike<number>;
  /** u, v per vertex, if it has texture coordinates. */
  readonly uvs?: ArrayLike<number>;
  /** Three per triangle; without them, every three vertices are a triangle. */
  readonly indices?: ArrayLike<number>;
  /** Runs of triangles by material: `start` and `count` in index positions (vertices when unindexed). */
  readonly groups: readonly { readonly start: number; readonly count: number; readonly material: string }[];
}

export interface ObjFiles {
  readonly obj: string;
  readonly mtl: string;
  /** The material names written, by material id. */
  readonly names: ReadonlyMap<string, string>;
}

export interface ObjOptions {
  /** The MTL file's name, for `mtllib`. */
  readonly mtlFile: string;
  /** A first comment line, such as what wrote the file. */
  readonly comment?: string;
}

/** A number with at most `digits` decimals, no trailing zeros and no "-0". */
function fixed(n: number, digits: number): string {
  if (!Number.isFinite(n)) return "0";
  const text = n.toFixed(digits);
  const trimmed = text.includes(".") ? text.replace(/\.?0+$/, "") : text;
  return trimmed === "-0" || trimmed === "" ? "0" : trimmed;
}

/** A name OBJ readers split nothing off: no spaces or line breaks. */
export function objName(name: string): string {
  const clean = name
    .normalize("NFC")
    .trim()
    .replace(/[\s#]+/g, "_");
  return clean || "material";
}

/** One line of text, for `o` names. */
const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ").trim() || "object";

/** Shininess (Blinn-Phong exponent) for a GGX roughness, the inverse of the usual mapping. */
function shininess(roughness: number): number {
  const r = Math.min(1, Math.max(0.05, roughness));
  return Math.min(1000, Math.max(1, 2 / (r * r) - 2));
}

/** Writes meshes as OBJ and their materials as MTL. */
export function writeObj(
  meshes: readonly ObjMesh[],
  materials: readonly ObjMaterial[],
  options: ObjOptions,
): ObjFiles {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const m of materials) {
    const base = objName(m.name);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
    taken.add(name);
    names.set(m.id, name);
  }

  const mtl: string[] = [];
  if (options.comment) mtl.push(`# ${oneLine(options.comment)}`);
  for (const m of materials) {
    const [r, g, b] = m.color;
    mtl.push("", `newmtl ${names.get(m.id)}`, `Kd ${fixed(r, 4)} ${fixed(g, 4)} ${fixed(b, 4)}`);
    mtl.push("Ka 0 0 0");
    const roughness = m.roughness ?? 0.8;
    const specular = 0.04 + (1 - roughness) * 0.2;
    mtl.push(`Ks ${fixed(specular, 3)} ${fixed(specular, 3)} ${fixed(specular, 3)}`);
    mtl.push(`Ns ${fixed(shininess(roughness), 1)}`);
    const opacity = m.opacity ?? 1;
    mtl.push(`d ${fixed(opacity, 3)}`, `Tr ${fixed(1 - opacity, 3)}`);
    if (m.emissive && m.emissive.some((c) => c > 0))
      mtl.push(`Ke ${m.emissive.map((c) => fixed(c, 4)).join(" ")}`);
    mtl.push(`Pr ${fixed(roughness, 3)}`, `Pm ${fixed(m.metalness ?? 0, 3)}`);
    mtl.push(`illum ${opacity < 1 ? 4 : 2}`);
    if (m.texture) mtl.push(`map_Kd ${m.texture}`);
  }

  const obj: string[] = [];
  if (options.comment) obj.push(`# ${oneLine(options.comment)}`);
  obj.push(`mtllib ${options.mtlFile}`);
  let vBase = 1;
  let tBase = 1;
  let nBase = 1;
  // Meshes in a row with one name (an element's parts) make one object.
  let object: string | null = null;
  for (const mesh of meshes) {
    const count = Math.floor(mesh.positions.length / 3);
    if (!count || !mesh.groups.length) continue;
    const uvs = mesh.uvs && mesh.uvs.length >= count * 2 ? mesh.uvs : null;
    const normals = mesh.normals && mesh.normals.length >= count * 3 ? mesh.normals : null;
    const name = oneLine(mesh.name);
    if (name !== object) obj.push(`o ${name}`);
    object = name;
    const p = mesh.positions;
    for (let i = 0; i < count; i++)
      obj.push(`v ${fixed(p[i * 3]!, 4)} ${fixed(p[i * 3 + 1]!, 4)} ${fixed(p[i * 3 + 2]!, 4)}`);
    if (uvs)
      for (let i = 0; i < count; i++) obj.push(`vt ${fixed(uvs[i * 2]!, 5)} ${fixed(uvs[i * 2 + 1]!, 5)}`);
    if (normals)
      for (let i = 0; i < count; i++)
        obj.push(
          `vn ${fixed(normals[i * 3]!, 4)} ${fixed(normals[i * 3 + 1]!, 4)} ${fixed(normals[i * 3 + 2]!, 4)}`,
        );
    const corner = (index: number) => {
      const v = vBase + index;
      if (uvs && normals) return `${v}/${tBase + index}/${nBase + index}`;
      if (uvs) return `${v}/${tBase + index}`;
      if (normals) return `${v}//${nBase + index}`;
      return `${v}`;
    };
    const indexAt = (i: number) => (mesh.indices ? mesh.indices[i]! : i);
    const end = mesh.indices ? mesh.indices.length : count;
    let current: string | null = null;
    for (const group of mesh.groups) {
      const material = names.get(group.material);
      if (material !== current && material) {
        obj.push(`usemtl ${material}`);
        current = material;
      }
      const stop = Math.min(end, group.start + group.count);
      for (let i = group.start; i + 3 <= stop; i += 3)
        obj.push(`f ${corner(indexAt(i))} ${corner(indexAt(i + 1))} ${corner(indexAt(i + 2))}`);
    }
    vBase += count;
    if (uvs) tBase += count;
    if (normals) nBase += count;
  }
  return { obj: `${obj.join("\n")}\n`, mtl: `${mtl.join("\n")}\n`, names };
}
