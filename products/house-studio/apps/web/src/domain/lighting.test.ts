import { describe, expect, it } from "vitest";
import { ceilingElevation, placeCeilingFitting, roomCentre } from "./furniture";
import { FURNITURE_CATALOG, furnitureItem } from "./furnitureCatalog";
import { furnitureMesh } from "./furnitureModel";
import {
  defaultSite,
  DEFAULT_TIME,
  fittingLight,
  formatClock,
  formatCoordinate,
  glowLuminance,
  LAMP_LIMITS,
  lampsOn,
  lightingOf,
  northFromTurn,
  northTurn,
  panoramaSunState,
  parseClock,
  parseCoordinate,
  PLACES,
  siteAt,
  sunDirection,
  sunState,
  todayIn,
  validDate,
  validSite,
} from "./lighting";
import { GLOW_MATERIAL_ID } from "./materials";
import { createFurniture, createProject, HOUSE_SCHEMA, type Vec3 } from "./schema";

const DEG = Math.PI / 180;

describe("site", () => {
  it("defaults to the first listed place in the browser's time zone, or one keeping the same clock", () => {
    expect(defaultSite("Asia/Kolkata").place).toBe("New Delhi");
    // An alias of Asia/Kolkata: no place lists it, but the clocks agree.
    expect(defaultSite("Asia/Calcutta", Date.UTC(2026, 11, 9)).place).toBe("New Delhi");
    expect(defaultSite("Europe/London").place).toBe("London");
    expect(defaultSite("America/New_York").place).toBe("New York");
    expect(defaultSite("Not/A_Zone").place).toBe("London");
    const site = defaultSite("Australia/Sydney");
    expect(site.timeZone).toBe("Australia/Sydney");
    expect(site.north).toBeCloseTo(Math.PI / 2);
    expect(validSite(site)).toBe(true);
  });

  it("lists places with real time zones and positions, without repeats", () => {
    expect(new Set(PLACES.map((p) => p.name)).size).toBe(PLACES.length);
    for (const p of PLACES) expect(validSite({ ...p, place: p.name, north: 0 }), p.name).toBe(true);
  });

  it("moves to a listed place keeping north, and refuses sites the sun can't be found for", () => {
    const sydney = siteAt("Sydney", 1.2)!;
    expect(sydney.latitude).toBeLessThan(-33);
    expect(sydney.north).toBe(1.2);
    expect(siteAt("Atlantis")).toBeNull();
    expect(validSite({ ...sydney, latitude: 91 })).toBe(false);
    expect(validSite({ ...sydney, longitude: -181 })).toBe(false);
    expect(validSite({ ...sydney, timeZone: "Mars/Olympus" })).toBe(false);
    expect(validSite({ ...sydney, north: Number.NaN })).toBe(false);
  });

  it("writes and reads latitudes and longitudes with their hemisphere", () => {
    expect(formatCoordinate(51.5072, "lat")).toBe("51.5072° N");
    expect(formatCoordinate(-0.1276, "lon")).toBe("0.1276° W");
    expect(formatCoordinate(-33.86882, "lat")).toBe("33.8688° S");
    expect(parseCoordinate("33.87 S", "lat")).toBe(-33.87);
    expect(parseCoordinate("151.2°E", "lon")).toBe(151.2);
    expect(parseCoordinate("-33.87", "lat")).toBe(-33.87);
    expect(parseCoordinate("12 w", "lon")).toBe(-12);
    expect(parseCoordinate("91", "lat")).toBeNull();
    expect(parseCoordinate("181", "lon")).toBeNull();
    expect(parseCoordinate("10 E", "lat")).toBeNull();
    expect(parseCoordinate("-5 S", "lat")).toBeNull();
    expect(parseCoordinate("north", "lat")).toBeNull();
  });

  it("shows north as a turn clockwise from up the plan", () => {
    expect(northTurn(Math.PI / 2)).toBe(0);
    expect(northTurn(0)).toBeCloseTo(Math.PI / 2);
    expect(northTurn(Math.PI)).toBeCloseTo(1.5 * Math.PI);
    for (const north of [0.3, 2, -1, 4])
      expect(Math.cos(northFromTurn(northTurn(north)) - north)).toBeCloseTo(1);
  });
});

