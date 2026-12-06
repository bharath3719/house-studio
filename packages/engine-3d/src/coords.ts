import { Group, Vector3 } from "three";

/**
 * A point in model space: millimetres, Z-up (x east, y north, z up).
 * Three.js world space is metres, Y-up. Conversion happens only at the render boundary.
 */
export type ModelPoint = readonly [x: number, y: number, z: number];

const M_PER_MM = 0.001;
const MM_PER_M = 1000;

export function modelToWorld(p: ModelPoint, target = new Vector3()): Vector3 {
  return target.set(p[0] * M_PER_MM, p[2] * M_PER_MM, -p[1] * M_PER_MM);
}

export function worldToModel(v: Vector3): [number, number, number] {
  // `+ 0` normalizes -0 to 0.
  return [v.x * MM_PER_M + 0, -v.z * MM_PER_M + 0, v.y * MM_PER_M + 0];
}

/**
 * The root group for model content. Children are positioned in model units (mm, Z-up);
 * the group's rotation and scale map them into Three's world (m, Y-up).
 */
export function createModelRoot(): Group {
  const root = new Group();
  root.name = "modelRoot";
  root.rotation.x = -Math.PI / 2;
  root.scale.setScalar(M_PER_MM);
  return root;
}
