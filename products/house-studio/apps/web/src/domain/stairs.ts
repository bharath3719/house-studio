import {
  add,
  cross,
  extrudePolygon,
  fromAngle,
  normalize,
  perp,
  scale,
  signedArea,
  sub,
  triangulate,
  unionPolygons,
  type Vec2,
} from "@keystone/geometry";
import { levelAbove } from "./levels";
import { TriangleSink, type SurfaceMesh } from "./meshSink";
import {
  MAX_STAIR_RISERS,
  MIN_STAIR_GOING,
  MIN_STAIR_RISERS,
  MIN_STAIR_WIDTH,
  type LevelEntity,
  type StairEntity,
  type Vec3,
} from "./schema";

/** Thickness of each flight's waist and of a landing, square to the slope, mm. */
export const STAIR_WAIST = 150;
/** New stairs get as few risers as keep each one under this, mm. */
const TARGET_RISER = 180;

/**
 * Comfortable limits the inspector warns past: risers up to 220 mm, treads of 220 mm or more, no
 * steeper than 42°, and two risers plus a going between 550 and 700 mm (the usual rules for stairs in
 * homes, e.g. England's Approved Document K; the US IRC is a little stricter on risers).
 */
export const STAIR_LIMITS = {
  maxRiser: 220,
  minGoing: 220,
  maxPitch: (42 * Math.PI) / 180,
  minStride: 550,
  maxStride: 700,
} as const;

/** What a stair's geometry is made from: its fields and how far it climbs. */
export type StairParams = Pick<
  StairEntity,
  "shape" | "start" | "angle" | "side" | "width" | "risers" | "going" | "split" | "gap"
> & {
  /** Height it climbs, mm. */
  readonly rise: number;
};

/** How far a stair on a level climbs: to the floor of the level above, or the level's own height on the top one. */
export function stairRise(levels: readonly LevelEntity[], levelId: string): number {
  const level = levels.find((l) => l.id === levelId);
  if (!level) return 0;
  const above = levelAbove(levels, levelId);
  return above ? above.elevation - level.elevation : level.height;
}

/** Risers for a new stair climbing `rise`: as few as keep each one under 180 mm. */
export function stairRisersFor(rise: number): number {
  return Math.min(MAX_STAIR_RISERS, Math.max(MIN_STAIR_RISERS, Math.ceil(rise / TARGET_RISER - 1e-9)));
}

/** Risers up to the landing that L and U stairs can have: at least one each side of it. */
export const clampSplit = (split: number, risers: number): number =>
  Math.min(Math.max(1, Math.round(split)), Math.max(1, risers - 1));

/** One flight: a run of steps between floors and landings. */
export interface StairFlight {
  /** Where its first riser meets the side it is measured from, in plan, mm. */
  readonly origin: Vec2;
  /** Direction up the flight. */
  readonly dir: Vec2;
  /** Across the flight, from `origin` towards its other side. */
  readonly across: Vec2;
  /** Risers in it, the last one onto the landing or floor at its top. */
  readonly risers: number;
  /** Height of its foot above the level's floor, mm. */
  readonly base: number;
  /** True if it starts on the level's floor (false: on a landing). */
  readonly onFloor: boolean;
  /** Length in plan from its first riser to its last, mm. */
  readonly run: number;
}

/** A stair's shape, worked out from its fields. Heights are above its level's floor. */
export interface StairGeometry {
  /** Its footprint, counter-clockwise: also the opening it cuts in the floor above. */
  readonly outline: readonly Vec2[];
  readonly flights: readonly StairFlight[];
  /** The landing between two flights, counter-clockwise, and the height of its top. */
  readonly landing: { readonly polygon: readonly Vec2[]; readonly height: number } | null;
  /** The walking line up its middle, from the foot to the top. */
  readonly walkLine: readonly Vec2[];
  /** Height of each riser, mm. */
  readonly riser: number;
  readonly going: number;
  readonly width: number;
  /** Total climb, mm. */
  readonly rise: number;
  /** Slope of the flights, radians. */
  readonly pitch: number;
  /** Length of the walking line in plan, mm. */
  readonly length: number;
  /** Risers up to the landing (all of them for a straight stair). */
  readonly split: number;
}

type Rect = readonly [x0: number, y0: number, x1: number, y1: number];

const rectPolygon = ([x0, y0, x1, y1]: Rect): Vec2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

/**
 * A stair's flights, landing, footprint and walking line. It is laid out in its own frame, x up the first
 * flight from `start` and y across it towards `side`: the first flight runs along x, an L turns at a
 * square landing and runs on along y, a U turns at a landing as deep as a flight is wide and comes back
 * `gap` beside the first. Null if its sizes can't make a stair.
 */
