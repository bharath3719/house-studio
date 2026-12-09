/**
 * Where the sun is: NOAA's solar position equations (the ones behind its solar calculator, good to about
 * a hundredth of a degree for centuries either side of 2000), and turning a clock time somewhere into a
 * UTC instant with the platform's time-zone data. Pure; no rendering.
 */

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
/** The sun's centre at the horizon when its upper limb rises: refraction (34′) plus its radius (16′). */
const RISE_ALTITUDE = -0.833 * RAD;

export interface SolarPosition {
  /** Clockwise from true north, radians, 0 to 2π (east is π/2). */
  readonly azimuth: number;
  /** Above the horizon, radians, corrected for atmospheric refraction; negative below it. */
  readonly altitude: number;
}

interface SolarTerms {
  /** Declination, radians. */
  readonly declination: number;
  /** Equation of time, minutes: apparent solar time less mean solar time. */
  readonly equationOfTime: number;
}

/** Declination and equation of time at a UTC instant (NOAA). */
function solarTerms(utcMs: number): SolarTerms {
  const jd = utcMs / DAY_MS + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l0 = (((280.46646 + t * (36000.76983 + t * 0.0003032)) % 360) + 360) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const centre =
    Math.sin(m * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * m * RAD) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * m * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const apparent = l0 + centre - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = (meanObliquity + 0.00256 * Math.cos(omega * RAD)) * RAD;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(apparent * RAD));
  const y = Math.tan(obliquity / 2) ** 2;
  const l = l0 * RAD;
  const mr = m * RAD;
  const equationOfTime =
    (4 / RAD) *
    (y * Math.sin(2 * l) -
      2 * e * Math.sin(mr) +
      4 * e * y * Math.sin(mr) * Math.cos(2 * l) -
      0.5 * y * y * Math.sin(4 * l) -
      1.25 * e * e * Math.sin(2 * mr));
  return { declination, equationOfTime };
}

/** Atmospheric refraction to add to a true altitude (degrees), degrees (NOAA's approximation). */
function refraction(altitude: number): number {
  if (altitude > 85) return 0;
  const tan = Math.tan(altitude * RAD);
  let arcsec: number;
  if (altitude > 5) arcsec = 58.1 / tan - 0.07 / tan ** 3 + 0.000086 / tan ** 5;
  else if (altitude > -0.575)
    arcsec = 1735 + altitude * (-518.2 + altitude * (103.4 + altitude * (-12.79 + altitude * 0.711)));
  else arcsec = -20.772 / tan;
  return arcsec / 3600;
}

/**
 * The sun's azimuth and altitude seen from a latitude and longitude (degrees, north and east positive) at
 * a UTC instant (ms since the Unix epoch).
 */
export function solarPosition(utcMs: number, latitude: number, longitude: number): SolarPosition {
  const { declination, equationOfTime } = solarTerms(utcMs);
  const utcMinutes = ((((utcMs % DAY_MS) + DAY_MS) % DAY_MS) / 60000) % 1440;
  const trueSolar = (((utcMinutes + equationOfTime + 4 * longitude) % 1440) + 1440) % 1440;
  const hourAngle = (trueSolar / 4 - 180) * RAD;
  const lat = latitude * RAD;
  const cosZenith = Math.min(
    1,
    Math.max(
      -1,
      Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle),
    ),
  );
  const zenith = Math.acos(cosZenith);
  const trueAltitude = 90 - zenith / RAD;
  const altitude = (trueAltitude + refraction(trueAltitude)) * RAD;
  // Azimuth from north, clockwise: by the hour angle's sign (morning east, afternoon west).
  const denominator = Math.cos(lat) * Math.sin(zenith);
  let azimuth: number;
  if (Math.abs(denominator) < 1e-12) azimuth = latitude > 0 ? Math.PI : 0;
  else {
    const cosAz = Math.min(
      1,
      Math.max(-1, (Math.sin(lat) * Math.cos(zenith) - Math.sin(declination)) / denominator),
    );
    const a = Math.acos(cosAz) / RAD;
    azimuth = (hourAngle > 0 ? (a + 180) % 360 : (540 - a) % 360) * RAD;
  }
  return { azimuth, altitude };
}

