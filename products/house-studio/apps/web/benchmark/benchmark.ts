import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { closestPointOnSegment, distance, type Vec2 } from "@keystone/geometry";
import { readLetteringAndScale, recognitionOptions } from "../src/editor/pictureReading";
import { recognizePicture, type Recognition } from "../src/editor/recognition";
import { INK_MAP_MAX, luminanceOf } from "../src/editor/trace";

/**
 * The recognition benchmark (M4, ADR 0015, 0016): real scans read by `recognizePicture` as the editor reads
 * them, scored against the walls, doors and windows a person would model from each, and their lettering
 * read by `readLetteringAndScale`, scored against the room names lettered in the plan and the scale
 * (`e2e/fixtures/*.truth.json`, drawn by hand in the scan's pixels). Tolerances are in millimetres, so
 * plans at any scale are held to the same standard.
 */

export interface TruthOpening {
  kind: "door" | "window";
  /** From and to along the wall's main axis (x for a wall that runs more across than down), scan px. */
  at: [number, number];
}
export interface TruthWall {
  id: string;
  from: Vec2;
  to: Vec2;
  openings: TruthOpening[];
}
export interface Truth {
  /** What the plan is, for the test's name. */
  name: string;
  picture: string;
  /** Two points a known length apart, as Set scale would be given them. */
  scale: { from: Vec2; to: Vec2; mm: number };
  walls: TruthWall[];
  /** The room names lettered in the plan, as the editor names rooms, each at the middle of its lettering. */
  rooms: { name: string; at: Vec2 }[];
  /** Places where nothing found counts for or against: what a reading may or may not call walls. */
  ignore: { what: string; box: [number, number, number, number] }[];
}

export const FIXTURES = new URL("../e2e/fixtures/", import.meta.url);

/** Every plan with ground truth, by file name without `.truth.json`. */
export function benchmarkPlans(): string[] {
  return readdirSync(FIXTURES)
    .filter((f) => f.endsWith(".truth.json"))
    .map((f) => f.slice(0, -".truth.json".length))
    .sort();
}

export function loadTruth(plan: string): Truth {
  return JSON.parse(readFileSync(new URL(`${plan}.truth.json`, FIXTURES), "utf8")) as Truth;
}

/** How far a found wall's centreline may be from the true one, mm. */
const TOLERANCE_MM = 65;
/** A true wall counts as found when this much of it is. */
const FOUND = 0.8;
/** How far a found opening's centre and width may be off: this or a share of its width, whichever is more. */
const OPENING_MM = 125;

export interface Found {
  start: Vec2;
  end: Vec2;
  openings: { kind: string; centre: Vec2; width: number; confidence: number }[];
}

/** Millimetres to a pixel of the scan, from the truth's scale. */
export const mmPerScanPx = (truth: Truth) => truth.scale.mm / distance(truth.scale.from, truth.scale.to);

/** The scan's luminance at the ink map's size, as the editor reads it, and scan pixels to a map pixel. */
async function loadScan(
  truth: Truth,
): Promise<{ luminance: Uint8Array; width: number; height: number; inkScale: number }> {
  const image = await loadImage(readFileSync(new URL(truth.picture, FIXTURES)));
  const k = Math.min(1, INK_MAP_MAX / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * k));
  const height = Math.max(1, Math.round(image.height * k));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, width, height);
  const luminance = luminanceOf(context.getImageData(0, 0, width, height).data);
  return { luminance, width, height, inkScale: image.width / width };
}

/** The picture read as the editor reads it, and what recognition finds, in the scan's pixels. */
export async function recognizeScan(
  truth: Truth,
): Promise<{ found: Found[]; recognition: Recognition; ms: number }> {
  const { luminance, width, height, inkScale } = await loadScan(truth);
  const mmPerInk = mmPerScanPx(truth) * inkScale;
  const started = performance.now();
  const recognition = recognizePicture(luminance, width, height, recognitionOptions(mmPerInk));
  const ms = performance.now() - started;
  const px = (p: Vec2): Vec2 => [p[0] * inkScale, p[1] * inkScale];
  const found = recognition.walls.map((w) => {
    const start = px(w.start);
    const end = px(w.end);
    const length = distance(start, end);
    const dir: Vec2 = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    return {
      start,
      end,
      openings: w.openings.map((o) => ({
        kind: o.category,
        centre: [start[0] + dir[0] * o.offset * inkScale, start[1] + dir[1] * o.offset * inkScale] as Vec2,
        width: o.width * inkScale,
        confidence: o.confidence,
      })),
    };
  });
  return { found, recognition, ms };
}

