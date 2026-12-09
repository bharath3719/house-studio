import {
  CanvasTexture,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  type Texture,
} from "three";
import {
  patternLayout,
  seededRandom,
  type PatternLayout,
  type PatternUnit,
} from "../domain/materialPatterns";
import { shade } from "../domain/materials";
import type { MaterialEntity } from "../domain/schema";

/**
 * Procedural textures for materials (ADR 0007): each material's pattern, laid out by
 * `materialPatterns.ts`, painted to a canvas as a colour map, with a normal map from a height map of its
 * joints, bevels, grain and laps. Nothing is downloaded. UVs are in metres (`planarUVs`), so each
 * texture's repeat is set from the real size of its pattern.
 */

/** Everything that changes how a material looks (not its name, category or plan hatch). */
export function appearanceKey(m: MaterialEntity): string {
  return JSON.stringify([
    m.id,
    m.color,
    m.roughness,
    m.metalness,
    m.pattern,
    m.patternSize,
    m.jointWidth,
    m.jointColor,
    m.variation,
  ]);
}

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

/** Heights used in the height map, 0 to 255: joints sit lowest, faces high, ribs higher. */
const H = { joint: 40, edge: 150, face: 205, rib: 255, panel: 150 } as const;

const grey = (v: number) => `rgb(${v},${v},${v})`;

interface Painted {
  color: HTMLCanvasElement;
  height: HTMLCanvasElement;
}

/**
 * Paints `areaW` × `areaH` mm of a material's pattern at `pxPerMm`, tiling its repeat (and wrapping units
 * that cross the repeat's edges), into a colour canvas and a height canvas. Model y runs up the canvas.
 */
function paint(
  m: MaterialEntity,
  layout: PatternLayout,
  pxPerMm: number,
  areaW: number,
  areaH: number,
): Painted {
  const color = canvas(areaW * pxPerMm, areaH * pxPerMm);
  const height = canvas(color.width, color.height);
  const c = color.getContext("2d")!;
  const h = height.getContext("2d")!;
  const W = color.width;
  const Hpx = color.height;
  const k = pxPerMm;
  const plain = m.pattern === "plain";

  c.fillStyle = plain ? m.color : m.jointColor;
  c.fillRect(0, 0, W, Hpx);
  h.fillStyle = grey(plain ? H.face : m.pattern === "seams" ? H.rib : H.joint);
  h.fillRect(0, 0, W, Hpx);

  /** Every place a unit shows in the area: its repeat-wrapped position plus whole repeats. */
  const placements = (u: PatternUnit) => {
    const x0 = ((u.x % layout.width) + layout.width) % layout.width;
    const y0 = ((u.y % layout.height) + layout.height) % layout.height;
    const out: { x: number; y: number }[] = [];
    for (let i = -1; (i * layout.width + x0) * k < W; i++)
      for (let j = -1; (j * layout.height + y0) * k < Hpx; j++)
        out.push({ x: x0 + i * layout.width, y: y0 + j * layout.height });
    return out;
  };
  /** Canvas rectangle for a unit at model (x, y), w × h mm. */
  const rect = (x: number, y: number, w: number, hh: number) => ({
    X: x * k,
    Y: Hpx - (y + hh) * k,
    Wd: w * k,
    Ht: hh * k,
  });

  if (!plain) {
    for (const unit of layout.units) {
      const tone = shade(m.color, 1 + unit.tone * m.variation * 0.6);
      for (const at of placements(unit)) {
        const { X, Y, Wd, Ht } = rect(at.x, at.y, unit.w, unit.h);
        if (X > W || Y > Hpx || X + Wd < 0 || Y + Ht < 0) continue;
        switch (m.pattern) {
          case "roofTiles": {
            // Lighter at the lower (exposed) edge, darker up under the next course's lip.
            const g = c.createLinearGradient(0, Y + Ht, 0, Y);
            g.addColorStop(0, shade(tone, 1.1));
            g.addColorStop(0.55, tone);
            g.addColorStop(1, shade(tone, 0.68));
            c.fillStyle = g;
            c.fillRect(X, Y, Wd, Ht);
            const hg = h.createLinearGradient(0, Y + Ht, 0, Y);
            hg.addColorStop(0, grey(H.rib));
            hg.addColorStop(1, grey(H.joint + 30));
            h.fillStyle = hg;
            h.fillRect(X, Y, Wd, Ht);
            break;
          }
          case "stone": {
            const r = Math.min(Wd, Ht) * 0.12;
            c.fillStyle = tone;
            c.beginPath();
            c.roundRect(X, Y, Wd, Ht, r);
            c.fill();
            h.fillStyle = grey(H.edge);
            h.beginPath();
            h.roundRect(X, Y, Wd, Ht, r);
            h.fill();
            const inset = Math.max(1, Math.min(Wd, Ht) * 0.08);
            h.fillStyle = grey(H.face);
            h.beginPath();
            h.roundRect(X + inset, Y + inset, Wd - 2 * inset, Ht - 2 * inset, r);
            h.fill();
            break;
          }
          case "seams":
            c.fillStyle = tone;
            c.fillRect(X, Y, Wd, Ht);
            h.fillStyle = grey(H.panel);
            h.fillRect(X, Y, Wd, Ht);
            break;
          default: {
            c.fillStyle = tone;
            c.fillRect(X, Y, Wd, Ht);
            if (m.jointWidth > 0) {
              h.fillStyle = grey(H.edge);
              h.fillRect(X, Y, Wd, Ht);
              const inset = Math.min(Math.max(1, 1.5 * k * Math.max(2, m.jointWidth)), Wd / 4, Ht / 4);
              h.fillStyle = grey(H.face);
              h.fillRect(X + inset, Y + inset, Wd - 2 * inset, Ht - 2 * inset);
            } else {
              // Units with no joints between them (solid wood) meet flush: no bevel at their edges.
              h.fillStyle = grey(H.face);
              h.fillRect(X, Y, Wd, Ht);
            }
            if (m.pattern === "planks") grain(c, unit, tone, X, Y, Wd, Ht);
          }
        }
      }
    }
  }
  speckle(c, h, m, layout.seed, W, Hpx);
  return { color, height };
}

