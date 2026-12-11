import { candela } from "@keystone/engine-3d/light";
import { turnDirection } from "@keystone/engine-3d/panorama";
import {
  isTimeZone,
  solarPosition,
  sunTimes,
  timeZoneOffset,
  zonedMinutes,
  zonedTimeToUtc,
} from "@keystone/engine-3d/sun";
import { furnitureItem } from "./furnitureCatalog";
import type {
  FurnitureEntity,
  InteriorLights,
  LightingSettings,
  SkyPicture,
  ProjectEntity,
  SiteSettings,
  SkyKind,
  Vec3,
} from "./schema";

/**
 * The site, the moment and the sky the sun lighting shows, and the lamps in light fittings (ADR 0009).
 * Pure: the editor turns these into the viewport's lighting.
 */

/** A place the site can be picked from: its name, position and the time zone its clocks keep. */
export interface Place {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly timeZone: string;
  /** Where in the world, to group the list by. */
  readonly region: string;
}

const place = (
  name: string,
  latitude: number,
  longitude: number,
  timeZone: string,
  region: string,
): Place => ({
  name,
  latitude,
  longitude,
  timeZone,
  region,
});

/**
 * Cities to pick a site from, by region. Within a time zone the first is the default for a browser in it,
 * so each zone's best-known city comes first.
 */