export function stairGeometry(params: StairParams): StairGeometry | null {
  const risers = Math.round(params.risers);
  const { width: w, going: g, rise } = params;
  if (
    !(risers >= MIN_STAIR_RISERS && risers <= MAX_STAIR_RISERS) ||
    !(w >= MIN_STAIR_WIDTH) ||
    !(g >= MIN_STAIR_GOING) ||
    !(rise > 0) ||
    !(params.gap >= 0)
  )
    return null;
  const h = rise / risers;
  const u = fromAngle(params.angle);
  const v = scale(perp(u), params.side === "left" ? 1 : -1);
  const toWorld = ([x, y]: Vec2): Vec2 => [
    params.start[0] + u[0] * x + v[0] * y,
    params.start[1] + u[1] * x + v[1] * y,
  ];
  const turn = ([x, y]: Vec2): Vec2 => [u[0] * x + v[0] * y, u[1] * x + v[1] * y];
  const flight = (origin: Vec2, dir: Vec2, n: number, base: number): StairFlight => ({
    origin: toWorld(origin),
    dir: turn(dir),
    across: turn([-dir[1], dir[0]]),
    risers: n,
    base,
    onFloor: base === 0,
    run: (n - 1) * g,
  });

  let flights: StairFlight[];
  let rects: Rect[];
  let walk: Vec2[];
  let landing: { polygon: Vec2[]; height: number } | null = null;
  let split = risers;
  if (params.shape === "straight") {
    const run = (risers - 1) * g;
    flights = [flight([0, 0], [1, 0], risers, 0)];
    rects = [[0, 0, run, w]];
    walk = [
      [0, w / 2],
      [run, w / 2],
    ];
  } else {
    split = clampSplit(params.split, risers);
    const a = (split - 1) * g;
    const b = (risers - split - 1) * g;
    const top = split * h;
    if (params.shape === "L") {
      const pad: Rect = [a, 0, a + w, w];
      flights = [flight([0, 0], [1, 0], split, 0), flight([a + w, w], [0, 1], risers - split, top)];
      rects = [[0, 0, a, w], pad, [a, w, a + w, w + b]];
      landing = { polygon: rectPolygon(pad), height: top };
      walk = [
        [0, w / 2],
        [a + w / 2, w / 2],
        [a + w / 2, w + b],
      ];
    } else {
      const gap = params.gap;
      const pad: Rect = [a, 0, a + w, 2 * w + gap];
      flights = [flight([0, 0], [1, 0], split, 0), flight([a, 2 * w + gap], [-1, 0], risers - split, top)];
      rects = [[0, 0, a, w], pad, [a - b, w + gap, a, 2 * w + gap], [Math.max(0, a - b), w, a, w + gap]];
      landing = { polygon: rectPolygon(pad), height: top };
      walk = [
        [0, w / 2],
        [a + w / 2, w / 2],
        [a + w / 2, 1.5 * w + gap],
        [a - b, 1.5 * w + gap],
      ];
    }
  }
  const regions = unionPolygons(
    rects.filter(([x0, y0, x1, y1]) => x1 - x0 > 1e-6 && y1 - y0 > 1e-6).map(rectPolygon),
  );
  const footprint = regions.sort((p, q) => signedArea(q.outer) - signedArea(p.outer))[0]?.outer;
  if (!footprint) return null;
  const ccw = (ring: Vec2[]) => (signedArea(ring) >= 0 ? ring : ring.reverse());
  const walkLine = walk.map(toWorld);
  let length = 0;
  for (let i = 1; i < walkLine.length; i++) {
    const d = sub(walkLine[i]!, walkLine[i - 1]!);
    length += Math.hypot(d[0], d[1]);
  }
  return {
    outline: ccw(footprint.map(toWorld)),
    flights,
    landing: landing && { polygon: ccw(landing.polygon.map(toWorld)), height: landing.height },
    walkLine,
    riser: h,
    going: g,
    width: w,
    rise,
    pitch: Math.atan2(h, g),
    length,
    split,
  };
}

/** Which surface of a stair a run of triangles is: the treads and landing tops, or the rest of its body. */
export type StairSurface = "tread" | "body";

/**
 * A flight's side profile in its own (along, height) plane, counter-clockwise: the steps on top, and
 * underneath a waist parallel to the slope, cut off at the floor for a flight that starts on one.
 */
