import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { measureDimension, scaleFromDimensions } from "./dimensionScale";
import { GLYPHS } from "./glyphs";
import { readLettering } from "./lettering";
import { numberedName, roomPhrases } from "./roomNames";

/**
 * Plans lettered for the tests: characters drawn from the stroke letterforms (an I and the marks drawn
 * plainly), lines drawn as thick segments, in a picture's luminance (paper 255, ink 0).
 */
class Sheet {
  readonly luminance: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.luminance = new Uint8Array(width * height).fill(255);
  }

  /** A segment `r` px either side of its centreline. */
  line(a: Vec2, b: Vec2, r = 1.2): void {
    const [x0, x1] = [Math.floor(Math.min(a[0], b[0]) - r), Math.ceil(Math.max(a[0], b[0]) + r)];
    const [y0, y1] = [Math.floor(Math.min(a[1], b[1]) - r), Math.ceil(Math.max(a[1], b[1]) + r)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    for (let y = Math.max(0, y0); y <= Math.min(this.height - 1, y1); y++)
      for (let x = Math.max(0, x0); x <= Math.min(this.width - 1, x1); x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const t = len ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len)) : 0;
        if (Math.hypot(a[0] + dx * t - px, a[1] + dy * t - py) <= r) this.luminance[y * this.width + x] = 0;
      }
  }

  /**
   * Lettering `h` px tall from `at` (the top of its first capital), reading along the page, up it or down it;
   * `gap` is the space between characters as a share of `h`. Returns its length along its reading direction.
   */
  text(text: string, at: Vec2, h: number, reading: "along" | "up" | "down" = "along", gap = 0.3): number {
    const k = h / 10;
    const put = (u: number, v: number): Vec2 =>
      reading === "along"
        ? [at[0] + u, at[1] + v]
        : reading === "up"
          ? [at[0] + v, at[1] - u]
          : [at[0] - v, at[1] + u];
    const stroke = (points: readonly (readonly [number, number])[], u: number) => {
      for (let i = 1; i < points.length; i++)
        this.line(put(u + points[i - 1]![0], points[i - 1]![1]), put(u + points[i]![0], points[i]![1]));
    };
    let u = 0;
    for (const ch of text) {
      if (ch === " ") {
        u += 0.7 * h;
        continue;
      }
      if (ch === "'" || ch === '"') {
        const marks = ch === "'" ? [0] : [0, 0.22 * h];
        for (const m of marks)
          stroke(
            [
              [m, 0],
              [m, 0.35 * h],
            ],
            u,
          );
        u += (ch === "'" ? 0.15 : 0.37) * h + gap * h;
        continue;
      }
      if (ch === "-") {
        stroke(
          [
            [0, 0.5 * h],
            [0.4 * h, 0.5 * h],
          ],
          u,
        );
        u += 0.4 * h + gap * h;
        continue;
      }
      if (ch === "I") {
        stroke(
          [
            [0, 0],
            [0, h],
          ],
          u,
        );
        u += gap * h;
        continue;
      }
      const glyph = GLYPHS.find((g) => g.char === ch)!;
      for (const s of glyph.strokes)
        stroke(
          s.map(([x, y]) => [x * k, y * k] as const),
          u,
        );
      u += glyph.width * k + gap * h;
    }
    return u - gap * h;
  }

  /**
   * A dimension along x from `x0` to `x1` on the line at `y`: extension lines with ticks at its ends, and its
   * text `h` px tall above the middle of the line.
   */
  dimension(text: string, x0: number, x1: number, y: number, h: number, { ticks = true } = {}): void {
    this.line([x0, y], [x1, y], 0.8);
    for (const x of [x0, x1]) {
      this.line([x, y - 1.5 * h], [x, y + 0.5 * h], 0.8);
      if (ticks) this.line([x - 0.3 * h, y + 0.3 * h], [x + 0.3 * h, y - 0.3 * h], 1);
    }
    const length = new Sheet(1, 1).text(text, [0, 0], h);
    // The line is broken round its text.
    const from = (x0 + x1 - length) / 2;
    this.text(text, [from, y - 1.35 * h], h);
  }

  /** A dimension along y from `y0` to `y1` on the line at `x`, lettered up the page beside it. */
  dimensionUp(text: string, y0: number, y1: number, x: number, h: number): void {
    this.line([x, y0], [x, y1], 0.8);
    for (const y of [y0, y1]) {
      this.line([x - 1.5 * h, y], [x + 0.5 * h, y], 0.8);
      this.line([x - 0.3 * h, y + 0.3 * h], [x + 0.3 * h, y - 0.3 * h], 1);
    }
    const length = new Sheet(1, 1).text(text, [0, 0], h, "up");
    this.text(text, [x - 1.35 * h, (y0 + y1 + length) / 2], h, "up");
  }

  /** Ink, as the ink map has it. */
  ink(): Uint8Array {
    return this.luminance.map((l) => (l < 128 ? 1 : 0));
  }
}