const parallel = (a: Vec2, b: Vec2, c: Vec2, d: Vec2) => {
  const u = [b[0] - a[0], b[1] - a[1]];
  const v = [d[0] - c[0], d[1] - c[1]];
  return (
    Math.abs(u[0]! * v[1]! - u[1]! * v[0]!) / (Math.hypot(u[0]!, u[1]!) * Math.hypot(v[0]!, v[1]!)) < 0.1
  );
};

/** Points every 2 px along a segment. */
function samples(a: Vec2, b: Vec2): Vec2[] {
  const n = Math.max(1, Math.round(distance(a, b) / 2));
  return Array.from({ length: n + 1 }, (_, i) => [
    a[0] + ((b[0] - a[0]) * i) / n,
    a[1] + ((b[1] - a[1]) * i) / n,
  ]);
}

/** A true opening's centre and width, scan px: `at` is along the wall's main axis. */
export function openingCentre(w: TruthWall, o: TruthOpening): { centre: Vec2; width: number } {
  const axis = Math.abs(w.to[0] - w.from[0]) >= Math.abs(w.to[1] - w.from[1]) ? 0 : 1;
  const run = w.to[axis] - w.from[axis];
  const t = ((o.at[0] + o.at[1]) / 2 - w.from[axis]) / run;
  const centre: Vec2 = [w.from[0] + (w.to[0] - w.from[0]) * t, w.from[1] + (w.to[1] - w.from[1]) * t];
  return { centre, width: (Math.abs(o.at[1] - o.at[0]) * distance(w.from, w.to)) / Math.abs(run) };
}

export interface Score {
  wallsFound: number;
  wallPrecision: number;
  missed: string[];
  openingRecall: number;
  openingPrecision: number;
  openings: string;
  /** With `detail`: each true opening with what was found near it, then the false ones. */
  lines: string[];
}

export function score(truth: Truth, found: readonly Found[], detail = false): Score {
  const mm = mmPerScanPx(truth);
  const tolerance = TOLERANCE_MM / mm;
  const near = (p: Vec2, a: Vec2, b: Vec2) => closestPointOnSegment(p, a, b).distance <= tolerance;
  const ignored = (p: Vec2) =>
    truth.ignore.some(({ box: [x0, y0, x1, y1] }) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1);

  // Walls: how much of each true wall is found, and how much of what's found is true.
  const perWall = truth.walls.map((w) => {
    const points = samples(w.from, w.to);
    const covered = points.filter((p) =>
      found.some((f) => parallel(f.start, f.end, w.from, w.to) && near(p, f.start, f.end)),
    ).length;
    return { id: w.id, share: covered / points.length };
  });
  const wallsFound = perWall.filter((w) => w.share >= FOUND).length / perWall.length;
  let kept = 0;
  let right = 0;
  for (const f of found)
    for (const p of samples(f.start, f.end)) {
      if (ignored(p)) continue;
      kept++;
      if (truth.walls.some((w) => parallel(f.start, f.end, w.from, w.to) && near(p, w.from, w.to))) right++;
    }
  const wallPrecision = kept ? right / kept : 1;

  // Openings: each true door and window found as one of its kind, about where it is and about as wide.
  const slack = OPENING_MM / mm;
  const matches = (o: { kind: string; centre: Vec2; width: number }, t: { centre: Vec2; width: number }) =>
    distance(o.centre, t.centre) <= Math.max(slack, 0.25 * t.width) &&
    Math.abs(o.width - t.width) <= Math.max(slack, 0.3 * t.width);
  const all = found.flatMap((f) => f.openings);
  const trueOpenings = truth.walls.flatMap((w) =>
    w.openings.map((o) => ({ kind: o.kind, wall: w.id, ...openingCentre(w, o) })),
  );
  const openingsFound = trueOpenings.filter((t) => all.some((o) => o.kind === t.kind && matches(o, t)));
  const counted = all.filter((o) => !ignored(o.centre));
  const openingsRight = counted.filter((o) => trueOpenings.some((t) => t.kind === o.kind && matches(o, t)));
  const lines: string[] = [];
  if (detail) {
    const text = (o: { kind: string; centre: Vec2; width: number }) =>
      `${o.kind} ${o.centre.map(Math.round).join(",")} w${Math.round(o.width)}`;
    for (const t of trueOpenings) {
      const close = all.filter((o) => distance(o.centre, t.centre) < 3 * slack);
      lines.push(
        `TRUE ${text(t)} (${t.wall}) -> ${close.map((o) => `${text(o)} c${o.confidence.toFixed(2)}`).join(" | ") || "nothing"}`,
      );
    }
    for (const o of counted)
      if (!trueOpenings.some((t) => t.kind === o.kind && matches(o, t)))
        lines.push(`FALSE ${text(o)} c${o.confidence.toFixed(2)}`);
  }
  return {
    wallsFound,
    wallPrecision,
    missed: perWall.filter((w) => w.share < FOUND).map((w) => `${w.id} (${Math.round(w.share * 100)}%)`),
    openingRecall: trueOpenings.length ? openingsFound.length / trueOpenings.length : 1,
    openingPrecision: counted.length ? openingsRight.length / counted.length : 1,
    openings: `${openingsFound.length} of ${trueOpenings.length}`,
    lines,
  };
}

