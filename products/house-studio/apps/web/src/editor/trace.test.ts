import { containsPoint, distance, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { inkMap, luminanceOf, traceAt, type InkMap } from "./trace";

/** A picture of dark polygons on paper, as luminance: `paper` may vary across it (uneven light). */
function picture(
  width: number,
  height: number,
  shapes: readonly (readonly Vec2[])[],
  paper: (x: number, y: number) => number = () => 255,
  ink = 20,
): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p: Vec2 = [x + 0.5, y + 0.5];
      out[y * width + x] = shapes.some((s) => containsPoint(s, p)) ? ink : paper(x, y);
    }
  }
  return out;
}

const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

/** A band `thickness` wide from `a` to `b` (centreline), as a polygon. */
function band(a: Vec2, b: Vec2, thickness: number): Vec2[] {
  const len = distance(a, b);
  const n: Vec2 = [(-(b[1] - a[1]) / len) * (thickness / 2), ((b[0] - a[0]) / len) * (thickness / 2)];
  return [
    [a[0] + n[0], a[1] + n[1]],
    [b[0] + n[0], b[1] + n[1]],
    [b[0] - n[0], b[1] - n[1]],
    [a[0] - n[0], a[1] - n[1]],
  ];
}

const map = (width: number, height: number, shapes: readonly (readonly Vec2[])[]): InkMap =>
  inkMap(picture(width, height, shapes), width, height);

const OPTIONS = { radius: 12, maxThickness: 60, minThickness: 5 };

const near = (actual: Vec2, expected: Vec2, tolerance = 1) => {
  expect(distance(actual, expected), `${actual.join(", ")} vs ${expected.join(", ")}`).toBeLessThanOrEqual(
    tolerance,
  );
};

describe("ink maps", () => {
  it("find ink against paper even in uneven light", () => {
    // Paper fades from white on the left to grey on the right, darker than the left's ink is light.
    const width = 400;
    const height = 200;
    const shade = (x: number) => Math.round(255 - (x / width) * 140);
    const lum = picture(width, height, [rect(20, 90, 380, 110)], shade, 0);
    // Ink on the right a little lighter, as a shadowed photo has it.
    for (let y = 90; y < 110; y++) for (let x = 300; x < 380; x++) lum[y * width + x] = 60;
    const m = inkMap(lum, width, height);
    const at = (x: number, y: number) => m.ink[y * width + x];
    expect(at(50, 100)).toBe(1);
    expect(at(350, 100)).toBe(1);
    expect(at(50, 50)).toBe(0);
    expect(at(390, 50)).toBe(0);
    expect(at(390, 150)).toBe(0);
  });

  it("fill pinholes in bands", () => {
    const width = 200;
    const height = 100;
    const lum = picture(width, height, [rect(20, 40, 180, 60)]);
    lum[50 * width + 100] = 255;
    expect(inkMap(lum, width, height).ink[50 * width + 100]).toBe(1);
  });

  it("read luminance from RGBA with transparency as paper", () => {
    const rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 255, 0, 0, 255]);
    expect([...luminanceOf(rgba)]).toEqual([0, 255, 255, 76]);
  });
});

