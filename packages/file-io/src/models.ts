/**
 * Telling 3D model files apart by their first bytes (IMPORT-PIPELINE §2): binary and JSON glTF, OBJ and its
 * MTL, binary and ASCII FBX, binary and ASCII STL. Never by the name alone.
 */

export type ModelFormat = "glb" | "gltf" | "obj" | "fbx" | "stl";

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

/** The start of a file as text, if it looks like text (no NULs or control bytes but tabs and line ends). */
function asText(head: Uint8Array): string | null {
  let start = 0;
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) start = 3;
  for (let i = start; i < head.length; i++) {
    const b = head[i]!;
    if (b === 0 || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c)) return null;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(head.subarray(start));
}

/** OBJ statements; a file needs one of these to count as OBJ, unless its first bytes are all comments. */
const OBJ_LINE = /^(?:v|vt|vn|vp|f|l|p|o|g|s|mtllib|usemtl)\s/m;

/**
 * What kind of model file this is, from its first bytes (512 are plenty) and, for binary STL, the whole
 * file's size; "mtl" for an OBJ's material library. Null if it isn't one.
 *
 * An OBJ that starts with nothing but comments can't be told from other text, so `onlyComments` reports
 * that; the caller may go by the file's extension then.
 */
export function sniffModel(head: Uint8Array, size?: number): ModelFormat | "mtl" | null {
  if (ascii(head, 0, "glTF") && head[4] === 2) return "glb";
  if (ascii(head, 0, "Kaydara FBX Binary")) return "fbx";
  // Binary STL: an 80-byte header, then a triangle count that matches the file's size exactly.
  if (size !== undefined && head.length >= 84 && size >= 84) {
    const count = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(80, true);
    if (84 + count * 50 === size) return "stl";
  }
  const text = asText(head);
  if (text === null) return null;
  const trimmed = text.trimStart();
  if (trimmed.startsWith("; FBX")) return "fbx";
  if (/^solid\b/i.test(trimmed) && /\b(?:facet|endsolid)\b/i.test(trimmed)) return "stl";
  if (
    trimmed.startsWith("{") &&
    /"(?:asset|accessors|bufferViews|buffers|meshes|nodes|scenes?)"\s*:/.test(trimmed)
  )
    return "gltf";
  if (/^newmtl\s/m.test(text)) return "mtl";
  if (OBJ_LINE.test(text)) return "obj";
  return null;
}

/** True if text is nothing but `#` comments and blank lines (the start of many OBJ files). */
export function onlyComments(head: Uint8Array): boolean {
  const text = asText(head);
  if (text === null) return false;
  const lines = text.split(/\r?\n/);
  // The last line may be cut short.
  return lines.slice(0, -1).every((l) => !l.trim() || l.trimStart().startsWith("#")) && lines.length > 1;
}
