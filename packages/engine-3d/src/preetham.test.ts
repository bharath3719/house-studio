import { describe, expect, it } from "vitest";
import { preethamIrradiance, preethamRadiance } from "./preetham";

const CLEAR = { turbidity: 2.2, rayleigh: 1.2, mie: 0.004, clouds: 0 };
const sunAt = (degrees: number): [number, number, number] => {
  const a = (degrees * Math.PI) / 180;
  return [Math.cos(a), Math.sin(a), 0];
};

describe("Preetham sky light", () => {
  it("is blue overhead in the day and finite everywhere", () => {
    const [r, g, b] = preethamRadiance([0, 1, 0], sunAt(45), CLEAR);
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
    for (const d of [
      [0, 1, 0],
      [1, 0, 0],
      [0, -1, 0],
      [0.6, 0.8, 0],
    ] as [number, number, number][])
      expect(preethamRadiance(d, sunAt(10), CLEAR).every(Number.isFinite)).toBe(true);
  });

  it("dims as the sun goes down, levelling off at night", () => {
    const at = (deg: number) => preethamIrradiance(sunAt(deg), CLEAR);
    expect(at(60)).toBeGreaterThan(at(20));
    expect(at(20)).toBeGreaterThan(at(2));
    expect(at(2)).toBeGreaterThan(at(-10));
    expect(at(-10)).toBeGreaterThan(0);
    expect(at(-30)).toBeCloseTo(at(-10), 6);
  });

  it("gets brighter with cloud by day", () => {
    const cloudy = { ...CLEAR, clouds: 0.9 };
    expect(preethamIrradiance(sunAt(40), cloudy)).toBeGreaterThan(preethamIrradiance(sunAt(40), CLEAR));
  });
});
