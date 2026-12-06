import type { Vec2 } from "@keystone/geometry";
import type { OpeningType } from "./openingTypes";
import type { OpeningHinge, Vec3, WallSide } from "./schema";

export type PartMaterial = "doorFrame" | "windowFrame" | "leaf" | "glass" | "handle";

/** An axis-aligned box in the opening's local frame. */
export interface OpeningPart {
  readonly material: PartMaterial;
  readonly center: Vec3;
  readonly size: Vec3;
}

export interface OpeningModel {
  readonly parts: OpeningPart[];
  /** Door swings drawn on the floor, as plan polylines in the local frame. */
  readonly swings: Vec2[][];
}

/**
 * What to build. The local frame has its origin at the bottom centre of the hole, mid-thickness;
 * x runs along the wall (towards its end), y towards the wall's left face, z up.
 */
export interface OpeningShape {
  readonly width: number;
  readonly height: number;
  /** Wall thickness. */
  readonly depth: number;
  readonly hinge: OpeningHinge;
  readonly side: WallSide;
}

/** Face width of door linings and window frames, mm. */
const FRAME = 40;
const WINDOW_FRAME = 50;
/** How far door linings stand proud of the wall faces, like an architrave. */
const PROUD = 10;
const LEAF = 40;
const LEAF_GAP = 3;
const FLOOR_GAP = 10;
const WINDOW_DEPTH = 70;
const GLASS = 8;
const SWING_SEGMENTS = 16;

const pos = (n: number) => Math.max(1, n);
const box = (material: PartMaterial, center: Vec3, size: Vec3): OpeningPart => ({
  material,
  center,
  size: [pos(size[0]), pos(size[1]), pos(size[2])],
});

/** Jambs and head (and optionally a bottom rail) lining a w × h hole. */
function lining(material: PartMaterial, w: number, h: number, face: number, depth: number, bottom: boolean) {
  const parts = [
    box(material, [-w / 2 + face / 2, 0, h / 2], [face, depth, h]),
    box(material, [w / 2 - face / 2, 0, h / 2], [face, depth, h]),
    box(material, [0, 0, h - face / 2], [w - 2 * face, depth, face]),
  ];
  if (bottom) parts.push(box(material, [0, 0, face / 2], [w - 2 * face, depth, face]));
  return parts;
}

/** A glazed panel: four rails around a pane, centred at (x, y). */
function sash(
  x: number,
  y: number,
  z0: number,
  w: number,
  h: number,
  rail: number,
  depth: number,
  frame: PartMaterial,
) {
  return [
    ...lining(frame, w, h, rail, depth, true).map((p) =>
      box(p.material, [p.center[0] + x, p.center[1] + y, p.center[2] + z0], p.size),
    ),
    box("glass", [x, y, z0 + h / 2], [w - 2 * rail, GLASS, h - 2 * rail]),
  ];
}

/** A quarter arc from the closed leaf to the open one, plus the open leaf, in plan. */
function swing(hingeX: number, faceY: number, radius: number, towards: 1 | -1, facing: 1 | -1): Vec2[][] {
  const arc: Vec2[] = [];
  for (let k = 0; k <= SWING_SEGMENTS; k++) {
    const a = (k / SWING_SEGMENTS) * (Math.PI / 2);
    arc.push([hingeX + towards * radius * Math.cos(a), faceY + facing * radius * Math.sin(a)]);
  }
  return [
    arc,
    [
      [hingeX, faceY],
      [hingeX, faceY + facing * radius],
    ],
  ];
}

/** The frame, leaves, glass and handles for an opening, and its door swings. */
export function openingModel(type: OpeningType, shape: OpeningShape): OpeningModel {
  const { width: w, height: h, depth: d } = shape;
  const s: 1 | -1 = shape.side === "left" ? 1 : -1;
  const parts: OpeningPart[] = [];
  const swings: Vec2[][] = [];

  switch (type.style) {
    case "single":
    case "double": {
      parts.push(...lining("doorFrame", w, h, FRAME, d + 2 * PROUD, false));
      const clear = w - 2 * FRAME - 2 * LEAF_GAP;
      const leafH = h - FRAME - LEAF_GAP - FLOOR_GAP;
      const y = s * (d / 2 - LEAF / 2);
      const faceY = s * (d / 2);
      // Lever handles at 1 m, lower on short leaves.
      const handleZ = Math.min(1000, FLOOR_GAP + leafH * 0.75);
      const leaves: { x0: number; width: number; hingeAt: 1 | -1 }[] =
        type.style === "single"
          ? [{ x0: -clear / 2, width: clear, hingeAt: shape.hinge === "start" ? -1 : 1 }]
          : [
              { x0: -clear / 2, width: clear / 2 - LEAF_GAP / 2, hingeAt: -1 },
              { x0: LEAF_GAP / 2, width: clear / 2 - LEAF_GAP / 2, hingeAt: 1 },
            ];
      for (const leaf of leaves) {
        const cx = leaf.x0 + leaf.width / 2;
        parts.push(box("leaf", [cx, y, FLOOR_GAP + leafH / 2], [leaf.width, LEAF, leafH]));
        // A lever handle near the free edge, through both faces of the leaf.
        const free = cx - leaf.hingeAt * (leaf.width / 2 - 70);
        parts.push(box("handle", [free + leaf.hingeAt * 45, y, handleZ], [120, LEAF + 100, 18]));
        const hingeX = cx + leaf.hingeAt * (leaf.width / 2);
        swings.push(...swing(hingeX, faceY, leaf.width, leaf.hingeAt === -1 ? 1 : -1, s));
      }
      break;
    }
    case "passage":
      parts.push(...lining("doorFrame", w, h, FRAME, d + 2 * PROUD, false));
      break;
    case "slidingDoor": {
      parts.push(...lining("windowFrame", w, h, WINDOW_FRAME, d, true));
      const innerW = w - 2 * WINDOW_FRAME;
      const innerH = h - 2 * WINDOW_FRAME;
      const panelW = innerW / 2 + 25;
      for (const k of [-1, 1] as const) {
        const x = k * (innerW / 2 - panelW / 2);
        parts.push(...sash(x, k * 25, WINDOW_FRAME, panelW, innerH, 50, 40, "windowFrame"));
      }
      break;
    }
    case "casement":
    case "fixed": {
      parts.push(...lining("windowFrame", w, h, WINDOW_FRAME, WINDOW_DEPTH, true));
      const innerW = w - 2 * WINDOW_FRAME;
      const innerH = h - 2 * WINDOW_FRAME;
      if (type.style === "casement" && w >= 800) {
        parts.push(box("windowFrame", [0, 0, h / 2], [WINDOW_FRAME, WINDOW_DEPTH, innerH]));
      }
      parts.push(box("glass", [0, 0, h / 2], [innerW, GLASS, innerH]));
      break;
    }
    case "slidingWindow": {
      parts.push(...lining("windowFrame", w, h, WINDOW_FRAME, WINDOW_DEPTH, true));
      const innerW = w - 2 * WINDOW_FRAME;
      const innerH = h - 2 * WINDOW_FRAME;
      const sashW = innerW / 2 + 20;
      for (const k of [-1, 1] as const) {
        const x = k * (innerW / 2 - sashW / 2);
        parts.push(...sash(x, k * 20, WINDOW_FRAME, sashW, innerH, 40, 30, "windowFrame"));
      }
      break;
    }
  }
  return { parts, swings };
}
