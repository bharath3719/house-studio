/**
 * The light from three.js's Preetham sky (`SkyMesh`), worked out on the CPU so the light rig can scale it
 * to a physical illuminance (ADR 0009). The sky shader's brightness changes with the sun's height on its
 * own; dividing by what it gives now keeps the scaled sky true at sunset as at noon.
 *
 * A port of `SkyMesh`'s scattering for the parameters the rig uses (no sun disc), with its clouds folded in
 * as an average over the cloud field. Pure.
 */

export interface PreethamParams {
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mie: number;
  /** 0 to 1. */
  readonly clouds: number;
}

type Rgb = [number, number, number];

const TOTAL_RAYLEIGH: Rgb = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST: Rgb = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
const CUTOFF_ANGLE = 1.6110731556870734;
const STEEPNESS = 1.5;
const EE = 1000;
const MIE_G = 0.8;
const RAYLEIGH_ZENITH = 8.4e3;
const MIE_ZENITH = 1.25e3;
/** Rec. 709 luminance of linear sRGB, as the renderer's `luminance` node uses. */
const LUMA: Rgb = [0.2126, 0.7152, 0.0722];

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The sky's linear colour in a direction (unit vector, y up), for a sun direction (unit vector, y up),
 * as `SkyMesh` draws it without its sun disc. Below the horizon it is the horizon's.
 */
export function preethamRadiance(direction: Rgb, sun: Rgb, params: PreethamParams): Rgb {
  const sunY = Math.min(1, Math.max(-1, sun[1]));
  const sunE = EE * Math.max(0, 1 - Math.exp(-(CUTOFF_ANGLE - Math.acos(sunY)) / STEEPNESS));
  // The sun position is a unit vector here, so the shader's sun fade is 1 and Rayleigh is as given.
  const betaR = TOTAL_RAYLEIGH.map((v) => v * params.rayleigh) as Rgb;
  const c = 0.2 * params.turbidity * 10e-18;
  const betaM = MIE_CONST.map((v) => 0.434 * c * v * params.mie) as Rgb;

  const zenithAngle = Math.acos(Math.max(0, direction[1]));
  const inverse =
    1 / (Math.cos(zenithAngle) + 0.15 * Math.pow(93.885 - (zenithAngle * 180) / Math.PI, -1.253));
  const sR = RAYLEIGH_ZENITH * inverse;
  const sM = MIE_ZENITH * inverse;
  const fex = [0, 1, 2].map((k) => Math.exp(-(betaR[k]! * sR + betaM[k]! * sM))) as Rgb;

  const cosTheta = direction[0] * sun[0] + direction[1] * sun[1] + direction[2] * sun[2];
  const half = cosTheta * 0.5 + 0.5;
  const rPhase = (3 / (16 * Math.PI)) * (1 + half * half);
  const g2 = MIE_G * MIE_G;
  const mPhase = ((1 / (4 * Math.PI)) * (1 - g2)) / Math.pow(1 - 2 * MIE_G * cosTheta + g2, 1.5);
  const horizonMix = Math.min(1, Math.max(0, Math.pow(1 - sunY, 5)));

  const tex: Rgb = [0, 0, 0];
  const lin: Rgb = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const ratio = (betaR[k]! * rPhase + betaM[k]! * mPhase) / (betaR[k]! + betaM[k]!);
    const inScatter = Math.pow(sunE * ratio * (1 - fex[k]!), 1.5);
    lin[k] = inScatter * (1 + (Math.sqrt(sunE * ratio * fex[k]!) - 1) * horizonMix);
    tex[k] = (lin[k]! + 0.1 * fex[k]!) * 0.04;
  }
  tex[1] += 0.0003;
  tex[2] += 0.00075;

  if (direction[1] <= 0 || params.clouds <= 0) return tex;
  // Clouds, averaged over the field: lit by the sun and the sky's own light, mixed in by coverage near
  // the zenith and fading towards the horizon, through the air in front of them.
  const dayFactor = Math.max(0.03, smoothstep(-0.08, 0.3, sunY));
  const cover = Math.min(1, params.clouds) * 0.8 * smoothstep(0, 0.06, direction[1]);
  const out: Rgb = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const ambient = lin[k]! * 0.04 + (k === 1 ? 0.0003 : k === 2 ? 0.00075 : 0);
    const cloud = (ambient + sunE * fex[k]! * 0.22 * 0.04 * 0.75) * dayFactor;
    const aerial = tex[k]! + (cloud - tex[k]!) * fex[k]!;
    out[k] = tex[k]! + (aerial - tex[k]!) * cover;
  }
  return out;
}

/**
 * The illuminance the sky gives a level surface, in the shader's own units: its luminance over the upper
 * hemisphere, weighted by the cosine of each direction's angle from the zenith.
 */
export function preethamIrradiance(sun: Rgb, params: PreethamParams): number {
  const rings = 12;
  const segments = 24;
  let sum = 0;
  for (let i = 0; i < rings; i++) {
    // Equal steps of sin²θ: each ring carries the same cosine-weighted solid angle.
    const s0 = i / rings;
    const s1 = (i + 1) / rings;
    const sinTheta = Math.sqrt((s0 + s1) / 2);
    const cosTheta = Math.sqrt(1 - sinTheta * sinTheta);
    for (let j = 0; j < segments; j++) {
      const phi = ((j + 0.5) / segments) * 2 * Math.PI;
      const d: Rgb = [sinTheta * Math.cos(phi), cosTheta, sinTheta * Math.sin(phi)];
      const [r, g, b] = preethamRadiance(d, sun, params);
      sum += r * LUMA[0] + g * LUMA[1] + b * LUMA[2];
    }
  }
  // ∫ L cosθ dω = π × the mean of L over directions spread evenly in cosine-weighted solid angle.
  return (Math.PI * sum) / (rings * segments);
}