export const PLACES: readonly Place[] = [
  // South Asia
  place("New Delhi", 28.61, 77.21, "Asia/Kolkata", "South Asia"),
  place("Mumbai", 19.08, 72.88, "Asia/Kolkata", "South Asia"),
  place("Bengaluru", 12.97, 77.59, "Asia/Kolkata", "South Asia"),
  place("Chennai", 13.08, 80.27, "Asia/Kolkata", "South Asia"),
  place("Hyderabad", 17.39, 78.49, "Asia/Kolkata", "South Asia"),
  place("Kolkata", 22.57, 88.36, "Asia/Kolkata", "South Asia"),
  place("Pune", 18.52, 73.86, "Asia/Kolkata", "South Asia"),
  place("Ahmedabad", 23.02, 72.57, "Asia/Kolkata", "South Asia"),
  place("Jaipur", 26.91, 75.79, "Asia/Kolkata", "South Asia"),
  place("Kochi", 9.93, 76.27, "Asia/Kolkata", "South Asia"),
  place("Karachi", 24.86, 67.01, "Asia/Karachi", "South Asia"),
  place("Dhaka", 23.81, 90.41, "Asia/Dhaka", "South Asia"),
  place("Colombo", 6.93, 79.86, "Asia/Colombo", "South Asia"),
  place("Kathmandu", 27.72, 85.32, "Asia/Kathmandu", "South Asia"),
  // Middle East
  place("Dubai", 25.2, 55.27, "Asia/Dubai", "Middle East"),
  place("Riyadh", 24.71, 46.68, "Asia/Riyadh", "Middle East"),
  place("Tehran", 35.69, 51.39, "Asia/Tehran", "Middle East"),
  place("Tel Aviv", 32.09, 34.78, "Asia/Jerusalem", "Middle East"),
  place("Istanbul", 41.01, 28.98, "Europe/Istanbul", "Middle East"),
  // East and South-East Asia
  place("Singapore", 1.35, 103.82, "Asia/Singapore", "East and South-East Asia"),
  place("Kuala Lumpur", 3.14, 101.69, "Asia/Kuala_Lumpur", "East and South-East Asia"),
  place("Bangkok", 13.76, 100.5, "Asia/Bangkok", "East and South-East Asia"),
  place("Ho Chi Minh City", 10.82, 106.63, "Asia/Ho_Chi_Minh", "East and South-East Asia"),
  place("Jakarta", -6.21, 106.85, "Asia/Jakarta", "East and South-East Asia"),
  place("Manila", 14.6, 120.98, "Asia/Manila", "East and South-East Asia"),
  place("Hong Kong", 22.32, 114.17, "Asia/Hong_Kong", "East and South-East Asia"),
  place("Shanghai", 31.23, 121.47, "Asia/Shanghai", "East and South-East Asia"),
  place("Beijing", 39.9, 116.41, "Asia/Shanghai", "East and South-East Asia"),
  place("Taipei", 25.03, 121.57, "Asia/Taipei", "East and South-East Asia"),
  place("Seoul", 37.57, 126.98, "Asia/Seoul", "East and South-East Asia"),
  place("Tokyo", 35.68, 139.69, "Asia/Tokyo", "East and South-East Asia"),
  // Oceania
  place("Sydney", -33.87, 151.21, "Australia/Sydney", "Oceania"),
  place("Melbourne", -37.81, 144.96, "Australia/Melbourne", "Oceania"),
  place("Brisbane", -27.47, 153.03, "Australia/Brisbane", "Oceania"),
  place("Adelaide", -34.93, 138.6, "Australia/Adelaide", "Oceania"),
  place("Perth", -31.95, 115.86, "Australia/Perth", "Oceania"),
  place("Auckland", -36.85, 174.76, "Pacific/Auckland", "Oceania"),
  // Europe
  place("London", 51.51, -0.13, "Europe/London", "Europe"),
  place("Edinburgh", 55.95, -3.19, "Europe/London", "Europe"),
  place("Dublin", 53.35, -6.26, "Europe/Dublin", "Europe"),
  place("Lisbon", 38.72, -9.14, "Europe/Lisbon", "Europe"),
  place("Paris", 48.86, 2.35, "Europe/Paris", "Europe"),
  place("Madrid", 40.42, -3.7, "Europe/Madrid", "Europe"),
  place("Barcelona", 41.39, 2.17, "Europe/Madrid", "Europe"),
  place("Amsterdam", 52.37, 4.9, "Europe/Amsterdam", "Europe"),
  place("Brussels", 50.85, 4.35, "Europe/Brussels", "Europe"),
  place("Berlin", 52.52, 13.4, "Europe/Berlin", "Europe"),
  place("Munich", 48.14, 11.58, "Europe/Berlin", "Europe"),
  place("Zurich", 47.38, 8.54, "Europe/Zurich", "Europe"),
  place("Rome", 41.9, 12.5, "Europe/Rome", "Europe"),
  place("Milan", 45.46, 9.19, "Europe/Rome", "Europe"),
  place("Vienna", 48.21, 16.37, "Europe/Vienna", "Europe"),
  place("Prague", 50.08, 14.44, "Europe/Prague", "Europe"),
  place("Warsaw", 52.23, 21.01, "Europe/Warsaw", "Europe"),
  place("Copenhagen", 55.68, 12.57, "Europe/Copenhagen", "Europe"),
  place("Stockholm", 59.33, 18.07, "Europe/Stockholm", "Europe"),
  place("Oslo", 59.91, 10.75, "Europe/Oslo", "Europe"),
  place("Helsinki", 60.17, 24.94, "Europe/Helsinki", "Europe"),
  place("Athens", 37.98, 23.73, "Europe/Athens", "Europe"),
  place("Bucharest", 44.43, 26.1, "Europe/Bucharest", "Europe"),
  place("Moscow", 55.76, 37.62, "Europe/Moscow", "Europe"),
  // Africa
  place("Cairo", 30.04, 31.24, "Africa/Cairo", "Africa"),
  place("Casablanca", 33.57, -7.59, "Africa/Casablanca", "Africa"),
  place("Lagos", 6.52, 3.38, "Africa/Lagos", "Africa"),
  place("Accra", 5.6, -0.19, "Africa/Accra", "Africa"),
  place("Nairobi", -1.29, 36.82, "Africa/Nairobi", "Africa"),
  place("Johannesburg", -26.2, 28.05, "Africa/Johannesburg", "Africa"),
  place("Cape Town", -33.92, 18.42, "Africa/Johannesburg", "Africa"),
  // North America
  place("New York", 40.71, -74.01, "America/New_York", "North America"),
  place("Boston", 42.36, -71.06, "America/New_York", "North America"),
  place("Washington", 38.91, -77.04, "America/New_York", "North America"),
  place("Atlanta", 33.75, -84.39, "America/New_York", "North America"),
  place("Miami", 25.76, -80.19, "America/New_York", "North America"),
  place("Toronto", 43.65, -79.38, "America/Toronto", "North America"),
  place("Montreal", 45.5, -73.57, "America/Toronto", "North America"),
  place("Chicago", 41.88, -87.63, "America/Chicago", "North America"),
  place("Houston", 29.76, -95.37, "America/Chicago", "North America"),
  place("Dallas", 32.78, -96.8, "America/Chicago", "North America"),
  place("Mexico City", 19.43, -99.13, "America/Mexico_City", "North America"),
  place("Denver", 39.74, -104.99, "America/Denver", "North America"),
  place("Phoenix", 33.45, -112.07, "America/Phoenix", "North America"),
  place("Los Angeles", 34.05, -118.24, "America/Los_Angeles", "North America"),
  place("San Francisco", 37.77, -122.42, "America/Los_Angeles", "North America"),
  place("Seattle", 47.61, -122.33, "America/Los_Angeles", "North America"),
  place("Vancouver", 49.28, -123.12, "America/Vancouver", "North America"),
  place("Anchorage", 61.22, -149.9, "America/Anchorage", "North America"),
  place("Honolulu", 21.31, -157.86, "Pacific/Honolulu", "North America"),
  // South America
  place("Bogotá", 4.71, -74.07, "America/Bogota", "South America"),
  place("Lima", -12.05, -77.04, "America/Lima", "South America"),
  place("Santiago", -33.45, -70.67, "America/Santiago", "South America"),
  place("Buenos Aires", -34.6, -58.38, "America/Argentina/Buenos_Aires", "South America"),
  place("São Paulo", -23.55, -46.63, "America/Sao_Paulo", "South America"),
  place("Rio de Janeiro", -22.91, -43.17, "America/Sao_Paulo", "South America"),
];

