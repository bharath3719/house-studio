import {
  area as polygonArea,
  containsPoint,
  cross,
  dot,
  equals,
  isSelfIntersecting,
  perimeter as polygonPerimeter,
  poleOfInaccessibility,
  removeDuplicatePoints,
  signedArea,
  sub,
  type Vec2,
} from "@keystone/geometry";
import { createRoom, nextName, type RoomEntity, type WallEntity, type WallSide } from "./schema";
import { solveWallGraph, type Joint, type JointEnd, type WallGraph } from "./walls";

/**
 * A stretch of one wall face around a room: between two joints along the wall, measured along its
 * reference line from its start, mm. Where another wall meets a face at a T, the face is split there.
 */
export interface WallSpan {
  readonly wall: string;
  readonly side: WallSide;
  readonly from: number;
  readonly to: number;
}

/** Enclosed areas smaller than this (mm², 0.05 m²) are slivers between walls, not rooms. */
export const MIN_ROOM_AREA = 50_000;
/** Labels are placed to within this distance (mm) of the most open point. */
const LABEL_PRECISION = 5;

/** An area enclosed by walls on one level, traced along the walls' inner faces. */
export interface RoomFace {
  /** Counter-clockwise outline along the faces of the walls around it, mm. */
  readonly polygon: Vec2[];
  /** Floor area, less any free-standing walls inside it, mm². */
  readonly area: number;
  /** Length of the outline, mm. */
  readonly perimeter: number;
  /** The most open point inside, rounded to whole mm: where the label goes. */
  readonly label: Vec2;
  /** The wall faces around it, as `wallId:left` or `wallId:right`. Used to follow a room through edits. */
  readonly sides: readonly string[];
  /** The stretches of wall face around it, one per side in `sides`: where its wall finish goes. */
  readonly spans: readonly WallSpan[];
}

/** What one level's walls enclose. */
export interface LevelPlan {
  readonly rooms: RoomFace[];
  /**
   * Counter-clockwise outlines, along the walls' outer faces, of each group of joined walls that
   * encloses at least one room: where the level's floor slab goes.
   */
  readonly footprints: Vec2[][];
}

interface Cycle {
  points: Vec2[];
  sides: string[];
  spans: WallSpan[];
  component: number;
}

/**
 * Traces the rooms and footprints enclosed by one level's walls (callers group walls by level).
 *
 * The walls' reference lines form a planar graph: joints are nodes, and each wall is split into
 * edges at the joints along it (T joins). Walking every edge in both directions, always turning
 * as sharply left as possible, traces each face once. Faces traced counter-clockwise are rooms;
 * the one traced clockwise around each group of joined walls is its outer boundary. The corners
 * come straight from the join solver (where neighbouring faces meet at each joint), so a room's
 * outline runs exactly along the inner faces of its walls and around any wall that juts into it.
 */
export function planRooms(walls: readonly WallEntity[], graph: WallGraph = solveWallGraph(walls)): LevelPlan {
  const cycles = traceCycles(graph.joints);
  const rooms: { cycle: Cycle; polygon: Vec2[]; area: number }[] = [];
  const outer = new Map<number, Cycle>();
  for (const cycle of cycles) {
    const polygon = simplify(cycle.points);
    if (polygon.length < 3) continue;
    const signed = signedArea(polygon);
    if (signed > 0) {
      if (signed >= MIN_ROOM_AREA && !isSelfIntersecting(polygon))
        rooms.push({ cycle, polygon, area: signed });
    } else {
      // Each group of joined walls has one outer boundary: the largest clockwise cycle.
      const current = outer.get(cycle.component);
      if (!current || signed < signedArea(current.points)) outer.set(cycle.component, cycle);
    }
  }

  // A group of walls standing free inside a room is a hole in that room's floor area.
  const holes = new Map<number, number>();
  const nested = new Set<number>();
  for (const [component, cycle] of outer) {
    const probe = cycle.points[0]!;
    let container = -1;
    rooms.forEach((room, i) => {
      if (room.cycle.component === component || !containsPoint(room.polygon, probe)) return;
      if (container < 0 || room.area < rooms[container]!.area) container = i;
    });
    if (container < 0) continue;
    nested.add(component);
    holes.set(container, (holes.get(container) ?? 0) + polygonArea(cycle.points));
  }

  const withRooms = new Set(rooms.map((r) => r.cycle.component));
  const footprints: Vec2[][] = [];
  for (const [component, cycle] of outer) {
    if (!withRooms.has(component) || nested.has(component)) continue;
    const polygon = simplify([...cycle.points].reverse());
    if (polygon.length >= 3 && signedArea(polygon) > 0 && !isSelfIntersecting(polygon))
      footprints.push(polygon);
  }

  return {
    rooms: rooms.map((room, i) => {
      const [x, y] = poleOfInaccessibility(room.polygon, LABEL_PRECISION);
      return {
        polygon: room.polygon,
        area: room.area - (holes.get(i) ?? 0),
        perimeter: polygonPerimeter(room.polygon),
        label: [Math.round(x), Math.round(y)],
        sides: room.cycle.sides,
        spans: room.cycle.spans,
      };
    }),
    footprints,
  };
}