const H = 20;

describe("readLettering", () => {
  it("reads dimension strings in feet and inches, with their marks", () => {
    const sheet = new Sheet(700, 200);
    sheet.text(`12'-6"`, [40, 40], H);
    sheet.text(`28'`, [300, 40], H);
    sheet.text(`3'-0 1/2"`, [420, 40], H);
    const { dimensions } = readLettering(sheet.luminance, sheet.width, sheet.height);
    const read = dimensions.map((d) => [d.text, Math.round(d.mm * 10) / 10, d.units, d.along]);
    expect(read).toEqual(
      expect.arrayContaining([
        [`12'-6"`, 3810, "imperial", "x"],
        [`28'`, 8534.4, "imperial", "x"],
        [`3'-0 1/2"`, 927.1, "imperial", "x"],
      ]),
    );
    for (const d of dimensions) {
      expect(d.height).toBeGreaterThanOrEqual(H - 2);
      expect(d.confidence).toBeGreaterThan(0.5);
    }
  });

  it("reads millimetres", () => {
    const sheet = new Sheet(400, 120);
    sheet.text("3600", [40, 40], H);
    const { dimensions } = readLettering(sheet.luminance, sheet.width, sheet.height);
    expect(dimensions.map((d) => [d.text, d.mm, d.units])).toEqual([["3600", 3600, "metric"]]);
  });

  it("reads dimensions lettered up the page as running along y", () => {
    const sheet = new Sheet(200, 400);
    sheet.text(`14'-0"`, [60, 320], H, "up");
    const { dimensions } = readLettering(sheet.luminance, sheet.width, sheet.height);
    expect(dimensions.map((d) => [d.text, d.along])).toEqual([[`14'-0"`, "y"]]);
  });

  it("reads digits a scan's blur has joined", () => {
    const sheet = new Sheet(300, 120);
    // The 3 and the 8 touch: their strokes overlap by a pixel.
    const digits = sheet.text(`38`, [40, 40], H, "along", 0.06);
    sheet.text(`'`, [40 + digits + 0.3 * H, 40], H);
    const { dimensions } = readLettering(sheet.luminance, sheet.width, sheet.height);
    expect(dimensions.map((d) => d.text)).toEqual([`38'`]);
  });

  it("reads room names, of one word or two, and over two lines", () => {
    const sheet = new Sheet(900, 300);
    sheet.text("LIVING ROOM", [40, 40], H);
    sheet.text("KITCHEN", [500, 40], H);
    sheet.text("DINING", [40, 160], H);
    sheet.text("ROOM", [60, 160 + H + 8], H);
    sheet.text("CLO", [500, 160], H);
    const { rooms, dimensions } = readLettering(sheet.luminance, sheet.width, sheet.height);
    expect(dimensions).toEqual([]);
    expect(rooms.map((r) => [r.name, r.text]).sort()).toEqual([
      ["Closet", "CLO"],
      ["Dining room", "DINING ROOM"],
      ["Kitchen", "KITCHEN"],
      ["Living room", "LIVING ROOM"],
    ]);
    const living = rooms.find((r) => r.name === "Living room")!;
    // Its middle, in the picture's pixels.
    expect(living.at[1]).toBeCloseTo(40 + H / 2, -1);
    expect(living.box[0]).toBeLessThanOrEqual(42);
  });

  it("reads nothing in a picture with no lettering", () => {
    const sheet = new Sheet(400, 400);
    sheet.line([20, 20], [380, 20], 4);
    sheet.line([20, 20], [20, 380], 4);
    for (let i = 0; i < 12; i++) sheet.line([60 + i * 25, 100], [80 + i * 25, 300], 1.5);
    expect(readLettering(sheet.luminance, sheet.width, sheet.height)).toMatchObject({
      dimensions: [],
      rooms: [],
    });
  });
});

