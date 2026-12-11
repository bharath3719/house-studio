import { describe, expect, it } from "vitest";
import { decodeRgbe, encodeRgbe, HdrError, shrinkHdr, sniffPanorama, type HdrImage } from "./hdr";

/** A gradient with a bright spot, like a sky with its sun. */
function sky(width: number, height: number): HdrImage {
  const data = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 3;
      data[k] = 0.2 + y / height;
      data[k + 1] = 0.4 + y / height;
      data[k + 2] = 1.2 - y / height / 2;
    }
  const sun = (2 * width + 5) * 3;
  data[sun] = data[sun + 1] = data[sun + 2] = 50000;
  return { width, height, data };
}

describe("RGBE", () => {
  it("round-trips a picture within RGBE's precision, run-length encoded", () => {
    const image = sky(64, 16);
    const bytes = encodeRgbe(image);
    expect(sniffPanorama(bytes)).toBe("hdr");
    // Rows start with the run-length marker.
    const text = new TextDecoder().decode(bytes.subarray(0, 80));
    expect(text).toContain("-Y 16 +X 64\n");
    const back = decodeRgbe(bytes);
    expect([back.width, back.height]).toEqual([64, 16]);
    // A pixel's channels share an exponent: each is within 1/128 of its brightest channel.
    for (let k = 0; k < image.data.length; k++) {
      const p = k - (k % 3);
      const top = Math.max(image.data[p]!, image.data[p + 1]!, image.data[p + 2]!);
      expect(Math.abs(back.data[k]! - image.data[k]!)).toBeLessThanOrEqual(top / 128 + 1e-6);
    }
    expect(back.data[(2 * 64 + 5) * 3]).toBeGreaterThan(49000);
    // Smooth rows compress: under 4 bytes a pixel.
    expect(bytes.length).toBeLessThan(64 * 16 * 4);
  });

  it("writes flat pixels for narrow pictures and reads them back", () => {
    const image = sky(4, 3);
    const back = decodeRgbe(encodeRgbe(image));
    expect(back.width).toBe(4);
    expect(back.data[0]).toBeCloseTo(image.data[0]!, 1);
  });

  it("reads pictures stored bottom row first", () => {
    const image = sky(16, 4);
    const bytes = encodeRgbe(image);
    const text = new TextDecoder().decode(bytes);
    const flipped = new TextEncoder().encode(text.replace("-Y 4 +X 16", "+Y 4 +X 16"));
    // Same bytes after the header, so the rows come back reversed.
    const header = text.indexOf("+X 16\n") + 6;
    const fixed = new Uint8Array([...flipped.subarray(0, header), ...bytes.subarray(header)]);
    const back = decodeRgbe(fixed);
    expect(back.data[0]).toBeCloseTo(decodeRgbe(bytes).data[3 * 16 * 3]!, 5);
  });

  it("refuses other files and damaged ones with a reason", () => {
    const reason = (bytes: Uint8Array) => {
      try {
        decodeRgbe(bytes);
        return null;
      } catch (error) {
        return error instanceof HdrError ? error.reason : "other";
      }
    };
    expect(reason(new TextEncoder().encode("hello"))).toBe("notHdr");
    const bytes = encodeRgbe(sky(32, 8));
    expect(reason(bytes.subarray(0, bytes.length - 40))).toBe("damaged");
    expect(reason(new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 1 +X 1\n"))).toBe(
      "unsupported",
    );
  });

  it("knows OpenEXR's magic number", () => {
    expect(sniffPanorama(new Uint8Array([0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0]))).toBe("exr");
    expect(sniffPanorama(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });

  it("shrinks by averaging whole areas, keeping the shape and the light", () => {
    const image = sky(64, 32);
    const small = shrinkHdr(image, 16);
    expect([small.width, small.height]).toEqual([16, 8]);
    const sum = (d: Float32Array) => d.reduce((a, b) => a + b, 0);
    expect(sum(small.data) * 16).toBeCloseTo(sum(image.data), -1);
    expect(shrinkHdr(image, 128)).toBe(image);
  });
});
