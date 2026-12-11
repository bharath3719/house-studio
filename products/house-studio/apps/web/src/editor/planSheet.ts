import type { PdfColor, PdfItem, PdfPath, PdfPattern, PdfPoint, PdfRing } from "@keystone/file-io";
import { textWidth } from "@keystone/file-io";
import type { Vec2 } from "@keystone/geometry";
import type { DimensionGeometry } from "../domain/dimensions";
import { PLAN_STYLES, type PlanDrawing, type PlanStyle } from "../domain/planDrawing";
import { formatArea, formatLength, type UnitSystem } from "../units";
import { layoutDimension } from "./dimensionLayout";

/**
 * Plan sheets for PDF (ADR 0013): each level's plan drawing laid out on paper at one scale and place for every
 * level, with room names and areas, dimensions, a title strip, a scale bar and a north arrow. Pure: the
 * result is pages of paths and text in paper millimetres, y up from the bottom-left, as PDF draws them.
 */

export interface Paper {
  readonly id: PaperId;
  readonly label: string;
  /** Portrait size, mm. */
  readonly width: number;
  readonly height: number;
  readonly system: UnitSystem;
}

export type PaperId = "a4" | "a3" | "a2" | "a1" | "letter" | "tabloid" | "ansiC" | "ansiD";

export const PAPERS: readonly Paper[] = [
  { id: "a4", label: "A4", width: 210, height: 297, system: "metric" },
  { id: "a3", label: "A3", width: 297, height: 420, system: "metric" },
  { id: "a2", label: "A2", width: 420, height: 594, system: "metric" },
  { id: "a1", label: "A1", width: 594, height: 841, system: "metric" },
  { id: "letter", label: "Letter", width: 215.9, height: 279.4, system: "imperial" },
  { id: "tabloid", label: "Tabloid", width: 279.4, height: 431.8, system: "imperial" },
  { id: "ansiC", label: "ANSI C", width: 431.8, height: 558.8, system: "imperial" },
  { id: "ansiD", label: "ANSI D", width: 558.8, height: 863.6, system: "imperial" },
];

/** The paper a project starts with: A3 for metric, Tabloid (11 × 17") for imperial. */
export const defaultPaper = (system: UnitSystem): PaperId => (system === "metric" ? "a3" : "tabloid");

/** Standard scales, largest first, as 1:N. Imperial ones are architect's scales (1/4" = 1'-0" is 1:48). */
export const SCALES: Readonly<Record<UnitSystem, readonly number[]>> = {
  metric: [20, 25, 50, 75, 100, 125, 200, 250, 500],
  imperial: [24, 32, 48, 64, 96, 128, 192, 384],
};

const ARCHITECT: Readonly<Record<number, string>> = {
  24: '1/2"',
  32: '3/8"',
  48: '1/4"',
  64: '3/16"',
  96: '1/8"',
  128: '3/32"',
  192: '1/16"',
  384: '1/32"',
};

/** A scale as people write it: "1:100", or `1/4" = 1'-0"` for an architect's scale. */
export function scaleLabel(n: number, system: UnitSystem): string {
  const architect = system === "imperial" ? ARCHITECT[n] : undefined;
  return architect ? `${architect} = 1'-0"` : `1:${n}`;
}

export interface SheetLevel {
  readonly name: string;
  readonly drawing: PlanDrawing;
  readonly rooms: readonly { readonly name: string; readonly area: number; readonly label: Vec2 }[];
  readonly dimensions: readonly DimensionGeometry[];
}

export interface SheetOptions {
  readonly paper: PaperId;
  readonly orientation: "auto" | "portrait" | "landscape";
  /** 1:N, or the largest standard scale that fits. */
  readonly scale: number | "auto";
  readonly furniture: boolean;
  readonly dimensions: boolean;
  readonly rooms: boolean;
  /** Roofs overhead, dashed: their eaves, ridges, hips and valleys. */
  readonly roofs: boolean;
}

export const SHEET_DEFAULTS: Omit<SheetOptions, "paper"> = {
  orientation: "auto",
  scale: "auto",
  furniture: true,
  dimensions: true,
  rooms: true,
  roofs: true,
};

export interface SheetContext {
  readonly project: string;
  readonly units: UnitSystem;
  /** The date printed in the title strip. */
  readonly date: string;
  /** The north arrow's turn clockwise from straight up the sheet, radians (`northTurn`). */
  readonly northTurn: number;
}