/** Walks every directed edge of the wall graph once, collecting the faces' corner rings. */
function traceCycles(joints: readonly Joint[]): Cycle[] {
  // Joints along each wall, in order from its start.
  const stations = new Map<string, { along: number; joint: number }[]>();
  joints.forEach((joint, j) => {
    for (const end of joint.ends) {
      const list = stations.get(end.wall.id) ?? [];
      if (!list.some((s) => s.joint === j)) list.push({ along: end.along, joint: j });
      stations.set(end.wall.id, list);
    }
  });
  for (const list of stations.values()) list.sort((a, b) => a.along - b.along);

  // Joints connected by walls belong to the same group.
  const component = joints.map((_, j) => j);
  const root = (j: number): number => (component[j] === j ? j : (component[j] = root(component[j]!)));
  for (const list of stations.values()) {
    for (let k = 1; k < list.length; k++) component[root(list[k]!.joint)] = root(list[0]!.joint);
  }

  /** The joint an end leads to along its wall, and the end there pointing back. */
  const follow = (j: number, end: JointEnd): { joint: number; end: number } | null => {
    const list = stations.get(end.wall.id)!;
    const k = list.findIndex((s) => s.joint === j);
    const next = list[end.forward ? k + 1 : k - 1];
    if (!next) return null;
    const twin = joints[next.joint]!.ends.findIndex(
      (e) => e.wall.id === end.wall.id && e.forward !== end.forward,
    );
    return twin < 0 ? null : { joint: next.joint, end: twin };
  };

  const visited = new Set<string>();
  const cycles: Cycle[] = [];
  const limit = joints.reduce((n, joint) => n + joint.ends.length, 0) + 1;
  joints.forEach((joint, j0) => {
    joint.ends.forEach((_, e0) => {
      if (visited.has(`${j0}:${e0}`)) return;
      const points: Vec2[] = [];
      const sides: string[] = [];
      const spans: WallSpan[] = [];
      let j = j0;
      let e = e0;
      for (let step = 0; step < limit; step++) {
        visited.add(`${j}:${e}`);
        const end = joints[j]!.ends[e]!;
        // The face is on the left of the direction of travel.
        const side = end.forward ? "left" : "right";
        sides.push(`${end.wall.id}:${side}`);
        const arrival = follow(j, end);
        if (!arrival) return;
        const ends = joints[arrival.joint]!.ends;
        const twin = ends[arrival.end]!;
        spans.push({
          wall: end.wall.id,
          side,
          from: Math.min(end.along, twin.along),
          to: Math.max(end.along, twin.along),
        });
        // Turn as sharply left as possible: the next end clockwise from the one we arrived along.
        const nextIndex = (arrival.end - 1 + ends.length) % ends.length;
        points.push(twin.rightCorner!, ends[nextIndex]!.leftCorner!);
        j = arrival.joint;
        e = nextIndex;
        if (j === j0 && e === e0) {
          cycles.push({ points, sides, spans, component: root(j0) });
          return;
        }
      }
    });
  });
  return cycles;
}

