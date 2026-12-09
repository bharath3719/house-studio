/**
 * Light in physical units for the viewport: daylight from the sun's altitude, lamps from lumens and colour
 * temperature, and the exposure an eye or camera would settle on. Pure; no rendering.
 *
 * The renderer works in its own units; {@link RENDER_UNITS_PER_LUX} turns lux into them, so sunlight,
 * skylight and lamps keep their true proportions and the exposure brings whichever dominates into range.
 */

/** Renderer light units per lux: the high summer sun (about 100 000 lux) is about 3. */
export const RENDER_UNITS_PER_LUX = 1 / 32_000;

/** Sky conditions: how much of the daylight comes straight from the sun and how much from the sky. */
export type SkyKind = "clear" | "hazy" | "overcast";

export interface Daylight {
  /** Illuminance from the sun on a surface square to it (direct normal), lux. */
  readonly sun: number;
  /** Illuminance from the whole sky on a level surface (diffuse horizontal), lux. */
  readonly sky: number;
}

/** The sun's illuminance outside the atmosphere, lux. */
const EXTRATERRESTRIAL = 128_000;

/** Relative air mass for a true altitude (Kasten and Young), finite down to the horizon. */
function airMass(altitude: number): number {
  const deg = (altitude * 180) / Math.PI;
  return 1 / (Math.sin(altitude) + 0.50572 * Math.pow(deg + 6.07995, -1.6364));
}

/**
 * Daylight for the sun at `altitude` (radians) under a sky. A clear sky gives the sun through an atmosphere
 * of the right depth and a sky that brightens with it; after sunset the sky fades by about a factor of ten
 * every 2.4° to a night floor. Haze moves light from the sun to the sky; an overcast sky lets almost none
 * through directly.
 */
export function daylight(altitude: number, sky: SkyKind = "clear"): Daylight {
  const deg = (altitude * 180) / Math.PI;
  let sun = 0;
  let diffuse: number;
  if (deg > 0) {
    sun = EXTRATERRESTRIAL * Math.exp(-0.21 * airMass(altitude));
    diffuse = 600 + 16_000 * Math.sqrt(Math.sin(altitude));
  } else {
    // Civil twilight to night: about 600 lux at sunset, a few lux at −6°, starlight past −18°.
    diffuse = Math.max(0.002, 600 * Math.pow(10, deg / 2.4));
  }
  if (sky === "hazy")
    return { sun: sun * 0.55, sky: diffuse * 1.35 + sun * 0.08 * Math.max(0, Math.sin(altitude)) };
  if (sky === "overcast")
    return { sun: sun * 0.04, sky: diffuse * 0.45 + sun * 0.12 * Math.max(0, Math.sin(altitude)) };
  return { sun, sky: diffuse };
}

/** Total illuminance on level ground: the sun's share at its altitude plus the sky, lux. */
export function groundIlluminance(altitude: number, light: Daylight): number {
  return light.sun * Math.max(0, Math.sin(altitude)) + light.sky;
}

/** The most the exposure opens up, reached in deep twilight: enough for lamps to light a room at night. */
export const MAX_EXPOSURE = 2500;

/**
 * The exposure (a multiplier on everything rendered) for daylight of `adapting` lux on level ground, before
 * any adjustment: 1 in full daylight, rising as light fades but only part of the way (an eye at dusk still
 * sees that it's dusk), up to {@link MAX_EXPOSURE} once it's dark, where lamps take over.
 */
export function adaptedExposure(adapting: number): number {
  const reference = 60_000;
  const lux = Math.max(adapting, 1e-6);
  return Math.min(MAX_EXPOSURE, Math.max(1, Math.pow(reference / lux, 0.59)));
}

/**
 * The colour of a black body at a temperature (kelvin) as sRGB, 0 to 1, scaled so its brightest channel
 * is 1 (Tanner Helland's fit, good from 1000 K to 40 000 K). 2700 K is a warm lamp, 6500 K daylight.
 */
export function kelvinToRgb(kelvin: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g =
    t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = [r, g, b].map((v) => Math.min(255, Math.max(0, v)) / 255) as [number, number, number];
  const max = Math.max(...c);
  return [c[0] / max, c[1] / max, c[2] / max];
}

/** The sun's colour temperature at an altitude (radians): deep orange at the horizon, white by 30°. */
export function sunKelvin(altitude: number): number {
  const deg = (altitude * 180) / Math.PI;
  if (deg <= 0) return 1900;
  return 1900 + 3900 * Math.min(1, Math.pow(deg / 30, 0.6));
}

/**
 * Luminous intensity, candela, of a lamp giving `lumens`: evenly in every direction, or into a cone of
 * full angle `cone` (radians), as a spotlight does.
 */
export function candela(lumens: number, cone?: number): number {
  if (cone === undefined || cone >= 2 * Math.PI) return lumens / (4 * Math.PI);
  const solidAngle = 2 * Math.PI * (1 - Math.cos(Math.min(cone, 2 * Math.PI) / 2));
  return lumens / Math.max(solidAngle, 1e-6);
}

/**
 * How far (m) a lamp of `candela` lights anything worth drawing: where it falls to about a tenth of a lux,
 * from 2 to 25 m. Beyond it the renderer drops the light, which saves work in a house full of lamps.
 */
export function lightReach(intensity: number): number {
  return Math.min(25, Math.max(2, Math.sqrt(intensity / 0.1)));
}
