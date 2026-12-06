import { removeDuplicatePoints, toCounterClockwise, type Polygon } from "./polygon";
import { triangulate } from "./triangulate";

/** Flat-shaded, non-indexed triangles: 9 position and 9 normal floats per triangle. */
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
}

/** Vertex range of each face group, for assigning materials. */
export interface PrismMeshData extends MeshData {
  groups: { bottom: [start: number, count: number]; top: [number, number]; sides: [number, number] };
}

/**
 * Extrudes a simple polygon (in the XY plane) vertically from z = `bottom` to z = `top`.
 * Produces a closed, outward-facing solid: bottom cap, top cap, one quad per edge.
 */
export function extrudePolygon(polygon: Polygon, bottom: number, top: number): PrismMeshData {
  const ring = toCounterClockwise(removeDuplicatePoints(polygon));
  const n = ring.length;
  const triangles = n >= 3 ? triangulate(ring) : [];
  const capTriangles = triangles.length / 3;
  const sideTriangles = n >= 3 ? n * 2 : 0;
  const total = capTriangles * 2 + sideTriangles;
  const positions = new Float32Array(total * 9);
  const normals = new Float32Array(total * 9);
  let v = 0;

  const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
    positions[v * 3] = x;
    positions[v * 3 + 1] = y;
    positions[v * 3 + 2] = z;
    normals[v * 3] = nx;
    normals[v * 3 + 1] = ny;
    normals[v * 3 + 2] = nz;
    v++;
  };

  // Bottom cap faces down, so its triangles are reversed.
  for (let i = 0; i < triangles.length; i += 3) {
    for (const k of [triangles[i]!, triangles[i + 2]!, triangles[i + 1]!]) {
      const [x, y] = ring[k]!;
      vertex(x, y, bottom, 0, 0, -1);
    }
  }
  const topStart = v;
  for (let i = 0; i < triangles.length; i += 3) {
    for (const k of [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!]) {
      const [x, y] = ring[k]!;
      vertex(x, y, top, 0, 0, 1);
    }
  }
  const sidesStart = v;
  if (n >= 3) {
    for (let i = 0; i < n; i++) {
      const [x1, y1] = ring[i]!;
      const [x2, y2] = ring[(i + 1) % n]!;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      // Outward normal of a counter-clockwise ring is to the right of each edge.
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

/** Signed volume of a closed triangle soup (divergence theorem). Positive when faces point outward. */
export function meshVolume(positions: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i + 8 < positions.length; i += 9) {
    const ax = positions[i]!;
    const ay = positions[i + 1]!;
    const az = positions[i + 2]!;
    const bx = positions[i + 3]!;
    const by = positions[i + 4]!;
    const bz = positions[i + 5]!;
    const cx = positions[i + 6]!;
    const cy = positions[i + 7]!;
    const cz = positions[i + 8]!;
    sum += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return sum / 6;
}

/**
 * True if a triangle soup is closed and consistently wound: every edge is used exactly once in
 * each direction, so the surface has no holes, no flipped faces and no T-junctions.
 * Vertices are matched after rounding to `decimals` places.
 */
export function isClosedMesh(positions: ArrayLike<number>, decimals = 3): boolean {
  const f = 10 ** decimals;
  const key = (i: number) =>
    `${Math.round(positions[i]! * f)},${Math.round(positions[i + 1]! * f)},${Math.round(positions[i + 2]! * f)}`;
  const edges = new Map<string, number>();
  for (let t = 0; t + 8 < positions.length; t += 9) {
    const corners = [key(t), key(t + 3), key(t + 6)];
    for (let k = 0; k < 3; k++) {
      const edge = `${corners[k]}>${corners[(k + 1) % 3]}`;
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
  }
  if (edges.size === 0) return false;
  for (const [edge, count] of edges) {
    const [a, b] = edge.split(">");
    if (count !== 1 || edges.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}
