import type { Vec3 } from "./schema";

/** Flat-shaded, non-indexed triangles in runs by surface, as the scene turns them into meshes. */
export interface SurfaceMesh<S extends string> {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly groups: readonly { readonly surface: S; readonly start: number; readonly count: number }[];
}

export function triangleNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/** Collects flat-shaded triangles grouped by surface. */
export class TriangleSink<S extends string> {
  private readonly runs = new Map<S, number[]>();

  /** Adds a triangle, wound so its normal faces `outward` if given (else as given). */
  add(surface: S, a: Vec3, b: Vec3, c: Vec3, outward?: Vec3): void {
    const n = triangleNormal(a, b, c);
    if (outward && n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0) [b, c] = [c, b];
    let run = this.runs.get(surface);
    if (!run) this.runs.set(surface, (run = []));
    run.push(...a, ...b, ...c);
  }

  /** Adds another mesh's triangles, its runs mapped onto this sink's surfaces. */
  addMesh<T extends string>(mesh: SurfaceMesh<T>, surface: (s: T) => S): void {
    for (const group of mesh.groups) {
      let run = this.runs.get(surface(group.surface));
      if (!run) this.runs.set(surface(group.surface), (run = []));
      for (let k = group.start * 3; k < (group.start + group.count) * 3; k++) run.push(mesh.positions[k]!);
    }
  }

  build(order: readonly S[]): {
    positions: Float32Array;
    normals: Float32Array;
    groups: { surface: S; start: number; count: number }[];
  } {
    const total = [...this.runs.values()].reduce((sum, r) => sum + r.length, 0);
    const positions = new Float32Array(total);
    const normals = new Float32Array(total);
    const groups: { surface: S; start: number; count: number }[] = [];
    let offset = 0;
    for (const surface of order) {
      const run = this.runs.get(surface);
      if (!run?.length) continue;
      positions.set(run, offset);
      for (let t = 0; t < run.length; t += 9) {
        const v = (k: number): Vec3 => [run[t + k * 3]!, run[t + k * 3 + 1]!, run[t + k * 3 + 2]!];
        const n = triangleNormal(v(0), v(1), v(2));
        for (let k = 0; k < 3; k++) normals.set(n, offset + t + k * 3);
      }
      groups.push({ surface, start: offset / 3, count: run.length / 3 });
      offset += run.length;
    }
    return { positions, normals, groups };
  }
}