describe("tracing walls", () => {
  const horizontal = band([100, 210], [500, 210], 20);

  it("snaps onto a band's centreline and measures it", () => {
    const hit = traceAt(map(600, 400, [horizontal]), [300, 204], OPTIONS)!;
    expect(hit.kind).toBe("centre");
    near(hit.point, [300, 210], 0.6);
    const [b] = hit.bands;
    expect(b!.thickness).toBeCloseTo(20, 0);
    expect(Math.abs(b!.dir[0])).toBeCloseTo(1, 3);
    expect(b!.hollow).toBe(false);
    const ends = [...b!.ends].sort((p, q) => p[0] - q[0]);
    near(ends[0]!, [100, 210]);
    near(ends[1]!, [500, 210]);
  });

  it("finds a band from just beside it, within the radius", () => {
    const m = map(600, 400, [horizontal]);
    near(traceAt(m, [300, 228], OPTIONS)!.point, [300, 210], 0.6);
    expect(traceAt(m, [300, 245], OPTIONS)).toBeNull();
  });

  it("snaps to the corner where two bands meet", () => {
    const m = map(600, 700, [horizontal, band([490, 200], [490, 600], 20)]);
    // In the overlap, beside it, and along the first band near its end.
    for (const p of [
      [492, 212],
      [478, 208],
      [490, 232],
    ] as Vec2[]) {
      const hit = traceAt(m, p, OPTIONS)!;
      expect(hit.kind, p.join(", ")).toBe("corner");
      near(hit.point, [490, 210]);
      expect(hit.bands).toHaveLength(2);
    }
  });

  it("finds a corner to a tenth of a pixel wherever in a pixel the pointer is", () => {
    const m = map(600, 700, [horizontal, band([490, 200], [490, 600], 20)]);
    for (const p of [
      [478.1, 208.1],
      [478.5, 208.5],
      [478.9, 208.9],
      [478.3, 207.7],
      [492.8, 212.2],
    ] as Vec2[])
      near(traceAt(m, p, OPTIONS)!.point, [490, 210], 0.1);
  });

  it("snaps to a T junction on the band it meets", () => {
    const m = map(600, 700, [horizontal, band([300, 220], [300, 600], 20)]);
    const hit = traceAt(m, [302, 236], OPTIONS)!;
    expect(hit.kind).toBe("corner");
    near(hit.point, [300, 210]);
  });

  it("snaps to a T junction from the band it meets, beside where the other ends", () => {
    const m = map(600, 700, [horizontal, band([300, 220], [300, 600], 20)]);
    for (const seed of [
      [306, 204],
      [312, 216],
      [289, 214],
    ] as Vec2[]) {
      const hit = traceAt(m, seed, OPTIONS)!;
      expect(hit.kind, `from ${seed}`).toBe("corner");
      near(hit.point, [300, 210]);
    }
    // Further along, it's the band's centreline.
    expect(traceAt(m, [200, 212], OPTIONS)!.kind).toBe("centre");
  });

  it("doesn't take a thin line ending on a band for a wall", () => {
    const m = map(600, 700, [horizontal, band([300, 220], [300, 400], 2)]);
    expect(traceAt(m, [303, 214], OPTIONS)!.kind).toBe("centre");
  });

  it("snaps to where two bands cross", () => {
    const m = map(600, 700, [horizontal, band([300, 20], [300, 600], 20)]);
    const hit = traceAt(m, [304, 214], OPTIONS)!;
    expect(hit.kind).toBe("corner");
    near(hit.point, [300, 210]);
  });

  it("snaps to the free end of a band, as at a door opening", () => {
    const hit = traceAt(map(600, 400, [horizontal]), [494, 213], OPTIONS)!;
    expect(hit.kind).toBe("end");
    near(hit.point, [500, 210]);
  });

  it("follows a band drawn at an angle", () => {
    const angle = (10 * Math.PI) / 180;
    const a: Vec2 = [100, 100];
    const b: Vec2 = [100 + 400 * Math.cos(angle), 100 + 400 * Math.sin(angle)];
    const hit = traceAt(map(600, 400, [band(a, b, 24)]), [300, 135], OPTIONS)!;
    expect(hit.kind).toBe("centre");
    const [found] = hit.bands;
    const foundAngle = Math.atan2(Math.abs(found!.dir[1]), Math.abs(found!.dir[0]));
    expect(Math.abs(foundAngle - angle)).toBeLessThan((0.3 * Math.PI) / 180);
    expect(found!.thickness).toBeGreaterThan(22);
    expect(found!.thickness).toBeLessThan(27);
    // On the true centreline.
    const t = ((hit.point[0] - a[0]) * Math.cos(angle) + (hit.point[1] - a[1]) * Math.sin(angle)) / 1;
    near(hit.point, [a[0] + t * Math.cos(angle), a[1] + t * Math.sin(angle)], 0.8);
  });

  it("makes a hollow wall of two parallel lines", () => {
    const m = map(600, 400, [rect(100, 200, 500, 202), rect(100, 222, 500, 224)]);
    const hit = traceAt(m, [300, 212], OPTIONS)!;
    expect(hit.kind).toBe("centre");
    near(hit.point, [300, 212], 0.8);
    expect(hit.bands[0]!.hollow).toBe(true);
    expect(hit.bands[0]!.thickness).toBeCloseTo(22, 0);
  });

  it("ignores lone lines, small marks and paper", () => {
    const m = map(600, 400, [rect(100, 200, 500, 202), rect(300, 300, 308, 308)]);
    // A lone thin line with nothing parallel nearby isn't a wall.
    expect(traceAt(m, [300, 201], OPTIONS)).toBeNull();
    expect(traceAt(m, [304, 304], OPTIONS)).toBeNull();
    expect(traceAt(m, [50, 50], OPTIONS)).toBeNull();
  });

  it("keeps working on a noisy photo-like band", () => {
    const width = 600;
    const height = 400;
    const lum = picture(width, height, [horizontal]);
    // Speckle: a fixed pseudo-random pattern of light and dark pixels.
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let i = 0; i < lum.length; i++) {
      const r = rand();
      if (r < 0.01) lum[i] = 255;
      else if (r < 0.015) lum[i] = 0;
    }
    const hit = traceAt(inkMap(lum, width, height), [250, 206], OPTIONS)!;
    expect(hit.kind).toBe("centre");
    near(hit.point, [250, 210], 1);
    expect(hit.bands[0]!.thickness).toBeCloseTo(20, -1);
  });
});
