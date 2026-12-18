import {
  add,
  angleOf,
  closestPointOnSegment,
  cross,
  distance,
  equals,
  intersectLines,
  intersectSegments,
  isSelfIntersecting,
  negate,
  normalize,
  perp,
  removeDuplicatePoints,
  scale,
  signedArea,
  sub,
  type Vec2,
} from "@keystone/geometry";
import type { WallEntity } from "./schema";

/** Endpoints closer than this (mm) are the same joint. */
export const JOIN_TOLERANCE = 1;
/**
 * A mitred corner may reach at most this many wall thicknesses from the joint.
 * Sharper joins (below roughly 15°) fall back to square ends instead of long spikes.
 */
const MITER_LIMIT = 4;

export type Endpoint = "start" | "end";

/** Plan geometry of a wall's reference line. */
export interface WallLine {
  readonly start: Vec2;
  readonly end: Vec2;
}

export const wallLength = (w: WallLine): number => distance(w.start, w.end);
/** Direction of the reference line, radians counter-clockwise from +x. */
export const wallAngle = (w: WallLine): number => angleOf(sub(w.end, w.start));

/**
 * Where a segment from `start` to `end` crosses other walls' reference lines away from the ends of
 * both: distances along the segment, in order. Walls only join at shared points or where one ends on
 * another, so the wall tool splits a new wall at these points to join the walls it crosses.
 */
export function crossingsAlong(
  start: Vec2,
  end: Vec2,
  walls: readonly WallLine[],
  tolerance = JOIN_TOLERANCE,
): number[] {
  const length = distance(start, end);
  const found: number[] = [];
  for (const wall of walls) {
    const hit = intersectSegments(start, end, wall.start, wall.end);
    if (!hit) continue;
    const along = hit.s * length;
    const onWall = hit.t * wallLength(wall);
    if (along <= tolerance || along >= length - tolerance) continue;
    if (onWall <= tolerance || onWall >= wallLength(wall) - tolerance) continue;
    found.push(along);
  }
  found.sort((a, b) => a - b);
  return found.filter((d, i) => i === 0 || d - found[i - 1]! > tolerance);
}

/** A wall end to move, and where to. */
export interface EndMove {
  readonly id: string;
  readonly end: Endpoint;
  readonly to: Vec2;
}

/**
 * Free ends of other walls inside a new wall from `start` to `end`: within `reach` (half its thickness) of
 * its reference line, whether they stop just short of it or poke just past it. Each moves along its own
 * wall onto that line, so it ends on the new wall in a T join. Traced walls are never quite where the next
 * one is drawn, and a gap or a stub left there would keep the rooms either side from closing. Ends other
 * walls meet stay put, and so do walls parallel to the new one or shorter than twice the reach.
 */
export function endsWithin(start: Vec2, end: Vec2, walls: readonly WallEntity[], reach: number): EndMove[] {
  const moves: EndMove[] = [];
  for (const wall of walls) {
    const length = wallLength(wall);
    if (length <= 2 * reach) continue;
    const hit = intersectLines(wall.start, sub(wall.end, wall.start), start, sub(end, start));
    // Parallel to the new wall, or meeting its line beyond its ends.
    if (!hit || hit.t < 0 || hit.t > 1) continue;
    for (const [which, at] of [
      ["start", 0],
      ["end", 1],
    ] as const) {
      // How far the end is from the new wall's line, along its own wall.
      const off = Math.abs(hit.s - at) * length;
      if (off <= JOIN_TOLERANCE || off > reach) continue;
      const tip = wall[which];
      const met = walls.some(
        (w) => w.id !== wall.id && closestPointOnSegment(tip, w.start, w.end).distance <= JOIN_TOLERANCE,
      );
      if (!met)
        moves.push({ id: wall.id, end: which, to: exactly(hit.point, [wall.start, wall.end], [start, end]) });
    }
  }
  return moves;
}

/** A wall found in a drawing or a picture, not yet made: its reference line and thickness. */
export interface LooseWall extends WallLine {
  readonly thickness: number;
}

/** Walls meeting at less than this angle's sine (30°) are about parallel and don't join. */
const MIN_JOIN_SINE = 0.5;