/** The plan's up is north. */
export const DEFAULT_NORTH = Math.PI / 2;
/** Sun lighting shows 3 pm unless a time is chosen. */
export const DEFAULT_TIME = 15 * 60;
/** With interior lights on `auto`, they come on once the sun is lower than this, radians. */
export const LAMPS_ON_BELOW = (6 * Math.PI) / 180;
/** Limits on a lamp's brightness (lumens) and colour temperature (kelvin). */
export const LAMP_LIMITS = { lumens: [10, 20_000], kelvin: [1800, 6500] } as const;
/** Exposure adjustment limits, stops. */
export const EXPOSURE_LIMITS = [-4, 4] as const;

const siteOfPlace = (p: Place): SiteSettings => ({
  place: p.name,
  latitude: p.latitude,
  longitude: p.longitude,
  timeZone: p.timeZone,
  north: DEFAULT_NORTH,
});

/** The browser's time zone, or UTC if it can't say. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * The site a project shows until one is chosen: the first place in the browser's time zone, else the first
 * whose clocks agree with it now (time zones have aliases, such as Asia/Calcutta), else London. Worked out
 * here, from the platform's own time-zone data; nothing is sent anywhere.
 */
export function defaultSite(timeZone = browserTimeZone(), now = Date.now()): SiteSettings {
  const exact = PLACES.find((p) => p.timeZone === timeZone);
  if (exact) return siteOfPlace(exact);
  if (isTimeZone(timeZone)) {
    const offset = timeZoneOffset(now, timeZone);
    const same = PLACES.find((p) => timeZoneOffset(now, p.timeZone) === offset);
    if (same) return siteOfPlace(same);
  }
  return siteOfPlace(PLACES.find((p) => p.name === "London")!);
}

/** A site at a listed place, keeping which way north is. */
export function siteAt(name: string, north = DEFAULT_NORTH): SiteSettings | null {
  const p = PLACES.find((c) => c.name === name);
  return p ? { ...siteOfPlace(p), north } : null;
}

/** The project's site, or the default one. */
export const siteOf = (project: ProjectEntity): SiteSettings => project.site ?? defaultSite();

/** True for a site the sun can be worked out for. */
export function validSite(site: SiteSettings): boolean {
  return (
    Number.isFinite(site.latitude) &&
    Math.abs(site.latitude) <= 90 &&
    Number.isFinite(site.longitude) &&
    Math.abs(site.longitude) <= 180 &&
    Number.isFinite(site.north) &&
    isTimeZone(site.timeZone)
  );
}

