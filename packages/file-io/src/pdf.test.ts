import { describe, expect, it } from "vitest";
import { pdfNumber, PT_PER_MM, textWidth, winAnsiText, writePdf, type PdfDocument } from "./pdf";

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

/** Checks the cross-reference table: every entry points at its object, and startxref at the table. */
function checkXref(bytes: Uint8Array): Map<number, string> {
  const text = latin1(bytes);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  expect(text.slice(start, start + 4)).toBe("xref");
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(text.slice(start))!;
  expect(first).toBe("0");
  const rows = text
    .slice(start)
    .split("\n")
    .slice(2, 2 + Number(count));
  expect(rows[0]).toBe("0000000000 65535 f ");
  const objects = new Map<number, string>();
  rows.slice(1).forEach((row, i) => {
    expect(row).toMatch(/^\d{10} 00000 n $/);
    const offset = Number(row.slice(0, 10));
    const id = i + 1;
    expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
    objects.set(id, text.slice(offset, text.indexOf("endobj", offset)));
  });
  expect(text).toContain(`/Size ${count}`);
  return objects;
}

const sheet: PdfDocument = {
  unit: PT_PER_MM,
  title: "Plan — Ground floor",
  creator: "House Studio",
  created: new Date(Date.UTC(2026, 11, 11, 9, 30, 0)),
  patterns: {
    brick: {
      size: 1.25,
      angle: 45,
      background: [0.93, 0.79, 0.72],
      ink: [0.6, 0.3, 0.2],
      lines: [[0, 0.6, 1.25, 0.6]],
    },
    concrete: { size: 1.5, ink: [0.3, 0.3, 0.3], dots: [[0.4, 0.4, 0.15]] },
  },
  pages: [
    {
      width: 420,
      height: 297,
      items: [
        {
          kind: "path",
          rings: [
            {
              points: [
                [10, 10],
                [100, 10],
                [100, 60],
              ],
              closed: true,
            },
          ],
          fill: { pattern: "brick" },
          stroke: [0.1, 0.1, 0.1],
          width: 0.5,
        },
        {
          kind: "path",
          rings: [
            {
              points: [
                [0, 0],
                [5, 5],
              ],
              closed: false,
            },
          ],
          stroke: [0, 0, 0],
          width: 0.13,
          dash: [1.2, 0.8],
          cap: "round",
        },
        {
          kind: "path",
          rings: [
            {
              points: [
                [1, 1],
                [2, 1],
                [2, 2],
              ],
              closed: true,
            },
          ],
          fill: [0.3, 0.5, 0.7],
          fillOpacity: 0.35,
        },
        { kind: "text", x: 50, y: 40, text: "Kitchen (open)", size: 3.2, bold: true, anchor: "middle" },
        { kind: "text", x: 50, y: 36, text: "Café 12.5 m²", size: 2.5, angle: 90, baseline: "middle" },
      ],
    },
    { width: 297, height: 210, items: [{ kind: "text", x: 10, y: 10, text: "Upper floor", size: 3 }] },
  ],
};