export interface SheetPage {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly items: readonly PdfItem[];
}

export interface PlanSheets {
  readonly pages: readonly SheetPage[];
  readonly paper: Paper;
  readonly landscape: boolean;
  /** 1:N. */
  readonly scale: number;
  /** False when even the smallest scale couldn't fit the plan, so it runs off the paper. */
  readonly fits: boolean;
}

// ── Print styles ───────────────────────────────────────────────

const hex = (h: string): PdfColor => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
];

const INK = hex("#1f2329");
const LINE = hex("#3a3f48");
const THIN = hex("#5f6672");
const WHITE: PdfColor = [1, 1, 1];
const ROOM_FILL = hex("#f6f3ee");

/** Hatches for wall layers, in paper mm: the app's screen hatches at a quarter of a millimetre a pixel. */
export const PRINT_HATCHES: Readonly<Record<string, PdfPattern>> = {
  brick: {
    size: 1.25,
    angle: 45,
    background: hex("#f1d9cd"),
    ink: hex("#9a4d35"),
    width: 0.1,
    lines: [[0, 0.625, 1.25, 0.625]],
  },
  timber: {
    size: 1.25,
    angle: -45,
    background: hex("#f1e2c8"),
    ink: hex("#946f3e"),
    width: 0.1,
    lines: [[0, 0.625, 1.25, 0.625]],
  },
  block: {
    size: 1.75,
    angle: 45,
    background: hex("#e8e6e1"),
    ink: hex("#6a6e75"),
    width: 0.08,
    lines: [
      [0, 0.875, 1.75, 0.875],
      [0.875, 0, 0.875, 1.75],
    ],
  },
  insulation: {
    size: 1,
    angle: 45,
    background: hex("#f7eec4"),
    ink: hex("#a8892a"),
    width: 0.07,
    lines: [
      [0, 0.5, 1, 0.5],
      [0.5, 0, 0.5, 1],
    ],
  },
  concrete: {
    size: 1.5,
    background: hex("#e2e0dc"),
    ink: hex("#50545b"),
    dots: [
      [0.375, 0.375, 0.17],
      [1.125, 1.125, 0.17],
    ],
  },
};

interface PrintStyle {
  readonly fill?: PdfColor | { readonly pattern: string };
  readonly fillOpacity?: number;
  readonly stroke?: PdfColor;
  /** Pen width, mm. */
  readonly width?: number;
  /** Dash and gap, mm. */
  readonly dash?: readonly number[];
}

/**
 * How each plan style prints: fixed colours and pen widths, whatever the app's theme. Styles left out
 * don't print: the level below (`under`) and doors or windows that don't fit (`conflict`).
 */
export const PRINT_STYLES: Readonly<Partial<Record<PlanStyle, PrintStyle>>> = {
  room: { fill: ROOM_FILL },
  void: { fill: WHITE, stroke: LINE, width: 0.25 },
  block: { fill: hex("#e9e6e0"), stroke: LINE, width: 0.18 },
  stair: { fill: hex("#eeebe6") },
  stairLine: { stroke: LINE, width: 0.18 },
  stairHidden: { stroke: THIN, width: 0.18, dash: [1.2, 0.7] },
  furniture: { fill: WHITE, stroke: THIN, width: 0.13 },
  furnitureLine: { stroke: THIN, width: 0.13 },
  furnitureHigh: { stroke: THIN, width: 0.13, dash: [1, 0.7] },
  wallLow: { fill: hex("#e9e6e0"), stroke: LINE, width: 0.25 },
  layerSolid: { fill: INK, stroke: INK, width: 0.1 },
  layerConcrete: { fill: { pattern: "concrete" }, stroke: LINE, width: 0.1 },
  layerBlock: { fill: { pattern: "block" }, stroke: LINE, width: 0.1 },
  layerBrick: { fill: { pattern: "brick" }, stroke: LINE, width: 0.1 },
  layerTimber: { fill: { pattern: "timber" }, stroke: LINE, width: 0.1 },
  layerInsulation: { fill: { pattern: "insulation" }, stroke: LINE, width: 0.1 },
  layerFinish: { fill: hex("#f7f5f0"), stroke: LINE, width: 0.1 },
  layerAir: { fill: WHITE, stroke: LINE, width: 0.1 },
  wall: { stroke: INK, width: 0.5 },
  sill: { stroke: THIN, width: 0.18 },
  hidden: { stroke: WHITE, width: 0.18, dash: [1.2, 0.7] },
  frame: { fill: WHITE, stroke: LINE, width: 0.18 },
  glass: { fill: hex("#5b8fb8"), fillOpacity: 0.3, stroke: hex("#4a7aa0"), width: 0.13 },
  swing: { stroke: THIN, width: 0.13 },
  leaf: { stroke: LINE, width: 0.35 },
  roof: { stroke: THIN, width: 0.18, dash: [2.5, 1] },
};