describe("the moment", () => {
  it("knows today's date in the site's time zone", () => {
    const at = Date.UTC(2026, 11, 9, 12);
    expect(todayIn("Pacific/Auckland", at)).toBe("2026-12-10");
    expect(todayIn("America/Los_Angeles", at)).toBe("2026-12-09");
    expect(todayIn("Pacific/Pago_Pago", Date.UTC(2026, 11, 9, 5))).toBe("2026-12-08");
  });

  it("accepts real calendar dates only", () => {
    expect(validDate("2026-12-09")).toBe(true);
    expect(validDate("2028-02-29")).toBe(true);
    expect(validDate("2026-02-29")).toBe(false);
    expect(validDate("2026-13-01")).toBe(false);
    expect(validDate("26-01-01")).toBe(false);
    expect(validDate("")).toBe(false);
  });

  it("fills in lighting the project hasn't chosen", () => {
    const at = Date.UTC(2026, 11, 9, 20);
    const project = createProject({ site: siteAt("Tokyo")! });
    expect(lightingOf(project, at)).toEqual({
      date: "2026-12-10",
      time: DEFAULT_TIME,
      sky: "clear",
      exposure: 0,
      interior: "auto",
      hdri: null,
    });
    const chosen = lightingOf(
      { ...project, lighting: { date: "2026-06-21", time: 600, sky: "overcast" } },
      at,
    );
    expect(chosen).toMatchObject({ date: "2026-06-21", time: 600, sky: "overcast", interior: "auto" });
    expect(lightingOf({ ...project, lighting: { date: "2026-02-30" } }, at).date).toBe("2026-12-10");
  });

  it("writes and reads clock times", () => {
    expect(formatClock(905)).toBe("15:05");
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(-5)).toBe("23:55");
    expect(parseClock("15:05")).toBe(905);
    expect(parseClock("3:05 pm")).toBe(905);
    expect(parseClock("1505")).toBe(905);
    expect(parseClock("7")).toBe(420);
    expect(parseClock("12 am")).toBe(0);
    expect(parseClock("12pm")).toBe(720);
    expect(parseClock("9.30")).toBeNull();
    expect(parseClock("24:00")).toBe(1439);
    expect(parseClock("25:00")).toBeNull();
    expect(parseClock("3:65")).toBeNull();
    expect(parseClock("13 pm")).toBeNull();
    expect(parseClock("noon")).toBeNull();
  });
});

describe("the sun", () => {
  it("turns an azimuth and altitude into a direction in the plan, by which way north is", () => {
    const close = (a: Vec3, b: Vec3) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k]!));
    // North up the plan (+y): the sun in the north is up the plan, in the east along +x.
    close(sunDirection(0, 0, Math.PI / 2), [0, 1, 0]);
    close(sunDirection(Math.PI / 2, 0, Math.PI / 2), [1, 0, 0]);
    close(sunDirection(Math.PI, 0, Math.PI / 2), [0, -1, 0]);
    // North turned a quarter clockwise (+x): a sun in the north is along +x, one in the east down the plan.
    close(sunDirection(0, 0, 0), [1, 0, 0]);
    close(sunDirection(Math.PI / 2, 0, 0), [0, -1, 0]);
    // Overhead is straight up whichever way north is.
    close(sunDirection(1, Math.PI / 2, 2), [0, 0, 1]);
    const d = sunDirection(2.2, 0.4, 0.7);
    expect(Math.hypot(...d)).toBeCloseTo(1);
  });

  it("finds the midsummer sun over London", () => {
    const london = siteAt("London")!;
    const noon = sunState(london, { date: "2026-06-21", time: 13 * 60 + 2 });
    expect(noon.altitude / DEG).toBeCloseTo(62, 0);
    expect(noon.azimuth / DEG).toBeCloseTo(180, -1);
    // The sun is in the south: down the plan with north up.
    expect(noon.direction[1]).toBeLessThan(-0.4);
    expect(noon.polar).toBeNull();
    expect(Math.abs(noon.sunrise! - (4 * 60 + 43))).toBeLessThanOrEqual(2);
    expect(Math.abs(noon.sunset! - (21 * 60 + 21))).toBeLessThanOrEqual(2);
    expect(Math.abs(noon.noon - (13 * 60 + 2))).toBeLessThanOrEqual(2);
    // Before dawn it is below the horizon.
    expect(sunState(london, { date: "2026-06-21", time: 3 * 60 }).altitude).toBeLessThan(0);
  });

  it("says when the sun neither rises nor sets", () => {
    const tromso = { ...siteAt("Oslo")!, latitude: 69.65, longitude: 18.96 };
    expect(sunState(tromso, { date: "2026-06-21", time: 0 }).polar).toBe(true);
    const winter = sunState(tromso, { date: "2026-12-21", time: 720 });
    expect(winter.polar).toBe(false);
    expect(winter.sunrise).toBeNull();
  });

  it("lights lamps on Auto when the sun is low", () => {
    expect(lampsOn("auto", 10 * DEG)).toBe(false);
    expect(lampsOn("auto", 2 * DEG)).toBe(true);
    expect(lampsOn("auto", -20 * DEG)).toBe(true);
    expect(lampsOn("on", 60 * DEG)).toBe(true);
    expect(lampsOn("off", -20 * DEG)).toBe(false);
  });
});

