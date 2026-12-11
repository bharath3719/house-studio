import { describe, expect, it } from "vitest";
import { aciColour, decodeDxf, DxfError, parseDxf, plainMText, sniffDxf, type Point } from "./dxf";

type Pair = readonly [number, string | number];

/** A DXF file from group code pairs, one list per section. */
function dxf(
  parts: { header?: Pair[]; tables?: Pair[]; blocks?: Pair[]; entities?: Pair[] },
  eol = "\n",
): string {
  const out: Pair[] = [];
  const section = (name: string, pairs: Pair[] | undefined) => {
    if (!pairs) return;
    out.push([0, "SECTION"], [2, name], ...pairs, [0, "ENDSEC"]);
  };
  section("HEADER", parts.header);
  section("TABLES", parts.tables);
  section("BLOCKS", parts.blocks);
  section("ENTITIES", parts.entities ?? []);
  out.push([0, "EOF"]);
  return out.map(([c, v]) => `${String(c).padStart(3)}${eol}${v}`).join(eol) + eol;
}

const line = (layer: string, x1: number, y1: number, x2: number, y2: number): Pair[] => [
  [0, "LINE"],
  [8, layer],
  [10, x1],
  [20, y1],
  [30, 0],
  [11, x2],
  [21, y2],
  [31, 0],
];

const layerTable = (...layers: [name: string, colour: number, flags?: number][]): Pair[] => [
  [0, "TABLE"],
  [2, "LAYER"],
  ...layers.flatMap(([name, colour, flags]): Pair[] => [
    [0, "LAYER"],
    [2, name],
    [70, flags ?? 0],
    [62, colour],
    [6, "CONTINUOUS"],
  ]),
  [0, "ENDTAB"],
];

const close = (a: Point, b: Point, tolerance = 1e-6) =>
  Math.abs(a[0] - b[0]) < tolerance && Math.abs(a[1] - b[1]) < tolerance;

describe("sniffDxf", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  it("knows ASCII DXF, with comments, CRLF and a byte order mark", () => {
    expect(sniffDxf(bytes("  0\nSECTION\n  2\nHEADER\n"))).toBe("ascii");
    expect(sniffDxf(bytes("0\r\nSECTION\r\n2\r\nENTITIES\r\n"))).toBe("ascii");
    expect(sniffDxf(bytes("999\nmade by hand\n  0\nSECTION\n"))).toBe("ascii");
    expect(sniffDxf(bytes("﻿  0\nSECTION\n"))).toBe("ascii");
  });
  it("knows binary DXF and refuses other text", () => {
    expect(sniffDxf(bytes("AutoCAD Binary DXF\r\n\u001a\u0000"))).toBe("binary");
    expect(sniffDxf(bytes("hello\nworld"))).toBeNull();
    expect(sniffDxf(bytes("%PDF-1.7"))).toBeNull();
  });
});

describe("decodeDxf", () => {
  it("reads UTF-8, and Windows code pages in older drawings", () => {
    expect(decodeDxf(new TextEncoder().encode("Küche"))).toBe("Küche");
    // "Küche" in Windows-1252: ü is 0xfc, which isn't valid UTF-8.
    expect(decodeDxf(new Uint8Array([0x4b, 0xfc, 0x63, 0x68, 0x65]))).toBe("Küche");
  });
  it("refuses a binary DXF with what to do", () => {
    const binary = new TextEncoder().encode("AutoCAD Binary DXF\r\n\u001a\u0000");
    expect(() => decodeDxf(binary)).toThrow(DxfError);
    expect(() => decodeDxf(binary)).toThrow(/ASCII DXF/);
  });
});

