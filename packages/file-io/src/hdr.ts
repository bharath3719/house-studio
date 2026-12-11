/**
 * Radiance RGBE (`.hdr`) pictures: high dynamic range panoramas for skies (ADR 0012). Reading handles flat
 * and run-length encoded scanlines; writing run-length encodes them. Pixels are linear RGB floats, three
 * per pixel, top row first.
 */

/** A linear-light picture: `data` holds r, g, b for each pixel, rows from the top. */
export interface HdrImage {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

export type HdrErrorReason = "notHdr" | "unsupported" | "damaged";

export class HdrError extends Error {
  override name = "HdrError";
  constructor(
    readonly reason: HdrErrorReason,
    message: string,
  ) {
    super(message);
  }
}

const startsWith = (bytes: Uint8Array, text: string) =>
  [...text].every((c, i) => bytes[i] === c.charCodeAt(0));

/** What kind of HDR picture a file is from its first bytes: Radiance RGBE, OpenEXR, or neither. */
export function sniffPanorama(head: Uint8Array): "hdr" | "exr" | null {
  if (startsWith(head, "#?RADIANCE") || startsWith(head, "#?RGBE")) return "hdr";
  if (head[0] === 0x76 && head[1] === 0x2f && head[2] === 0x31 && head[3] === 0x01) return "exr";
  return null;
}

/** Reads a Radiance `.hdr` file. Throws {@link HdrError} with a reason. */
export function decodeRgbe(bytes: Uint8Array): HdrImage {
  if (sniffPanorama(bytes) !== "hdr") throw new HdrError("notHdr", "Not a Radiance HDR file.");
  let at = 0;
  const line = (): string | null => {
    const start = at;
    while (at < bytes.length && bytes[at] !== 0x0a) at++;
    if (at >= bytes.length) return null;
    const text = String.fromCharCode(...bytes.subarray(start, Math.min(at, start + 200)));
    at++;
    return text;
  };
  let format = "32-bit_rle_rgbe";
  for (;;) {
    const text = line();
    if (text === null) throw new HdrError("damaged", "The file ends inside its header.");
    if (text.trim() === "") break;
    const m = /^FORMAT=(.+)$/.exec(text.trim());
    if (m) format = m[1]!;
  }
  if (format !== "32-bit_rle_rgbe")
    throw new HdrError("unsupported", `HDR pixels in ${format} aren't supported; save it as RGBE.`);
  const size = line();
  const m = size ? /^([-+])Y\s+(\d+)\s+\+X\s+(\d+)\s*$/.exec(size.trim()) : null;
  if (!m)
    throw new HdrError("unsupported", "Only HDR files stored row by row, left to right, are supported.");
  const height = Number(m[2]);
  const width = Number(m[3]);
  const bottomUp = m[1] === "+";
  if (!(width > 0 && height > 0 && width * height <= 64 * 1024 * 1024))
    throw new HdrError("damaged", "The picture's size is missing or too big.");

  const data = new Float32Array(width * height * 3);
  const row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    at = readScanline(bytes, at, row, width);
    const out = (bottomUp ? height - 1 - y : y) * width * 3;
    for (let x = 0; x < width; x++) {
      const e = row[x * 4 + 3]!;
      if (e === 0) continue;
      const f = Math.pow(2, e - 136);
      data[out + x * 3] = row[x * 4]! * f;
      data[out + x * 3 + 1] = row[x * 4 + 1]! * f;
      data[out + x * 3 + 2] = row[x * 4 + 2]! * f;
    }
  }
  return { width, height, data };
}

