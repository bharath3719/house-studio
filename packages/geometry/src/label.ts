import { centroid, containsPoint, type Polygon } from "./polygon";
import type { Vec2 } from "./vec2";

/** Distance from `p` to the polygon's boundary: positive inside, negative outside. */
function signedDistance(p: Vec2, polygon: Polygon): number {
  let min = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j]!;
    const b = polygon[i]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    const t = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
    const d = Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
    if (d < min) min = d;
  }
  return containsPoint(polygon, p) ? min : -min;
}

interface Cell {
  x: number;
  y: number;
  /** Half the cell's side. */
  h: number;
  /** Distance from the cell's centre to the boundary. */
  d: number;
  /** The best distance any point in the cell could have. */
  max: number;
}

const cell = (x: number, y: number, h: number, polygon: Polygon): Cell => {
  const d = signedDistance([x, y], polygon);
  return { x, y, h, d, max: d + h * Math.SQRT2 };
};

/**
 * The point inside a polygon farthest from its edges (the "pole of inaccessibility"), found to
 * within `precision`. It is where a label reads best: always inside, even for L and U shapes,
 * whose centroid can fall outside. Cells are refined best-first, as in Mapbox's polylabel.
 */
export function poleOfInaccessibility(polygon: Polygon, precision = 1): Vec2 {
  if (polygon.length < 3) return polygon[0] ?? [0, 0];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of polygon) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const size = Math.min(maxX - minX, maxY - minY);
  if (size <= 0) return [(minX + maxX) / 2, (minY + maxY) / 2];

  const queue: Cell[] = [];
  const h = size / 2;
  for (let x = minX; x < maxX; x += size) {
    for (let y = minY; y < maxY; y += size) queue.push(cell(x + h, y + h, h, polygon));
  }
  const c = centroid(polygon);
  let best = cell(c[0], c[1], 0, polygon);
  const box = cell(minX + (maxX - minX) / 2, minY + (maxY - minY) / 2, 0, polygon);
  if (box.d > best.d) best = box;

  // A sorted array is plenty for the few hundred cells a room produces.
  for (let guard = 0; queue.length && guard < 10_000; guard++) {
    queue.sort((a, b) => a.max - b.max);
    const next = queue.pop()!;
    if (next.d > best.d) best = next;
    if (next.max - best.d <= precision) continue;
    const q = next.h / 2;
    queue.push(
      cell(next.x - q, next.y - q, q, polygon),
      cell(next.x + q, next.y - q, q, polygon),
      cell(next.x - q, next.y + q, q, polygon),
      cell(next.x + q, next.y + q, q, polygon),
    );
  }
  return [best.x, best.y];
}
