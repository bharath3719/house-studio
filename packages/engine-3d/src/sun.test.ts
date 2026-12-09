import { describe, expect, it } from "vitest";
import {
  adaptedExposure,
  candela,
  daylight,
  groundIlluminance,
  kelvinToRgb,
  lightReach,
  MAX_EXPOSURE,
  sunKelvin,
} from "./light";
import { isTimeZone, solarPosition, sunTimes, timeZoneOffset, zonedMinutes, zonedTimeToUtc } from "./sun";

const DEG = Math.PI / 180;
const LONDON = { lat: 51.5074, lon: -0.1278, zone: "Europe/London" };

/** Local clock minutes of a UTC instant in a zone, rounded to the minute. */
const clock = (utc: number | null, zone: string) =>
  utc === null ? null : Math.round(zonedMinutes(utc, zone));
const hm = (h: number, m: number) => h * 60 + m;

describe("solar position", () => {
  it("puts the June solstice noon sun 62° up over Greenwich, due south", () => {
    const { noon } = sunTimes(zonedTimeToUtc("2026-06-21", 0, LONDON.zone), 51.4769, 0);
    const p = solarPosition(noon, 51.4769, 0);
    expect(p.altitude / DEG).toBeCloseTo(90 - 51.4769 + 23.436, 0);
    expect(p.azimuth / DEG).toBeCloseTo(180, 0);
  });

  it("puts the equinox noon sun overhead at the equator", () => {
    const { noon } = sunTimes(Date.UTC(2026, 2, 20), 0, 0);
    expect(solarPosition(noon, 0, 0).altitude / DEG).toBeGreaterThan(89.4);
  });

  it("puts the noon sun due north in the southern hemisphere", () => {
    const { noon } = sunTimes(zonedTimeToUtc("2026-01-15", 0, "Australia/Sydney"), -33.8688, 151.2093);
    const azimuth = solarPosition(noon, -33.8688, 151.2093).azimuth / DEG;
    expect(Math.min(azimuth, 360 - azimuth)).toBeLessThan(1);
  });

  it("has the sun in the east in the morning and the west in the evening", () => {
    const morning = solarPosition(
      zonedTimeToUtc("2026-03-21", hm(8, 0), LONDON.zone),
      LONDON.lat,
      LONDON.lon,
    );
    const evening = solarPosition(
      zonedTimeToUtc("2026-03-21", hm(16, 30), LONDON.zone),
      LONDON.lat,
      LONDON.lon,
    );
    expect(morning.azimuth / DEG).toBeGreaterThan(90);
    expect(morning.azimuth / DEG).toBeLessThan(135);
    expect(evening.azimuth / DEG).toBeGreaterThan(225);
    expect(evening.azimuth / DEG).toBeLessThan(270);
    expect(morning.altitude).toBeGreaterThan(0);
    expect(evening.altitude).toBeGreaterThan(0);
  });

  it("follows the equation of time: Greenwich noon is early in November and late in February", () => {
    const november = sunTimes(Date.UTC(2026, 10, 3), 51.4769, 0).noon;
    const february = sunTimes(Date.UTC(2026, 1, 11), 51.4769, 0).noon;
    expect((november - Date.UTC(2026, 10, 3, 12)) / 60000).toBeCloseTo(-16.4, 0);
    expect((february - Date.UTC(2026, 1, 11, 12)) / 60000).toBeCloseTo(14.2, 0);
  });

  it("is below the horizon at midnight and refracts near the horizon", () => {
    const midnight = solarPosition(zonedTimeToUtc("2026-03-21", 0, LONDON.zone), LONDON.lat, LONDON.lon);
    expect(midnight.altitude).toBeLessThan(-30 * DEG);
    // At the moment of sunrise the true centre is 0.833° down; the refracted altitude is about −0.27°.
    const { sunrise } = sunTimes(zonedTimeToUtc("2026-03-21", 0, LONDON.zone), LONDON.lat, LONDON.lon);
    expect(solarPosition(sunrise!, LONDON.lat, LONDON.lon).altitude / DEG).toBeCloseTo(-0.27, 0);
  });
});

describe("sun times", () => {
  it("gives London's midsummer sunrise and sunset in BST", () => {
    const t = sunTimes(zonedTimeToUtc("2026-06-21", 0, LONDON.zone), LONDON.lat, LONDON.lon);
    expect(Math.abs(clock(t.sunrise, LONDON.zone)! - hm(4, 43))).toBeLessThanOrEqual(2);
    expect(Math.abs(clock(t.sunset, LONDON.zone)! - hm(21, 21))).toBeLessThanOrEqual(2);
    expect(t.polar).toBeNull();
  });

  it("finds the right day for places far from their zone's meridian", () => {
    for (const [zone, lat, lon] of [
      ["America/Los_Angeles", 34.05, -118.24],
      ["Asia/Kolkata", 28.61, 77.21],
      ["Pacific/Auckland", -36.85, 174.76],
      ["Pacific/Apia", -13.83, -171.76],
    ] as const) {
      const start = zonedTimeToUtc("2026-04-10", 0, zone);
      const t = sunTimes(start, lat, lon);
      for (const at of [t.sunrise!, t.noon, t.sunset!]) {
        expect(at).toBeGreaterThanOrEqual(start);
        expect(at).toBeLessThan(start + 86_400_000);
      }
      expect(t.sunrise!).toBeLessThan(t.noon);
      expect(t.noon).toBeLessThan(t.sunset!);
    }
  });

  it("reports polar day and polar night", () => {
    expect(sunTimes(zonedTimeToUtc("2026-06-21", 0, "Europe/Oslo"), 69.65, 18.96)).toMatchObject({
      sunrise: null,
      sunset: null,
      polar: true,
    });
    expect(sunTimes(zonedTimeToUtc("2026-12-21", 0, "Europe/Oslo"), 69.65, 18.96).polar).toBe(false);
  });
});

