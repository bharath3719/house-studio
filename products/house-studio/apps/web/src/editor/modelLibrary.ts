import type { AssetStore } from "@keystone/doc-model";
import { readGlb, type FlatModel } from "@keystone/engine-3d";
import { planarUVs } from "@keystone/geometry";
import type { Box3 } from "three";
import { BoxGeometry, BufferAttribute, BufferGeometry, EdgesGeometry } from "three";
import { upMatrix } from "../domain/models";
import type { ModelEntity } from "../domain/schema";
import { Signal } from "../lib/signal";

/** Models with more triangles than this get no edge lines, and box outlines when selected. */
export const HEAVY_TRIANGLES = 150_000;
/** Edges between faces turning more than this, degrees, are drawn. */
const EDGE_ANGLE = 30;

type Status = "loading" | "ready" | "missing" | "failed";

/** A model as the 3D view shows it: its flattened parts, and outlines for each. */
export interface LoadedModel {
  readonly flat: FlatModel;
  /** Each part's edge lines for the studio look; null for heavy models. */
  readonly edges: readonly (BufferGeometry | null)[];
  /** Each part's selection outline: its edges, or its box for heavy models. */
  readonly outlines: readonly BufferGeometry[];
  readonly heavy: boolean;
}

interface Entry {
  status: Status;
  model?: LoadedModel;
}

/**
 * Imported models' GLBs, read from the asset store once per asset and flattened (ADR 0012). Every piece of
 * every model on an asset shares its geometry and materials. `version` changes and `onLoaded` listeners are
 * told whenever a model finishes loading, so the scene can swap placeholders for it.
 */
export class ModelLibrary {
  readonly version = new Signal(0);
  private readonly entries = new Map<string, Entry>();
  /** Parts with UVs in metres in a model's frame, for surfaces given a library finish. */
  private readonly metric = new Map<string, BufferGeometry>();
  private readonly listeners = new Set<(asset: string) => void>();
  private disposed = false;

  constructor(private readonly assets: AssetStore) {}

  /** Whether a model is loading, ready, missing from the store or unreadable. Starts loading it if needed. */
  status(asset: string): Status {
    return this.entry(asset).status;
  }

  /** The model, or null until it has loaded. */
  model(asset: string): LoadedModel | null {
    return this.entry(asset).model ?? null;
  }

  /** Resolves once none of these models is still loading (each is ready, missing or unreadable). */
  async settled(assets: Iterable<string>): Promise<void> {
    const waiting = new Set([...assets].filter((asset) => this.status(asset) === "loading"));
    if (!waiting.size) return;
    await new Promise<void>((resolve) => {
      const stop = this.onLoaded((asset) => {
        waiting.delete(asset);
        if (waiting.size) return;
        stop();
        resolve();
      });
    });
  }

  /** Hands over a model just read at import, so it isn't read again. */
  prime(asset: string, flat: FlatModel): void {
    const entry = this.entries.get(asset);
    if (entry?.model) return;
    this.entries.set(asset, { status: "ready", model: prepare(flat) });
    this.loaded(asset);
  }

  /** Calls `listener` with an asset's id whenever a model finishes loading (or fails). */
  onLoaded(listener: (asset: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * A part with UVs projected in metres in the plan's frame for a model's unit and up axis, sharing the rest
   * of the part's geometry: for surfaces painted with a library material, whose textures keep their real
   * size (ADR 0007).
   */
  metricPart(model: Pick<ModelEntity, "asset" | "unit" | "up">, index: number): BufferGeometry | null {
    const loaded = this.model(model.asset);
    const part = loaded?.flat.parts[index];
    if (!part) return null;
    const key = `${model.asset}|${model.unit}|${model.up}|${index}`;
    let geometry = this.metric.get(key);
    if (geometry) return geometry;
    const m = upMatrix(model.up);
    const source = part.geometry;
    const p = source.getAttribute("position").array as Float32Array;
    const n = source.getAttribute("normal")?.array as Float32Array | undefined;
    const positions = new Float32Array(p.length);
    const normals = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      for (let r = 0; r < 3; r++) {
        positions[i + r] =
          (m[r * 3]! * p[i]! + m[r * 3 + 1]! * p[i + 1]! + m[r * 3 + 2]! * p[i + 2]!) * model.unit;
        if (n) normals[i + r] = m[r * 3]! * n[i]! + m[r * 3 + 1]! * n[i + 1]! + m[r * 3 + 2]! * n[i + 2]!;
      }
    }
    geometry = new BufferGeometry();
    geometry.setAttribute("position", source.getAttribute("position"));
    if (source.getAttribute("normal")) geometry.setAttribute("normal", source.getAttribute("normal"));
    geometry.setAttribute("uv", new BufferAttribute(planarUVs(positions, normals), 2));
    geometry.boundingSphere = source.boundingSphere;
    geometry.boundingBox = source.boundingBox;
    this.metric.set(key, geometry);
    return geometry;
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
      if (!bytes) {
        entry.status = "missing";
      } else {
        const flat = await readGlb(bytes);
        if (this.disposed) return;
        entry.model = prepare(flat);
        entry.status = "ready";
      }
    } catch (error) {
      console.error("Couldn't read a model", error);
      entry.status = "failed";
    }
    this.loaded(asset);
  }

  private loaded(asset: string): void {
    for (const listener of this.listeners) listener(asset);
    this.version.set(this.version.get() + 1);
  }

  dispose(): void {
    this.disposed = true;
    const geometries = new Set<BufferGeometry>();
    for (const entry of this.entries.values()) {
      if (!entry.model) continue;
      for (const part of entry.model.flat.parts) geometries.add(part.geometry);
      for (const e of entry.model.edges) if (e) geometries.add(e);
      for (const o of entry.model.outlines) geometries.add(o);
      for (const m of entry.model.flat.materials) m.material.dispose();
    }
    for (const g of this.metric.values()) g.deleteAttribute("uv");
    for (const g of geometries) g.dispose();
    this.entries.clear();
    this.metric.clear();
    this.listeners.clear();
  }
}

/** Bounds and outlines for a freshly read model. */
function prepare(flat: FlatModel): LoadedModel {
  const heavy = flat.triangles > HEAVY_TRIANGLES;
  for (const part of flat.parts) {
    part.geometry.computeBoundingBox();
    part.geometry.computeBoundingSphere();
  }
  const edges = flat.parts.map((part) => (heavy ? null : new EdgesGeometry(part.geometry, EDGE_ANGLE)));
  const outlines = flat.parts.map((part, i) => edges[i] ?? boxEdges(part.geometry.boundingBox!));
  return { flat, edges, outlines, heavy };
}

function boxEdges(box: Box3): BufferGeometry {
  const size = box.getSize(box.min.clone());
  const centre = box.getCenter(box.max.clone());
  const cube = new BoxGeometry(Math.max(size.x, 1e-6), Math.max(size.y, 1e-6), Math.max(size.z, 1e-6));
  cube.translate(centre.x, centre.y, centre.z);
  const edges = new EdgesGeometry(cube);
  cube.dispose();
  return edges;
}
