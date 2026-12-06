import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { createModelRoot, modelToWorld, worldToModel, type ModelPoint } from "./coords";

const samples: ModelPoint[] = [
  [0, 0, 0],
  [1000, 0, 0],
  [0, 1000, 0],
  [0, 0, 2700],
  [-1234.5, 6789, 300],
];

const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe("model ↔ world coordinates", () => {
  it("maps model axes (mm, Z-up) to world axes (m, Y-up)", () => {
    close(modelToWorld([1000, 0, 0]).toArray(), [1, 0, 0]); // east → +X
    close(modelToWorld([0, 1000, 0]).toArray(), [0, 0, -1]); // north → -Z
    close(modelToWorld([0, 0, 1000]).toArray(), [0, 1, 0]); // up → +Y
  });

  it.each(samples)("round-trips %j", (...p) => {
    close(worldToModel(modelToWorld(p as unknown as ModelPoint)), p);
  });

  it("matches the model root group's transform", () => {
    const root = createModelRoot();
    root.updateMatrixWorld(true);
    for (const p of samples) {
      const viaGroup = root.localToWorld(new Vector3(...p));
      close(viaGroup.toArray(), modelToWorld(p).toArray());
    }
  });

  it("never returns negative zero", () => {
    const [x, y, z] = worldToModel(new Vector3(0, 0, 0));
    expect(Object.is(x, -0) || Object.is(y, -0) || Object.is(z, -0)).toBe(false);
  });
});