/** Drops repeated points and points where the outline runs straight on. */
function simplify(points: readonly Vec2[]): Vec2[] {
  let ring = removeDuplicatePoints(points, 1e-6);
  for (let changed = true; changed && ring.length > 3;) {
    changed = false;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i - 1 + ring.length) % ring.length]!;
      const b = ring[i]!;
      const c = ring[(i + 1) % ring.length]!;
      const ab = sub(b, a);
      const bc = sub(c, b);
      const scale = Math.hypot(ab[0], ab[1]) * Math.hypot(bc[0], bc[1]);
      if (Math.abs(cross(ab, bc)) <= 1e-9 * scale && dot(ab, bc) > 0) {
        ring = ring.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return ring;
}

// ── Following rooms through edits ─────────────────────────────

/** Which room each face is, and which rooms no longer enclose anything. */
export interface RoomMatch {
  /** The room id for each face (by index), if any. */
  readonly byFace: readonly (string | undefined)[];
  /** Rooms whose area is gone. */
  readonly orphans: readonly string[];
}

/** What a room enclosed before an edit, for telling which new face it became. */
export interface PreviousRoom {
  readonly sides: readonly string[];
  readonly area: number;
}

/** How many wall faces two rooms share. */
function sharedSides(a: readonly string[], b: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const s of a) counts.set(s, (counts.get(s) ?? 0) + 1);
  let shared = 0;
  for (const s of b) {
    const n = counts.get(s) ?? 0;
    if (n > 0) {
      shared++;
      counts.set(s, n - 1);
    }
  }
  return shared;
}

/**
 * Decides which room each face is. A room is the face its point lies in. Where several rooms'
 * points fall in one face (a wall between them was removed), the one that was largest keeps it.
 * Rooms left without a face (their point ended up inside a wall or outside, say after the whole
 * room moved) take the free face sharing the most wall faces with what they enclosed before.
 */
export function matchRooms(
  faces: readonly RoomFace[],
  rooms: readonly Pick<RoomEntity, "id" | "point">[],
  previous: (roomId: string) => PreviousRoom | undefined,
): RoomMatch {
  const byFace: (string | undefined)[] = faces.map(() => undefined);
  const loose: string[] = [];
  const size = (id: string) => previous(id)?.area ?? 0;
  for (const room of rooms) {
    const f = faces.findIndex((face) => containsPoint(face.polygon, room.point));
    if (f < 0) {
      loose.push(room.id);
      continue;
    }
    const holder = byFace[f];
    if (holder === undefined) byFace[f] = room.id;
    else if (size(room.id) > size(holder)) {
      byFace[f] = room.id;
      loose.push(holder);
    } else loose.push(room.id);
  }

  const pairs: { room: string; face: number; score: number }[] = [];
  for (const room of loose) {
    const before = previous(room);
    if (!before) continue;
    faces.forEach((face, f) => {
      if (byFace[f] !== undefined) return;
      const score = sharedSides(before.sides, face.sides);
      if (score > 0) pairs.push({ room, face: f, score });
    });
  }
  pairs.sort((a, b) => b.score - a.score || faces[b.face]!.area - faces[a.face]!.area);
  const placed = new Set<string>();
  for (const { room, face } of pairs) {
    if (placed.has(room) || byFace[face] !== undefined) continue;
    byFace[face] = room;
    placed.add(room);
  }
  return { byFace, orphans: loose.filter((id) => !placed.has(id)) };
}

/** A name for the room around a point: a room's name read in a plan (ADR 0016). */
export interface RoomLabel {
  readonly point: Vec2;
  readonly name: string;
  /** Whether rooms of this name are numbered where there are several ("Bedroom 1"); closets aren't. */
  readonly numbered: boolean;
}

/** Room changes that keep a level's rooms in step with its walls. */
export interface RoomEdits {
  readonly create: RoomEntity[];
  readonly update: Map<string, Pick<RoomEntity, "point">>;
  readonly remove: string[];
}