/**
 * Ends of walls found in a drawing or a picture (ADR 0011, 0015) that stop short of another wall, or poke
 * past it, by no more than their bands overlap (half of each thickness), moved along their own walls onto the
 * other's line: they join there, in a T, or at a corner where both ends move to where the lines cross.
 * Recognition reads ends to the walls they meet, but settled thicknesses and squaring leave them a few
 * centimetres off, and walls only join at shared points or where one ends on another, so the rooms either
 * side wouldn't close.
 *
 * Only `found` walls move: `fixed` ones (walls already drawn) are joined onto but stay put. Ends another wall
 * meets stay put, an end moves at most half its wall's length, and walls about parallel don't join. Of
 * several walls in reach, an end joins the one it moves least to reach. Returns each found wall's ends.
 */
export function joinFoundEnds(
  found: readonly LooseWall[],
  fixed: readonly LooseWall[] = [],
): { start: Vec2; end: Vec2 }[] {
  const all = [...found, ...fixed];
  const met = (tip: Vec2, self: number) =>
    all.some((w, k) => k !== self && closestPointOnSegment(tip, w.start, w.end).distance <= JOIN_TOLERANCE);
  const free = found.map((w, i) => ({ start: !met(w.start, i), end: !met(w.end, i) }));
  return found.map((w, i) => {
    const ends = { start: w.start, end: w.end };
    const length = wallLength(w);
    if (length < 1) return ends;
    const d = sub(w.end, w.start);
    for (const [which, at] of [
      ["start", 0],
      ["end", 1],
    ] as const) {
      if (!free[i]![which]) continue;
      let best: { to: Vec2; move: number; other: LooseWall } | null = null;
      for (let k = 0; k < all.length; k++) {
        const o = all[k]!;
        const otherLength = wallLength(o);
        if (k === i || otherLength < 1) continue;
        const e = sub(o.end, o.start);
        if (Math.abs(cross(d, e)) / (length * otherLength) < MIN_JOIN_SINE) continue;
        const hit = intersectLines(w.start, d, o.start, e);
        if (!hit) continue;
        const move = Math.abs(hit.s - at) * length;
        const reach = (w.thickness + o.thickness) / 2;
        if (move > reach || move > length / 2) continue;
        // Where the lines cross is on the other wall, or past a free end of it that moves there too.
        const past = Math.max(-hit.t, hit.t - 1, 0) * otherLength;
        if (
          past > JOIN_TOLERANCE &&
          (k >= found.length || !free[k]![hit.t < 0 ? "start" : "end"] || past > reach)
        )
          continue;
        if (!best || move < best.move) best = { to: hit.point, move, other: o };
      }
      if (best) {
        const { to, other } = best;
        ends[which] = exactly(to, [w.start, w.end], [other.start, other.end]);
      }
    }
    return ends;
  });
}

/** A point where lines cross, with a coordinate copied exactly from any of them that's vertical or horizontal. */
function exactly(point: Vec2, ...lines: (readonly [Vec2, Vec2])[]): Vec2 {
  let [x, y] = point;
  for (const [p, q] of lines) {
    if (Math.abs(p[0] - q[0]) < 1e-9) x = p[0];
    if (Math.abs(p[1] - q[1]) < 1e-9) y = p[1];
  }
  return [x, y];
}

/** Distances from the reference line to the wall's left and right faces (looking from start to end). */
export function wallOffsets(wall: Pick<WallEntity, "thickness" | "justify">): {
  left: number;
  right: number;
} {
  switch (wall.justify) {
    case "left":
      return { left: 0, right: wall.thickness };
    case "right":
      return { left: wall.thickness, right: 0 };
    default:
      return { left: wall.thickness / 2, right: wall.thickness / 2 };
  }
}

/** One wall leaving a joint. Through walls (a T or X) contribute two virtual ends. */
export interface JointEnd {
  readonly wall: WallEntity;
  /** Null for a virtual end of a wall that passes through the joint. */
  readonly endpoint: Endpoint | null;
  /** Unit direction pointing away from the joint along the wall. */
  readonly dir: Vec2;
  readonly angle: number;
  /** Face offsets relative to `dir`. */
  readonly left: number;
  readonly right: number;
  /** How far the wall extends from the joint along `dir`. */
  readonly reach: number;
  /** Distance from the wall's start to the joint, along the wall. */
  readonly along: number;
  /** True if `dir` runs the same way as the wall (from start towards end). */
  readonly forward: boolean;
  /** Where this end's left face meets its neighbour's (counter-clockwise), after solving. */
  leftCorner?: Vec2;
  /** Where this end's right face meets its neighbour's (clockwise), after solving. */
  rightCorner?: Vec2;
}