export function flightProfile(f: StairFlight, riser: number, going: number): Vec2[] {
  const n = f.risers;
  const z0 = f.base;
  const pts: Vec2[] = [];
  for (let k = 0; k < n; k++) pts.push([k * going, z0 + k * riser], [k * going, z0 + (k + 1) * riser]);
  const end = (n - 1) * going;
  const slope = riser / going;
  const waist = STAIR_WAIST / Math.cos(Math.atan(slope));
  const soffit = (x: number) => z0 + x * slope - waist;
  if (f.onFloor) {
    pts.push([end, Math.max(z0, soffit(end))]);
    const toe = waist / slope;
    if (soffit(end) > z0 && toe > 0 && toe < end) pts.push([toe, z0]);
  } else {
    pts.push([end, soffit(end)], [0, soffit(0)]);
  }
  const ring: Vec2[] = [];
  for (const p of pts) {
    const last = ring[ring.length - 1];
    if (!last || Math.abs(last[0] - p[0]) > 1e-9 || Math.abs(last[1] - p[1]) > 1e-9) ring.push(p);
  }
  while (
    ring.length > 1 &&
    Math.abs(ring[0]![0] - ring.at(-1)![0]) < 1e-9 &&
    Math.abs(ring[0]![1] - ring.at(-1)![1]) < 1e-9
  )
    ring.pop();
  return signedArea(ring) >= 0 ? ring : ring.reverse();
}

/**
 * A stair as closed solids: one per flight (its side profile carried across its width) and one for the
 * landing. Flights of a single riser have no treads and no solid; the landing or floor is their step.
 */
export function stairSolids(geometry: StairGeometry): SurfaceMesh<StairSurface>[] {
  const solids: SurfaceMesh<StairSurface>[] = [];
  const { riser, going, width } = geometry;
  for (const f of geometry.flights) {
    if (f.risers < 2) continue;
    const profile = flightProfile(f, riser, going);
    if (profile.length < 3) continue;
    const at = ([x, z]: Vec2, y: number): Vec3 => [
      f.origin[0] + f.dir[0] * x + f.across[0] * y,
      f.origin[1] + f.dir[1] * x + f.across[1] * y,
      z,
    ];
    const sink = new TriangleSink<StairSurface>();
    // An anticlockwise profile faces back across the flight when (along, across, up) is right-handed,
    // and the other way for a stair mirrored to the right. Wound once for the whole side, so the
    // zero-area triangles the triangulation keeps on straight runs match their neighbours.
    const facesNear = cross(f.dir, f.across) > 0;
    const triangles = triangulate(profile);
    for (let t = 0; t < triangles.length; t += 3) {
      const [p, q, r] = [profile[triangles[t]!]!, profile[triangles[t + 1]!]!, profile[triangles[t + 2]!]!];
      if (facesNear) {
        sink.add("body", at(p, 0), at(q, 0), at(r, 0));
        sink.add("body", at(p, width), at(r, width), at(q, width));
      } else {
        sink.add("body", at(p, 0), at(r, 0), at(q, 0));
        sink.add("body", at(p, width), at(q, width), at(r, width));
      }
    }
    profile.forEach((p, i) => {
      const q = profile[(i + 1) % profile.length]!;
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-9) return;
      // Outwards from a counter-clockwise profile is to the right of each edge.
      const nx = (q[1] - p[1]) / len;
      const nz = -(q[0] - p[0]) / len;
      const outward: Vec3 = [f.dir[0] * nx, f.dir[1] * nx, nz];
      const surface: StairSurface = nz > 0.99 ? "tread" : "body";
      sink.add(surface, at(p, 0), at(q, 0), at(q, width), outward);
      sink.add(surface, at(p, 0), at(q, width), at(p, width), outward);
    });
    solids.push(sink.build(["tread", "body"]));
  }
  if (geometry.landing) {
    const depth = STAIR_WAIST / Math.cos(geometry.pitch);
    const { height, polygon } = geometry.landing;
    const prism = extrudePolygon(polygon, height - depth, height);
    const g = prism.groups;
    solids.push({
      positions: prism.positions,
      normals: prism.normals,
      groups: [
        { surface: "tread", start: g.top[0], count: g.top[1] },
        { surface: "body", start: g.bottom[0], count: g.bottom[1] },
        { surface: "body", start: g.sides[0], count: g.sides[1] },
      ],
    });
  }
  return solids;
}

/** All of a stair's solids as one mesh, for the scene. */
export function stairMesh(geometry: StairGeometry): SurfaceMesh<StairSurface> {
  const sink = new TriangleSink<StairSurface>();
  for (const solid of stairSolids(geometry)) sink.addMesh(solid, (s) => s);
  return sink.build(["tread", "body"]);
}

/** A stair drawn in plan: lines below the cut, lines above it (dashed), and the walking line with its arrow. */
export interface StairPlanLines {
  readonly solid: readonly (readonly Vec2[])[];
  readonly hidden: readonly (readonly Vec2[])[];
}

/**
 * A stair's plan lines with the level cut `cutHeight` above its floor: the sides of each flight and a
 * line at every riser, solid up to the cut and dashed above it, a break line where a flight passes
 * through the cut, the landing, and the walking line from a ring at the foot to an arrow at the top.
 * Pass Infinity for the stair seen whole, as through the opening in the floor above.
 */