describe("light fittings", () => {
  const fittings = FURNITURE_CATALOG.filter((i) => i.light);

  it("are the lighting category, each with a lamp in range and an opal diffuser that glows", () => {
    expect(fittings.map((i) => i.id)).toEqual(
      expect.arrayContaining([
        "ceiling-light",
        "pendant",
        "downlight",
        "wall-light",
        "table-lamp",
        "floor-lamp",
      ]),
    );
    for (const item of FURNITURE_CATALOG)
      expect(Boolean(item.light), item.id).toBe(item.category === "lighting");
    for (const item of fittings) {
      const light = item.light!;
      expect(light.lumens).toBeGreaterThanOrEqual(LAMP_LIMITS.lumens[0]);
      expect(light.lumens).toBeLessThanOrEqual(LAMP_LIMITS.lumens[1]);
      expect(light.kelvin).toBeGreaterThanOrEqual(LAMP_LIMITS.kelvin[0]);
      expect(light.kelvin).toBeLessThanOrEqual(LAMP_LIMITS.kelvin[1]);
      if (light.kind === "spot") expect(light.cone!).toBeLessThanOrEqual(Math.PI);
      const surfaces = furnitureMesh(item.parts(item.size)).groups.map((g) => g.surface);
      expect(surfaces, item.id).toContain(`material:${GLOW_MATERIAL_ID}`);
    }
  });

  it("keep their lamp inside their size, whatever it is", () => {
    for (const item of fittings) {
      const sizes: Vec3[] = [
        item.size,
        item.min,
        [item.size[0] * 1.6, item.size[1] * 1.4, item.size[2] * 1.3],
      ];
      for (const size of sizes) {
        const [x, y, z] = item.light!.at(size);
        const label = `${item.id} at ${size.join("×")}`;
        expect(Math.abs(x), label).toBeLessThanOrEqual(size[0] / 2);
        expect(Math.abs(y), label).toBeLessThanOrEqual(size[1] / 2);
        expect(z, label).toBeGreaterThanOrEqual(0);
        expect(z, label).toBeLessThanOrEqual(size[2]);
      }
    }
  });

  it("hang from the ceiling, and lamps follow what a piece changed", () => {
    expect(furnitureItem("ceiling-light").mount).toBe("ceiling");
    expect(furnitureItem("pendant").mount).toBe("ceiling");
    expect(
      fittingLight(createFurniture({ item: "sofa-3", position: [0, 0], size: [2100, 920, 850] })),
    ).toBeNull();
    const piece = createFurniture({ item: "ceiling-light", position: [0, 0], size: [400, 400, 110] });
    const lamp = fittingLight(piece)!;
    expect(lamp).toMatchObject({ kind: "spot", lumens: 1600, kelvin: 3000, on: true });
    expect(lamp.candela).toBeCloseTo(1600 / (2 * Math.PI * (1 - Math.cos(80 * DEG))));
    expect(glowLuminance(lamp)).toBeGreaterThan(0);
    const dimmed = fittingLight({ ...piece, light: { on: false, lumens: 800, kelvin: 2700 } })!;
    expect(dimmed).toMatchObject({ lumens: 800, kelvin: 2700, on: false });
    expect(glowLuminance(dimmed)).toBe(0);
  });

  it("go to the middle of a room near the pointer, else the grid", () => {
    const options = { reach: 600, step: 50 };
    const centres: [number, number][] = [
      [2000, 1500],
      [6000, 1500],
    ];
    expect(placeCeilingFitting([2300, 1300], 0.5, centres, options)).toMatchObject({
      position: [2000, 1500],
      rotation: 0.5,
      face: null,
    });
    expect(placeCeilingFitting([5600, 1600], 0, centres, options).position).toEqual([6000, 1500]);
    expect(placeCeilingFitting([3512, 488], 0, centres, options).position).toEqual([3500, 500]);
    expect(placeCeilingFitting([2300, 1300], 0, centres, { ...options, free: true }).position).toEqual([
      2300, 1300,
    ]);
    // A rectangle's middle, wherever along its ridge its most open point was found; an L's open point.
    const rect: [number, number][] = [
      [100, 100],
      [7900, 100],
      [7900, 5900],
      [100, 5900],
    ];
    expect(roomCentre(rect, [3025, 3000])).toEqual([4000, 3000]);
    const ell: [number, number][] = [
      [0, 0],
      [6000, 0],
      [6000, 1500],
      [1500, 1500],
      [1500, 6000],
      [0, 6000],
    ];
    expect(roomCentre(ell, [750, 750])).toEqual([750, 750]);
    expect(ceilingElevation(110, 2700)).toBe(2590);
    expect(ceilingElevation(3000, 2700)).toBe(0);
  });
});