/** Streaks along a board: wood grain, in colour only. */
function grain(
  c: CanvasRenderingContext2D,
  unit: PatternUnit,
  tone: string,
  X: number,
  Y: number,
  Wd: number,
  Ht: number,
): void {
  const random = seededRandom(unit.seed);
  const streaks = 5 + Math.floor(random() * 6);
  c.save();
  c.beginPath();
  c.rect(X, Y, Wd, Ht);
  c.clip();
  for (let s = 0; s < streaks; s++) {
    const y = Y + random() * Ht;
    const amplitude = Ht * (0.04 + random() * 0.1);
    const waves = 1 + random() * 3;
    const phase = random() * Math.PI * 2;
    c.strokeStyle = shade(tone, random() < 0.5 ? 0.8 : 1.12);
    c.globalAlpha = 0.18 + random() * 0.22;
    c.lineWidth = Math.max(0.6, Ht * (0.02 + random() * 0.05));
    c.beginPath();
    for (let i = 0; i <= 24; i++) {
      const x = X + (Wd * i) / 24;
      const yy = y + amplitude * Math.sin(phase + (waves * Math.PI * 2 * i) / 24);
      if (i) c.lineTo(x, yy);
      else c.moveTo(x, yy);
    }
    c.stroke();
  }
  c.restore();
}

/** Fine random dots over everything, in tone and height, so no surface is perfectly flat. */
function speckle(
  c: CanvasRenderingContext2D,
  h: CanvasRenderingContext2D,
  m: MaterialEntity,
  seed: number,
  W: number,
  Hpx: number,
): void {
  const random = seededRandom(seed ^ 0x5bd1e995);
  const amount = 0.04 + m.variation * 0.6;
  const dots = Math.floor((W * Hpx) / 18);
  for (let i = 0; i < dots; i++) {
    const x = random() * W;
    const y = random() * Hpx;
    const size = random() < 0.85 ? 1 : 2;
    const light = random() < 0.5;
    c.globalAlpha = amount * (0.3 + random() * 0.7);
    c.fillStyle = light ? "#ffffff" : "#000000";
    c.fillRect(x, y, size, size);
    h.globalAlpha = amount * 0.8;
    h.fillStyle = light ? "#ffffff" : "#000000";
    h.fillRect(x, y, size, size);
  }
  c.globalAlpha = 1;
  h.globalAlpha = 1;
}

