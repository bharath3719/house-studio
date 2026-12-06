import { describe, expect, it } from "vitest";
import {
  drawStep,
  formatAngle,
  formatArea,
  formatCoordinate,
  formatLength,
  parseAngle,
  parseLength,
  parseSegmentEntry,
  snap,
} from "./units";

describe("formatLength", () => {
  it.each([
    [1250, "1250 mm"],
    [1234.56, "1234.6 mm"],
    [-0.01, "0 mm"],
    [0, "0 mm"],
  ])("metric %d → %s", (mm, text) => expect(formatLength(mm, "metric")).toBe(text));

  it.each([
    [0, '0"'],
    [25.4, '1"'],
    [304.8, "1' 0\""],
    [1371.6, "4' 6\""],
    [1384.3, "4' 6 1/2\""],
    [298.45, '11 3/4"'],
    [3.175, '1/8"'],
    [-1371.6, "-4' 6\""],
  ])("imperial %d → %s", (mm, text) => expect(formatLength(mm, "imperial")).toBe(text));
});

describe("formatCoordinate", () => {
  it("shows metres in metric", () => expect(formatCoordinate(1250, "metric")).toBe("1.25 m"));
  it("shows feet and inches in imperial", () => expect(formatCoordinate(1371.6, "imperial")).toBe("4' 6\""));
});

describe("formatArea", () => {
  it("shows square metres to a tenth in metric", () =>
    expect(formatArea(4800 * 3800, "metric")).toBe("18.2 m²"));
  it("shows whole square feet in imperial", () =>
    expect(formatArea(3048 * 6096, "imperial")).toBe("200 ft²"));
});

describe("parseLength", () => {
  it.each([
    ["1200", 1200],
    ["1200 mm", 1200],
    ["120cm", 1200],
    ["1.2m", 1200],
    ["1.2 M", 1200],
    ["1,5 m", 1500],
    [".5m", 500],
    ["-300", -300],
    ["+40", 40],
  ])("metric %s → %d mm", (text, mm) => expect(parseLength(text, "metric")).toBeCloseTo(mm, 6));

  it.each([
    ["54", 54],
    ['54"', 54],
    ["4'", 48],
    ["4' 6\"", 54],
    ["4'6", 54],
    ["4'-6\"", 54],
    ["4ft 6in", 54],
    ["4 ft", 48],
    ['6 1/2"', 6.5],
    ['1/2"', 0.5],
    ["4' 6 1/2\"", 54.5],
    ["4′ 6″", 54],
    ["-2'", -24],
  ])("imperial %s → %d in", (text, inches) =>
    expect(parseLength(text, "imperial")).toBeCloseTo(inches * 25.4, 6),
  );

  it("lets explicit units cross systems", () => {
    expect(parseLength("1 m", "imperial")).toBe(1000);
    expect(parseLength("1'", "metric")).toBeCloseTo(304.8, 6);
  });

  it.each(["", "abc", '1/0"', "m", "4''", "1.2.3", "--4"])("rejects %j", (text) =>
    expect(parseLength(text, "metric")).toBeNull(),
  );

  it("round-trips formatted values", () => {
    for (const mm of [0, 10, 999.9, 4567.8, -1200]) {
      expect(parseLength(formatLength(mm, "metric"), "metric")).toBeCloseTo(mm, 1);
    }
    for (const mm of [0, 25.4, 1371.6, 1384.3, 3000]) {
      expect(parseLength(formatLength(mm, "imperial"), "imperial")).toBeCloseTo(mm, 0);
    }
  });
});

describe("angles", () => {
  it("formats radians as degrees", () => expect(formatAngle(Math.PI / 4)).toBe("45°"));
  it.each([
    ["45", 45],
    ["45°", 45],
    ["-90 deg", -90],
    ["12.5", 12.5],
  ])("parses %s", (text, deg) => expect(parseAngle(text)).toBeCloseTo((deg * Math.PI) / 180, 9));
  it("rejects junk", () => expect(parseAngle("north")).toBeNull());
});

describe("snap", () => {
  it("rounds to the step", () => {
    expect(snap(1234, 10)).toBe(1230);
    expect(snap(1235, 10)).toBe(1240);
    expect(snap(-4, 10)).toBe(0);
    expect(Object.is(snap(-4, 10), -0)).toBe(false);
  });
});

describe("drawStep", () => {
  it("is 50 mm in metric and 1 inch in imperial", () => {
    expect(drawStep("metric")).toBe(50);
    expect(drawStep("imperial")).toBe(25.4);
  });
});

describe("parseSegmentEntry", () => {
  it("reads a length in any unit", () => {
    expect(parseSegmentEntry("3.6m", "metric")).toEqual({ length: 3600, angle: null });
    expect(parseSegmentEntry("4000", "metric")).toEqual({ length: 4000, angle: null });
    expect(parseSegmentEntry(`12' 6"`, "imperial")?.length).toBeCloseTo(3810);
  });

  it("reads an optional angle after <", () => {
    const entry = parseSegmentEntry("4000<90", "metric");
    expect(entry?.length).toBe(4000);
    expect(entry?.angle).toBeCloseTo(Math.PI / 2);
    expect(parseSegmentEntry("2m < -45", "metric")?.angle).toBeCloseTo(-Math.PI / 4);
  });

  it("rejects nonsense, zero and negative lengths", () => {
    for (const text of ["", "abc", "0", "-200", "3m<", "3m<x", "1<2<3"]) {
      expect(parseSegmentEntry(text, "metric"), text).toBeNull();
    }
  });
});