const FURNITURE_STYLES: ReadonlySet<PlanStyle> = new Set(["furniture", "furnitureLine", "furnitureHigh"]);

/** Whether items of a style print with these choices. */
function prints(style: PlanStyle, options: SheetOptions): boolean {
  if (!PRINT_STYLES[style]) return false;
  if (!options.furniture && FURNITURE_STYLES.has(style)) return false;
  return options.roofs || style !== "roof";
}

// ── Layout ─────────────────────────────────────────────────────

/** Paper margin to the frame, mm. */
const MARGIN = 10;
/** Height of the title strip along the bottom of the frame, mm. */
const STRIP = 18;
/** Space between the frame and the plan, mm. */
const PADDING = 8;
/** Paper mm per unit `layoutDimension` lays out in (it thinks in screen pixels). */
const DIM_UNIT = 0.25;
/** Dimension text size, mm. */
const DIM_TEXT = 2.2;

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const emptyBox = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
function grow(box: Box, p: Vec2): void {
  box.minX = Math.min(box.minX, p[0]);
  box.minY = Math.min(box.minY, p[1]);
  box.maxX = Math.max(box.maxX, p[0]);
  box.maxY = Math.max(box.maxY, p[1]);
}

/** What prints from a level, in plan mm, to size the sheet around: its drawing, dimensions and labels. */
function contentBox(levels: readonly SheetLevel[], options: SheetOptions): Box {
  const box = emptyBox();
  for (const level of levels) {
    for (const item of level.drawing.items) {
      if (!prints(item.style, options)) continue;
      for (const p of item.points) grow(box, p);
    }
    if (options.dimensions)
      for (const d of level.dimensions)
        for (const p of [d.lineStart, d.lineEnd, d.start, d.end]) grow(box, p);
    if (options.rooms) for (const r of level.rooms) grow(box, r.label);
  }
  return box;
}

/** The drawing area inside the frame, above the title strip, mm. */
function drawingArea(width: number, height: number): Box {
  return {
    minX: MARGIN + PADDING,
    minY: MARGIN + STRIP + PADDING,
    maxX: width - MARGIN - PADDING,
    maxY: height - MARGIN - PADDING,
  };
}

/** Paper text past the plan's extent, mm: dimension values and room labels that stick out. */
const TEXT_ALLOWANCE = 6;

/** The largest standard scale (smallest N) at which the content fits the area, or null if none does. */
function fittingScale(content: Box, area: Box, scales: readonly number[]): number | null {
  const w = content.maxX - content.minX;
  const h = content.maxY - content.minY;
  const aw = area.maxX - area.minX - 2 * TEXT_ALLOWANCE;
  const ah = area.maxY - area.minY - 2 * TEXT_ALLOWANCE;
  for (const n of scales) if (w / n <= aw && h / n <= ah) return n;
  return null;
}

