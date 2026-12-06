export type UnitSystem = "metric" | "imperial";

const MM_PER_INCH = 25.4;
const METRIC_FACTORS = { mm: 1, cm: 10, m: 1000 } as const;

const trimNumber = (value: number, decimals: number) => {
  const rounded = Number(value.toFixed(decimals));
  return String(rounded === 0 ? 0 : rounded);
};

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Feet and inches to the nearest 1/16", e.g. `4' 6 1/2"` or `11 3/4"`. */
function formatImperial(mm: number): string {
  const sixteenths = Math.round((Math.abs(mm) / MM_PER_INCH) * 16);
  const sign = mm < 0 && sixteenths > 0 ? "-" : "";
  const feet = Math.floor(sixteenths / 192);
  const rest = sixteenths - feet * 192;
  const inches = Math.floor(rest / 16);
  const frac = rest % 16;
  let inchText = String(inches);
  if (frac) {
    const d = gcd(frac, 16);
    const fraction = `${frac / d}/${16 / d}`;
    inchText = inches ? `${inches} ${fraction}` : fraction;
  }
  return feet ? `${sign}${feet}' ${inchText}"` : `${sign}${inchText}"`;
}

/** A length for display and editing: `1250 mm` or `4' 1 1/4"`. */
export function formatLength(mm: number, system: UnitSystem): string {
  return system === "metric" ? `${trimNumber(mm, 1)} mm` : formatImperial(mm);
}

const MM2_PER_FT2 = 304.8 * 304.8;

/** An area for display: `18.2 m²` or `196 ft²`. */
export function formatArea(mm2: number, system: UnitSystem): string {
  return system === "metric" ? `${trimNumber(mm2 / 1e6, 1)} m²` : `${Math.round(mm2 / MM2_PER_FT2)} ft²`;
}

/** A compact coordinate for the status bar: `1.25 m` or `4' 1 1/4"`. */
export function formatCoordinate(mm: number, system: UnitSystem): string {
  return system === "metric" ? `${(mm / 1000).toFixed(2)} m` : formatImperial(mm);
}

/** Parses `6 1/2`, `4' 6"`, `4'-6`, `4ft 6in`, `54"` and similar into inches. */
function parseImperialInches(s: string): number | null {
  let feet = 0;
  let rest = s;
  const feetMatch = /^(\d*\.?\d+)\s*(?:'|ft|feet|foot)\s*-?\s*(.*)$/.exec(s);
  if (feetMatch) {
    feet = parseFloat(feetMatch[1]!);
    rest = feetMatch[2]!;
  }
  rest = rest.replace(/\s*(?:"|in|inch|inches)$/, "").trim();
  if (rest === "") return feetMatch ? feet * 12 : null;

  const inchMatch = /^(\d*\.?\d+)?\s*(?:(\d+)\/(\d+))?$/.exec(rest);
  if (!inchMatch || (inchMatch[1] === undefined && inchMatch[2] === undefined)) return null;
  const whole = inchMatch[1] ? parseFloat(inchMatch[1]) : 0;
  let fraction = 0;
  if (inchMatch[2] !== undefined) {
    const denominator = Number(inchMatch[3]);
    if (denominator === 0) return null;
    fraction = Number(inchMatch[2]) / denominator;
  }
  return feet * 12 + whole + fraction;
}

/**
 * Parses what a person types into a length field. Returns millimetres, or null if unreadable.
 * Explicit units always win (`1.2m`, `120cm`, `4'`, `6"`). A bare number means millimetres
 * in metric projects and inches in imperial ones.
 */
export function parseLength(text: string, system: UnitSystem): number | null {
  let s = text.trim().toLowerCase().replace(/[′’]/g, "'").replace(/[″”]/g, '"');
  if (!s.includes(".")) s = s.replace(",", ".");
  let sign = 1;
  if (s.startsWith("-")) {
    sign = -1;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }
  if (!s) return null;

  const metric = /^(\d*\.?\d+)\s*(mm|cm|m)?$/.exec(s);
  if (metric) {
    const value = parseFloat(metric[1]!);
    const unit = metric[2] as keyof typeof METRIC_FACTORS | undefined;
    if (unit) return sign * value * METRIC_FACTORS[unit];
    return sign * value * (system === "metric" ? 1 : MM_PER_INCH);
  }
  const inches = parseImperialInches(s);
  return inches === null ? null : sign * inches * MM_PER_INCH;
}

export function formatAngle(radians: number): string {
  return `${trimNumber((radians * 180) / Math.PI, 1)}°`;
}

/** Parses degrees: `45`, `45°`, `45 deg`, `-90`. Returns radians. */
export function parseAngle(text: string): number | null {
  const match = /^\s*([-+]?\d*\.?\d+)\s*(?:°|deg|degrees?)?\s*$/i.exec(text);
  return match ? (parseFloat(match[1]!) * Math.PI) / 180 : null;
}

/** Rounds to the nearest multiple of `step`. */
export function snap(value: number, step: number): number {
  const snapped = Math.round(value / step) * step;
  return snapped === 0 ? 0 : snapped;
}

/** Snap step for drawing: 50 mm in metric projects, 1 inch in imperial ones. */
export function drawStep(system: UnitSystem): number {
  return system === "metric" ? 50 : MM_PER_INCH;
}

/**
 * Parses a typed segment: a length, optionally followed by `<angle` in degrees
 * (counter-clockwise from east), e.g. `3.6m`, `12' 6"`, `4000<90`.
 */
export function parseSegmentEntry(
  text: string,
  system: UnitSystem,
): { length: number; angle: number | null } | null {
  const [lengthText = "", angleText, ...rest] = text.split("<");
  if (rest.length) return null;
  const length = parseLength(lengthText, system);
  if (length === null || !Number.isFinite(length) || length <= 0) return null;
  if (angleText === undefined) return { length, angle: null };
  const angle = parseAngle(angleText);
  return angle === null ? null : { length, angle };
}
