import {
  add,
  closestPointOnSegment,
  containsPoint,
  distance,
  perp,
  rotate,
  scale,
  sub,
  type Vec2,
} from "@keystone/geometry";
import type { UnderlayEntity } from "../domain/schema";
import { startScale, underlayToPlan } from "../domain/underlays";
import type { ReadRoomName } from "./lettering";
import type { FoundShape } from "./overlay";
import { readPicture, type PictureInput, type PictureReading } from "./pictureReading";
import { UNSURE, type Recognition } from "./recognition";

export { RECOGNITION_MM, recognitionOptions } from "./pictureReading";

/**
 * Floor-plan recognition for the editor (ADR 0015, 0016): running it off the main thread, and what it finds
 * (walls, openings and room names) turned into the plan for the review.
 */

/**
 * Whether an underlay's scale has been set, so recognition can measure walls on it: a picture's has once it
 * differs from the scale it was imported at. A PDF page's drawing scale is shown and can be typed, and a
 * drawing has units, so theirs count as set.
 */
export function pictureScaleSet(u: Pick<UnderlayEntity, "pixels" | "scale" | "paper" | "drawing">): boolean {
  if (u.drawing || u.paper) return true;
  const start = startScale(u.pixels);
  return Math.abs(u.scale - start) > start * 1e-6;
}

// ── Running it ──────────────────────────────────────────────

/**
 * Reads a picture (`readPicture`: its lettering, its scale if it isn't set, its walls) in a Web Worker, so
 * the editor keeps running for the few seconds it takes; in place where there are no workers. The luminance
 * is handed over to the worker, not copied. `cancel` stops it.
 */
export function startRecognition(input: PictureInput): {
  result: Promise<PictureReading>;
  cancel: () => void;
} {
  if (typeof Worker === "undefined") {
    let cancelled = false;
    const result = new Promise<PictureReading>((resolve, reject) =>
      setTimeout(() => {
        if (cancelled) reject(new Error("Cancelled"));
        else resolve(readPicture(input));
      }, 0),
    );
    return { result, cancel: () => (cancelled = true) };
  }
  const worker = new Worker(new URL("./recognition.worker.ts", import.meta.url), { type: "module" });
  let settle: ((error: Error | null, value?: PictureReading) => void) | null = null;
  const result = new Promise<PictureReading>((resolve, reject) => {
    settle = (error, value) => {
      settle = null;
      worker.terminate();
      if (error) reject(error);
      else resolve(value!);
    };
  });
  worker.onmessage = (e: MessageEvent<PictureReading>) => settle?.(null, e.data);
  worker.onerror = (e) => {
    e.preventDefault();
    settle?.(new Error(e.message || "Recognition failed"));
  };
  worker.postMessage(input, [input.luminance.buffer]);
  return { result, cancel: () => settle?.(new Error("Cancelled")) };
}

// ── In the plan ─────────────────────────────────────────────

/** A door, window or open passage found in a wall, in the plan: as a drawing's, with a confidence. */
export interface ReviewOpening {
  readonly category: "door" | "window" | "passage";
  /** Its centre, mm along the wall from its start, and its width. */
  readonly offset: number;
  readonly width: number;
  readonly double: boolean;
  /** The jamb a single door hangs from, and the face it opens towards, looking from start to end. */
  readonly hinge: "start" | "end";
  readonly side: "left" | "right";
  readonly confidence: number;
}

/** A wall found in a picture, in the plan (mm): its centreline, thickness and openings. */
export interface ReviewWall {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thickness: number;
  readonly confidence: number;
  readonly openings: readonly ReviewOpening[];
}

/** The most a picture is turned to bring the walls found in it square to the plan, radians. */
const MAX_SQUARING = (5 * Math.PI) / 180;
/** Turns smaller than this are left alone. */
const MIN_SQUARING = (0.01 * Math.PI) / 180;

/**
 * What recognition found in an underlay's picture, in the plan: walls and openings in mm, with the sides
 * doors open to as the plan sees them (the picture's y runs down, the plan's up). Thicknesses are settled
 * (`settleThicknesses`) and coordinates rounded to the millimetre.
 *
 * Walls run along the drawing's directions, so a scan that's slightly turned gives walls slightly off
 * square: when they're within 5° of the plan's axes, they're turned square about the picture's centre, and
 * `turn` is how far (radians, counter-clockwise) the picture must turn with them to stay under them.
 * `inkScale` is image pixels per ink-map pixel.
 */