/** A point where walls meet, with the ends leaving it sorted counter-clockwise once solved. */
export interface Joint {
  readonly point: Vec2;
  readonly ends: JointEnd[];
  through: boolean;
}

/** Every wall's outline plus the joints between them: the planar graph rooms are traced on. */
export interface WallGraph {
  readonly outlines: Map<string, WallOutline>;
  readonly joints: readonly Joint[];
}

/** The plan rectangle of a wall with square ends, ignoring neighbours. */
export function wallRectangle(wall: WallEntity): Vec2[] {
  const n = perp(normalize(sub(wall.end, wall.start)));
  const { left, right } = wallOffsets(wall);
  return [
    sub(wall.start, scale(n, right)),
    sub(wall.end, scale(n, right)),
    add(wall.end, scale(n, left)),
    add(wall.start, scale(n, left)),
  ];
}

/**
 * A wall's resolved plan shape. Its ring runs `rightStart → rightEnd → [endJoint] → leftEnd →
 * leftStart → [startJoint]`: the corners always lie on the wall's right and left face lines,
 * so between the two ends the outline is exactly the band between the faces.
 */
export interface WallOutline {
  /** Counter-clockwise plan polygon. */
  readonly polygon: Vec2[];
  readonly rightStart: Vec2;
  readonly rightEnd: Vec2;
  readonly leftEnd: Vec2;
  readonly leftStart: Vec2;
  /** The joint point, where three or more walls meet at that end (so outlines tile the centre). */
  readonly startJoint: Vec2 | null;
  readonly endJoint: Vec2 | null;
}

/** Plan outlines only. See {@link solveWalls}. */
export function solveWallOutlines(
  walls: readonly WallEntity[],
  tolerance = JOIN_TOLERANCE,
): Map<string, Vec2[]> {
  return new Map([...solveWalls(walls, tolerance)].map(([id, outline]) => [id, outline.polygon]));
}

/** Walls grouped by the level they stand on. */
export function wallsByLevel<W extends Pick<WallEntity, "level">>(walls: readonly W[]): Map<string, W[]> {
  const byLevel = new Map<string, W[]>();
  for (const wall of walls) {
    const list = byLevel.get(wall.level);
    if (list) list.push(wall);
    else byLevel.set(wall.level, [wall]);
  }
  return byLevel;
}

/**
 * Derives every wall's plan outline (a counter-clockwise polygon) with joins resolved.
 *
 * Walls form a planar graph per level. At each joint the walls are sorted by angle, and each pair of
 * neighbours meets where the left face of one crosses the right face of the next. This handles
 * L, T, X and n-way joins, mixed thicknesses and justifications. A wall whose endpoint lies on
 * another wall's reference line (a T) trims against that wall's face; the through wall is unchanged.
 * Where three or more walls end at one joint, each outline includes the joint point so the
 * outlines tile the centre with no gap. Walls on different levels never join.
 *
 * Degenerate results fall back to the plain rectangle: never crash, never produce invalid geometry.
 * Walls shorter than the tolerance get no outline.
 */
export function solveWalls(
  walls: readonly WallEntity[],
  tolerance = JOIN_TOLERANCE,
): Map<string, WallOutline> {
  const outlines = new Map<string, WallOutline>();
  for (const level of wallsByLevel(walls).values()) {
    for (const [id, outline] of solveWallGraph(level, tolerance).outlines) outlines.set(id, outline);
  }
  return outlines;
}

/**
 * Solves one level's walls (callers group by level): outlines as in {@link solveWalls}, plus the
 * joints with their ends sorted counter-clockwise and the corners where neighbouring faces meet.
 */
