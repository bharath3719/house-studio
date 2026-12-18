import { scaleFromDimensions, type ReadScale } from "./dimensionScale";
import { readLettering, type Lettering, type ReadRoomName } from "./lettering";
import { FAINT_INK, recognizePicture, type Recognition, type RecognitionOptions } from "./recognition";
import { inkMap } from "./trace";

/**
 * Reading a picture of a floor plan, as Find walls does in its worker (ADR 0015, 0016): its lettering (room
 * names and dimension strings), its scale from the dimensions when it hasn't been set, and its walls, doors
 * and windows at that scale. Pure, with no DOM, so it runs in a worker, in place and in Node.
 */

/** What recognition looks for, mm: wall thicknesses, opening widths and the widest door leaf. */
export const RECOGNITION_MM = {
  minThickness: 50,
  maxThickness: 600,
  minOpening: 300,
  maxOpening: 5000,
  maxLeaf: 1200,
  minHollow: 75,
  maxHollow: 400,
} as const;

/** Ink thinner than this is a line whatever the scale, px. */
const MIN_WALL_PX = 3;

/** Recognition's limits in ink-map pixels, for a map with `mmPerPx` millimetres to a pixel. */
export function recognitionOptions(mmPerPx: number): RecognitionOptions {
  const px = (mm: number) => mm / mmPerPx;
  return {
    minThickness: Math.max(MIN_WALL_PX, px(RECOGNITION_MM.minThickness)),
    maxThickness: Math.max(MIN_WALL_PX * 2, px(RECOGNITION_MM.maxThickness)),
    minOpening: px(RECOGNITION_MM.minOpening),
    maxOpening: px(RECOGNITION_MM.maxOpening),
    maxLeaf: px(RECOGNITION_MM.maxLeaf),
    minHollow: Math.max(MIN_WALL_PX * 2, px(RECOGNITION_MM.minHollow)),
    maxHollow: Math.max(MIN_WALL_PX * 3, px(RECOGNITION_MM.maxHollow)),
  };
}

/** A picture to read: its luminance at the ink map's size, and its scale if it's been set. */
export interface PictureInput {
  readonly luminance: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Millimetres to an ink-map pixel, or null to read the scale from the picture's dimensions. */
  readonly mmPerPx: number | null;
}

/** What was read in a picture, in its ink map's pixels. */
export interface PictureReading {
  /** Walls, doors and windows; null when there was no scale to find them at. */
  readonly recognition: Recognition | null;
  readonly rooms: readonly ReadRoomName[];
  /** The scale read from the dimensions, when the picture's wasn't set and enough of them agree. */
  readonly scale: ReadScale | null;
}

/**
 * A picture's lettering (ADR 0016), and its scale read from the dimensions in it, measured on the faint ink
 * map (dimension lines are drawn thin, and sometimes dashed). The scale is null when too few agree.
 */
export function readLetteringAndScale(
  luminance: Uint8Array,
  width: number,
  height: number,
): { lettering: Lettering; scale: ReadScale | null } {
  const lettering = readLettering(luminance, width, height);
  const ink = inkMap(luminance, width, height, FAINT_INK).ink;
  return { lettering, scale: scaleFromDimensions(ink, width, height, lettering) };
}

/**
 * Reads a picture: its lettering, then its scale from the dimensions if `mmPerPx` is null, then its walls at
 * that scale. With no scale set and none read, nothing is recognized.
 */
export function readPicture({ luminance, width, height, mmPerPx }: PictureInput): PictureReading {
  const { lettering, scale } =
    mmPerPx === null
      ? readLetteringAndScale(luminance, width, height)
      : { lettering: readLettering(luminance, width, height), scale: null };
  const mm = mmPerPx ?? scale?.mmPerPx ?? null;
  return {
    recognition: mm === null ? null : recognizePicture(luminance, width, height, recognitionOptions(mm)),
    rooms: lettering.rooms,
    scale,
  };
}
