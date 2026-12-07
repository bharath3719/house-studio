/** A point or direction in world space (metres, Y up), as plain numbers. */
export type WorldVec = readonly [number, number, number];

/** The camera never goes lower than this above the ground, metres. */
export const MIN_EYE_HEIGHT = 0.1;

/**
 * How far to move the camera and its orbit target together for a walk over the ground: `forward` along
 * the way the camera looks, flattened onto the ground; `right` across that, to the right on screen; `up`
 * straight up. All in metres. Looking straight down, forward is the way the top of the screen points
 * (`screenUp`, flattened). The move never takes the camera below {@link MIN_EYE_HEIGHT}.
 */
export function walkDelta(
  eye: WorldVec,
  target: WorldVec,
  screenUp: WorldVec,
  forward: number,
  right: number,
  up: number,
): [number, number, number] {
  let fx = target[0] - eye[0];
  let fz = target[2] - eye[2];
  if (Math.hypot(fx, fz) < 1e-9) [fx, fz] = [screenUp[0], screenUp[2]];
  const length = Math.hypot(fx, fz) || 1;
  fx /= length;
  fz /= length;
  // Right of a heading (fx, fz) on the ground, seen from above with Y up: (-fz, fx).
  const rx = -fz;
  const rz = fx;
  // Going down stops at the lowest eye height (and never pushes a camera already below it up).
  const dy = up < 0 ? Math.max(up, Math.min(0, MIN_EYE_HEIGHT - eye[1])) : up;
  return [fx * forward + rx * right, dy, fz * forward + rz * right];
}

/** A comfortable walking speed for a camera this far from what it orbits, metres per second. */
export function walkSpeed(distance: number): number {
  return Math.min(80, Math.max(2, distance * 0.7));
}
