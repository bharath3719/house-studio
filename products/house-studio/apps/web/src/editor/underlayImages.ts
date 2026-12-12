import type { AssetStore } from "@keystone/doc-model";
import { Signal } from "../lib/signal";
import { mimeOf, sniff, SNIFF_BYTES } from "../project/sniff";
import { INK_MAP_MAX, inkMap, luminanceOf, type InkMap } from "./trace";

/** 3D textures stop at this many pixels on a side; the plan shows the full picture. */
const TEXTURE_MAX = 4096;

type Status = "loading" | "ready" | "missing";

interface Entry {
  status: Status;
  url?: string;
  bitmap?: ImageBitmap;
  /** Image pixels per ink-map pixel. */
  inkScale?: number;
  ink?: InkMap;
}

/**
 * The pictures underlays show, loaded from the asset store once per asset (ADR 0010): an object URL for
 * the plan, a bitmap for 3D textures, and the ink map tracing reads, made the first time it's asked for.
 * `version` changes whenever a picture finishes loading, so views redraw.
 */
export class UnderlayImages {
  readonly version = new Signal(0);
  private readonly entries = new Map<string, Entry>();
  /** Each picture's full size, px; the bitmap may be smaller. */
  private readonly naturalSize = new Map<string, [number, number]>();
  private disposed = false;

  constructor(private readonly assets: AssetStore) {}

  /** Whether an asset is loading, ready, or missing from the store. Starts loading it if needed. */
  status(id: string): Status {
    return this.entry(id).status;
  }

  /** An object URL of the picture, or null until it has loaded. */
  url(id: string): string | null {
    return this.entry(id).url ?? null;
  }

  /** The picture as a bitmap at most 4096 px on a side, or null until it has loaded. */
  bitmap(id: string): ImageBitmap | null {
    return this.entry(id).bitmap ?? null;
  }

  /**
   * The picture's ink map and how many image pixels one of its pixels covers, or null until the picture
   * has loaded. Made on first use (tens of milliseconds for a big scan) and kept.
   */
  ink(id: string): { map: InkMap; scale: number } | null {
    const entry = this.entry(id);
    if (!entry.bitmap) return null;
    if (!entry.ink) {
      const [map, scale] = makeInk(
        entry.bitmap,
        this.naturalSize.get(id) ?? [entry.bitmap.width, entry.bitmap.height],
      );
      entry.ink = map;
      entry.inkScale = scale;
    }
    return { map: entry.ink, scale: entry.inkScale! };
  }

  /**
   * The picture's luminance (one byte a pixel, 0 black to 255 white) at the ink map's size, and how many image
   * pixels one of its pixels covers, or null until the picture has loaded. Made fresh each time, for
   * recognition to take away (ADR 0015).
   */
  luminance(id: string): { data: Uint8Array; width: number; height: number; scale: number } | null {
    const entry = this.entry(id);
    if (!entry.bitmap) return null;
    return pictureLuminance(
      entry.bitmap,
      this.naturalSize.get(id) ?? [entry.bitmap.width, entry.bitmap.height],
    );
  }

  private entry(id: string): Entry {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = { status: "loading" };
      this.entries.set(id, entry);
      void this.load(id, entry);
    }
    return entry;
  }

  private async load(id: string, entry: Entry): Promise<void> {
    try {
      const bytes = await this.assets.get(id);
      if (this.disposed) return;
      if (!bytes) {
        entry.status = "missing";
      } else {
        const blob = new Blob([new Uint8Array(bytes)], {
          type: mimeOf(sniff(bytes.subarray(0, SNIFF_BYTES))),
        });
        const full = await createImageBitmap(blob);
        this.naturalSize.set(id, [full.width, full.height]);
        const k = Math.min(1, TEXTURE_MAX / Math.max(full.width, full.height));
        let bitmap = full;
        if (k < 1) {
          bitmap = await createImageBitmap(full, {
            resizeWidth: Math.max(1, Math.round(full.width * k)),
            resizeHeight: Math.max(1, Math.round(full.height * k)),
            resizeQuality: "high",
          });
          full.close();
        }
        if (this.disposed) {
          bitmap.close();
          return;
        }
        entry.url = URL.createObjectURL(blob);
        entry.bitmap = bitmap;
        entry.status = "ready";
      }
    } catch (error) {
      console.error("Couldn't load an underlay picture", error);
      entry.status = "missing";
    }
    this.version.set(this.version.get() + 1);
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.entries.values()) {
      if (entry.url) URL.revokeObjectURL(entry.url);
      entry.bitmap?.close();
    }
    this.entries.clear();
  }
}

/** Draws a bitmap at most {@link INK_MAP_MAX} px on a side and reduces it to ink; returns the map and image px per map px. */
function makeInk(bitmap: ImageBitmap, natural: [number, number]): [InkMap, number] {
  const { data, width, height, scale } = pictureLuminance(bitmap, natural);
  return [inkMap(data, width, height), scale];
}

/** A bitmap drawn at most {@link INK_MAP_MAX} px on a side, as luminance, and image px per pixel of it. */
function pictureLuminance(
  bitmap: ImageBitmap,
  natural: [number, number],
): { data: Uint8Array; width: number; height: number; scale: number } {
  const k = Math.min(1, INK_MAP_MAX / Math.max(natural[0], natural[1]));
  const width = Math.max(1, Math.round(natural[0] * k));
  const height = Math.max(1, Math.round(natural[1] * k));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return { data: luminanceOf(data), width, height, scale: natural[0] / width };
}
