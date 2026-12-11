import { signedArea } from "./polygon";
import type { Vec2 } from "./vec2";

export interface SilhouetteOptions {
  /** Grid cells along the longer side of the triangles' extent (default 160). */
  readonly cells?: number;
  /** How far the outline may stray from the traced cells when simplified, in cells (default 0.6). */
  readonly tolerance?: number;
  /** Rings enclosing less than this many cells are dropped as specks (default 3). */
  readonly minArea?: number;
}

/**
 * The outline of triangles seen along their normal axis, such as a 3D model's plan seen from above: closed
 * rings, outer ones counter-clockwise and holes clockwise, without a repeated closing point.
 *
 * `triangles` holds six numbers per triangle: x0, y0, x1, y1, x2, y2. They're drawn into a grid, cells their
 * area or their edges touch filled, so triangles seen edge-on (an upright panel) still count. The filled
 * cells are traced with marching squares and the rings simplified. The outline can stand up to a cell
 * outside the triangles.
 */
export function silhouette(triangles: ArrayLike<number>, options: SilhouetteOptions = {}): Vec2[][] {
  const count = Math.floor(triangles.length / 6);
  if (!count) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let k = 0; k < count * 6; k += 2) {
    const x = triangles[k]!;
    const y = triangles[k + 1]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(maxX - minX, maxY - minY);
  if (!(span > 0)) return [];
  const cells = Math.max(8, Math.round(options.cells ?? 160));
  const h = span / cells;
  // One empty cell all round, so every traced ring closes.
  const x0 = minX - h;
  const y0 = minY - h;
  const nx = Math.ceil((maxX - minX) / h) + 3;
  const ny = Math.ceil((maxY - minY) / h) + 3;
  const grid = new Uint8Array(nx * ny);
  const fill = (i: number, j: number) => {
    if (i >= 0 && j >= 0 && i < nx && j < ny) grid[j * nx + i] = 1;
  };

  for (let t = 0; t < count; t++) {
    const k = t * 6;
    const ax = (triangles[k]! - x0) / h;
    const ay = (triangles[k + 1]! - y0) / h;
    const bx = (triangles[k + 2]! - x0) / h;
    const by = (triangles[k + 3]! - y0) / h;
    const cx = (triangles[k + 4]! - x0) / h;
    const cy = (triangles[k + 5]! - y0) / h;
    if (![ax, ay, bx, by, cx, cy].every(Number.isFinite)) continue;
    fillTriangle(ax, ay, bx, by, cx, cy, fill);
    traverse(ax, ay, bx, by, fill);
    traverse(bx, by, cx, cy, fill);
    traverse(cx, cy, ax, ay, fill);
  }

  const rings = trace(grid, nx, ny).map((ring) =>
    simplifyRing(ring, options.tolerance ?? 0.6).map(([i, j]): Vec2 => [x0 + i * h, y0 + j * h]),
  );
  const minArea = (options.minArea ?? 3) * h * h;
  return rings.filter((r) => r.length >= 3 && Math.abs(signedArea(r)) >= minArea);
}

/** Fills the cells whose centres lie inside a triangle (grid units). */
function fillTriangle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  fill: (i: number, j: number) => void,
): void {
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-9) return;
  const sign = area > 0 ? 1 : -1;
  const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 0.5));
  const i1 = Math.ceil(Math.max(ax, bx, cx) - 0.5);
  const j0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 0.5));
  const j1 = Math.ceil(Math.max(ay, by, cy) - 0.5);
  const edge = (px: number, py: number, qx: number, qy: number, x: number, y: number) =>
    sign * ((qx - px) * (y - py) - (qy - py) * (x - px));
  for (let j = j0; j <= j1; j++) {
    const y = j + 0.5;
    for (let i = i0; i <= i1; i++) {
      const x = i + 0.5;
      if (
        edge(ax, ay, bx, by, x, y) >= 0 &&
        edge(bx, by, cx, cy, x, y) >= 0 &&
        edge(cx, cy, ax, ay, x, y) >= 0
      )
        fill(i, j);
    }
  }
}

