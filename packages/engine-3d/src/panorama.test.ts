import { describe, expect, it } from "vitest";
import {
  analysePanorama,
  clippedRgba,
  panoramaDirection,
  turnDirection,
  type PanoramaPixels,
} from "./panorama";

/** An even sky of radiance 1 over a darker ground, with an optional sun spot at (u, v). */
function panorama(
  width: number,
  height: number,
  sun?: { u: number; v: number; value: number },
): PanoramaPixels {
  const data = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 3;
      const v = y < height / 2 ? 1 : 0.2;
      data[k] = data[k + 1] = data[k + 2] = v;
    }
  if (sun) {
    const cx = Math.floor(sun.u * width);
    const cy = Math.floor((1 - sun.v) * height);
    for (let y = cy - 1; y <= cy + 1; y++)
      for (let x = cx - 1; x <= cx + 1; x++) {
        const k = (y * width + x) * 3;
        data[k] = data[k + 1] = data[k + 2] = sun.value;
      }
  }
  return { width, height, data };
}

const angle = (a: readonly number[], b: readonly number[]) =>
  Math.acos(Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!));

describe("panoramas", () => {
  it("maps panorama points to directions as Three's equirectangular lookup does", () => {
    expect(panoramaDirection(0.5, 1)[1]).toBeCloseTo(1);
    const [x, y, z] = panoramaDirection(0.5, 0.5);
    expect([x, y, z].map((v) => +v.toFixed(6))).toEqual([1, 0, 0]);
    // u = 0.75 is a quarter turn round, towards +z.
    expect(panoramaDirection(0.75, 0.5)[2]).toBeCloseTo(1);
  });

  it("turns directions about the vertical as Euler (0, turn, 0) does", () => {
    const d = turnDirection([1, 0, 0], Math.PI / 2);
    expect(d.map((v) => +v.toFixed(6))).toEqual([0, 0, -1]);
    expect(turnDirection([0, 1, 0], 1.2)[1]).toBe(1);
  });

  it("finds no sun in an even sky, which lights the ground with π", () => {
    const light = analysePanorama(panorama(128, 64));
    expect(light.sun).toBeNull();
    expect(light.clip).toBe(Infinity);
    expect(light.irradiance).toBeCloseTo(Math.PI, 1);
  });

  it("finds a bright sun and clips it, so the sky's light stays the sky's", () => {
    const at = { u: 0.3, v: 0.75, value: 1e5 };
    const light = analysePanorama(panorama(256, 128, at));
    expect(light.sun).not.toBeNull();
    expect(angle(light.sun!, panoramaDirection(at.u, at.v))).toBeLessThan(0.04);
    expect(light.clip).toBeCloseTo(24, 0);
    expect(light.irradiance).toBeGreaterThan(Math.PI * 0.95);
    expect(light.irradiance).toBeLessThan(Math.PI * 1.1);
  });

  it("ignores a bright spot below the horizon and one that hardly stands out", () => {
    expect(analysePanorama(panorama(128, 64, { u: 0.5, v: 0.25, value: 1e5 })).sun).toBeNull();
    expect(analysePanorama(panorama(128, 64, { u: 0.5, v: 0.8, value: 5 })).sun).toBeNull();
  });

  it("clips pixels to a level keeping their colour, bottom row first", () => {
    const image: PanoramaPixels = {
      width: 1,
      height: 2,
      data: new Float32Array([100, 50, 0, 0.5, 0.5, 0.5]),
    };
    const rgba = clippedRgba(image, 10);
    // The bottom row (0.5 grey) comes first.
    expect([...rgba.subarray(0, 4)]).toEqual([0.5, 0.5, 0.5, 1]);
    const [r, g, b] = rgba.subarray(4, 7);
    expect(0.2126 * r! + 0.7152 * g! + 0.0722 * b!).toBeCloseTo(10);
    expect(r! / g!).toBeCloseTo(2);
  });
});
