import { unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { encodePlanPdf, EXPORT_DEFAULTS, exportFileName, parseExportSettings, renderSize } from "./exports";
import { layoutSheets, SHEET_DEFAULTS, type SheetLevel } from "./planSheet";

describe("export settings", () => {
  it("starts from the defaults and merges saved choices over them", () => {
    expect(parseExportSettings(null)).toBe(EXPORT_DEFAULTS);
    expect(parseExportSettings("not json")).toBe(EXPORT_DEFAULTS);
    const saved = parseExportSettings(
      JSON.stringify({ format: "obj", model: { up: "z" }, plan: { paper: "a1", furniture: false } }),
    );
    expect(saved.format).toBe("obj");
    expect(saved.model).toEqual({ ...EXPORT_DEFAULTS.model, up: "z" });
    expect(saved.plan).toEqual({ ...EXPORT_DEFAULTS.plan, paper: "a1", furniture: false });
    expect(saved.render).toEqual(EXPORT_DEFAULTS.render);
    // A format this version doesn't know falls back.
    expect(parseExportSettings(JSON.stringify({ format: "fbx" })).format).toBe("pdf");
  });

  it("names files after the project, without characters file systems refuse", () => {
    expect(exportFileName("Lake House", "pdf")).toBe("Lake House plan.pdf");
    expect(exportFileName("Lake House", "png")).toBe("Lake House render.png");
    expect(exportFileName("Lake House", "glb")).toBe("Lake House.glb");
    expect(exportFileName("Lake House", "obj")).toBe("Lake House (OBJ).zip");
    expect(exportFileName('A/B: "C"', "glb")).toBe("A B C.glb");
    expect(exportFileName("  ", "pdf")).toBe("Untitled house plan.pdf");
  });

  it("sizes renders", () => {
    expect(renderSize("view", { width: 900, height: 600 })).toEqual({ width: 1800, height: 1200 });
    // A hidden 3D view has no size.
    expect(renderSize("view", { width: 0, height: 0 })).toEqual({ width: 1920, height: 1080 });
    expect(renderSize("uhd", { width: 900, height: 600 })).toEqual({ width: 3840, height: 2160 });
    expect(renderSize("square", { width: 900, height: 600 })).toEqual({ width: 2048, height: 2048 });
  });
});

describe("encodePlanPdf", () => {
  const square = (w: number) => ({
    id: "w",
    style: "wall" as const,
    points: [
      [0, 0],
      [w, 0],
      [w, w],
      [0, w],
    ] as [number, number][],
    closed: true,
  });
  const level = (name: string, w: number): SheetLevel => ({
    name,
    drawing: { items: [square(w)], regions: [], bounds: { min: [0, 0], max: [w, w] } },
    rooms: [{ name: "Café", area: w * w, label: [w / 2, w / 2] }],
    dimensions: [],
  });
  const sheets = layoutSheets(
    [level("Ground floor", 6000), level("First floor", 4000)],
    { ...SHEET_DEFAULTS, paper: "a3" },
    { project: "Lake House", units: "metric", date: "11 December 2026", northTurn: 0 },
  );
  const bytes = encodePlanPdf(sheets, "Lake House", "metric", new Date(Date.UTC(2026, 11, 11, 9, 30)));

  it("writes a PDF whose pages are the paper in millimetres, with its content deflated", () => {
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("/Title (Lake House: floor plans)");
    expect(text).toContain("/Subject (Ground floor, First floor at 1:25 on A3)");
    expect(text).toContain("/Creator (House Studio)");
    expect(text.match(/\/Type \/Page\b/g)).toHaveLength(2);
    // A3 portrait: a 6 m square fits it at 1:25, landscape only at 1:50.
    expect(text).toContain("/MediaBox [0 0 841.89 1190.551]");
    expect(text).toContain("/Filter /FlateDecode");
    // Every stream inflates; each page's content starts by scaling points to millimetres.
    const streams: string[] = [];
    for (const m of text.matchAll(/<<([^>]*\/Filter \/FlateDecode[^>]*)>>\s*stream\r?\n/g)) {
      const length = Number(/\/Length (\d+)/.exec(m[1]!)![1]);
      const start = m.index + m[0].length;
      streams.push(new TextDecoder().decode(unzlibSync(bytes.subarray(start, start + length))));
    }
    expect(streams.length).toBeGreaterThanOrEqual(2);
    expect(streams.filter((c) => /^2\.834646 0 0 2\.834646 0 0 cm\n/.test(c))).toHaveLength(2);
  });

  it("reads back in a PDF reader: two pages and their words", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // Helvetica isn't embedded, and pdf.js warns that it has no font data to draw it with; words read fine.
    const task = pdfjs.getDocument({
      data: bytes.slice(),
      disableFontFace: true,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
    });
    const doc = await task.promise;
    expect(doc.numPages).toBe(2);
    const words = async (n: number) => {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      return content.items.map((i) => ("str" in i ? i.str : "")).filter(Boolean);
    };
    const first = await words(1);
    expect(first).toEqual(
      expect.arrayContaining([
        "Lake House",
        "Ground floor",
        "Café",
        "36 m²",
        "Sheet 1 of 2",
        "Scale 1:25 on A3",
      ]),
    );
    expect(await words(2)).toEqual(expect.arrayContaining(["First floor", "16 m²", "Sheet 2 of 2"]));
    const { info } = (await doc.getMetadata()) as { info: Record<string, unknown> };
    expect(info.Title).toBe("Lake House: floor plans");
    await task.destroy();
  });
});