describe("writePdf", () => {
  it("writes a PDF whose cross-reference table finds every object", () => {
    const bytes = writePdf(sheet);
    const text = latin1(bytes);
    expect(text.startsWith("%PDF-1.4\n%")).toBe(true);
    const objects = checkXref(bytes);
    expect(objects.get(1)).toContain("/Type /Catalog /Pages 2 0 R");
    expect(objects.get(2)).toContain("/Count 2");
    expect(objects.get(3)).toContain("/BaseFont /Helvetica /Encoding /WinAnsiEncoding");
    expect(objects.get(4)).toContain("/BaseFont /Helvetica-Bold");
  });

  it("sizes pages in points from the page unit", () => {
    const text = latin1(writePdf(sheet));
    // A3 landscape in mm is 1190.551 × 841.89 pt.
    expect(text).toContain("/MediaBox [0 0 1190.551 841.89]");
    expect(text).toContain("/MediaBox [0 0 841.89 595.276]");
    // Content is drawn in millimetres through one transform.
    expect(text).toContain("2.834646 0 0 2.834646 0 0 cm");
  });

  it("fills with tiling patterns turned and sized in page units", () => {
    const text = latin1(writePdf(sheet));
    expect(text).toContain("/Pattern << /P0 7 0 R /P1 8 0 R >>");
    expect(text).toContain("/Pattern cs /P0 scn");
    const s = PT_PER_MM * Math.SQRT1_2;
    expect(text).toContain(`/Matrix [${pdfNumber(s)} ${pdfNumber(s)} ${pdfNumber(-s)} ${pdfNumber(s)} 0 0]`);
    expect(text).toContain("/BBox [0 0 1.25 1.25] /XStep 1.25 /YStep 1.25");
    // The concrete tile's dot is a filled circle of four curves.
    const concrete = text.slice(text.indexOf("8 0 obj"), text.indexOf("endobj", text.indexOf("8 0 obj")));
    expect(concrete.match(/ c\n/g)?.length).toBe(4);
  });

  it("draws strokes, dashes, fills and see-through fills", () => {
    const text = latin1(writePdf(sheet));
    expect(text).toContain("0.1 0.1 0.1 RG\n0.5 w\n10 10 m\n100 10 l\n100 60 l\nh\nB\n");
    expect(text).toContain("[1.2 0.8] 0 d\n1 J\n0 0 m\n5 5 l\nS");
    expect(text).toContain("/ExtGState << /A0 << /Type /ExtGState /ca 0.35 /CA 1 >> >>");
    expect(text).toContain("/A0 gs\n0.3 0.5 0.7 rg");
  });

  it("writes text in WinAnsi, escaped, anchored and turned", () => {
    const text = latin1(writePdf(sheet));
    expect(text).toContain("(Kitchen \\(open\\)) Tj");
    expect(text).toContain("/F2 3.2 Tf");
    // é is 0xE9 and ² 0xB2 in WinAnsi, written in octal.
    expect(text).toContain("(Caf\\351 12.5 m\\262) Tj");
    // Centred: starts half its width left of x.
    const half = textWidth("Kitchen (open)", 3.2, true) / 2;
    expect(text).toContain(`1 0 0 1 ${pdfNumber(50 - half)} 40 Tm`);
    // Turned a quarter: its baseline runs up the page, moved right by half the capital height.
    expect(text).toContain(`0 1 -1 0 ${pdfNumber(50 + (0.718 * 2.5) / 2)} 36 Tm`);
  });

  it("keeps the title in UTF-16 when it isn't plain ASCII", () => {
    const text = latin1(writePdf(sheet));
    expect(text).toMatch(/\/Title <FEFF0050006C0061006E00202014/);
    expect(text).toContain("/Creator (House Studio)");
    expect(text).toContain("/CreationDate (D:20261211093000Z)");
  });

  it("deflates content streams with the function it is given", () => {
    let calls = 0;
    const bytes = writePdf(sheet, {
      deflate: (data) => {
        calls++;
        return data;
      },
    });
    // Two pages and two patterns.
    expect(calls).toBe(4);
    expect(latin1(bytes)).toContain("/Filter /FlateDecode");
    checkXref(bytes);
  });

  it("refuses a pattern it wasn't given", () => {
    expect(() =>
      writePdf({
        pages: [
          {
            width: 10,
            height: 10,
            items: [
              {
                kind: "path",
                rings: [
                  {
                    points: [
                      [0, 0],
                      [1, 1],
                    ],
                    closed: true,
                  },
                ],
                fill: { pattern: "none" },
              },
            ],
          },
        ],
      }),
    ).toThrow(/No pattern named none/);
  });
});

describe("PDF text and numbers", () => {
  it("measures Helvetica", () => {
    // "Hello": H 722, e 556, l 222, l 222, o 556.
    expect(textWidth("Hello", 10)).toBeCloseTo(22.78, 6);
    expect(textWidth("Hello", 10, true)).toBeCloseTo((722 + 556 + 278 + 278 + 611) / 100, 6);
    // Accented letters are as wide as their letters.
    expect(textWidth("é", 10)).toBe(textWidth("e", 10));
  });

  it("writes characters WinAnsi lacks as question marks", () => {
    expect(winAnsiText("Küche — 浴室\n")).toBe("Küche — ?? ");
    // Decomposed accents compose first.
    expect(winAnsiText("Café")).toBe("Café");
  });

  it("formats numbers without exponents or negative zero", () => {
    expect(pdfNumber(1e-7)).toBe("0");
    expect(pdfNumber(-0.0001)).toBe("0");
    expect(pdfNumber(12.5)).toBe("12.5");
    expect(pdfNumber(100)).toBe("100");
    expect(pdfNumber(-3.14159)).toBe("-3.142");
    expect(pdfNumber(Number.NaN)).toBe("0");
  });
});