describe("schema v11", () => {
  it("is version 11 or later and upgrades v10 documents unchanged", () => {
    expect(HOUSE_SCHEMA.version).toBeGreaterThanOrEqual(11);
    const doc = { format: "house-studio/document", version: 10, entities: [{ id: "x", kind: "Block" }] };
    expect(HOUSE_SCHEMA.migrations?.[10]?.(doc as never)).toEqual(doc);
  });

  it("keeps a piece's lamp changes and the project's site and lighting", () => {
    const piece = createFurniture({
      item: "pendant",
      position: [0, 0],
      size: [380, 380, 800],
      light: { on: false },
    });
    expect(piece.light).toEqual({ on: false });
    const project = createProject({ site: siteAt("Lisbon")!, lighting: { sky: "hazy" } });
    expect(project.site?.place).toBe("Lisbon");
    expect(project.lighting).toEqual({ sky: "hazy" });
  });
});

describe("an HDRI sky's sun", () => {
  const site = { ...defaultSite(), north: Math.PI / 2 };
  const base = sunState(site, { date: "2026-06-21", time: 720 });

  it("comes from the picture, turned with it, and keeps the day's sunrise and sunset", () => {
    // In the panorama's frame (Three's: y up), +x low in the sky; the plan's north is up the screen (+y).
    const low = [Math.cos(20 * DEG), Math.sin(20 * DEG), 0] as const;
    const east = panoramaSunState(base, low, 0, site.north);
    expect(east.altitude / DEG).toBeCloseTo(20);
    expect(east.azimuth / DEG).toBeCloseTo(90);
    expect(east.direction[0]).toBeCloseTo(Math.cos(20 * DEG));
    expect(east.sunrise).toBe(base.sunrise);
    // A quarter turn anticlockwise from above takes it from east to north.
    const north = panoramaSunState(base, low, Math.PI / 2, site.north);
    expect(north.azimuth / DEG).toBeCloseTo(0);
    expect(north.direction[1]).toBeCloseTo(Math.cos(20 * DEG));
    // It agrees with the sun direction worked out from its azimuth and altitude.
    const again = sunDirection(north.azimuth, north.altitude, site.north);
    again.forEach((v, i) => expect(v).toBeCloseTo(north.direction[i]!));
  });

  it("stands straight up for a sun at the top of the picture", () => {
    const up = panoramaSunState(base, [0, 2, 0], 1, site.north);
    expect(up.altitude / DEG).toBeCloseTo(90);
    expect(up.direction[2]).toBeCloseTo(1);
  });
});