export function solveWallGraph(walls: readonly WallEntity[], tolerance = JOIN_TOLERANCE): WallGraph {
  const valid = walls.filter((w) => wallLength(w) > tolerance);
  const joints: Joint[] = [];
  const jointAt = (p: Vec2): Joint => {
    for (const joint of joints) if (distance(joint.point, p) <= tolerance) return joint;
    const joint: Joint = { point: p, ends: [], through: false };
    joints.push(joint);
    return joint;
  };

  const wallEnds = new Map<string, { start: JointEnd; end: JointEnd; a: Joint; b: Joint }>();
  for (const wall of valid) {
    const dir = normalize(sub(wall.end, wall.start));
    const reach = wallLength(wall);
    const { left, right } = wallOffsets(wall);
    const a = jointAt(wall.start);
    const b = jointAt(wall.end);
    if (a === b) continue;
    const start: JointEnd = {
      wall,
      endpoint: "start",
      dir,
      angle: angleOf(dir),
      left,
      right,
      reach,
      along: 0,
      forward: true,
    };
    const back = negate(dir);
    const end: JointEnd = {
      wall,
      endpoint: "end",
      dir: back,
      angle: angleOf(back),
      left: right,
      right: left,
      reach,
      along: reach,
      forward: false,
    };
    a.ends.push(start);
    b.ends.push(end);
    wallEnds.set(wall.id, { start, end, a, b });
  }

  // T and X joins: a joint lying on another wall's reference line.
  for (const joint of joints) {
    for (const wall of valid) {
      if (joint.ends.some((e) => e.wall.id === wall.id)) continue;
      const hit = closestPointOnSegment(joint.point, wall.start, wall.end);
      const length = wallLength(wall);
      const along = hit.t * length;
      if (hit.distance > tolerance || along <= tolerance || along >= length - tolerance) continue;
      const dir = normalize(sub(wall.end, wall.start));
      const back = negate(dir);
      const { left, right } = wallOffsets(wall);
      joint.ends.push(
        {
          wall,
          endpoint: null,
          dir,
          angle: angleOf(dir),
          left,
          right,
          reach: length - along,
          along,
          forward: true,
        },
        {
          wall,
          endpoint: null,
          dir: back,
          angle: angleOf(back),
          left: right,
          right: left,
          reach: along,
          along,
          forward: false,
        },
      );
      joint.through = true;
    }
  }

  for (const joint of joints) solveJoint(joint);

  const outlines = new Map<string, WallOutline>();
  for (const wall of valid) {
    const entry = wallEnds.get(wall.id);
    if (!entry) continue;
    const { start, end, a, b } = entry;
    const endJoint = fillsCentre(b) ? b.point : null;
    const startJoint = fillsCentre(a) ? a.point : null;
    const ring: Vec2[] = [start.rightCorner!, end.leftCorner!];
    if (endJoint) ring.push(endJoint);
    ring.push(end.rightCorner!, start.leftCorner!);
    if (startJoint) ring.push(startJoint);
    const clean = removeDuplicatePoints(ring, 1e-6);
    const ok = clean.length >= 3 && signedArea(clean) > 0 && !isSelfIntersecting(clean);
    if (ok) {
      outlines.set(wall.id, {
        polygon: clean,
        rightStart: start.rightCorner!,
        rightEnd: end.leftCorner!,
        leftEnd: end.rightCorner!,
        leftStart: start.leftCorner!,
        startJoint,
        endJoint,
      });
    } else {
      const rect = wallRectangle(wall);
      outlines.set(wall.id, {
        polygon: rect,
        rightStart: rect[0]!,
        rightEnd: rect[1]!,
        leftEnd: rect[2]!,
        leftStart: rect[3]!,
        startJoint: null,
        endJoint: null,
      });
    }
  }
  return { outlines, joints };
}

const fillsCentre = (joint: Joint) => joint.ends.length >= 3 && !joint.through;

function solveJoint(joint: Joint): void {
  const { point, ends } = joint;
  if (ends.length === 1) {
    const e = ends[0]!;
    const n = perp(e.dir);
    e.leftCorner = add(point, scale(n, e.left));
    e.rightCorner = sub(point, scale(n, e.right));
    return;
  }
  ends.sort((p, q) => p.angle - q.angle);
  for (let i = 0; i < ends.length; i++) {
    const a = ends[i]!;
    const b = ends[(i + 1) % ends.length]!;
    // The gap counter-clockwise from a to b is bounded by a's left face and b's right face.
    const faceA = add(point, scale(perp(a.dir), a.left));
    const faceB = sub(point, scale(perp(b.dir), b.right));
    const hit = intersectLines(faceA, a.dir, faceB, b.dir);
    const limit = MITER_LIMIT * Math.max(a.left + a.right, b.left + b.right, 1);
    const ok =
      hit !== null &&
      Math.abs(hit.s) <= limit &&
      Math.abs(hit.t) <= limit &&
      hit.s <= a.reach &&
      hit.t <= b.reach;
    a.leftCorner = ok ? hit.point : faceA;
    b.rightCorner = ok ? hit.point : faceB;
  }
}

