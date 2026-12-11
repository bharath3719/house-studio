import { underlayName } from "../domain/underlays";
import type { PdfFile } from "./pdf";
import { BROWSER_IMAGES, mimeOf, sniff, SNIFF_BYTES, type FileKind } from "./sniff";

/**
 * Turning a dropped, pasted or picked file into a picture for an underlay (ADR 0010): images as they
 * are, PDF pages rendered to PNG. Decided by the file's first bytes, never its name alone.
 */

/** A picture ready to become an underlay. */
export interface Picture {
  name: string;
  /** The image to store: the file itself, or a rendering of it. */
  bytes: Uint8Array;
  pixels: [number, number];
  /** For a PDF page, mm of paper per pixel. */
  paper?: number;
}

/** Pictures larger than this on a side are scaled down once (GPU textures stop at 8192). */
export const PICTURE_MAX_PX = 8192;

/** A request to pick one of a PDF's pages; resolves the page (1-based) or null to cancel. */
export interface PagePick {
  readonly fileName: string;
  readonly pageCount: number;
  thumbnail(page: number): Promise<string>;
  readonly choose: (page: number | null) => void;
}

export class ImportError extends Error {
  override name = "ImportError";
}

/** Why a file kind can't become an underlay, in words for the user; null if it can. */
export function refusal(kind: FileKind, fileName: string): string | null {
  if (BROWSER_IMAGES.has(kind) || kind === "pdf") return null;
  if (kind === "heic")
    return `${fileName} is a HEIC photo, which browsers can't open yet. Export it as JPEG first.`;
  if (kind === "tiff")
    return `${fileName} is a TIFF, which browsers can't open. Export it as PNG or PDF first.`;
  if (kind === "dxfBinary") return `${fileName} is a binary DXF. Save it as an ASCII DXF and import that.`;
  if (kind === "mtl") return `${fileName} is an OBJ's materials. Import it together with its OBJ.`;
  return `${fileName} isn't a file House Studio can import (pictures, PDF, DXF, GLB, glTF, OBJ, FBX, STL, HDR or EXR).`;
}

async function decodeSize(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob);
  } catch {
    throw new ImportError("This image is damaged or in a form the browser can't decode.");
  }
}

/** Scales a picture down so neither side is over {@link PICTURE_MAX_PX}, keeping JPEG as JPEG. */
async function shrink(
  bitmap: ImageBitmap,
  kind: FileKind,
): Promise<{ bytes: Uint8Array; pixels: [number, number] }> {
  const k = PICTURE_MAX_PX / Math.max(bitmap.width, bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * k));
  const height = Math.max(1, Math.round(bitmap.height * k));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  const blob = await canvas.convertToBlob(
    kind === "jpeg" ? { type: "image/jpeg", quality: 0.92 } : { type: "image/png" },
  );
  return { bytes: new Uint8Array(await blob.arrayBuffer()), pixels: [width, height] };
}

/**
 * Reads a file as a picture: an image as it is (scaled down only if huge), or a PDF's page, asking
 * `pickPage` which one when there are several. Resolves null if the user cancels the page pick.
 * Throws {@link ImportError} with a message for the user.
 */
export async function readPicture(
  file: { name: string; bytes: Uint8Array },
  pickPage: (request: Omit<PagePick, "choose">) => Promise<number | null>,
): Promise<Picture | null> {
  const kind = sniff(file.bytes.subarray(0, SNIFF_BYTES));
  const refused = refusal(kind, file.name);
  if (refused) throw new ImportError(refused);
  if (kind === "pdf") return readPdfPage(file, pickPage);

  const bitmap = await decodeSize(new Blob([new Uint8Array(file.bytes)], { type: mimeOf(kind) }));
  try {
    const big = Math.max(bitmap.width, bitmap.height) > PICTURE_MAX_PX;
    const { bytes, pixels } = big
      ? await shrink(bitmap, kind)
      : { bytes: file.bytes, pixels: [bitmap.width, bitmap.height] as [number, number] };
    return { name: underlayName(file.name), bytes, pixels };
  } finally {
    bitmap.close();
  }
}

async function readPdfPage(
  file: { name: string; bytes: Uint8Array },
  pickPage: (request: Omit<PagePick, "choose">) => Promise<number | null>,
): Promise<Picture | null> {
  let pdf: PdfFile;
  try {
    const { openPdf } = await import("./pdf");
    pdf = await openPdf(file.bytes);
  } catch (error) {
    console.error("PDF open failed", error);
    const locked = error instanceof Error && error.name === "PasswordException";
    throw new ImportError(
      locked
        ? `${file.name} is password-protected. Save a copy without a password first.`
        : `${file.name} couldn't be read as a PDF.`,
    );
  }
  try {
    const page =
      pdf.pageCount === 1
        ? 1
        : await pickPage({
            fileName: file.name,
            pageCount: pdf.pageCount,
            thumbnail: (n) => pdf.thumbnail(n, 180),
          });
    if (page === null) return null;
    const rendered = await pdf.render(page);
    return {
      name: underlayName(file.name, { number: page, of: pdf.pageCount }),
      bytes: rendered.bytes,
      pixels: rendered.pixels,
      paper: rendered.paper,
    };
  } finally {
    await pdf.close();
  }
}