/** Today's date at a time zone, `YYYY-MM-DD`. */
export function todayIn(timeZone: string, now = Date.now()): string {
  const local = new Date(now + timeZoneOffset(now, timeZone) * 60000);
  return local.toISOString().slice(0, 10);
}

/** True for a real calendar date written `YYYY-MM-DD`. */
export function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** Lighting with every field filled: the project's choices, else the defaults; `hdri` null for the procedural sky. */
export type ResolvedLighting = Required<Omit<LightingSettings, "hdri">> & {
  readonly hdri: SkyPicture | null;
};

export function lightingOf(project: ProjectEntity, now = Date.now()): ResolvedLighting {
  const l = project.lighting ?? {};
  const site = siteOf(project);
  return {
    date: l.date && validDate(l.date) ? l.date : todayIn(site.timeZone, now),
    time: l.time ?? DEFAULT_TIME,
    sky: l.sky ?? "clear",
    exposure: l.exposure ?? 0,
    interior: l.interior ?? "auto",
    hdri: l.hdri ?? null,
  };
}

/** Where the sun is for a site and moment, and when it rises and sets that day. */
export interface SunState {
  /** Clockwise from true north, radians. */
  readonly azimuth: number;
  /** Above the horizon, radians. */
  readonly altitude: number;
  /** Unit vector from the house towards the sun in model space (x, y in plan, z up). */
  readonly direction: Vec3;
  /** Clock times at the site, minutes after midnight; null if the sun doesn't rise or set that day. */
  readonly sunrise: number | null;
  readonly sunset: number | null;
  readonly noon: number;
  /** True: the sun stays up all day; false: it stays down; null: it rises and sets. */
  readonly polar: boolean | null;
}

/**
 * The direction towards the sun in the plan's model space: an azimuth (clockwise from true north) turned by
 * which way north is in the plan, and the altitude.
 */
export function sunDirection(azimuth: number, altitude: number, north: number): Vec3 {
  const angle = north - azimuth;
  const flat = Math.cos(altitude);
  return [flat * Math.cos(angle), flat * Math.sin(angle), Math.sin(altitude)];
}

/**
 * The sun an HDRI sky shows (ADR 0012) in place of the site's at the moment: `sun` points at it in the
 * panorama's own frame (Three's axes, y up), and the sky is turned `turn` radians about the vertical. The
 * day's sunrise and sunset stay `base`'s.
 */
export function panoramaSunState(
  base: SunState,
  sun: readonly [number, number, number],
  turn: number,
  north: number,
): SunState {
  const [x, y, z] = turnDirection(sun, turn);
  const length = Math.hypot(x, y, z) || 1;
  // Three's world to the model's: x stays, −z is y (north), y is up.
  const direction: Vec3 = [x / length, -z / length, y / length];
  const altitude = Math.asin(Math.max(-1, Math.min(1, direction[2])));
  const tau = 2 * Math.PI;
  const azimuth = (((north - Math.atan2(direction[1], direction[0])) % tau) + tau) % tau;
  return { ...base, azimuth, altitude, direction };
}

export function sunState(site: SiteSettings, lighting: Pick<ResolvedLighting, "date" | "time">): SunState {
  const at = zonedTimeToUtc(lighting.date, lighting.time, site.timeZone);
  const { azimuth, altitude } = solarPosition(at, site.latitude, site.longitude);
  const times = sunTimes(zonedTimeToUtc(lighting.date, 0, site.timeZone), site.latitude, site.longitude);
  const local = (t: number | null) => (t === null ? null : zonedMinutes(t, site.timeZone));
  return {
    azimuth,
    altitude,
    direction: sunDirection(azimuth, altitude, site.north),
    sunrise: local(times.sunrise),
    sunset: local(times.sunset),
    noon: local(times.noon)!,
    polar: times.polar,
  };
}

/** Whether light fittings shine for a setting with the sun at an altitude. */
export function lampsOn(interior: InteriorLights, altitude: number): boolean {
  return interior === "on" || (interior === "auto" && altitude < LAMPS_ON_BELOW);
}