export function recognitionInPlan(
  u: Pick<UnderlayEntity, "pixels" | "position" | "scale" | "rotation">,
  recognition: Recognition,
  inkScale: number,
): { walls: ReviewWall[]; turn: number } {
  const quarter = Math.PI / 2;
  // The drawing's direction, (cos, sin) in the map with y down, is (cos, −sin) in the picture's frame.
  const along = u.rotation - recognition.angle;
  const off = along - Math.round(along / quarter) * quarter;
  const turn = Math.abs(off) > MIN_SQUARING && Math.abs(off) <= MAX_SQUARING ? -off : 0;
  const mm = inkScale * u.scale;
  const round = (p: Vec2): Vec2 => [Math.round(p[0]), Math.round(p[1])];
  const toPlan = (p: Vec2): Vec2 => {
    const q = underlayToPlan(u, [p[0] * inkScale, p[1] * inkScale]);
    return round(turn ? add(u.position, rotate(sub(q, u.position), turn)) : q);
  };
  const thicknesses = settleThicknesses(
    recognition.walls.map((w) => ({ thickness: w.thickness * mm, length: distance(w.start, w.end) })),
  );
  const walls = recognition.walls.flatMap((w, i): ReviewWall[] => {
    const start = toPlan(w.start);
    const end = toPlan(w.end);
    if (distance(start, end) < 1) return [];
    return [
      {
        start,
        end,
        thickness: thicknesses[i]!,
        confidence: w.confidence,
        openings: w.openings.map((o) => ({
          category: o.category,
          offset: Math.round(o.offset * mm),
          width: Math.round(o.width * mm),
          double: o.double,
          hinge: o.hinge,
          // Mirrored: the picture's left of a wall is the plan's right.
          side: o.side === "left" ? "right" : "left",
          confidence: o.confidence,
        })),
      },
    ];
  });
  return { walls, turn };
}

/** A room's name read in a picture, in the plan (mm). */
export interface ReviewRoom {
  /** The name the room it's in takes ("Living room"). */
  readonly name: string;
  /** The middle of its lettering. */
  readonly at: Vec2;
  /** The corners of its lettering's box. */
  readonly corners: readonly Vec2[];
  readonly confidence: number;
}

/** How far outside the walls found a room's name may be and still name a room in them, mm. */
const ROOM_NAME_MARGIN = 300;

/**
 * Room names read in an underlay's picture, in the plan, turned with the walls by `turn` (see
 * `recognitionInPlan`). Only names within the walls found are kept: a sheet's title block, legend and
 * schedules letter room names too.
 */
export function roomsInPlan(
  u: Pick<UnderlayEntity, "pixels" | "position" | "scale" | "rotation">,
  rooms: readonly ReadRoomName[],
  inkScale: number,
  turn: number,
  walls: readonly ReviewWall[],
): ReviewRoom[] {
  if (!walls.length) return [];
  const toPlan = (p: Vec2): Vec2 => {
    const q = underlayToPlan(u, [p[0] * inkScale, p[1] * inkScale]);
    const r = turn ? add(u.position, rotate(sub(q, u.position), turn)) : q;
    return [Math.round(r[0]), Math.round(r[1])];
  };
  const xs = walls.flatMap((w) => [w.start[0], w.end[0]]);
  const ys = walls.flatMap((w) => [w.start[1], w.end[1]]);
  const [x0, x1] = [Math.min(...xs) - ROOM_NAME_MARGIN, Math.max(...xs) + ROOM_NAME_MARGIN];
  const [y0, y1] = [Math.min(...ys) - ROOM_NAME_MARGIN, Math.max(...ys) + ROOM_NAME_MARGIN];
  return rooms.flatMap((r): ReviewRoom[] => {
    const at = toPlan(r.at);
    if (at[0] < x0 || at[0] > x1 || at[1] < y0 || at[1] > y1) return [];
    const [bx0, by0, bx1, by1] = r.box;
    const corners = (
      [
        [bx0, by0],
        [bx1 + 1, by0],
        [bx1 + 1, by1 + 1],
        [bx0, by1 + 1],
      ] as Vec2[]
    ).map(toPlan);
    return [{ name: r.name, at, corners, confidence: r.confidence }];
  });
}

/** Thicknesses within this share of each other are one thickness drawn a little unevenly. */
const SAME_THICKNESS = 0.15;
/** Settled thicknesses are whole multiples of this, mm. */
const THICKNESS_STEP = 5;

/**
 * Thicknesses measured in a picture, settled: each joins the first group (longest walls first) within 15% of
 * it, and a group takes its length-weighted median, rounded to 5 mm. A plan drawn with two or three wall
 * thicknesses gets two or three, not one for each pixel of difference.
 */
