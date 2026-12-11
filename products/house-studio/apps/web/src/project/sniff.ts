import { sniffDxf, sniffModel, sniffPanorama } from "@keystone/file-io";

/**
 * What a file is, decided from its first bytes (magic numbers), never from its name alone (IMPORT-PIPELINE §2).
 */
export type FileKind =
  | "png"
  | "jpeg"
  | "webp"
  | "gif"
  | "bmp"
  | "avif"
  | "pdf"
  | "heic"
  | "tiff"
  | "hsproj"
  | "dxf"
  | "dxfBinary"
  | "glb"
  | "gltf"
  | "obj"
  | "mtl"
  | "fbx"
  | "stl"
  | "hdr"
  | "exr"
  | "unknown";

/** 3D model formats House Studio imports (ADR 0012). */
export const MODEL_KINDS: ReadonlySet<FileKind> = new Set(["glb", "gltf", "obj", "fbx", "stl"]);
/** Model kinds, narrowed. */
export const isModelKind = (kind: FileKind): kind is "glb" | "gltf" | "obj" | "fbx" | "stl" =>
  MODEL_KINDS.has(kind);

/** Images every browser House Studio runs in can decode. */
export const BROWSER_IMAGES: ReadonlySet<FileKind> = new Set(["png", "jpeg", "webp", "gif", "bmp", "avif"]);

const MIME: Partial<Record<FileKind, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif",
  pdf: "application/pdf",
};

/** The media type of a file kind the browser can show, e.g. "image/png". */
export const mimeOf = (kind: FileKind): string => MIME[kind] ?? "application/octet-stream";

const startsWith = (bytes: Uint8Array, at: number, values: readonly number[]) =>
  values.every((v, i) => bytes[at + i] === v);
const ascii = (bytes: Uint8Array, at: number, text: string) =>
  startsWith(
    bytes,
    at,
    [...text].map((c) => c.charCodeAt(0)),
  );

/** How many first bytes {@link sniff} wants: a DXF may start with comments. */
export const SNIFF_BYTES = 512;

/**
 * Identifies a file by its first bytes ({@link SNIFF_BYTES} of them). `size`, the whole file's, tells binary
 * STL files apart.
 */
export function sniff(head: Uint8Array, size?: number): FileKind {
  if (startsWith(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(head, 0, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(head, 0, "RIFF") && ascii(head, 8, "WEBP")) return "webp";
  if (ascii(head, 0, "GIF87a") || ascii(head, 0, "GIF89a")) return "gif";
  if (ascii(head, 0, "BM") && head.length >= 14) return "bmp";
  if (ascii(head, 0, "%PDF-")) return "pdf";
  if (startsWith(head, 0, [0x49, 0x49, 0x2a, 0x00]) || startsWith(head, 0, [0x4d, 0x4d, 0x00, 0x2a]))
    return "tiff";
  // ISO base media files ("....ftyp<brand>"): AVIF and HEIC photos.
  if (ascii(head, 4, "ftyp")) {
    const brand = String.fromCharCode(...head.subarray(8, 12));
    if (brand === "avif" || brand === "avis") return "avif";
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand)) return "heic";
  }
  if (startsWith(head, 0, [0x50, 0x4b, 0x03, 0x04])) return "hsproj";
  const panorama = sniffPanorama(head);
  if (panorama) return panorama;
  const dxf = sniffDxf(head);
  if (dxf) return dxf === "binary" ? "dxfBinary" : "dxf";
  return sniffModel(head, size) ?? "unknown";
}

/** Whether a file's bytes are already compressed, so zipping them again gains nothing. */
export function isCompressed(bytes: Uint8Array): boolean {
  const kind = sniff(bytes.subarray(0, SNIFF_BYTES));
  return (
    kind === "png" ||
    kind === "jpeg" ||
    kind === "webp" ||
    kind === "gif" ||
    kind === "avif" ||
    kind === "heic"
  );
}