export function stairPlanLines(geometry: StairGeometry, cutHeight: number): StairPlanLines {
  const solid: Vec2[][] = [];
  const hidden: Vec2[][] = [];
  const { riser, going, width } = geometry;
  for (const f of geometry.flights) {
    const at = (x: number, y: number): Vec2 => [
      f.origin[0] + f.dir[0] * x + f.across[0] * y,
      f.origin[1] + f.dir[1] * x + f.across[1] * y,
    ];
    let firstAbove = f.risers + 1;
    for (let k = 1; k <= f.risers; k++) {
      const above = f.base + k * riser > cutHeight + 1e-6;
      if (above && firstAbove > f.risers) firstAbove = k;
      (above ? hidden : solid).push([at((k - 1) * going, 0), at((k - 1) * going, width)]);
    }
    const cut = Math.min(Math.max((firstAbove - 1) * going, 0), f.run);
    for (const y of [0, width]) {
      if (cut > 1e-6) solid.push([at(0, y), at(cut, y)]);
      if (cut < f.run - 1e-6) hidden.push([at(cut, y), at(f.run, y)]);
    }
    if (firstAbove > 1 && firstAbove <= f.risers) solid.push([at(cut - going, 0), at(cut, width)]);
  }
  if (geometry.landing) {
    const ring = [...geometry.landing.polygon, geometry.landing.polygon[0]!];
    (geometry.landing.height > cutHeight + 1e-6 ? hidden : solid).push(ring);
  }
  const walk = geometry.walkLine;
  solid.push([...walk]);
  const end = walk[walk.length - 1]!;
  const back = normalize(sub(walk[walk.length - 2]!, end));
  const side = perp(back);
  const head = Math.min(200, width / 3);
  solid.push([
    add(end, add(scale(back, head), scale(side, head / 2))),
    end,
    add(end, add(scale(back, head), scale(side, -head / 2))),
  ]);
  const r = Math.min(50, width / 10);
  solid.push(
    Array.from({ length: 17 }, (_, i): Vec2 => {
      const t = (i / 16) * 2 * Math.PI;
      return [walk[0]![0] + r * Math.cos(t), walk[0]![1] + r * Math.sin(t)];
    }),
  );
  return { solid, hidden };
}

/** Something about a stair's proportions past the comfortable limits, and by how much. */
export type StairWarning =
  | { readonly kind: "riser"; readonly value: number }
  | { readonly kind: "going"; readonly value: number }
  | { readonly kind: "pitch"; readonly value: number }
  | { readonly kind: "stride"; readonly value: number };

/** What's uncomfortable about a stair's steps, if anything (see {@link STAIR_LIMITS}). */
export function stairWarnings(geometry: StairGeometry): StairWarning[] {
  const warnings: StairWarning[] = [];
  const { riser, going, pitch } = geometry;
  const stride = 2 * riser + going;
  if (riser > STAIR_LIMITS.maxRiser + 1e-6) warnings.push({ kind: "riser", value: riser });
  if (going < STAIR_LIMITS.minGoing - 1e-6) warnings.push({ kind: "going", value: going });
  if (pitch > STAIR_LIMITS.maxPitch + 1e-9) warnings.push({ kind: "pitch", value: pitch });
  if (stride < STAIR_LIMITS.minStride - 1e-6 || stride > STAIR_LIMITS.maxStride + 1e-6)
    warnings.push({ kind: "stride", value: stride });
  return warnings;
}

/** Centre of a stair's footprint's bounds: what it turns about. */
export function stairCentre(outline: readonly Vec2[]): Vec2 {
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** Where a stair goes turned by `radians` about the centre of its footprint. */
export function turnedStair(
  stair: Pick<StairEntity, "start" | "angle">,
  outline: readonly Vec2[],
  radians: number,
): Pick<StairEntity, "start" | "angle"> {
  const c = stairCentre(outline);
  const d = sub(stair.start, c);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const start: Vec2 = [c[0] + d[0] * cos - d[1] * sin, c[1] + d[0] * sin + d[1] * cos];
  let angle = stair.angle + radians;
  angle = Math.atan2(Math.sin(angle), Math.cos(angle));
  return { start: [round6(start[0]), round6(start[1])], angle };
}

/**
 * A stair mirrored about the middle of its first flight: the first flight stays where it is, and an L or
 * U turns the other way.
 */
export function flippedStair(
  stair: Pick<StairEntity, "start" | "angle" | "side" | "width">,
): Pick<StairEntity, "start" | "side"> {
  const u = fromAngle(stair.angle);
  const across = scale(perp(u), stair.side === "left" ? 1 : -1);
  const start = add(stair.start, scale(across, stair.width));
  return { start: [round6(start[0]), round6(start[1])], side: stair.side === "left" ? "right" : "left" };
}

/** Rounds away floating-point dust (a micron in a millimetre model), so turned stairs land back exactly. */
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