export function settleThicknesses(walls: readonly { thickness: number; length: number }[]): number[] {
  const order = walls.map((_, i) => i).sort((a, b) => walls[b]!.length - walls[a]!.length);
  const groups: { seed: number; members: number[] }[] = [];
  const groupOf = new Array<number>(walls.length);
  for (const i of order) {
    const t = walls[i]!.thickness;
    let g = groups.findIndex((group) => Math.abs(group.seed - t) <= SAME_THICKNESS * Math.max(group.seed, t));
    if (g < 0) {
      g = groups.length;
      groups.push({ seed: t, members: [] });
    }
    groups[g]!.members.push(i);
    groupOf[i] = g;
  }
  const values = groups.map(({ members }) => {
    const sorted = [...members].sort((a, b) => walls[a]!.thickness - walls[b]!.thickness);
    const total = sorted.reduce((sum, i) => sum + walls[i]!.length, 0);
    let run = 0;
    let median = walls[sorted[0]!]!.thickness;
    for (const i of sorted) {
      run += walls[i]!.length;
      median = walls[i]!.thickness;
      if (run >= total / 2) break;
    }
    return Math.max(THICKNESS_STEP, Math.round(median / THICKNESS_STEP) * THICKNESS_STEP);
  });
  return walls.map((_, i) => values[groupOf[i]!]!);
}

// ── The review ──────────────────────────────────────────────

/** What Find walls found in a picture underlay, while it's reviewed (ADR 0015). Never stored in the document. */
export interface RecognitionReview {
  readonly underlay: string;
  /** Finding: the worker is still at it. Ready: walls to review. */
  readonly status: "finding" | "ready";
  readonly walls: readonly ReviewWall[];
  /** How far the picture turns with the walls when they're made, radians (see `recognitionInPlan`). */
  readonly turn: number;
  /** Walls left out, by index. */
  readonly droppedWalls: ReadonlySet<number>;
  /** Openings left out, as `wall:opening` indices. */
  readonly droppedOpenings: ReadonlySet<string>;
  /** Room names read in the picture (ADR 0016), which name the rooms the walls made enclose. */
  readonly rooms: readonly ReviewRoom[];
  /** Room names left out, by index. */
  readonly droppedRooms: ReadonlySet<number>;
  /** How many dimensions the picture's scale was read from, when Find walls read it; else null. */
  readonly scaleFrom: number | null;
  /** How long finding took, s. */
  readonly seconds: number;
}

/** A wall in a review, one of its openings, or a room's name. */
export type ReviewItem = { readonly wall: number; readonly opening?: number } | { readonly room: number };

export const openingKey = (wall: number, opening: number): string => `${wall}:${opening}`;

/** Whether a wall, opening or room name in a review is left out: an opening is when its wall is. */
export function reviewDropped(review: RecognitionReview, item: ReviewItem): boolean {
  if ("room" in item) return review.droppedRooms.has(item.room);
  if (review.droppedWalls.has(item.wall)) return true;
  return item.opening !== undefined && review.droppedOpenings.has(openingKey(item.wall, item.opening));
}

/** Whether two review items are the same one. */
export function sameReviewItem(a: ReviewItem | null, b: ReviewItem | null): boolean {
  if (!a || !b) return a === b;
  if ("room" in a || "room" in b) return "room" in a && "room" in b && a.room === b.room;
  return a.wall === b.wall && a.opening === b.opening;
}

/** The review with a wall, opening or room name left out, or put back. */
export function toggleReviewItem(review: RecognitionReview, item: ReviewItem): RecognitionReview {
  if ("room" in item) {
    const droppedRooms = new Set(review.droppedRooms);
    if (!droppedRooms.delete(item.room)) droppedRooms.add(item.room);
    return { ...review, droppedRooms };
  }
  if (item.opening === undefined) {
    const droppedWalls = new Set(review.droppedWalls);
    if (!droppedWalls.delete(item.wall)) droppedWalls.add(item.wall);
    return { ...review, droppedWalls };
  }
  const key = openingKey(item.wall, item.opening);
  const droppedOpenings = new Set(review.droppedOpenings);
  if (!droppedOpenings.delete(key)) droppedOpenings.add(key);
  return { ...review, droppedOpenings };
}

/** The walls a review keeps, each with the openings it keeps. */
export function keptWalls(review: RecognitionReview): ReviewWall[] {
  return review.walls.flatMap((w, i) =>
    review.droppedWalls.has(i)
      ? []
      : [{ ...w, openings: w.openings.filter((_, j) => !review.droppedOpenings.has(openingKey(i, j))) }],
  );
}

/** The room names a review keeps. */
export function keptRooms(review: RecognitionReview): ReviewRoom[] {
  return review.rooms.filter((_, i) => !review.droppedRooms.has(i));
}

