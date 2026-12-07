/**
 * Texture coordinates for flat-shaded triangles (three vertices per triangle, each with its face's
 * normal), by projecting every vertex onto its face's plane:
 *
 * - u runs along the face horizontally (to the right, seen from in front of the face);
 * - v runs up the face, or up the slope of a sloping face, so courses and boards stay level;
 * - level faces use plan x for u and plan y for v (mirrored in y on faces looking down).
 *
 * Positions are in model units (mm, Z up); coordinates come out divided by `unit` (default 1000: metres),
 * so a texture's repeat can be set once per material from its real size. Coordinates are world-anchored,
 * so neighbouring faces in the same plane line up.
 */
export function planarUVs(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  unit = 1000,
): Float32Array {
  const count = Math.floor(positions.length / 3);
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const [px, py, pz] = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
    let [nx, ny, nz] = [normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const horizontal = Math.hypot(nx, ny);
    let u: number;
    let v: number;
    if (horizontal < 1e-6) {
      u = px;
      v = nz >= 0 ? py : -py;
    } else {
      // t = Z × n (horizontal, along the face); b = n × t (up the face or slope).
      const tx = -ny / horizontal;
      const ty = nx / horizontal;
      const bx = -nz * ty;
      const by = nz * tx;
      const bz = nx * ty - ny * tx;
      u = px * tx + py * ty;
      v = px * bx + py * by + pz * bz;
    }
    uvs[i * 2] = u / unit;
    uvs[i * 2 + 1] = v / unit;
  }
  return uvs;
}