/** A normal map from a height canvas, wrapping at the edges so it tiles like the colour map. */
function normalMap(height: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const W = height.width;
  const Hpx = height.height;
  const src = height.getContext("2d")!.getImageData(0, 0, W, Hpx).data;
  const out = canvas(W, Hpx);
  const ctx = out.getContext("2d")!;
  const image = ctx.createImageData(W, Hpx);
  const dst = image.data;
  const at = (x: number, y: number) => src[(((y + Hpx) % Hpx) * W + ((x + W) % W)) * 4]! / 255;
  for (let y = 0; y < Hpx; y++) {
    for (let x = 0; x < W; x++) {
      // Sobel; canvas rows run down, texture v runs up.
      const dx =
        at(x + 1, y - 1) +
        2 * at(x + 1, y) +
        at(x + 1, y + 1) -
        at(x - 1, y - 1) -
        2 * at(x - 1, y) -
        at(x - 1, y + 1);
      const dv =
        at(x - 1, y - 1) +
        2 * at(x, y - 1) +
        at(x + 1, y - 1) -
        at(x - 1, y + 1) -
        2 * at(x, y + 1) -
        at(x + 1, y + 1);
      let nx = -dx * strength;
      let ny = -dv * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * W + x) * 4;
      dst[i] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return out;
}

/** Texture pixels per mm: a repeat's longer side gets 512 px, or 1024 px past 1.3 m. */
function texturePxPerMm(layout: PatternLayout): number {
  const longest = Math.max(layout.width, layout.height);
  return (longest > 1300 ? 1024 : 512) / longest;
}

/** How strongly a pattern's relief shows. */
function reliefOf(m: MaterialEntity): number {
  if (m.pattern === "plain") return 0.4 + m.variation * 4;
  if (m.pattern === "roofTiles" || m.pattern === "stone") return 2.2;
  return 1.4;
}

interface Built {
  map: Texture;
  normal: Texture;
  normalScale: number;
}

function buildTextures(m: MaterialEntity): Built {
  const layout = patternLayout(m);
  const painted = paint(m, layout, texturePxPerMm(layout), layout.width, layout.height);
  const map = new CanvasTexture(painted.color);
  map.colorSpace = SRGBColorSpace;
  const normal = new CanvasTexture(normalMap(painted.height, reliefOf(m)));
  for (const t of [map, normal]) {
    t.wrapS = RepeatWrapping;
    t.wrapT = RepeatWrapping;
    t.anisotropy = 8;
    // UVs are in metres.
    t.repeat.set(1000 / layout.width, 1000 / layout.height);
  }
  return { map, normal, normalScale: 1 };
}

/**
 * Three.js materials for document materials, one per material id, shared by every surface showing it.
 * Changing a material's look rebuilds its textures and updates the shared material in place, so meshes
 * don't need rebuilding.
 */
export class FinishMaterials {
  private readonly entries = new Map<string, { key: string; material: MeshStandardMaterial }>();

  /** The shared material for `m`, made or brought up to date. */
  get(m: MaterialEntity): MeshStandardMaterial {
    const key = appearanceKey(m);
    const entry = this.entries.get(m.id);
    if (entry) {
      if (entry.key !== key) this.rebuild(entry, m, key);
      return entry.material;
    }
    const built = buildTextures(m);
    const material = new MeshStandardMaterial({
      map: built.map,
      normalMap: built.normal,
      normalScale: new Vector2(built.normalScale, built.normalScale),
      roughness: m.roughness,
      metalness: m.metalness,
    });
    material.name = m.id;
    this.entries.set(m.id, { key, material });
    return material;
  }

  /** Brings an existing material up to date after its document entity changed. True if it was in use. */
  refresh(m: MaterialEntity): boolean {
    const entry = this.entries.get(m.id);
    if (!entry) return false;
    const key = appearanceKey(m);
    if (entry.key !== key) this.rebuild(entry, m, key);
    return true;
  }

  private rebuild(
    entry: { key: string; material: MeshStandardMaterial },
    m: MaterialEntity,
    key: string,
  ): void {
    const { material } = entry;
    material.map?.dispose();
    material.normalMap?.dispose();
    const built = buildTextures(m);
    material.map = built.map;
    material.normalMap = built.normal;
    material.roughness = m.roughness;
    material.metalness = m.metalness;
    material.needsUpdate = true;
    entry.key = key;
  }

  dispose(): void {
    for (const { material } of this.entries.values()) {
      material.map?.dispose();
      material.normalMap?.dispose();
      material.dispose();
    }
    this.entries.clear();
  }
}

const swatches = new Map<string, string>();

/**
 * A small square picture of a material as a data URL, for pickers: a patch of its pattern big enough to
 * show a few units, with a sheen that's brighter the glossier it is. Cached by look and size.
 */
export function materialSwatch(m: MaterialEntity, px = 48): string {
  const key = `${appearanceKey(m)}|${px}`;
  const cached = swatches.get(key);
  if (cached) return cached;
  const layout = patternLayout(m);
  const area =
    m.pattern === "plain"
      ? 600
      : Math.min(2400, Math.max(400, 2.5 * Math.max(m.patternSize[0], m.patternSize[1], 160)));
  const scale = 2; // draw at twice the size, then let the browser scale down
  const { color } = paint(m, layout, (px * scale) / area, area, area);
  const out = canvas(px * scale, px * scale);
  const ctx = out.getContext("2d")!;
  ctx.drawImage(color, 0, 0, out.width, out.height);
  const sheen = ctx.createLinearGradient(0, 0, out.width, out.height);
  const gloss = (1 - m.roughness) * 0.35 + m.metalness * 0.15;
  sheen.addColorStop(0, `rgba(255,255,255,${gloss})`);
  sheen.addColorStop(0.5, "rgba(255,255,255,0)");
  sheen.addColorStop(1, `rgba(0,0,0,${0.06 + gloss * 0.2})`);
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, out.width, out.height);
  const url = out.toDataURL();
  if (swatches.size > 400) swatches.clear();
  swatches.set(key, url);
  return url;
}