/** Fills every cell a segment passes through (grid units; Amanatides and Woo's traversal). */
function traverse(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  fill: (i: number, j: number) => void,
): void {
  let i = Math.floor(ax);
  let j = Math.floor(ay);
  const iEnd = Math.floor(bx);
  const jEnd = Math.floor(by);
  const dx = bx - ax;
  const dy = by - ay;
  const stepI = dx > 0 ? 1 : -1;
  const stepJ = dy > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let tMaxX = dx !== 0 ? (dx > 0 ? i + 1 - ax : ax - i) * tDeltaX : Infinity;
  let tMaxY = dy !== 0 ? (dy > 0 ? j + 1 - ay : ay - j) * tDeltaY : Infinity;
  fill(i, j);
  // A segment crosses at most this many cell boundaries; the cap guards against rounding at its end.
  let steps = Math.abs(iEnd - i) + Math.abs(jEnd - j);
  while (steps-- > 0) {
    if (tMaxX < tMaxY) {
      tMaxX += tDeltaX;
      i += stepI;
    } else {
      tMaxY += tDeltaY;
      j += stepJ;
    }
    fill(i, j);
  }
}

/**
 * Marching squares over cell centres: directed boundary segments with the filled side on their left, linked
 * into closed rings. Points are in grid units (cell corners at whole numbers).
 */
function trace(grid: Uint8Array, nx: number, ny: number): [number, number][][] {
  // Points sit on the lines between neighbouring cell centres: "h" between (i, j) and (i + 1, j), at
  // (i + 1, j + 0.5); "v" between (i, j) and (i, j + 1), at (i + 0.5, j + 1).
  const hId = (i: number, j: number) => 2 * (j * nx + i);
  const vId = (i: number, j: number) => 2 * (j * nx + i) + 1;
  const at = (id: number): [number, number] => {
    const cell = id >> 1;
    const i = cell % nx;
    const j = (cell - i) / nx;
    return id & 1 ? [i + 0.5, j + 1] : [i + 1, j + 0.5];
  };
  const next = new Map<number, number>();
  const s = (i: number, j: number) => grid[j * nx + i]!;
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const code = s(i, j) | (s(i + 1, j) << 1) | (s(i + 1, j + 1) << 2) | (s(i, j + 1) << 3);
      if (code === 0 || code === 15) continue;
      const bottom = hId(i, j);
      const top = hId(i, j + 1);
      const left = vId(i, j);
      const right = vId(i + 1, j);
      const link = (from: number, to: number) => next.set(from, to);
      switch (code) {
        case 1:
          link(bottom, left);
          break;
        case 2:
          link(right, bottom);
          break;
        case 3:
          link(right, left);
          break;
        case 4:
          link(top, right);
          break;
        case 5:
          link(bottom, left);
          link(top, right);
          break;
        case 6:
          link(top, bottom);
          break;
        case 7:
          link(top, left);
          break;
        case 8:
          link(left, top);
          break;
        case 9:
          link(bottom, top);
          break;
        case 10:
          link(right, bottom);
          link(left, top);
          break;
        case 11:
          link(right, top);
          break;
        case 12:
          link(left, right);
          break;
        case 13:
          link(bottom, right);
          break;
        case 14:
          link(left, bottom);
          break;
      }
    }
  }
  const rings: [number, number][][] = [];
  for (const start of [...next.keys()]) {
    if (!next.has(start)) continue;
    const ring: [number, number][] = [];
    let id = start;
    while (next.has(id)) {
      ring.push(at(id));
      const to = next.get(id)!;
      next.delete(id);
      id = to;
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/** Douglas–Peucker on a closed ring: split at its first point and the point farthest from it. */
function simplifyRing(ring: [number, number][], tolerance: number): [number, number][] {
  if (ring.length <= 4) return ring;
  let far = 0;
  let best = -1;
  const [sx, sy] = ring[0]!;
  for (let k = 1; k < ring.length; k++) {
    const d = (ring[k]![0] - sx) ** 2 + (ring[k]![1] - sy) ** 2;
    if (d > best) {
      best = d;
      far = k;
    }
  }
  const first = simplifyLine([...ring.slice(0, far + 1)], tolerance);
  const second = simplifyLine([...ring.slice(far), ring[0]!], tolerance);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

function simplifyLine(points: [number, number][], tolerance: number): [number, number][] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a]!;
    const [bx, by] = points[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    let far = -1;
    let best = tolerance;
    for (let k = a + 1; k < b; k++) {
      const [px, py] = points[k]!;
      const d = len > 1e-12 ? Math.abs(dx * (py - ay) - dy * (px - ax)) / len : Math.hypot(px - ax, py - ay);
      if (d > best) {
        best = d;
        far = k;
      }
    }
    if (far < 0) continue;
    keep[far] = 1;
    stack.push([a, far], [far, b]);
  }
  return points.filter((_, k) => keep[k]);
}