/**
 * The scan with its truth and what was found drawn over it, as a PNG: true walls in wide green, their doors
 * orange and windows blue; found walls in red with their openings as ticks (d, w, p); places to ignore in
 * purple, at `<base>.png`; and what was found in the scan's pixels at `<base>.found.json`. For checking a
 * truth file by eye and seeing what recognition gets wrong.
 */
export async function drawOverlay(truth: Truth, found: readonly Found[], base: string): Promise<void> {
  const round = (p: Vec2) => p.map((v) => Math.round(v * 10) / 10);
  mkdirSync(dirname(base), { recursive: true });
  writeFileSync(
    `${base}.found.json`,
    JSON.stringify(
      found.map((f) => ({
        from: round(f.start),
        to: round(f.end),
        openings: f.openings.map((o) => ({ ...o, centre: round(o.centre), width: Math.round(o.width) })),
      })),
    ),
  );
  const file = `${base}.png`;
  const image = await loadImage(readFileSync(new URL(truth.picture, FIXTURES)));
  const canvas = createCanvas(image.width, image.height);
  const c = canvas.getContext("2d");
  c.drawImage(image, 0, 0);
  c.fillStyle = "rgba(255,255,255,0.45)";
  c.fillRect(0, 0, image.width, image.height);
  const px = 1 / Math.max(0.5, Math.min(2, mmPerScanPx(truth) / 8));
  c.lineCap = "round";
  for (const { box } of truth.ignore) {
    c.strokeStyle = "rgba(150,0,200,0.8)";
    c.lineWidth = 2;
    c.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
  }
  for (const w of truth.walls) {
    c.strokeStyle = "rgba(0,170,60,0.45)";
    c.lineWidth = 14 * px;
    c.beginPath();
    c.moveTo(...w.from);
    c.lineTo(...w.to);
    c.stroke();
    for (const o of w.openings) {
      const { centre, width } = openingCentre(w, o);
      const length = distance(w.from, w.to);
      const d: Vec2 = [(w.to[0] - w.from[0]) / length, (w.to[1] - w.from[1]) / length];
      c.strokeStyle = o.kind === "door" ? "rgba(255,140,0,0.75)" : "rgba(0,110,255,0.75)";
      c.beginPath();
      c.moveTo(centre[0] - (d[0] * width) / 2, centre[1] - (d[1] * width) / 2);
      c.lineTo(centre[0] + (d[0] * width) / 2, centre[1] + (d[1] * width) / 2);
      c.stroke();
    }
  }
  c.font = `${Math.round(18 * px)}px sans-serif`;
  for (const f of found) {
    c.strokeStyle = "rgba(230,0,0,0.9)";
    c.lineWidth = 3 * px;
    c.beginPath();
    c.moveTo(...f.start);
    c.lineTo(...f.end);
    c.stroke();
    const length = distance(f.start, f.end);
    const n: Vec2 = [-(f.end[1] - f.start[1]) / length, (f.end[0] - f.start[0]) / length];
    const d: Vec2 = [n[1], -n[0]];
    for (const o of f.openings) {
      c.strokeStyle = "rgba(230,0,0,0.9)";
      for (const s of [-0.5, 0.5]) {
        const p: Vec2 = [o.centre[0] + d[0] * o.width * s, o.centre[1] + d[1] * o.width * s];
        c.beginPath();
        c.moveTo(p[0] - n[0] * 12 * px, p[1] - n[1] * 12 * px);
        c.lineTo(p[0] + n[0] * 12 * px, p[1] + n[1] * 12 * px);
        c.stroke();
      }
      c.fillStyle = "rgba(200,0,0,1)";
      c.fillText(
        `${o.kind[0]}${o.confidence < 0.7 ? "?" : ""}`,
        o.centre[0] + n[0] * 16 * px,
        o.centre[1] + n[1] * 16 * px,
      );
    }
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, await canvas.encode("png"));
}

