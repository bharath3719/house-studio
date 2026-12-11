import type { PdfItem, PdfPath, PdfText } from "@keystone/file-io";
import type { Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { dimensionGeometry } from "../domain/dimensions";
import { resolveOpenings, type OpeningCut } from "../domain/openings";
import { buildPlanDrawing, type PlanDrawing, type PlanItem } from "../domain/planDrawing";
import { createOpening, createWall, type WallEntity } from "../domain/schema";
import { solveWalls } from "../domain/walls";
import {
  dimensionText,
  layoutSheets,
  PAPERS,
  scaleBar,
  scaleLabel,
  SHEET_DEFAULTS,
  type SheetContext,
  type SheetLevel,
  type SheetOptions,
} from "./planSheet";

/** Walls around a w × h box on their centrelines, with a door in the first. */
function house(w: number, h: number): PlanDrawing {
  const corners: Vec2[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const walls: WallEntity[] = corners.map((start, i) =>
    createWall({ id: `w${i + 1}`, start, end: corners[(i + 1) % 4]!, thickness: 200, height: 2700 }),
  );
  const openings = [
    createOpening({
      id: "o1",
      host: "w1",
      typeId: "door-single",
      offset: 1500,
      width: 900,
      height: 2100,
      sill: 0,
    }),
  ];
  const outlines = solveWalls(walls);
  const cuts = new Map<string, OpeningCut>();
  for (const wall of walls) {
    const hosted = openings.filter((o) => o.host === wall.id);
    for (const cut of resolveOpenings(wall, outlines.get(wall.id)!, hosted).cuts) cuts.set(cut.id, cut);
  }
  return buildPlanDrawing({
    walls,
    outlines,
    openings,
    cuts,
    rooms: [{ id: "r1", polygon: corners }],
    blocks: [],
  });
}

const extra = (items: PlanItem[], drawing: PlanDrawing): PlanDrawing => ({
  ...drawing,
  items: [...drawing.items, ...items],
});

const level = (name: string, drawing: PlanDrawing, more: Partial<SheetLevel> = {}): SheetLevel => ({
  name,
  drawing,
  rooms: [{ name: "Living room", area: 30_000_000, label: [3000, 2500] }],
  dimensions: [dimensionGeometry({ angle: 0, offset: -1200 }, [0, 0], [6000, 0])],
  ...more,
});

const context: SheetContext = {
  project: "Lake House",
  units: "metric",
  date: "11 December 2026",
  northTurn: 0,
};
const options = (o: Partial<SheetOptions> = {}): SheetOptions => ({ ...SHEET_DEFAULTS, paper: "a3", ...o });

const texts = (items: readonly PdfItem[]) =>
  items.filter((i): i is PdfText => i.kind === "text").map((t) => t.text);
const paths = (items: readonly PdfItem[]) => items.filter((i): i is PdfPath => i.kind === "path");

describe("layoutSheets", () => {
  it("picks the largest standard scale that fits, turning the paper to suit the plan", () => {
    const sheets = layoutSheets([level("Ground floor", house(12_000, 5000))], options(), context);
    expect(sheets.landscape).toBe(true);
    // A3 landscape leaves about 380 mm across: 12.4 m of house fits at 1:50 but not 1:25.
    expect(sheets.scale).toBe(50);
    expect(sheets.fits).toBe(true);
    expect([sheets.pages[0]!.width, sheets.pages[0]!.height]).toEqual([420, 297]);

    const tall = layoutSheets([level("Ground floor", house(5000, 12_000))], options(), context);
    expect(tall.landscape).toBe(false);
    expect(tall.scale).toBe(50);
  });

  it("keeps an orientation or a scale it is given", () => {
    // 14.2 m of house fits A3 landscape at 1:50, but portrait only at 1:75.
    const portrait = layoutSheets(
      [level("G", house(14_000, 5000))],
      options({ orientation: "portrait" }),
      context,
    );
    expect(portrait.landscape).toBe(false);
    expect(portrait.scale).toBe(75);
    const fixed = layoutSheets([level("G", house(12_000, 5000))], options({ scale: 100 }), context);
    expect(fixed.scale).toBe(100);
    // At 1:20 the house runs off the paper.
    expect(layoutSheets([level("G", house(12_000, 5000))], options({ scale: 20 }), context).fits).toBe(false);
  });

  it("says when even the smallest scale doesn't fit", () => {
    const huge = layoutSheets([level("G", house(400_000, 300_000))], options({ paper: "a4" }), context);
    expect(huge.scale).toBe(500);
    expect(huge.fits).toBe(false);
  });

  it("puts every level at the same scale and place, so storeys line up page to page", () => {
    const ground = house(10_000, 8000);
    const upper = house(6000, 4000);
    const sheets = layoutSheets(
      [level("Ground floor", ground), level("First floor", upper)],
      options(),
      context,
    );
    expect(sheets.pages.map((p) => p.name)).toEqual(["Ground floor", "First floor"]);
    // The wall outline at the origin lands on the same paper point on both pages.
    const wallCorner = (page: number): [number, number] => {
      const wall = paths(sheets.pages[page]!.items).find((p) => p.stroke && p.width === 0.5)!;
      const xs = wall.rings.flatMap((r) => r.points.map((p) => p[0]));
      const ys = wall.rings.flatMap((r) => r.points.map((p) => p[1]));
      return [Math.min(...xs), Math.min(...ys)];
    };
    expect(wallCorner(1)[0]).toBeCloseTo(wallCorner(0)[0], 6);
    expect(wallCorner(1)[1]).toBeCloseTo(wallCorner(0)[1], 6);
  });

  it("prints walls, doors and rooms in print styles, and leaves out the level below and misfits", () => {
    const drawing = extra(
      [
        {
          id: null,
          style: "under",
          points: [
            [0, 0],
            [100, 0],
          ],
          closed: false,
        },
        {
          id: "x",
          style: "conflict",
          points: [
            [0, 0],
            [100, 0],
            [100, 100],
          ],
          closed: true,
        },
      ],
      house(8000, 6000),
    );
    const items = layoutSheets([level("G", drawing)], options(), context).pages[0]!.items;
    const all = paths(items);
    // Walls: a thick ink outline over solid poché.
    expect(all.some((p) => p.width === 0.5 && !p.fill)).toBe(true);
    // Door swing and leaf.
    expect(all.some((p) => p.width === 0.35 && p.rings.every((r) => !r.closed))).toBe(true);
    // Nothing red, nothing dashed faintly from below.
    expect(all.some((p) => p.stroke?.[0] === 0.898)).toBe(false);
    const ringCount = all.reduce((n, p) => n + p.rings.length, 0);
    const without = layoutSheets([level("G", house(8000, 6000))], options(), context).pages[0]!.items;
    expect(paths(without).reduce((n, p) => n + p.rings.length, 0)).toBe(ringCount);
  });

  it("leaves furniture, roofs, rooms and dimensions out when asked", () => {
    const drawing = extra(
      [
        {
          id: "f",
          style: "furniture",
          points: [
            [1000, 1000],
            [2000, 1000],
            [2000, 2000],
          ],
          closed: true,
        },
        {
          id: "r",
          style: "roof",
          points: [
            [-400, -400],
            [8400, -400],
          ],
          closed: false,
        },
      ],
      house(8000, 6000),
    );
    const count = (o: Partial<SheetOptions>) => {
      const items = layoutSheets([level("G", drawing)], options(o), context).pages[0]!.items;
      return { rings: paths(items).reduce((n, p) => n + p.rings.length, 0), texts: texts(items) };
    };
    const all = count({});
    expect(count({ furniture: false }).rings).toBe(all.rings - 1);
    expect(count({ roofs: false }).rings).toBe(all.rings - 1);
    expect(all.texts).toContain("Living room");
    expect(all.texts).toContain("30 m²");
    expect(all.texts).toContain("6000");
    expect(count({ rooms: false }).texts).not.toContain("Living room");
    expect(count({ dimensions: false }).texts).not.toContain("6000");
  });

  it("titles each sheet: project, level, scale and paper, date and page", () => {
    const sheets = layoutSheets(
      [level("Ground floor", house(8000, 6000)), level("Loft", house(8000, 6000))],
      options(),
      context,
    );
    const second = texts(sheets.pages[1]!.items);
    expect(second).toEqual(
      expect.arrayContaining([
        "Lake House",
        "Loft",
        "Scale 1:50 on A3",
        "11 December 2026",
        "Sheet 2 of 2",
        "N",
      ]),
    );
    expect(second).toContain("Dimensions in mm");
    // The scale bar's last mark carries the unit.
    expect(second.some((t) => / m$/.test(t))).toBe(true);
  });

  it("cuts a long project name short to fit the title strip", () => {
    const long = { ...context, project: "A very long project name ".repeat(12) };
    const name = texts(layoutSheets([level("G", house(8000, 6000))], options(), long).pages[0]!.items).find(
      (t) => t.startsWith("A very"),
    )!;
    expect(name.endsWith("…")).toBe(true);
  });

  it("turns the north arrow with the site", () => {
    const needle = (turn: number) => {
      const items = layoutSheets([level("G", house(8000, 6000))], options(), { ...context, northTurn: turn })
        .pages[0]!.items;
      const arrow = paths(items)
        .filter((p) => p.rings.length === 1 && p.rings[0]!.points.length === 4)
        .at(-1)!;
      const ring = items[items.indexOf(arrow) - 1] as PdfPath;
      const centre = ring.rings[0]!.points.reduce<[number, number]>(
        (c, p) => [c[0] + p[0] / 48, c[1] + p[1] / 48],
        [0, 0],
      );
      const tip = arrow.rings[0]!.points[0]!;
      return [tip[0] - centre[0], tip[1] - centre[1]];
    };
    const up = needle(0);
    expect(up[0]).toBeCloseTo(0, 6);
    expect(up[1]).toBeGreaterThan(4);
    // A quarter turn clockwise points the needle to the right of the sheet.
    const right = needle(Math.PI / 2);
    expect(right[0]).toBeGreaterThan(4);
    expect(right[1]).toBeCloseTo(0, 6);
  });

  it("works in imperial: architect's scales, Tabloid, feet and inches", () => {
    const imperial = { ...context, units: "imperial" as const };
    const sheets = layoutSheets([level("G", house(12_000, 8000))], options({ paper: "tabloid" }), imperial);
    expect(sheets.scale).toBe(48);
    const t = texts(sheets.pages[0]!.items);
    expect(t).toContain(`Scale 1/4" = 1'-0" on Tabloid`);
    expect(t).toContain(`19' 8 1/4"`);
    expect(t).toContain("323 ft²");
    expect(t).not.toContain("Dimensions in mm");
  });
});

describe("sheet details", () => {
  it("names scales as people write them", () => {
    expect(scaleLabel(100, "metric")).toBe("1:100");
    expect(scaleLabel(48, "imperial")).toBe(`1/4" = 1'-0"`);
    expect(scaleLabel(96, "imperial")).toBe(`1/8" = 1'-0"`);
  });

  it("sizes scale bars to 40 mm or more of paper", () => {
    expect(scaleBar(50, "metric")).toEqual({ segments: 5, step: 500, label: "m" });
    expect(scaleBar(100, "metric")).toEqual({ segments: 5, step: 1000, label: "m" });
    expect(scaleBar(48, "imperial")).toEqual({ segments: 5, step: 304.8 * 2, label: "ft" });
  });

  it("writes dimension values in whole millimetres, or feet and inches", () => {
    expect(dimensionText(4499.6, "metric")).toBe("4500");
    expect(dimensionText(3048, "imperial")).toBe(`10' 0"`);
  });

  it("knows ISO and US papers", () => {
    expect(PAPERS.find((p) => p.id === "a1")).toMatchObject({ width: 594, height: 841 });
    expect(PAPERS.find((p) => p.id === "tabloid")).toMatchObject({ width: 279.4, height: 431.8 });
  });
});