/**
 * The room name, wall or opening at a plan point: a room name whose lettering it's on (with `slack` mm to
 * spare), else the wall whose band is nearest, and the opening of it the point is beside, if any.
 */
export function reviewItemAt(
  review: Pick<RecognitionReview, "walls" | "rooms">,
  p: Vec2,
  slack: number,
): ReviewItem | null {
  const room = review.rooms.findIndex((r) => {
    const xs = r.corners.map((c) => c[0]);
    const ys = r.corners.map((c) => c[1]);
    if (p[0] < Math.min(...xs) - slack || p[0] > Math.max(...xs) + slack) return false;
    if (p[1] < Math.min(...ys) - slack || p[1] > Math.max(...ys) + slack) return false;
    return (
      containsPoint(r.corners, p) ||
      r.corners.some((c, i) => {
        const d = closestPointOnSegment(p, c, r.corners[(i + 1) % r.corners.length]!).distance;
        return d <= slack;
      })
    );
  });
  if (room >= 0) return { room };
  const { walls } = review;
  let best: ReviewItem | null = null;
  let nearest = Infinity;
  walls.forEach((w, i) => {
    const { distance: d, t } = closestPointOnSegment(p, w.start, w.end);
    if (d > w.thickness / 2 + slack || d >= nearest) return;
    nearest = d;
    const along = t * distance(w.start, w.end);
    const opening = w.openings.findIndex((o) => Math.abs(along - o.offset) <= o.width / 2);
    best = opening >= 0 ? { wall: i, opening } : { wall: i };
  });
  return best;
}

/** Segments in a door swing's quarter circle. */
const SWING_SEGMENTS = 12;

/**
 * How a review is drawn in the plan: each wall's band, each opening's gap across it, and a door's swing or
 * a window's glazing line; unsure ones (confidence under {@link UNSURE}), left-out ones and the one under the
 * pointer marked.
 */
export function reviewShapes(review: RecognitionReview, hover: ReviewItem | null): FoundShape[] {
  const walls: FoundShape[] = [];
  const openings: FoundShape[] = [];
  const on = hover && "wall" in hover ? hover : null;
  review.walls.forEach((w, i) => {
    const length = distance(w.start, w.end);
    if (length < 1) return;
    const dir: Vec2 = scale(sub(w.end, w.start), 1 / length);
    const n = perp(dir);
    const at = (u: number, o: number): Vec2 => add(w.start, add(scale(dir, u), scale(n, o)));
    const half = w.thickness / 2;
    const wallDropped = review.droppedWalls.has(i);
    walls.push({
      kind: "wall",
      points: [at(0, half), at(length, half), at(length, -half), at(0, -half)],
      unsure: w.confidence < UNSURE,
      dropped: wallDropped,
      hot: on?.wall === i && on.opening === undefined,
    });
    w.openings.forEach((o, j) => {
      const a = o.offset - o.width / 2;
      const b = o.offset + o.width / 2;
      const mark = {
        unsure: o.confidence < UNSURE,
        dropped: wallDropped || review.droppedOpenings.has(openingKey(i, j)),
        hot: on?.wall === i && on.opening === j,
      };
      openings.push({
        kind: "opening",
        points: [at(a, half), at(b, half), at(b, -half), at(a, -half)],
        ...mark,
      });
      if (o.category === "window") openings.push({ kind: "line", points: [at(a, 0), at(b, 0)], ...mark });
      if (o.category !== "door") return;
      const side = o.side === "left" ? 1 : -1;
      const leaves: [number, number][] = o.double
        ? [
            [a, 1],
            [b, -1],
          ]
        : [o.hinge === "start" ? [a, 1] : [b, -1]];
      const radius = o.double ? o.width / 2 : o.width;
      for (const [hinge, towards] of leaves) {
        const points: Vec2[] = [];
        for (let k = 0; k <= SWING_SEGMENTS; k++) {
          const phi = (k / SWING_SEGMENTS) * (Math.PI / 2);
          points.push(at(hinge + towards * radius * Math.cos(phi), side * (half + radius * Math.sin(phi))));
        }
        points.push(at(hinge, side * half));
        openings.push({ kind: "line", points, ...mark });
      }
    });
  });
  const names = review.rooms.map((r, i): FoundShape => ({
    kind: "name",
    points: r.corners,
    text: r.name,
    unsure: r.confidence < UNSURE,
    dropped: review.droppedRooms.has(i),
    hot: !!hover && "room" in hover && hover.room === i,
  }));
  return [...walls, ...openings, ...names];
}