/** Lays every level out on its own page, at one scale and place for all of them. */
export function layoutSheets(
  levels: readonly SheetLevel[],
  options: SheetOptions,
  context: SheetContext,
): PlanSheets {
  const paper = PAPERS.find((p) => p.id === options.paper) ?? PAPERS[1]!;
  const scales = SCALES[context.units];
  let content = contentBox(levels, options);
  if (!Number.isFinite(content.minX)) content = { minX: -5000, minY: -5000, maxX: 5000, maxY: 5000 };

  const sizes = (landscape: boolean) =>
    landscape ? { width: paper.height, height: paper.width } : { width: paper.width, height: paper.height };
  const choices = options.orientation === "auto" ? [true, false] : [options.orientation === "landscape"];
  let best: { landscape: boolean; scale: number | null } | null = null;
  for (const landscape of choices) {
    const { width, height } = sizes(landscape);
    const scale =
      options.scale === "auto" ? fittingScale(content, drawingArea(width, height), scales) : options.scale;
    if (!best || (scale !== null && (best.scale === null || scale < best.scale))) best = { landscape, scale };
  }
  const landscape = best!.landscape;
  const fitsAtAll = best!.scale !== null;
  const scale = best!.scale ?? scales[scales.length - 1]!;
  const { width, height } = sizes(landscape);
  const area = drawingArea(width, height);
  const fits =
    fitsAtAll &&
    (content.maxX - content.minX) / scale <= area.maxX - area.minX &&
    (content.maxY - content.minY) / scale <= area.maxY - area.minY;

  const cx = (content.minX + content.maxX) / 2;
  const cy = (content.minY + content.maxY) / 2;
  const ax = (area.minX + area.maxX) / 2;
  const ay = (area.minY + area.maxY) / 2;
  const toPaper = (p: Vec2): PdfPoint => [ax + (p[0] - cx) / scale, ay + (p[1] - cy) / scale];

  const pages = levels.map((level, i) => ({
    name: level.name,
    width,
    height,
    items: [
      ...planItems(level, options, toPaper),
      ...(options.rooms ? roomLabels(level, context.units, toPaper) : []),
      ...(options.dimensions ? dimensionItems(level, context.units, toPaper) : []),
      ...titleStrip(width, height, context, {
        level: level.name,
        page: i + 1,
        pages: levels.length,
        scale,
        paper: paper.label,
      }),
      ...northArrow([area.maxX - 8, area.maxY - 8], context.northTurn),
    ],
  }));
  return { pages, paper, landscape, scale, fits };
}

/** The plan drawing's items as print paths: one path per style, back to front. */
function planItems(level: SheetLevel, options: SheetOptions, toPaper: (p: Vec2) => PdfPoint): PdfPath[] {
  const byStyle = new Map<PlanStyle, PdfRing[]>();
  for (const item of level.drawing.items) {
    if (!prints(item.style, options)) continue;
    if (item.points.length < 2) continue;
    const ring: PdfRing = { points: item.points.map(toPaper), closed: item.closed };
    const list = byStyle.get(item.style);
    if (list) list.push(ring);
    else byStyle.set(item.style, [ring]);
  }
  const paths: PdfPath[] = [];
  for (const style of PLAN_STYLES) {
    const rings = byStyle.get(style);
    const look = PRINT_STYLES[style];
    if (!rings || !look) continue;
    // Open lines are never filled: they go in a stroke-only path of their own.
    const closed = rings.filter((r) => r.closed);
    const open = rings.filter((r) => !r.closed);
    if (closed.length && (look.fill || look.stroke)) paths.push(printPath(closed, look));
    if (open.length && look.stroke) paths.push(printPath(open, { ...look, fill: undefined }));
  }
  return paths;
}

function printPath(rings: PdfRing[], look: PrintStyle): PdfPath {
  return {
    kind: "path",
    rings,
    ...(look.fill ? { fill: look.fill } : {}),
    ...(look.fillOpacity !== undefined ? { fillOpacity: look.fillOpacity } : {}),
    ...(look.stroke ? { stroke: look.stroke, width: look.width ?? 0.18 } : {}),
    ...(look.dash ? { dash: look.dash } : {}),
    join: "round",
  };
}

/** Each room's name and area at its label point. */
function roomLabels(level: SheetLevel, units: UnitSystem, toPaper: (p: Vec2) => PdfPoint): PdfItem[] {
  return level.rooms.flatMap((room) => {
    const [x, y] = toPaper(room.label);
    const area = formatArea(room.area, units);
    // A patch of the floor's colour behind the label keeps roof and stair lines from running through it.
    const half = Math.max(textWidth(room.name, 2.8, true), textWidth(area, 2.2)) / 2 + 0.8;
    const patch: PdfRing = {
      points: [
        [x - half, y - 3.8],
        [x + half, y - 3.8],
        [x + half, y + 3.2],
        [x - half, y + 3.2],
      ],
      closed: true,
    };
    return [
      { kind: "path", rings: [patch], fill: ROOM_FILL },
      { kind: "text", x, y: y + 0.6, text: room.name, size: 2.8, bold: true, color: INK, anchor: "middle" },
      {
        kind: "text",
        x,
        y: y - 2.8,
        text: area,
        size: 2.2,
        color: THIN,
        anchor: "middle",
      },
    ] satisfies PdfItem[];
  });
}