/** Reads one scanline of RGBE pixels into `row` (r, g, b, e per pixel); returns where the next starts. */
function readScanline(bytes: Uint8Array, at: number, row: Uint8Array, width: number): number {
  const damaged = () => new HdrError("damaged", "The picture's pixels are cut short or damaged.");
  const rle =
    width >= 8 && width < 32768 && bytes[at] === 2 && bytes[at + 1] === 2 && !(bytes[at + 2]! & 0x80);
  if (!rle) {
    if (at + width * 4 > bytes.length) throw damaged();
    row.set(bytes.subarray(at, at + width * 4));
    return at + width * 4;
  }
  if (((bytes[at + 2]! << 8) | bytes[at + 3]!) !== width) throw damaged();
  at += 4;
  for (let channel = 0; channel < 4; channel++) {
    let x = 0;
    while (x < width) {
      if (at >= bytes.length) throw damaged();
      let count = bytes[at++]!;
      if (count > 128) {
        count -= 128;
        if (x + count > width || at >= bytes.length) throw damaged();
        const value = bytes[at++]!;
        for (let k = 0; k < count; k++) row[x++ * 4 + channel] = value;
      } else {
        if (count === 0 || x + count > width || at + count > bytes.length) throw damaged();
        for (let k = 0; k < count; k++) row[x++ * 4 + channel] = bytes[at++]!;
      }
    }
  }
  return at;
}

/** Writes a picture as a Radiance `.hdr` file with run-length encoded scanlines. */
export function encodeRgbe(image: HdrImage): Uint8Array {
  const { width, height, data } = image;
  const header = new TextEncoder().encode(
    `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\nSOFTWARE=Keystone\n\n-Y ${height} +X ${width}\n`,
  );
  const chunks: Uint8Array[] = [header];
  const row = new Uint8Array(width * 4);
  const rle = width >= 8 && width < 32768;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 3;
      toRgbe(data[k]!, data[k + 1]!, data[k + 2]!, row, x * 4);
    }
    if (!rle) {
      chunks.push(row.slice());
      continue;
    }
    const out: number[] = [2, 2, width >> 8, width & 255];
    const channel = new Uint8Array(width);
    for (let c = 0; c < 4; c++) {
      for (let x = 0; x < width; x++) channel[x] = row[x * 4 + c]!;
      encodeRuns(channel, out);
    }
    chunks.push(Uint8Array.from(out));
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return bytes;
}

/** One pixel as shared-exponent RGBE bytes. */
function toRgbe(r: number, g: number, b: number, out: Uint8Array, at: number): void {
  const v = Math.max(r, g, b);
  if (!(v > 1e-32)) {
    out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0;
    return;
  }
  const e = Math.ceil(Math.log2(v) + 1e-9);
  // v / 2^e is in [0.5, 1); 256 / 2^e scales the largest channel into 128..255.
  const scale = Math.pow(2, 8 - e);
  out[at] = Math.min(255, Math.max(0, Math.floor(r * scale)));
  out[at + 1] = Math.min(255, Math.max(0, Math.floor(g * scale)));
  out[at + 2] = Math.min(255, Math.max(0, Math.floor(b * scale)));
  out[at + 3] = Math.min(255, Math.max(1, e + 128));
}

/** Run-length encodes one channel of a scanline: runs of 4 or more as (128 + n, value), the rest literally. */
function encodeRuns(data: Uint8Array, out: number[]): void {
  const n = data.length;
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 127 && data[i + run] === data[i]) run++;
    if (run >= 4) {
      out.push(128 + run, data[i]!);
      i += run;
      continue;
    }
    const start = i;
    let length = 0;
    while (i < n && length < 128) {
      let ahead = 1;
      while (i + ahead < n && ahead < 4 && data[i + ahead] === data[i]) ahead++;
      if (ahead >= 4) break;
      i++;
      length++;
    }
    out.push(length);
    for (let k = start; k < start + length; k++) out.push(data[k]!);
  }
}

/**
 * Scales a picture down by whole-pixel area averaging so it's at most `maxWidth` wide (keeping its shape);
 * returns it unchanged if it's already that small.
 */
export function shrinkHdr(image: HdrImage, maxWidth: number): HdrImage {
  if (image.width <= maxWidth) return image;
  const k = maxWidth / image.width;
  const width = maxWidth;
  const height = Math.max(1, Math.round(image.height * k));
  const data = new Float32Array(width * height * 3);
  const sx = image.width / width;
  const sy = image.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const s = (yy * image.width + xx) * 3;
          r += image.data[s]!;
          g += image.data[s + 1]!;
          b += image.data[s + 2]!;
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 3;
      data[o] = r / n;
      data[o + 1] = g / n;
      data[o + 2] = b / n;
    }
  }
  return { width, height, data };
}