describe("clock times", () => {
  it("turns clock times into UTC with daylight saving", () => {
    expect(zonedTimeToUtc("2026-06-21", hm(15, 0), "Europe/London")).toBe(Date.UTC(2026, 5, 21, 14));
    expect(zonedTimeToUtc("2026-12-21", hm(15, 0), "Europe/London")).toBe(Date.UTC(2026, 11, 21, 15));
    expect(zonedTimeToUtc("2026-06-21", hm(15, 0), "Asia/Kolkata")).toBe(Date.UTC(2026, 5, 21, 9, 30));
    expect(zonedTimeToUtc("2026-07-04", hm(15, 0), "America/New_York")).toBe(Date.UTC(2026, 6, 4, 19));
  });

  it("moves a clock time skipped by daylight saving an hour on", () => {
    expect(zonedTimeToUtc("2026-03-29", hm(1, 30), "Europe/London")).toBe(Date.UTC(2026, 2, 29, 1, 30));
  });

  it("reads clocks and offsets back", () => {
    expect(zonedMinutes(Date.UTC(2026, 5, 21, 14), "Europe/London")).toBe(hm(15, 0));
    expect(timeZoneOffset(Date.UTC(2026, 5, 21), "Asia/Kolkata")).toBe(330);
    expect(timeZoneOffset(Date.UTC(2026, 0, 1), "America/New_York")).toBe(-300);
    expect(isTimeZone("Asia/Kolkata")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
  });
});

describe("light", () => {
  it("lights the ground most at noon and fades through twilight to a night floor", () => {
    const at = (deg: number) => groundIlluminance(deg * DEG, daylight(deg * DEG));
    expect(at(60)).toBeGreaterThan(90_000);
    expect(at(60)).toBeLessThan(120_000);
    for (const [a, b] of [
      [60, 30],
      [30, 10],
      [10, 2],
      [2, 0],
      [0, -3],
      [-3, -6],
      [-6, -12],
    ])
      expect(at(a!)).toBeGreaterThan(at(b!));
    expect(at(-6)).toBeGreaterThan(1);
    expect(at(-6)).toBeLessThan(10);
    expect(at(-30)).toBeGreaterThan(0);
    expect(at(-30)).toBeLessThan(0.01);
  });

  it("moves light from the sun to the sky under haze and cloud", () => {
    const clear = daylight(45 * DEG, "clear");
    const hazy = daylight(45 * DEG, "hazy");
    const overcast = daylight(45 * DEG, "overcast");
    expect(hazy.sun).toBeLessThan(clear.sun);
    expect(hazy.sky).toBeGreaterThan(clear.sky);
    expect(overcast.sun).toBeLessThan(clear.sun * 0.1);
    expect(groundIlluminance(45 * DEG, overcast)).toBeLessThan(groundIlluminance(45 * DEG, clear) / 3);
  });

  it("opens the exposure as light fades, up to a cap", () => {
    expect(adaptedExposure(100_000)).toBe(1);
    expect(adaptedExposure(600)).toBeGreaterThan(adaptedExposure(10_000));
    expect(adaptedExposure(600)).toBeLessThan(40);
    expect(adaptedExposure(0.0001)).toBe(MAX_EXPOSURE);
  });

  it("colours warm lamps orange and daylight white", () => {
    const [r, g, b] = kelvinToRgb(2700);
    expect(r).toBe(1);
    expect(g).toBeLessThan(r);
    expect(b).toBeLessThan(g);
    expect(Math.min(...kelvinToRgb(6500))).toBeGreaterThan(0.9);
    expect(kelvinToRgb(10_000)[2]).toBe(1);
    expect(sunKelvin(0)).toBeLessThan(sunKelvin(10 * DEG));
    expect(sunKelvin(60 * DEG)).toBeCloseTo(5800, -1);
  });

  it("turns lumens into candela for bare lamps and spots", () => {
    expect(candela(1000)).toBeCloseTo(79.58, 1);
    expect(candela(1000, 60 * DEG)).toBeCloseTo(1000 / (2 * Math.PI * (1 - Math.cos(30 * DEG))), 3);
    expect(candela(1000, 60 * DEG)).toBeGreaterThan(candela(1000));
    expect(lightReach(candela(800))).toBeGreaterThan(5);
    expect(lightReach(0.01)).toBe(2);
    expect(lightReach(1e9)).toBe(25);
  });
});