/** A dimension's value as printed: millimetres without the unit (the title strip says so), or feet and inches. */
export function dimensionText(value: number, units: UnitSystem): string {
  return units === "metric" ? String(Math.round(value)) : formatLength(value, units);
}

/** Dimensions: extension lines, the line, ticks and the value, laid out as the app lays them out on screen. */
function dimensionItems(level: SheetLevel, units: UnitSystem, toPaper: (p: Vec2) => PdfPoint): PdfItem[] {
  const items: PdfItem[] = [];
  // `layoutDimension` works in screen pixels with y down: a pixel here is DIM_UNIT mm, y flipped.
  const project = (p: Vec2) => {
    const [x, y] = toPaper(p);
    return { x: x / DIM_UNIT, y: -y / DIM_UNIT };
  };
  const back = (p: { x: number; y: number }): PdfPoint => [p.x * DIM_UNIT, -p.y * DIM_UNIT];
  const lines: PdfRing[] = [];
  const ticks: PdfRing[] = [];
  for (const d of level.dimensions) {
    const layout = layoutDimension(d, project);
    if (!layout) continue;
    lines.push({ points: [back(layout.a), back(layout.b)], closed: false });
    for (const [a, b] of layout.extensions) lines.push({ points: [back(a), back(b)], closed: false });
    for (const [a, b] of layout.ticks) ticks.push({ points: [back(a), back(b)], closed: false });
    const [x, y] = back(layout.label);
    items.push({
      kind: "text",
      x,
      y,
      text: dimensionText(d.value, units),
      size: DIM_TEXT,
      color: LINE,
      angle: -layout.angle,
      anchor: "middle",
      baseline: "middle",
    });
  }
  if (lines.length) items.unshift({ kind: "path", rings: lines, stroke: LINE, width: 0.13 });
  if (ticks.length) items.unshift({ kind: "path", rings: ticks, stroke: LINE, width: 0.35 });
  return items;
}

/** A scale bar's segments: their count and the length of each in model mm, about 40 to 80 mm on paper. */
export function scaleBar(
  scale: number,
  units: UnitSystem,
): { segments: number; step: number; label: string } {
  const unit = units === "metric" ? 1000 : 304.8;
  const steps = units === "metric" ? [0.5, 1, 2, 5, 10, 20, 50] : [1, 2, 5, 10, 20, 50, 100];
  const segments = 5;
  for (const s of steps) {
    const paper = (s * unit * segments) / scale;
    if (paper >= 40) return { segments, step: s * unit, label: units === "metric" ? "m" : "ft" };
  }
  return { segments, step: steps[steps.length - 1]! * unit, label: units === "metric" ? "m" : "ft" };
}