/**
 * Brings one level's rooms in line with its walls after they changed from `before` to `after`:
 * every enclosed area gets a room (new ones are named "Room 1", "Room 2"…, or by a label inside them),
 * rooms keep their names as walls move, a room split by a new wall keeps the part its label was in, and
 * rooms whose area is gone are removed. Each room's point moves to its area's most open point.
 */
export function reconcileRooms(input: {
  level: string;
  before: readonly WallEntity[];
  after: readonly WallEntity[];
  rooms: readonly RoomEntity[];
  /** Every room name in the document, so new names don't repeat. */
  names: readonly string[];
  /** Ceiling height for new rooms. */
  ceilingHeight: number;
  /** Names for new rooms, each for the room it's in (see `labelNames`). */
  labels?: readonly RoomLabel[];
}): RoomEdits {
  const faces = planRooms(input.after).rooms;
  const old = planRooms(input.before).rooms;
  const previous = (id: string): PreviousRoom | undefined => {
    const room = input.rooms.find((r) => r.id === id);
    return room ? old.find((face) => containsPoint(face.polygon, room.point)) : undefined;
  };
  const match = matchRooms(faces, input.rooms, previous);
  const names = [...input.names];
  const labelled = labelNames(faces, match.byFace, input.labels ?? [], names);
  const edits: RoomEdits = { create: [], update: new Map(), remove: [...match.orphans] };
  faces.forEach((face, f) => {
    const id = match.byFace[f];
    if (id === undefined) {
      const name = labelled.get(f) ?? nextName("Room", names);
      names.push(name);
      edits.create.push(
        createRoom({ name, level: input.level, point: face.label, ceilingHeight: input.ceilingHeight }),
      );
      return;
    }
    const room = input.rooms.find((r) => r.id === id)!;
    if (!equals(room.point, face.label, 0)) edits.update.set(id, { point: face.label });
  });
  return edits;
}

/**
 * Names for new rooms from labels: each label names the smallest area it's in, if that area's room is new;
 * an area with several takes a room's name before a closet's, then the one nearest its middle. Names that
 * repeat, or that a room already has, are numbered in reading order ("Bedroom 1", "Bedroom 2"), unless
 * they're names that aren't numbered. Pushes the names it gives onto `names`. By face index.
 */
function labelNames(
  faces: readonly RoomFace[],
  byFace: readonly (string | undefined)[],
  labels: readonly RoomLabel[],
  names: string[],
): Map<number, string> {
  const inFace = new Map<number, RoomLabel[]>();
  for (const label of labels) {
    let face = -1;
    faces.forEach((r, f) => {
      if (containsPoint(r.polygon, label.point) && (face < 0 || r.area < faces[face]!.area)) face = f;
    });
    if (face < 0 || byFace[face] !== undefined) continue;
    inFace.set(face, [...(inFace.get(face) ?? []), label]);
  }
  const chosen = [...inFace].map(([f, ls]) => {
    const near = (l: RoomLabel) =>
      Math.hypot(l.point[0] - faces[f]!.label[0], l.point[1] - faces[f]!.label[1]);
    const best = ls.reduce((a, b) =>
      b.numbered !== a.numbered ? (b.numbered ? b : a) : near(b) < near(a) ? b : a,
    );
    return { face: f, label: best };
  });
  // Reading order: down the plan (its y runs up), then across.
  chosen.sort((a, b) => b.label.point[1] - a.label.point[1] || a.label.point[0] - b.label.point[0]);
  const count = new Map<string, number>();
  for (const { label } of chosen) count.set(label.name, (count.get(label.name) ?? 0) + 1);
  const out = new Map<number, string>();
  for (const { face, label } of chosen) {
    const base = label.name;
    const taken = names.some(
      (n) => n === base || (n.startsWith(`${base} `) && /^\d+$/.test(n.slice(base.length + 1))),
    );
    const name = label.numbered && (count.get(base)! > 1 || taken) ? nextName(base, names) : base;
    names.push(name);
    out.set(face, name);
  }
  return out;
}
