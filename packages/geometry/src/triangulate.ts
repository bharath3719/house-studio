import { signedArea, type Polygon } from "./polygon";
import type { Vec2 } from "./vec2";

const cross3 = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** True if `p` is inside or on the boundary of the counter-clockwise triangle a, b, c. */
function inTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  return cross3(a, b, p) >= 0 && cross3(b, c, p) >= 0 && cross3(c, a, p) >= 0;
}

/**
 * Triangulates a simple polygon (no holes) by ear clipping. Returns indices into `polygon`,
 * three per triangle, wound counter-clockwise whatever the input winding.
 *
 * Collinear vertices are kept as zero-area triangles so the result shares every vertex
 * with the polygon's edges (no T-junctions when the caps meet extruded sides).
 * O(n²) per ear, intended for the small rings architecture produces (walls, rooms, slabs).
 */
export function triangulate(polygon: Polygon): number[] {
  const n = polygon.length;
  if (n < 3) return [];
  const ring = [...Array(n).keys()];
  if (signedArea(polygon) < 0) ring.reverse();

  const scaleSq = polygon.reduce((m, [x, y]) => Math.max(m, x * x + y * y), 1);
  const collinearEps = 1e-10 * scaleSq;
  const out: number[] = [];
  const at = (k: number) => polygon[ring[(k + ring.length) % ring.length]!]!;

  while (ring.length > 3) {
    let clipped = false;
    for (let i = 0; i < ring.length; i++) {
      const a = at(i - 1);
      const b = at(i);
      const c = at(i + 1);
      if (cross3(a, b, c) <= collinearEps) continue; // reflex or flat
      let blocked = false;
      for (let k = 0; k < ring.length && !blocked; k++) {
        if (k === i || k === (i - 1 + ring.length) % ring.length || k === (i + 1) % ring.length) continue;
        const p = at(k);
        if (p === a || p === b || p === c) continue;
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        blocked = inTriangle(p, a, b, c);
      }
      if (blocked) continue;
      out.push(ring[(i - 1 + ring.length) % ring.length]!, ring[i]!, ring[(i + 1) % ring.length]!);
      ring.splice(i, 1);
      clipped = true;
      break;
    }
    if (clipped) continue;

    // No convex ear: remove a flat vertex if there is one, else force the most convex vertex
    // (only reachable for invalid input; better a slightly wrong cap than a hang).
    let best = 0;
    let bestCross = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const value = cross3(at(i - 1), at(i), at(i + 1));
      if (Math.abs(value) <= collinearEps) {
        best = i;
        break;
      }
      if (value > bestCross) {
        bestCross = value;
        best = i;
      }
    }
    out.push(ring[(best - 1 + ring.length) % ring.length]!, ring[best]!, ring[(best + 1) % ring.length]!);
    ring.splice(best, 1);
  }
  out.push(ring[0]!, ring[1]!, ring[2]!);
  return out;
}
