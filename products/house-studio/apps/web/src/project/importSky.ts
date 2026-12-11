import { decodeRgbe, encodeRgbe, HdrError, shrinkHdr, type HdrImage } from "@keystone/file-io";
import { ImportError } from "./importPicture";

/** Panoramas wider than this are scaled down: plenty for a sky behind a house, and an 8 MB asset at most. */
export const SKY_MAX_WIDTH = 2048;
/** HDRI files bigger than this are refused. */
export const SKY_MAX_BYTES = 400 * 1024 * 1024;

/** A sky panorama ready to keep: RGBE bytes and its size (ADR 0012). */
export interface SkyImport {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** What to call a sky from its file. */
export const skyName = (fileName: string): string =>
  fileName.replace(/\.[a-z0-9]{1,5}$/i, "").trim() || "Sky";

/**
 * Reads a Radiance `.hdr` or OpenEXR `.exr` panorama, scales it down to {@link SKY_MAX_WIDTH} if wider,
 * and writes it as RGBE. Throws {@link ImportError} for files that can't be a sky.
 */
export async function readSky(
  kind: "hdr" | "exr",
  file: { name: string; bytes: Uint8Array },
): Promise<SkyImport> {
  if (file.bytes.length > SKY_MAX_BYTES)
    throw new ImportError(`${file.name} is over 400 MB. Save a smaller copy (2K or 4K) and import that.`);
  let image: HdrImage;
  try {
    image = kind === "hdr" ? decodeRgbe(file.bytes) : await readExr(file.bytes);
  } catch (error) {
    if (error instanceof HdrError) throw new ImportError(`${file.name} couldn't be read. ${error.message}`);
    if (error instanceof ImportError) throw error;
    console.error("Couldn't read an HDRI", error);
    throw new ImportError(`${file.name} couldn't be read.`);
  }
  const ratio = image.width / image.height;
  if (ratio < 1.8 || ratio > 2.2)
    throw new ImportError(
      `${file.name} isn't a panorama: a sky picture is an equirectangular HDRI twice as wide as it is tall.`,
    );
  const small = shrinkHdr(image, SKY_MAX_WIDTH);
  return { name: skyName(file.name), bytes: encodeRgbe(small), width: small.width, height: small.height };
}

/** Reads an OpenEXR picture with Three's loader (loaded only now) as linear RGB, top row first. */
async function readExr(bytes: Uint8Array): Promise<HdrImage> {
  const [{ EXRLoader }, { FloatType }] = await Promise.all([
    import("three/addons/loaders/EXRLoader.js"),
    import("three"),
  ]);
  const loader = new EXRLoader();
  loader.setDataType(FloatType);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const parsed = loader.parse(buffer) as unknown as { width: number; height: number; data: Float32Array };
  const { width, height, data } = parsed;
  const channels = Math.round(data.length / (width * height));
  if (!(width > 0 && height > 0) || ![1, 2, 3, 4].includes(channels))
    throw new ImportError("This EXR's channels aren't a picture House Studio can use as a sky.");
  const rgb = new Float32Array(width * height * 3);
  // Three's loader puts the bottom row first; skies are kept top row first.
  for (let y = 0; y < height; y++) {
    const from = (height - 1 - y) * width;
    for (let x = 0; x < width; x++) {
      const s = (from + x) * channels;
      const o = (y * width + x) * 3;
      const r = data[s]!;
      rgb[o] = r;
      rgb[o + 1] = channels >= 3 ? data[s + 1]! : r;
      rgb[o + 2] = channels >= 3 ? data[s + 2]! : r;
    }
  }
  return { width, height, data: rgb };
}