// ── Editing with joins kept ────────────────────────────────────

/**
 * A wall endpoint that is joined to another wall, recorded before an edit so it can follow.
 * `at` is the target's endpoint it coincides with, or the parameter (0 to 1) along the target
 * where it meets it (a T).
 */
export interface Attachment {
  readonly wallId: string;
  readonly endpoint: Endpoint;
  readonly target: string;
  readonly at: Endpoint | number;
}

/**
 * Finds the endpoints of walls outside `editedIds` that are joined to walls inside it (on the
 * same level). Coincident endpoints take precedence over T attachments.
 */
export function findAttachments(
  walls: readonly WallEntity[],
  editedIds: ReadonlySet<string>,
  tolerance = JOIN_TOLERANCE,
): Attachment[] {
  const edited = walls.filter((w) => editedIds.has(w.id));
  const attachments: Attachment[] = [];
  for (const wall of walls) {
    if (editedIds.has(wall.id)) continue;
    const targets = edited.filter((t) => t.level === wall.level);
    for (const endpoint of ["start", "end"] as const) {
      const p = wall[endpoint];
      let found: Attachment | null = null;
      for (const target of targets) {
        if (distance(p, target.start) <= tolerance)
          found = { wallId: wall.id, endpoint, target: target.id, at: "start" };
        else if (distance(p, target.end) <= tolerance)
          found = { wallId: wall.id, endpoint, target: target.id, at: "end" };
        if (found) break;
      }
      if (!found) {
        for (const target of targets) {
          const hit = closestPointOnSegment(p, target.start, target.end);
          if (hit.distance <= tolerance && hit.t > 0 && hit.t < 1) {
            found = { wallId: wall.id, endpoint, target: target.id, at: hit.t };
            break;
          }
        }
      }
      if (found) attachments.push(found);
    }
  }
  return attachments;
}

/**
 * New reference lines for attached walls after the walls in `edited` changed, so joins hold.
 * Coincident endpoints move with the target's endpoint; T attachments slide onto the
 * target's new line at the closest point to where they were.
 */
export function followAttachments(
  walls: readonly WallEntity[],
  attachments: readonly Attachment[],
  edited: ReadonlyMap<string, WallLine>,
): Map<string, WallLine> {
  const byId = new Map(walls.map((w) => [w.id, w]));
  const result = new Map<string, { start: Vec2; end: Vec2 }>();
  for (const a of attachments) {
    const target = edited.get(a.target);
    const wall = byId.get(a.wallId);
    if (!target || !wall) continue;
    const line = result.get(a.wallId) ?? { start: wall.start, end: wall.end };
    line[a.endpoint] =
      typeof a.at === "string"
        ? target[a.at]
        : closestPointOnSegment(wall[a.endpoint], target.start, target.end).point;
    result.set(a.wallId, line);
  }
  for (const [id, line] of result) {
    const wall = byId.get(id)!;
    if (equals(line.start, wall.start, 0) && equals(line.end, wall.end, 0)) result.delete(id);
  }
  return result;
}

/** Moves walls rigidly by `delta`, with joined neighbours following. */
export function planWallMove(
  walls: readonly WallEntity[],
  ids: ReadonlySet<string>,
): (delta: Vec2) => Map<string, WallLine> {
  const attachments = findAttachments(walls, ids);
  const moved = walls.filter((w) => ids.has(w.id));
  return (delta) => {
    const edited = new Map<string, WallLine>(
      moved.map((w) => [w.id, { start: add(w.start, delta), end: add(w.end, delta) }]),
    );
    for (const [id, line] of followAttachments(walls, attachments, edited)) edited.set(id, line);
    return edited;
  };
}

/** Moves one endpoint of a wall, with every wall joined at that point (or along the wall) following. */
export function planEndpointMove(
  walls: readonly WallEntity[],
  wallId: string,
  endpoint: Endpoint,
): (point: Vec2) => Map<string, WallLine> {
  const wall = walls.find((w) => w.id === wallId);
  if (!wall) return () => new Map();
  const attachments = findAttachments(walls, new Set([wallId]));
  return (point) => {
    const line: WallLine =
      endpoint === "start" ? { start: point, end: wall.end } : { start: wall.start, end: point };
    const edited = new Map<string, WallLine>([[wallId, line]]);
    for (const [id, follow] of followAttachments(walls, attachments, edited)) edited.set(id, follow);
    return edited;
  };
}