/** "15:05" for a clock time in minutes after midnight. */
export function formatClock(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Minutes after midnight for "15:05", "3:05 pm", "15" or "1505"; null if it isn't a time of day. */
export function parseClock(text: string): number | null {
  const match = /^\s*(\d{1,2})(?::?(\d{2}))?\s*([ap]\.?m\.?)?\s*$/i.exec(text);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const half = match[3]?.toLowerCase()[0];
  if (minutes > 59) return null;
  if (half) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (half === "p" ? 12 : 0);
  }
  if (hours > 23 && !(hours === 24 && minutes === 0)) return null;
  return Math.min(hours * 60 + minutes, 1439);
}

/** "51.5072° N" for a latitude (`axis` "lat") or "0.1276° W" for a longitude ("lon"), in degrees. */
export function formatCoordinate(degrees: number, axis: "lat" | "lon"): string {
  const [plus, minus] = axis === "lat" ? ["N", "S"] : ["E", "W"];
  return `${Math.abs(Math.round(degrees * 10000) / 10000)}° ${degrees < 0 ? minus : plus}`;
}

/**
 * Degrees for "51.5", "-33.87", "33.87 S" or "151.2°E"; null for anything else or beyond ±90 (latitude) or
 * ±180 (longitude). South and west are negative.
 */
export function parseCoordinate(text: string, axis: "lat" | "lon"): number | null {
  const [plus, minus] = axis === "lat" ? ["n", "s"] : ["e", "w"];
  const match = /^\s*([-+]?\d*\.?\d+)\s*°?\s*([a-z])?\s*$/i.exec(text);
  if (!match) return null;
  const hemisphere = match[2]?.toLowerCase();
  if (hemisphere !== undefined && hemisphere !== plus && hemisphere !== minus) return null;
  const value = parseFloat(match[1]!);
  if (hemisphere !== undefined && value < 0) return null;
  const degrees = hemisphere === minus ? -value : value;
  return Math.abs(degrees) <= (axis === "lat" ? 90 : 180) ? degrees : null;
}

/**
 * Which way north is in the plan, as the inspector shows it: radians clockwise from straight up the plan
 * (0 to 2π). `north` itself is the direction of north in model space, counter-clockwise from +x.
 */
export function northTurn(north: number): number {
  const full = 2 * Math.PI;
  const turn = (((Math.PI / 2 - north) % full) + full) % full;
  return Math.abs(turn - full) < 1e-9 ? 0 : turn;
}

/** The model-space direction of north for a turn clockwise from straight up the plan. */
export const northFromTurn = (turn: number): number => Math.PI / 2 - turn;

// ── Light fittings ──────────────────────────────────────────────

/** A light fitting's lamp as it is: the catalog's, with what the piece changed. */
export interface FittingLight {
  readonly kind: "point" | "spot";
  /** Where the lamp is in the piece's frame, mm. */
  readonly position: Vec3;
  /** Spots: full cone angle, radians. */
  readonly cone?: number;
  readonly lumens: number;
  readonly kelvin: number;
  readonly on: boolean;
  /** Luminous intensity, candela: evenly about a point lamp, or down a spot's cone. */
  readonly candela: number;
}

/** The lamp of a piece of furniture, or null if it isn't a light fitting. */
export function fittingLight(piece: Pick<FurnitureEntity, "item" | "size" | "light">): FittingLight | null {
  const spec = furnitureItem(piece.item).light;
  if (!spec) return null;
  const lumens = piece.light?.lumens ?? spec.lumens;
  return {
    kind: spec.kind,
    position: spec.at(piece.size),
    ...(spec.cone !== undefined ? { cone: spec.cone } : {}),
    lumens,
    kelvin: piece.light?.kelvin ?? spec.kelvin,
    on: piece.light?.on ?? true,
    candela: candela(lumens, spec.kind === "spot" ? spec.cone : undefined),
  };
}

/** How bright a lit fitting's diffuser looks, cd/m²: about four per lumen, like an opal shade. */
export const glowLuminance = (light: FittingLight): number => (light.on ? light.lumens * 4 : 0);

/** Kinds of sky, in the order the inspector offers them. */
export const SKY_KINDS: readonly SkyKind[] = ["clear", "hazy", "overcast"];
