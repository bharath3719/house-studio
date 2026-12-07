import { describe, expect, it } from "vitest";
import { MIN_EYE_HEIGHT, walkDelta, walkSpeed } from "./navigation";

const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));

describe("walkDelta", () => {
  // Looking north (world -Z) from the south, down at 45°.
  const eye = [0, 10, 10] as const;
  const target = [0, 0, 0] as const;
  const screenUp = [0, 1, 0] as const;

  it("walks forward along the ground the way the camera looks, whatever its tilt", () => {
    close(walkDelta(eye, target, screenUp, 2, 0, 0), [0, 0, -2]);
    close(walkDelta(eye, target, screenUp, -3, 0, 0), [0, 0, 3]);
  });

  it("steps right to the right on screen, and up straight up", () => {
    close(walkDelta(eye, target, screenUp, 0, 1.5, 0), [1.5, 0, 0]);
    close(walkDelta(eye, target, screenUp, 0, -1, 0), [-1, 0, 0]);
    close(walkDelta(eye, target, screenUp, 0, 0, 2), [0, 2, 0]);
  });

  it("turns with the camera", () => {
    // Looking east (+X): forward is +X, right is +Z (south).
    close(walkDelta([-5, 3, 0], [0, 0, 0], screenUp, 1, 0, 0), [1, 0, 0]);
    close(walkDelta([-5, 3, 0], [0, 0, 0], screenUp, 0, 1, 0), [0, 0, 1]);
  });

  it("uses the top of the screen as forward when looking straight down", () => {
    close(walkDelta([0, 20, 0], [0, 0, 0], [0, 0, -1], 1, 0, 0), [0, 0, -1]);
  });

  it("never takes the camera below the lowest eye height", () => {
    close(walkDelta([0, 1, 5], target, screenUp, 0, 0, -5), [0, MIN_EYE_HEIGHT - 1, 0]);
    close(walkDelta([0, 0.05, 5], target, screenUp, 0, 0, -1), [0, 0, 0]);
    close(walkDelta([0, 0.05, 5], target, screenUp, 0, 0, 1), [0, 1, 0]);
  });
});

describe("walkSpeed", () => {
  it("scales with distance, within limits", () => {
    expect(walkSpeed(10)).toBeCloseTo(7);
    expect(walkSpeed(0.5)).toBe(2);
    expect(walkSpeed(1000)).toBe(80);
  });
});