/** The frame, and the strip along its bottom: project, level, scale, scale bar, date and page. */
function titleStrip(
  width: number,
  height: number,
  context: SheetContext,
  info: { level: string; page: number; pages: number; scale: number; paper: string },
): PdfItem[] {
  const left = MARGIN;
  const right = width - MARGIN;
  const bottom = MARGIN;
  const top = MARGIN + STRIP;
  const items: PdfItem[] = [];
  const box = (x0: number, y0: number, x1: number, y1: number): PdfRing => ({
    points: [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    closed: true,
  });
  // The strip's dividers: project | scale | date and page.
  const split1 = left + (right - left) * 0.45;
  const split2 = right - Math.min(70, (right - left) * 0.25);
  items.push({
    kind: "path",
    rings: [
      {
        points: [
          [left, top],
          [right, top],
        ],
        closed: false,
      },
      {
        points: [
          [split1, bottom],
          [split1, top],
        ],
        closed: false,
      },
      {
        points: [
          [split2, bottom],
          [split2, top],
        ],
        closed: false,
      },
    ],
    stroke: INK,
    width: 0.25,
  });
  const name = fitText(context.project, split1 - left - 8, 5, true);
  items.push(
    { kind: "text", x: left + 4, y: bottom + 10.5, text: name, size: 5, bold: true, color: INK },
    {
      kind: "text",
      x: left + 4,
      y: bottom + 4,
      text: fitText(info.level, split1 - left - 8, 3.5),
      size: 3.5,
      color: LINE,
    },
  );
  // Scale and its bar.
  const scaleText = `Scale ${scaleLabel(info.scale, context.units)} on ${info.paper}`;
  items.push({ kind: "text", x: split1 + 4, y: bottom + 12, text: scaleText, size: 3, color: INK });
  const bar = scaleBar(info.scale, context.units);
  const segment = bar.step / info.scale;
  const barX = split1 + 4;
  const barY = bottom + 5;
  const dark: PdfRing[] = [];
  const light: PdfRing[] = [];
  for (let i = 0; i < bar.segments; i++)
    (i % 2 ? light : dark).push(box(barX + i * segment, barY, barX + (i + 1) * segment, barY + 1.6));
  items.push({ kind: "path", rings: dark, fill: INK, stroke: INK, width: 0.13 });
  items.push({ kind: "path", rings: light, fill: WHITE, stroke: INK, width: 0.13 });
  const unitsOf = (k: number) => {
    const v = (k * bar.step) / (context.units === "metric" ? 1000 : 304.8);
    return String(Math.round(v * 100) / 100);
  };
  for (let i = 0; i <= bar.segments; i++) {
    const x = barX + i * segment;
    const value = unitsOf(i);
    // The last value is centred on its tick like the others, with the unit after it.
    if (i < bar.segments)
      items.push({ kind: "text", x, y: barY - 2.8, text: value, size: 2, color: LINE, anchor: "middle" });
    else
      items.push({
        kind: "text",
        x: x - textWidth(value, 2) / 2,
        y: barY - 2.8,
        text: `${value} ${bar.label}`,
        size: 2,
        color: LINE,
      });
  }
  if (context.units === "metric")
    items.push({
      kind: "text",
      x: split2 - 4,
      y: bottom + 12,
      text: "Dimensions in mm",
      size: 2.2,
      color: THIN,
      anchor: "end",
    });
  // Date, page and maker.
  items.push(
    { kind: "text", x: split2 + 4, y: bottom + 12, text: context.date, size: 3, color: INK },
    {
      kind: "text",
      x: split2 + 4,
      y: bottom + 7,
      text: `Sheet ${info.page} of ${info.pages}`,
      size: 2.6,
      color: LINE,
    },
    { kind: "text", x: split2 + 4, y: bottom + 2.6, text: "House Studio", size: 2.2, color: THIN },
  );
  // The frame, last so it draws over anything that runs to it.
  items.push({
    kind: "path",
    rings: [box(left, bottom, right, height - MARGIN)],
    stroke: INK,
    width: 0.35,
  });
  return items;
}

/** Text cut short with an ellipsis to fit a width, mm. */
function fitText(text: string, width: number, size: number, bold = false): string {
  if (textWidth(text, size, bold) <= width) return text;
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}…`, size, bold) > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** A north arrow at a point: a ring, a needle pointing north and an N, turned as the site says. */
function northArrow(centre: PdfPoint, turn: number): PdfItem[] {
  const [cx, cy] = centre;
  // Clockwise on the sheet is negative in PDF's y-up frame.
  const cos = Math.cos(-turn);
  const sin = Math.sin(-turn);
  const at = (x: number, y: number): PdfPoint => [cx + x * cos - y * sin, cy + x * sin + y * cos];
  const ring: PdfPoint[] = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    return [cx + 6 * Math.cos(a), cy + 6 * Math.sin(a)];
  });
  const letterAt = at(0, 7.6);
  return [
    { kind: "path", rings: [{ points: ring, closed: true }], fill: WHITE, stroke: INK, width: 0.25 },
    {
      kind: "path",
      rings: [{ points: [at(0, 4.6), at(2.2, -4), at(0, -2.6), at(-2.2, -4)], closed: true }],
      fill: INK,
      stroke: INK,
      width: 0.13,
      join: "round",
    },
    {
      kind: "text",
      x: letterAt[0],
      y: letterAt[1],
      text: "N",
      size: 2.8,
      bold: true,
      color: INK,
      angle: (-turn * 180) / Math.PI,
      anchor: "middle",
      baseline: "middle",
    },
  ];
}