describe("roomPhrases", () => {
  it("takes the longest phrase first", () => {
    expect(roomPhrases(["LIVING", "ROOM", "BED", "ROOM", "HALL"])).toEqual([
      { name: "Living room", from: 0, to: 1 },
      { name: "Bedroom", from: 2, to: 3 },
      { name: "Hall", from: 4, to: 4 },
    ]);
    expect(roomPhrases(["HEATER", "ROOM"])).toEqual([]);
  });

  it("numbers rooms but not closets", () => {
    expect(numberedName("Bedroom")).toBe(true);
    expect(numberedName("Closet")).toBe(false);
  });
});

describe("the scale from dimensions", () => {
  // 12 mm to a pixel: 12'-0" (3657.6 mm) is 304.8 px, 8'-0" is 203.2 px, 4'-0" is 101.6 px.
  const MM = 12;
  const px = (feet: number) => (feet * 304.8) / MM;

  it("measures a dimension between the extension lines at its ends", () => {
    const sheet = new Sheet(500, 200);
    sheet.dimension(`12'-0"`, 60, 60 + px(12), 120, H);
    const lettering = readLettering(sheet.luminance, sheet.width, sheet.height);
    const [dim] = lettering.dimensions;
    expect(dim?.text).toBe(`12'-0"`);
    const measures = measureDimension(sheet.ink(), sheet.width, sheet.height, dim!, lettering.boxes);
    const best = measures.reduce((a, b) => (b.weight > a.weight ? b : a));
    expect(best.mmPerPx).toBeCloseTo(MM, 0);
    expect(best.from[0]).toBeCloseTo(60, -1);
    expect(best.to[0]).toBeCloseTo(60 + px(12), -1);
  });

  it("reads the scale most dimensions agree on, along and up the page", () => {
    const sheet = new Sheet(700, 700);
    sheet.dimension(`12'-0"`, 60, 60 + px(12), 120, H);
    sheet.dimension(`8'-0"`, 60 + px(12), 60 + px(20), 120, H);
    sheet.dimensionUp(`14'-0"`, 160, 160 + px(14), 640, H);
    const lettering = readLettering(sheet.luminance, sheet.width, sheet.height);
    const scale = scaleFromDimensions(sheet.ink(), sheet.width, sheet.height, lettering);
    expect(scale).not.toBeNull();
    expect(scale!.mmPerPx).toBeGreaterThan(MM * 0.985);
    expect(scale!.mmPerPx).toBeLessThan(MM * 1.015);
    expect(scale!.dimensions.map((d) => d.text).sort()).toEqual([`12'-0"`, `14'-0"`, `8'-0"`]);
  });

  it("leaves out a dimension that doesn't agree, and reads none from one dimension alone", () => {
    const sheet = new Sheet(700, 400);
    sheet.dimension(`12'-0"`, 60, 60 + px(12), 120, H);
    sheet.dimension(`8'-0"`, 60 + px(12), 60 + px(20), 120, H);
    // Lettered wrong: 6' over 4' of line.
    sheet.dimension(`6'-0"`, 60, 60 + px(4), 300, H);
    const lettering = readLettering(sheet.luminance, sheet.width, sheet.height);
    const scale = scaleFromDimensions(sheet.ink(), sheet.width, sheet.height, lettering);
    expect(scale!.mmPerPx).toBeCloseTo(MM, 0);
    expect(scale!.dimensions.map((d) => d.text).sort()).toEqual([`12'-0"`, `8'-0"`]);

    const one = new Sheet(500, 200);
    one.dimension(`12'-0"`, 60, 60 + px(12), 120, H);
    expect(
      scaleFromDimensions(one.ink(), one.width, one.height, readLettering(one.luminance, 500, 200)),
    ).toBeNull();
  });

  it("reads no scale at which the lettering wouldn't be lettering-sized", () => {
    // 40' over 100 px is 122 mm to a pixel: lettering 20 px tall would be 2.4 m tall.
    const sheet = new Sheet(400, 300);
    sheet.dimension(`40'`, 60, 160, 120, H);
    sheet.dimension(`40'`, 60, 160, 240, H);
    const lettering = readLettering(sheet.luminance, sheet.width, sheet.height);
    expect(lettering.dimensions.map((d) => d.text)).toEqual([`40'`, `40'`]);
    expect(scaleFromDimensions(sheet.ink(), sheet.width, sheet.height, lettering)).toBeNull();
  });
});
