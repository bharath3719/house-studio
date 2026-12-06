import { ClipperD, ClipType, FillRule, PolyTreeD, type PathsD, type PolyPathD } from "clipper2-ts";
import earcut from "earcut";
import type { PrismMeshData } from "./extrude";
import { removeDuplicatePoints, signedArea, type Polygon } from "./polygon";
import type { Vec2 } from "./vec2";

/**
 * A polygon with holes: an outer ring, counter-clockwise, and the rings of the holes inside it,
 * clockwise. Islands inside a hole are regions of their own.
 */
export interface Region {
  readonly outer: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
}

/** Booleans are rounded to this many decimal places (0.001 units, a micron in millimetres). */
const PRECISION = 3;
/** Rings smaller than this (square units) left over from a boolean are dropped. */
const MIN_RING_AREA = 1e-3;

const toPaths = (polygons: readonly Polygon[]): PathsD =>
  polygons.filter((p) => p.length >= 3).map((p) => p.map(([x, y]) => ({ x, y })));

function ring(path: readonly { x: number; y: number }[], ccw: boolean): Vec2[] {
  const points = removeDuplicatePoints(path.map((p): Vec2 => [p.x, p.y]));
  return signedArea(points) > 0 === ccw ? points : points.reverse();
}

/** Flattens a Clipper polygon tree into regions: each outer with its holes, islands as their own. */
function collect(node: PolyPathD, out: Region[]): void {
  for (let i = 0; i < node.count; i++) {
    const outer = node.child(i);
    const outerRing = outer.poly ? ring(outer.poly, true) : [];
    const holes: Vec2[][] = [];
    for (let j = 0; j < outer.count; j++) {
      const hole = outer.child(j);
      const holeRing = hole.poly ? ring(hole.poly, false) : [];
      if (holeRing.length >= 3 && Math.abs(signedArea(holeRing)) > MIN_RING_AREA) holes.push(holeRing);
      collect(hole, out);
    }
    if (outerRing.length >= 3 && signedArea(outerRing) > MIN_RING_AREA) out.push({ outer: outerRing, holes });
  }
}

function boolean(type: ClipType, subjects: readonly Polygon[], clips: readonly Polygon[]): Region[] {
  const clipper = new ClipperD(PRECISION);
  // Points along straight runs (where shapes met) are left out of the result.
  clipper.preserveCollinear = false;
  clipper.addSubjectPaths(toPaths(subjects));
  if (clips.length) clipper.addClipPaths(toPaths(clips));
  const tree = new PolyTreeD();
  if (!clipper.execute(type, FillRule.NonZero, tree)) return [];
  const regions: Region[] = [];
  collect(tree, regions);
  return regions;
}

/** Everything any of the polygons covers, as regions. */
export function unionPolygons(polygons: readonly Polygon[]): Region[] {
  return boolean(ClipType.Union, polygons, []);
}

/** What the subjects cover less what the clips cover, as regions. Either winding works for both. */
export function subtractPolygons(subjects: readonly Polygon[], clips: readonly Polygon[]): Region[] {
  return clips.length ? boolean(ClipType.Difference, subjects, clips) : unionPolygons(subjects);
}

/** Where the subjects and the clips overlap, as regions. */
export function intersectPolygons(subjects: readonly Polygon[], clips: readonly Polygon[]): Region[] {
  return boolean(ClipType.Intersection, subjects, clips);
}

/** Area of a region: its outer ring less its holes. */
export function regionArea(region: Region): number {
  return signedArea(region.outer) + region.holes.reduce((sum, h) => sum + signedArea(h), 0);
}

/** A region as the polygons it is made of, outer ring first, for drawing or picking. */
export const regionRings = (region: Region): readonly (readonly Vec2[])[] => [region.outer, ...region.holes];

const cross3 = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/**
 * Triangulates a region with its holes (ear clipping with the holes bridged in, by earcut). Returns
 * the ring points in order (outer, then each hole) and indices into them, three per triangle, all
 * counter-clockwise. Every ring point is used: points earcut leaves out because they lie on a straight
 * edge are put back by splitting the triangle on that edge, so caps meet extruded sides with no
 * T-junctions.
 */
