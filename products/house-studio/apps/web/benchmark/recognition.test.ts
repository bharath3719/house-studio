import { readFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { closestPointOnSegment, distance, type Vec2 } from "@keystone/geometry";
import { describe, expect, it } from "vitest";
import { recognitionOptions } from "../src/editor/planRecognition";
import { recognizePicture, type Recognition } from "../src/editor/recognition";
import { INK_MAP_MAX, luminanceOf } from "../src/editor/trace";

/**
 * The recognition benchmark (M4): a real scan read by `recognizePlan` and scored against the walls,
 * doors and windows a person would model from it (e2e/fixtures/usda-plan-7048.truth.json). The picture is
 * reduced to an ink map exactly as the editor does it, and the scale is the one Set scale gives from the
 * plan's 28' front. Scores are printed, and each must stay above its floor.
 */

interface TruthOpening {
  kind: "door" | "window";
  at: [number, number];
}
interface TruthWall {
  id: string;
  from: Vec2;
  to: Vec2;
  openings: TruthOpening[];
}
interface Truth {
  picture: string;
  scale: { from: Vec2; to: Vec2; mm: number };
  walls: TruthWall[];
  ignore: { what: string; box: [number, number, number, number] }[];
}

const fixtures = new URL("../e2e/fixtures/", import.meta.url);
const truth = JSON.parse(readFileSync(new URL("usda-plan-7048.truth.json", fixtures), "utf8")) as Truth;

/** How far a found wall's centreline may be from the true one, scan px (about 65 mm here). */
const TOLERANCE = 8;
/** A true wall counts as found when this much of it is. */
const FOUND = 0.8;

interface Found {
  start: Vec2;
  end: Vec2;
  openings: { kind: string; centre: Vec2; width: number; confidence: number }[];
}

/** The picture read as the editor reads it, and what recognition finds, in the scan's pixels. */
async function recognizeScan(): Promise<{ found: Found[]; recognition: Recognition; ms: number }> {
  const image = await loadImage(readFileSync(new URL(truth.picture, fixtures)));
  const k = Math.min(1, INK_MAP_MAX / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * k));
  const height = Math.max(1, Math.round(image.height * k));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, width, height);
  const luminance = luminanceOf(context.getImageData(0, 0, width, height).data);
  const inkScale = image.width / width;
  const mmPerInk = (truth.scale.mm / distance(truth.scale.from, truth.scale.to)) * inkScale;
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

const ignored = (p: Vec2) =>
  truth.ignore.some(({ box: [x0, y0, x1, y1] }) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1);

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

const near = (p: Vec2, a: Vec2, b: Vec2) => closestPointOnSegment(p, a, b).distance <= TOLERANCE;

function openingCentre(w: TruthWall, o: TruthOpening): { centre: Vec2; width: number } {
  const horizontal = Math.abs(w.to[0] - w.from[0]) > Math.abs(w.to[1] - w.from[1]);
  const mid = (o.at[0] + o.at[1]) / 2;
  const across = horizontal ? (w.from[1] + w.to[1]) / 2 : (w.from[0] + w.to[0]) / 2;
  return { centre: horizontal ? [mid, across] : [across, mid], width: o.at[1] - o.at[0] };
}

function score(found: readonly Found[]) {
  // Walls: how much of each true wall is found, and how much of what's found is true.
  const perWall = truth.walls.map((w) => {
    const points = samples(w.from, w.to);
    const covered = points.filter((p) =>
      found.some((f) => parallel(f.start, f.end, w.from, w.to) && near(p, f.start, f.end)),
    ).length;
    return { id: w.id, share: covered / points.length, length: distance(w.from, w.to) };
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
  const matches = (o: { kind: string; centre: Vec2; width: number }, t: { centre: Vec2; width: number }) =>
    distance(o.centre, t.centre) <= Math.max(15, 0.25 * t.width) &&
    Math.abs(o.width - t.width) <= Math.max(15, 0.3 * t.width);
  const all = found.flatMap((f) => f.openings);
  const trueOpenings = truth.walls.flatMap((w) =>
    w.openings.map((o) => ({ kind: o.kind, ...openingCentre(w, o) })),
  );
  const openingsFound = trueOpenings.filter((t) => all.some((o) => o.kind === t.kind && matches(o, t)));
  const counted = all.filter((o) => !ignored(o.centre));
  const openingsRight = counted.filter((o) => trueOpenings.some((t) => t.kind === o.kind && matches(o, t)));
  // RECOGNITION_DETAIL=1 lists each true opening with what was found near it, then the false ones.
  if (process.env.RECOGNITION_DETAIL) {
    const text = (o: { kind: string; centre: Vec2; width: number }) =>
      `${o.kind} ${o.centre.map(Math.round).join(",")} w${Math.round(o.width)}`;
    for (const t of trueOpenings) {
      const close = all.filter((o) => distance(o.centre, t.centre) < 60);
      console.log(
        "TRUE",
        text(t),
        "->",
        close.map((o) => `${text(o)} c${o.confidence.toFixed(2)}`).join(" | ") || "nothing",
      );
    }
    for (const o of counted)
      if (!trueOpenings.some((t) => t.kind === o.kind && matches(o, t)))
        console.log("FALSE", text(o), `c${o.confidence.toFixed(2)}`);
  }
  return {
    wallsFound,
    wallPrecision,
    missed: perWall.filter((w) => w.share < FOUND).map((w) => `${w.id} (${Math.round(w.share * 100)}%)`),
    openingRecall: openingsFound.length / trueOpenings.length,
    openingPrecision: counted.length ? openingsRight.length / counted.length : 1,
    openings: `${openingsFound.length} of ${trueOpenings.length}`,
  };
}

describe("recognition benchmark: USDA Plan No. 7048", () => {
  it("finds the plan's walls, doors and windows", async () => {
    const { found, recognition, ms } = await recognizeScan();
    const s = score(found);
    console.log(
      [
        `walls found: ${Math.round(s.wallsFound * 100)}% of ${truth.walls.length}`,
        `wall precision: ${Math.round(s.wallPrecision * 100)}%`,
        `openings found: ${s.openings} (${Math.round(s.openingRecall * 100)}%)`,
        `opening precision: ${Math.round(s.openingPrecision * 100)}%`,
        `missed: ${s.missed.join(", ") || "none"}`,
        `${recognition.walls.length} walls in ${Math.round(ms)} ms, drawing at ${((recognition.angle * 180) / Math.PI).toFixed(2)}°`,
      ].join("\n"),
    );
    // Floors a little under what it scores (96%, 93%, 100%, 86% when written): raise them as it improves.
    expect(s.wallsFound).toBeGreaterThanOrEqual(0.9);
    expect(s.wallPrecision).toBeGreaterThanOrEqual(0.88);
    expect(s.openingRecall).toBeGreaterThanOrEqual(0.9);
    expect(s.openingPrecision).toBeGreaterThanOrEqual(0.8);
  }, 60_000);
});