// ── Lettering (ADR 0016) ─────────────────────────────────────

/** A room name read in a scan, in its pixels. */
export interface ReadName {
  readonly name: string;
  readonly at: Vec2;
}

/** The scan's lettering and scale as Find walls reads them when the scale isn't set, in the scan's pixels. */
export async function readScan(
  truth: Truth,
): Promise<{ rooms: ReadName[]; mmPerPx: number | null; dimensions: number; ms: number }> {
  const { luminance, width, height, inkScale } = await loadScan(truth);
  const started = performance.now();
  const { lettering, scale } = readLetteringAndScale(luminance, width, height);
  const ms = performance.now() - started;
  return {
    rooms: lettering.rooms.map((r) => ({ name: r.name, at: [r.at[0] * inkScale, r.at[1] * inkScale] })),
    mmPerPx: scale ? scale.mmPerPx / inkScale : null,
    dimensions: scale?.dimensions.length ?? 0,
    ms,
  };
}

/** How far a room name read may be from where it's lettered, mm. */
const ROOM_NAME_MM = 1000;
/** How far beyond the plan's walls names count, mm: as far as Find walls looks for them. */
const ROOM_MARGIN_MM = 300;

export interface LetteringScore {
  /** The share of the plan's room names read, each as the name it gives, where it's lettered. */
  roomRecall: number;
  /** The share of names read within the plan's walls that are its room names. */
  roomPrecision: number;
  /** The names missed, and those read wrongly. */
  missed: string[];
  wrong: string[];
  /** How far the scale read is from the truth's, as a share; null when none was read. */
  scaleError: number | null;
}

export function scoreLettering(
  truth: Truth,
  rooms: readonly ReadName[],
  mmPerPx: number | null,
): LetteringScore {
  const mm = mmPerScanPx(truth);
  const margin = ROOM_MARGIN_MM / mm;
  const xs = truth.walls.flatMap((w) => [w.from[0], w.to[0]]);
  const ys = truth.walls.flatMap((w) => [w.from[1], w.to[1]]);
  const inPlan = rooms.filter(
    (r) =>
      r.at[0] >= Math.min(...xs) - margin &&
      r.at[0] <= Math.max(...xs) + margin &&
      r.at[1] >= Math.min(...ys) - margin &&
      r.at[1] <= Math.max(...ys) + margin,
  );
  const used = new Set<number>();
  const missed: string[] = [];
  for (const t of truth.rooms) {
    let best = -1;
    inPlan.forEach((r, i) => {
      if (used.has(i) || r.name !== t.name || distance(r.at, t.at) * mm > ROOM_NAME_MM) return;
      if (best < 0 || distance(r.at, t.at) < distance(inPlan[best]!.at, t.at)) best = i;
    });
    if (best >= 0) used.add(best);
    else missed.push(t.name);
  }
  return {
    roomRecall: truth.rooms.length ? used.size / truth.rooms.length : 1,
    roomPrecision: inPlan.length ? used.size / inPlan.length : 1,
    missed,
    wrong: inPlan.filter((_, i) => !used.has(i)).map((r) => r.name),
    scaleError: mmPerPx === null ? null : mmPerPx / mm - 1,
  };
}