export function triangulateRegion(region: Region): { points: Vec2[]; triangles: number[] } {
  const rings = [region.outer, ...region.holes].filter((r) => r.length >= 3);
  if (!rings.length || signedArea(region.outer) <= 0) return { points: [], triangles: [] };
  const points: Vec2[] = [];
  const holeStarts: number[] = [];
  rings.forEach((r, k) => {
    if (k > 0) holeStarts.push(points.length);
    points.push(...r);
  });
  const triangles = earcut(points.flat(), holeStarts.length ? holeStarts : null, 2);
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [points[triangles[t]!]!, points[triangles[t + 1]!]!, points[triangles[t + 2]!]!];
    if (cross3(a, b, c) < 0) [triangles[t + 1], triangles[t + 2]] = [triangles[t + 2]!, triangles[t + 1]!];
  }
  // Put back ring points earcut skipped (straight runs): each lies on one triangle's boundary edge.
  const used = new Set(triangles);
  const scale = points.reduce((m, [x, y]) => Math.max(m, Math.abs(x), Math.abs(y)), 1);
  const tolerance = 1e-9 * scale * scale;
  for (let i = 0; i < points.length; i++) {
    if (used.has(i)) continue;
    const p = points[i]!;
    for (let t = 0; t < triangles.length; t += 3) {
      let split = false;
      for (let k = 0; k < 3 && !split; k++) {
        const ia = triangles[t + k]!;
        const ib = triangles[t + ((k + 1) % 3)]!;
        const a = points[ia]!;
        const b = points[ib]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const along = (p[0] - a[0]) * dx + (p[1] - a[1]) * dy;
        const len2 = dx * dx + dy * dy;
        if (along <= 0 || along >= len2 || Math.abs(cross3(a, b, p)) > tolerance * Math.sqrt(len2)) continue;
        const ic = triangles[t + ((k + 2) % 3)]!;
        triangles.splice(t, 3, ia, i, ic);
        triangles.push(i, ib, ic);
        split = true;
      }
      if (split) {
        used.add(i);
        break;
      }
    }
  }
  return { points, triangles };
}

/**
 * Extrudes a region vertically from z = `bottom` to z = `top`: a closed, outward-facing solid with a
 * bottom and top cap and one upright quad per edge of the outer ring and of every hole.
 */
export function extrudeRegion(region: Region, bottom: number, top: number): PrismMeshData {
  const { points, triangles } = triangulateRegion(region);
  const rings = [region.outer, ...region.holes].filter((r) => r.length >= 3);
  const edgeCount = triangles.length ? rings.reduce((n, r) => n + r.length, 0) : 0;
  const total = (triangles.length / 3) * 2 + edgeCount * 2;
  const positions = new Float32Array(total * 9);
  const normals = new Float32Array(total * 9);
  let v = 0;
  const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
    positions.set([x, y, z], v * 3);
    normals.set([nx, ny, nz], v * 3);
    v++;
  };
  for (let t = 0; t < triangles.length; t += 3) {
    for (const k of [triangles[t]!, triangles[t + 2]!, triangles[t + 1]!]) {
      const [x, y] = points[k]!;
      vertex(x, y, bottom, 0, 0, -1);
    }
  }
  const topStart = v;
  for (let t = 0; t < triangles.length; t += 3) {
    for (const k of [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!]) {
      const [x, y] = points[k]!;
      vertex(x, y, top, 0, 0, 1);
    }
  }
  const sidesStart = v;
  if (triangles.length) {
    for (const r of rings) {
      for (let i = 0; i < r.length; i++) {
        const [x1, y1] = r[i]!;
        const [x2, y2] = r[(i + 1) % r.length]!;
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        // The solid is to the left of every ring (outer anticlockwise, holes clockwise): out is right.
        const nx = (y2 - y1) / len;
        const ny = -(x2 - x1) / len;
        vertex(x1, y1, bottom, nx, ny, 0);
        vertex(x2, y2, bottom, nx, ny, 0);
        vertex(x2, y2, top, nx, ny, 0);
        vertex(x1, y1, bottom, nx, ny, 0);
        vertex(x2, y2, top, nx, ny, 0);
        vertex(x1, y1, top, nx, ny, 0);
      }
    }
  }
  return {
    positions,
    normals,
    groups: {
      bottom: [0, topStart],
      top: [topStart, sidesStart - topStart],
      sides: [sidesStart, v - sidesStart],
    },
  };
}
