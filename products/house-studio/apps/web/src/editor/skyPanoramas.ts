import type { AssetStore } from "@keystone/doc-model";
import { analysePanorama, clippedRgba, type PanoramaLight } from "@keystone/engine-3d/panorama";
import { decodeRgbe, type HdrImage } from "@keystone/file-io";
import {
  DataTexture,
  DataUtils,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  RGBAFormat,
} from "three";
import { Signal } from "../lib/signal";

type Status = "loading" | "ready" | "missing" | "failed";

/** An HDRI sky ready to show: its textures and what its light is like. */
export interface LoadedSky {
  /** The panorama as an equirectangular texture. */
  readonly background: DataTexture;
  /** The same with its sun clipped, for image-based light. */
  readonly environment: DataTexture;
  readonly light: PanoramaLight;
  readonly width: number;
  readonly height: number;
}

interface Entry {
  status: Status;
  sky?: LoadedSky;
}

/**
 * HDRI skies (ADR 0012), read from the asset store once per asset, analysed for their sun and light, and
 * made into textures. `version` changes when one finishes loading.
 */
export class SkyPanoramas {
  readonly version = new Signal(0);
  private readonly entries = new Map<string, Entry>();
  private disposed = false;

  constructor(private readonly assets: AssetStore) {}

  status(asset: string): Status {
    return this.entry(asset).status;
  }

  /** The sky, or null until it has loaded. */
  sky(asset: string): LoadedSky | null {
    return this.entry(asset).sky ?? null;
  }

  private entry(asset: string): Entry {
    let entry = this.entries.get(asset);
    if (!entry) {
      entry = { status: "loading" };
      this.entries.set(asset, entry);
      void this.load(asset, entry);
    }
    return entry;
  }

  private async load(asset: string, entry: Entry): Promise<void> {
    try {
      const bytes = await this.assets.get(asset);
      if (this.disposed) return;
      if (!bytes) entry.status = "missing";
      else {
        entry.sky = makeSky(decodeRgbe(bytes));
        entry.status = "ready";
      }
    } catch (error) {
      console.error("Couldn't read a sky picture", error);
      entry.status = "failed";
    }
    this.version.set(this.version.get() + 1);
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.entries.values()) {
      entry.sky?.background.dispose();
      entry.sky?.environment.dispose();
    }
    this.entries.clear();
  }
}

function makeSky(image: HdrImage): LoadedSky {
  const light = analysePanorama(image);
  return {
    background: texture(clippedRgba(image, Infinity), image.width, image.height),
    environment: texture(clippedRgba(image, light.clip), image.width, image.height),
    light,
    width: image.width,
    height: image.height,
  };
}

/** A linear half-float equirectangular texture from RGBA floats, bottom row first. */
function texture(rgba: Float32Array, width: number, height: number): DataTexture {
  const half = new Uint16Array(rgba.length);
  for (let i = 0; i < rgba.length; i++) half[i] = DataUtils.toHalfFloat(Math.min(rgba[i]!, 65000));
  const t = new DataTexture(half, width, height, RGBAFormat, HalfFloatType);
  t.mapping = EquirectangularReflectionMapping;
  t.colorSpace = LinearSRGBColorSpace;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = false;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}