export interface SunTimes {
  /** UTC instants, ms; null where the sun doesn't rise or set that day (polar day or night). */
  readonly sunrise: number | null;
  readonly sunset: number | null;
  /** When the sun is highest, UTC ms. */
  readonly noon: number;
  /** True if the sun stays up all day, false if it stays down, null if it rises and sets. */
  readonly polar: boolean | null;
}

/**
 * Sunrise, solar noon and sunset for the day starting at `dayStartUtc` (a UTC instant, usually local
 * midnight at the place) at a latitude and longitude. Each is refined once with the sun's terms at its
 * own time.
 */
export function sunTimes(dayStartUtc: number, latitude: number, longitude: number): SunTimes {
  const lat = latitude * RAD;
  // The UTC day whose solar noon at this longitude falls inside the local day.
  let utcDay = Math.floor(dayStartUtc / DAY_MS) * DAY_MS;
  const meanNoon = (720 - 4 * longitude) * 60000;
  while (utcDay + meanNoon < dayStartUtc) utcDay += DAY_MS;
  while (utcDay + meanNoon >= dayStartUtc + DAY_MS) utcDay -= DAY_MS;
  const noonAt = (guess: number) => {
    const { equationOfTime } = solarTerms(guess);
    return utcDay + (720 - 4 * longitude - equationOfTime) * 60000;
  };
  const noon = noonAt(noonAt(utcDay + DAY_MS / 2));
  const hourAngle = (at: number): number | boolean => {
    const { declination } = solarTerms(at);
    const cos =
      (Math.sin(RISE_ALTITUDE) - Math.sin(lat) * Math.sin(declination)) /
      (Math.cos(lat) * Math.cos(declination));
    if (cos <= -1) return true;
    if (cos >= 1) return false;
    return Math.acos(cos);
  };
  const event = (sign: -1 | 1): number | boolean => {
    let at = noon;
    for (let i = 0; i < 2; i++) {
      const h = hourAngle(at);
      if (typeof h === "boolean") return h;
      at = noonAt(at) + sign * (h / RAD) * 4 * 60000;
    }
    return at;
  };
  const rise = event(-1);
  const set = event(1);
  if (typeof rise === "boolean" || typeof set === "boolean") {
    const up = typeof rise === "boolean" ? rise : (set as boolean);
    return { sunrise: null, sunset: null, noon, polar: up };
  }
  return { sunrise: rise, sunset: set, noon, polar: null };
}

// ── Clock times and time zones ──────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** True if the platform knows an IANA time zone by this name. */
export function isTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** How far a time zone's clocks are ahead of UTC at an instant, minutes (330 for India). */
export function timeZoneOffset(utcMs: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(utcMs)))
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  const local = Date.UTC(
    parts.year!,
    parts.month! - 1,
    parts.day!,
    parts.hour!,
    parts.minute!,
    parts.second!,
  );
  return Math.round((local - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/**
 * The UTC instant of a clock time in a time zone: `date` as `YYYY-MM-DD` and `minutes` after its midnight.
 * Daylight saving follows the zone's rules; a time skipped when clocks go forward lands an hour later.
 */
export function zonedTimeToUtc(date: string, minutes: number, timeZone: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d) + minutes * 60000;
  let utc = wall - timeZoneOffset(wall, timeZone) * 60000;
  // Near a change of offset the first guess can be on the other side; one more pass settles it.
  utc = wall - timeZoneOffset(utc, timeZone) * 60000;
  return utc;
}

/** The clock time in a time zone at a UTC instant, minutes after that day's midnight. */
export function zonedMinutes(utcMs: number, timeZone: string): number {
  const local = utcMs + timeZoneOffset(utcMs, timeZone) * 60000;
  return (((local % DAY_MS) + DAY_MS) % DAY_MS) / 60000;
}