describe("parseDxf", () => {
  it("reads lines with their layers, units and bounds", () => {
    const text = dxf({
      header: [
        [9, "$ACADVER"],
        [1, "AC1027"],
        [9, "$INSUNITS"],
        [70, 4],
        [9, "$MEASUREMENT"],
        [70, 1],
      ],
      tables: layerTable(["A-WALL", 1], ["A-DOOR", 3], ["Hidden", -5], ["Frozen", 2, 1], ["Empty", 4]),
      entities: [
        ...line("A-WALL", 0, 0, 6000, 0),
        ...line("A-WALL", 6000, 0, 6000, 4000),
        ...line("A-DOOR", 1000, 0, 1000, 900),
      ],
    });
    const d = parseDxf(text);
    expect(d.version).toBe("AC1027");
    expect(d.units).toEqual({ code: 4, name: "millimetres", mm: 1 });
    expect(d.metric).toBe(true);
    expect(d.paths).toHaveLength(3);
    expect(d.paths[0]).toEqual({
      layer: "A-WALL",
      points: [
        [0, 0],
        [6000, 0],
      ],
      closed: false,
    });
    expect(d.bounds).toEqual({ min: [0, 0], max: [6000, 4000] });
    const layers = Object.fromEntries(d.layers.map((l) => [l.name, l]));
    expect(layers["A-WALL"]).toMatchObject({ color: "#ff0000", hidden: false, count: 2 });
    expect(layers["A-DOOR"]).toMatchObject({ color: "#00ff00", count: 1 });
    expect(layers["Hidden"]!.hidden).toBe(true);
    expect(layers["Frozen"]!.hidden).toBe(true);
    expect(layers["Empty"]!.count).toBe(0);
  });

  it("reads CRLF files and files without a header, and adds layers missing from the table", () => {
    const d = parseDxf(dxf({ entities: line("Walls", 0, 0, 10, 0) }, "\r\n"));
    expect(d.units).toBeNull();
    expect(d.metric).toBeNull();
    expect(d.layers).toEqual([{ name: "Walls", color: "#ffffff", hidden: false, count: 1 }]);
    expect(d.paths[0]!.points).toEqual([
      [0, 0],
      [10, 0],
    ]);
  });

  it("takes unknown and astronomical units as unitless", () => {
    const units = (code: number) =>
      parseDxf(
        dxf({
          header: [
            [9, "$INSUNITS"],
            [70, code],
          ],
          entities: line("0", 0, 0, 1, 1),
        }),
      ).units;
    expect(units(0)).toBeNull();
    expect(units(18)).toBeNull();
    expect(units(6)?.mm).toBe(1000);
    expect(units(1)?.mm).toBe(25.4);
    expect(units(2)?.mm).toBeCloseTo(304.8);
  });

  it("draws polylines with bulges as arcs, and keeps the arcs", () => {
    // A 2 × 1 slot: straight sides and half circles at the ends.
    const d = parseDxf(
      dxf({
        entities: [
          [0, "LWPOLYLINE"],
          [8, "0"],
          [90, 4],
          [70, 1],
          [10, 0],
          [20, 0],
          [10, 2],
          [20, 0],
          [42, 1],
          [10, 2],
          [20, 1],
          [10, 0],
          [20, 1],
          [42, 1],
        ],
      }),
    );
    expect(d.paths).toHaveLength(1);
    const { points, closed } = d.paths[0]!;
    expect(closed).toBe(true);
    // The right end bulges out to x = 2.5, the left to x = -0.5.
    const xs = points.map((p) => p[0]);
    expect(Math.max(...xs)).toBeCloseTo(2.5, 6);
    expect(Math.min(...xs)).toBeCloseTo(-0.5, 6);
    expect(d.arcs).toHaveLength(2);
    expect(d.arcs[0]!.centre[0]).toBeCloseTo(2);
    expect(d.arcs[0]!.centre[1]).toBeCloseTo(0.5);
    expect(d.arcs[0]!.radius).toBeCloseTo(0.5);
    expect(d.arcs[0]!.sweep).toBeCloseTo(Math.PI);
  });

  it("draws old-style polylines and 3D polylines, and skips meshes", () => {
    const vertex = (x: number, y: number, bulge = 0): Pair[] => [
      [0, "VERTEX"],
      [8, "0"],
      [10, x],
      [20, y],
      [30, 0],
      [42, bulge],
    ];
    const d = parseDxf(
      dxf({
        entities: [
          [0, "POLYLINE"],
          [8, "P"],
          [66, 1],
          [70, 0],
          ...vertex(0, 0),
          ...vertex(10, 0),
          ...vertex(10, 5),
          [0, "SEQEND"],
          [0, "POLYLINE"],
          [8, "P"],
          [70, 8],
          ...vertex(0, 0),
          ...vertex(1, 1),
          [0, "SEQEND"],
          [0, "POLYLINE"],
          [8, "P"],
          [70, 16],
          ...vertex(0, 0),
          [0, "SEQEND"],
          ...line("P", 0, 0, 1, 0),
        ],
      }),
    );
    expect(d.paths.map((p) => p.points.length)).toEqual([3, 2, 2]);
    expect(d.skipped).toEqual({ "POLYLINE MESH": 1 });
  });

  it("draws arcs counter-clockwise, circles and mirrored arcs", () => {
    const d = parseDxf(
      dxf({
        entities: [
          [0, "ARC"],
          [8, "Doors"],
          [10, 0],
          [20, 0],
          [40, 900],
          [50, 0],
          [51, 90],
          [0, "CIRCLE"],
          [8, "C"],
          [10, 5],
          [20, 5],
          [40, 1],
          // Mirrored: extrusion (0, 0, -1) flips x, so this arc runs from (-900, 0) to (0, 900) in the world.
          [0, "ARC"],
          [8, "Doors"],
          [10, 0],
          [20, 0],
          [40, 900],
          [50, 0],
          [51, 90],
          [210, 0],
          [220, 0],
          [230, -1],
        ],
      }),
    );
    const [arc, circle, mirrored] = d.paths;
    expect(close(arc!.points[0]!, [900, 0])).toBe(true);
    expect(close(arc!.points.at(-1)!, [0, 900])).toBe(true);
    expect(circle!.closed).toBe(true);
    expect(close(mirrored!.points[0]!, [-900, 0])).toBe(true);
    expect(close(mirrored!.points.at(-1)!, [0, 900], 1e-9)).toBe(true);
    expect(d.arcs).toHaveLength(2);
    expect(d.arcs[1]!.radius).toBeCloseTo(900);
    expect(close(d.arcs[1]!.from, [-900, 0])).toBe(true);
  });

  it("draws ellipses and splines", () => {
    const d = parseDxf(
      dxf({
        entities: [
          [0, "ELLIPSE"],
          [8, "0"],
          [10, 0],
          [20, 0],
          [11, 4],
          [21, 0],
          [40, 0.5],
          [41, 0],
          [42, Math.PI * 2],
          [0, "SPLINE"],
          [8, "0"],
          [70, 8],
          [71, 2],
          [72, 6],
          [73, 3],
          [40, 0],
          [40, 0],
          [40, 0],
          [40, 1],
          [40, 1],
          [40, 1],
          [10, 0],
          [20, 0],
          [10, 1],
          [20, 2],
          [10, 2],
          [20, 0],
        ],
      }),
    );
    const [ellipse, spline] = d.paths;
    expect(ellipse!.closed).toBe(true);
    expect(Math.max(...ellipse!.points.map((p) => p[1]))).toBeCloseTo(2, 2);
    // A quadratic Bézier from (0, 0) through control (1, 2) to (2, 0) peaks at y = 1.
    expect(close(spline!.points[0]!, [0, 0])).toBe(true);
    expect(close(spline!.points.at(-1)!, [2, 0])).toBe(true);
    expect(Math.max(...spline!.points.map((p) => p[1]))).toBeCloseTo(1, 3);
  });

  it("places blocks by insert, nested, with layer 0 taking the insert's layer", () => {
    const d = parseDxf(
      dxf({
        blocks: [
          [0, "BLOCK"],
          [2, "LEAF"],
          [70, 0],
          [10, 0],
          [20, 0],
          ...line("0", 0, 0, 0, 900),
          [0, "ENDBLK"],
          [0, "BLOCK"],
          [2, "DOOR"],
          [70, 0],
          [10, 100],
          [20, 0],
          // The block's base point is (100, 0), so its contents sit 100 left of it.
          ...line("0", 100, 0, 1000, 0),
          ...line("Frames", 100, 0, 100, -100),
          [0, "INSERT"],
          [8, "0"],
          [2, "LEAF"],
          [10, 100],
          [20, 0],
          [0, "ENDBLK"],
        ],
        entities: [
          [0, "INSERT"],
          [8, "A-DOOR"],
          [2, "DOOR"],
          [10, 5000],
          [20, 0],
          [50, 90],
          [41, 2],
          [42, 1],
        ],
      }),
    );
    expect(d.inserts).toHaveLength(1);
    const insert = d.inserts[0]!;
    expect(insert.block).toBe("DOOR");
    expect(insert.layer).toBe("A-DOOR");
    expect(insert.rotation).toBeCloseTo(Math.PI / 2);
    expect(d.paths.map((p) => p.layer)).toEqual(["A-DOOR", "Frames", "A-DOOR"]);
    expect(d.paths.every((p) => p.insert === 0)).toBe(true);
    // Turned 90° and stretched ×2 along the block's x: (100,0)–(1000,0) becomes (5000,0)–(5000,1800).
    const [a, b] = d.paths[0]!.points;
    expect(close(a!, [5000, 0])).toBe(true);
    expect(close(b!, [5000, 1800])).toBe(true);
    // The nested leaf, at the block's base, runs 900 along the block's y, which now points to −x.
    const leaf = d.paths[2]!.points;
    expect(close(leaf[0]!, [5000, 0])).toBe(true);
    expect(close(leaf[1]!, [4100, 0])).toBe(true);
    expect(insert.bounds!.min[0]).toBeCloseTo(4100);
    expect(insert.bounds!.max[1]).toBeCloseTo(1800);
  });

  it("repeats arrayed inserts, and survives blocks that insert themselves", () => {
    const d = parseDxf(
      dxf({
        blocks: [
          [0, "BLOCK"],
          [2, "POST"],
          [10, 0],
          [20, 0],
          ...line("0", 0, 0, 1, 0),
          [0, "ENDBLK"],
          [0, "BLOCK"],
          [2, "LOOP"],
          [10, 0],
          [20, 0],
          ...line("0", 0, 0, 0, 1),
          [0, "INSERT"],
          [8, "0"],
          [2, "LOOP"],
          [10, 0],
          [20, 0],
          [0, "ENDBLK"],
        ],
        entities: [
          [0, "INSERT"],
          [8, "Posts"],
          [2, "POST"],
          [10, 0],
          [20, 0],
          [70, 3],
          [71, 2],
          [44, 10],
          [45, 20],
          [0, "INSERT"],
          [8, "L"],
          [2, "LOOP"],
          [10, 0],
          [20, 0],
          [0, "INSERT"],
          [8, "L"],
          [2, "NOWHERE"],
          [10, 0],
          [20, 0],
        ],
      }),
    );
    const posts = d.paths.filter((p) => p.layer === "Posts").map((p) => p.points[0]);
    expect(posts).toHaveLength(6);
    expect(posts).toContainEqual([20, 20]);
    expect(d.paths.filter((p) => p.layer === "L")).toHaveLength(1);
    expect(d.skipped).toMatchObject({ "INSERT (nested too deep)": 1, "INSERT (missing block)": 1 });
  });

  it("draws dimensions from their blocks, and skips paper space, hatches and invisible entities", () => {
    const d = parseDxf(
      dxf({
        blocks: [
          [0, "BLOCK"],
          [2, "*D1"],
          [70, 1],
          [10, 0],
          [20, 0],
          ...line("0", 0, -500, 6000, -500),
          [0, "ENDBLK"],
        ],
        entities: [
          [0, "DIMENSION"],
          [8, "A-DIMS"],
          [2, "*D1"],
          ...line("Sheet", 0, 0, 100, 100).concat([[67, 1]]),
          [0, "HATCH"],
          [8, "A-WALL"],
          ...line("Ghost", 0, 0, 1, 1).concat([[60, 1]]),
        ],
      }),
    );
    expect(d.paths).toHaveLength(1);
    expect(d.paths[0]!.layer).toBe("A-DIMS");
    expect(d.skipped).toEqual({ HATCH: 1 });
  });

  it("reads texts and MTEXT, with their placing and without formatting codes", () => {
    const d = parseDxf(
      dxf({
        entities: [
          [0, "TEXT"],
          [8, "A-ANNO"],
          [10, 100],
          [20, 200],
          [40, 250],
          [1, "Living %%c 30"],
          [0, "TEXT"],
          [8, "A-ANNO"],
          [10, 0],
          [20, 0],
          [11, 3000],
          [21, 2000],
          [40, 200],
          [50, 90],
          [72, 1],
          [73, 2],
          [1, "Kitchen"],
          [0, "MTEXT"],
          [8, "A-ANNO"],
          [10, 500],
          [20, 600],
          [40, 180],
          [71, 5],
          [3, "{\\fArial|b1;Bed"],
          [1, "room 1}\\P12.5 m\\U+00B2"],
        ],
      }),
    );
    expect(d.texts).toHaveLength(3);
    expect(d.texts[0]).toMatchObject({
      position: [100, 200],
      height: 250,
      lines: ["Living ⌀ 30"],
      align: "start",
    });
    expect(d.texts[1]).toMatchObject({ position: [3000, 2000], align: "middle", valign: "middle" });
    expect(d.texts[1]!.rotation).toBeCloseTo(Math.PI / 2);
    expect(d.texts[2]).toMatchObject({ lines: ["Bedroom 1", "12.5 m²"], align: "middle", valign: "middle" });
  });

  it("draws multilines as their element lines", () => {
    // A two-element multiline, ±100 about its reference line, from (0, 0) to (3000, 0).
    const vertex = (x: number): Pair[] => [
      [11, x],
      [21, 0],
      [31, 0],
      [12, 1],
      [22, 0],
      [32, 0],
      [13, 0],
      [23, 1],
      [33, 0],
      [74, 2],
      [41, 100],
      [41, 0],
      [75, 0],
      [74, 2],
      [41, -100],
      [41, 0],
      [75, 0],
    ];
    const d = parseDxf(
      dxf({
        entities: [[0, "MLINE"], [8, "Walls"], [71, 0], [72, 2], [73, 2], ...vertex(0), ...vertex(3000)],
      }),
    );
    expect(d.paths.map((p) => p.points)).toEqual([
      [
        [0, 100],
        [3000, 100],
      ],
      [
        [0, -100],
        [3000, -100],
      ],
    ]);
  });

  it("leaves out objects far from the rest when judging the bounds", () => {
    const entities: Pair[] = [];
    for (let i = 0; i < 30; i++) entities.push(...line("W", i * 100, 0, i * 100, 3000));
    entities.push(...line("Stray", 9_000_000, 9_000_000, 9_000_010, 9_000_000));
    const d = parseDxf(dxf({ entities }));
    expect(d.strays).toBe(1);
    expect(d.bounds).toEqual({ min: [0, 0], max: [2900, 3000] });
    expect(d.paths).toHaveLength(31);
  });

  it("stops at the size limit and says so", () => {
    const entities: Pair[] = [];
    for (let i = 0; i < 10; i++) entities.push(...line("W", i, 0, i, 1));
    const d = parseDxf(dxf({ entities }), { maxPoints: 9 });
    expect(d.paths).toHaveLength(4);
    expect(d.truncated).toBe(true);
  });

  it("refuses damaged files", () => {
    expect(() => parseDxf("  0\nSECTION\n  2\nENTITIES\nfoo\nLINE\n")).toThrow(/damaged/);
    expect(() => parseDxf("just some text")).toThrow(DxfError);
  });
});

describe("plainMText", () => {
  it("removes formatting and keeps the words", () => {
    expect(plainMText("\\A1;{\\H0.7x;\\C3;Hall}\\PWC")).toEqual(["Hall", "WC"]);
    expect(plainMText("\\S1^2; in")).toEqual(["1/2 in"]);
    expect(plainMText("50\\~mm \\Lunder\\l")).toEqual(["50 mm under"]);
    expect(plainMText("a \\{brace\\}")).toEqual(["a {brace}"]);
  });
});

describe("aciColour", () => {
  it("knows the base colours, the hue wheel and the greys", () => {
    expect(aciColour(1)).toBe("#ff0000");
    expect(aciColour(5)).toBe("#0000ff");
    expect(aciColour(10)).toBe("#ff0000");
    expect(aciColour(11)).toBe("#ff8080");
    expect(aciColour(12)).toBe("#cc0000");
    expect(aciColour(250)).toBe("#333333");
    expect(aciColour(-3)).toBe("#00ff00");
  });
});
