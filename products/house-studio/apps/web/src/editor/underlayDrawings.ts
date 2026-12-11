import type { AssetStore } from "@keystone/doc-model";
import { DxfError, parseDxf, type DxfDrawing, type DxfPath } from "@keystone/file-io";
import type { Vec2 } from "@keystone/geometry";
import {
  findWalls,
  LineworkIndex,
  segmentsOf,
  type Arc,
  type FoundWalls,
  type Segment,
  type WallEvidence,
} from "../domain/linework";
import type { LayerRole } from "../domain/schema";
import { drawingCentre, type DrawingUnderlay } from "../domain/underlays";
import { Signal } from "../lib/signal";

type Status = "loading" | "ready" | "missing";

interface Entry {
  status: Status;
  drawing?: DxfDrawing;
}

/** A text of a drawing in the plan, in drawing units from the drawing's middle. */
export interface PlanText {
  readonly x: number;
  readonly y: number;
  /** Degrees counter-clockwise. */
  readonly rotation: number;
  readonly size: number;
  readonly lines: readonly string[];
  readonly anchor: "start" | "middle" | "end";
  readonly baseline: "baseline" | "bottom" | "middle" | "top";
}

/** What snapping and Make walls read from a drawing, in its local frame (mm from its middle, unturned). */
export interface DrawingAnalysis {
  /** Every shown line, for snapping to points, crossings and lines. */
  readonly index: LineworkIndex;
  /** Walls found on the wall layers (every shown layer if none is marked walls). */
  readonly walls: FoundWalls;
  /** The layers walls were found on. */
  readonly wallLayers: readonly string[];
}

/** Texts beyond this many aren't drawn in the plan. */
const MAX_TEXTS = 3000;

/**
 * The CAD drawings underlays show (ADR 0011), read from the asset store and parsed once per asset, with
 * what each view needs worked out on demand and kept for the underlay's current layers and scale.
 * `version` changes whenever a drawing finishes loading, so views redraw.
 */
export class UnderlayDrawings {
  readonly version = new Signal(0);
  private readonly entries = new Map<string, Entry>();
  private readonly memo = new Map<string, unknown>();
  private disposed = false;

  constructor(private readonly assets: AssetStore) {}

  /** Whether a drawing is loading, ready, or missing (or unreadable). Starts loading it if needed. */
  status(id: string): Status {
    return this.entry(id).status;
  }

  /** The parsed drawing, or null until it has loaded. */
  drawing(id: string): DxfDrawing | null {
    return this.entry(id).drawing ?? null;
  }

  /** Hands over a drawing parsed on import, so it isn't read twice. */
  prime(id: string, drawing: DxfDrawing): void {
    const entry = this.entries.get(id);
    if (entry?.status === "ready") return;
    this.entries.set(id, { status: "ready", drawing });
    this.bump();
  }

  /** SVG path data of the shown layers' linework, in drawing units from the drawing's middle, y up. */
  planPath(u: DrawingUnderlay): string | null {
    const drawing = this.drawing(u.asset);
    if (!drawing) return null;
    return this.remember(`path|${u.asset}|${shownKey(u)}`, () => {
      const [cx, cy] = drawingCentre(u);
      const span = Math.max(u.pixels[0], u.pixels[1], 1e-9);
      const decimals = Math.min(6, Math.max(0, Math.ceil(-Math.log10(span / 1e6))));
      const f = (n: number) => {
        const s = n.toFixed(decimals);
        return decimals ? s.replace(/\.?0+$/, "") || "0" : s;
      };
      const parts: string[] = [];
      for (const path of shownPaths(drawing, u)) {
        const pts = path.points;
        let d = `M${f(pts[0]![0] - cx)} ${f(pts[0]![1] - cy)}`;
        for (let i = 1; i < pts.length; i++) d += `L${f(pts[i]![0] - cx)} ${f(pts[i]![1] - cy)}`;
        if (path.closed) d += "Z";
        parts.push(d);
      }
      return parts.join("");
    });
  }

  /** The shown layers' texts, in drawing units from the drawing's middle. */
  planTexts(u: DrawingUnderlay): readonly PlanText[] {
    const drawing = this.drawing(u.asset);
    if (!drawing) return [];
    return this.remember(`texts|${u.asset}|${shownKey(u)}`, () => {
      const [cx, cy] = drawingCentre(u);
      const hidden = new Set(u.drawing.hidden);
      return drawing.texts
        .filter((t) => !hidden.has(t.layer))
        .slice(0, MAX_TEXTS)
        .map((t) => ({
          x: t.position[0] - cx,
          y: t.position[1] - cy,
          rotation: (t.rotation * 180) / Math.PI,
          size: t.height,
          lines: t.lines,
          anchor: t.align,
          baseline: t.valign,
        }));
    });
  }

  /** Line segment pairs of the shown linework for 3D, in drawing units from the drawing's middle. */
  lines3d(u: DrawingUnderlay): Float32Array | null {
    const drawing = this.drawing(u.asset);
    if (!drawing) return null;
    return this.remember(`3d|${u.asset}|${shownKey(u)}`, () => {
      const [cx, cy] = drawingCentre(u);
      const segments = segmentsOf(shownPaths(drawing, u));
      const out = new Float32Array(segments.length * 6);
      segments.forEach(({ a, b }, i) => {
        out.set([a[0] - cx, a[1] - cy, 0, b[0] - cx, b[1] - cy, 0], i * 6);
      });
      return out;
    });
  }

  /** Lines, walls and evidence of doors and windows for snapping and Make walls; null until loaded. */
  analysis(u: DrawingUnderlay): DrawingAnalysis | null {
    const drawing = this.drawing(u.asset);
    if (!drawing) return null;
    return this.remember(
      `analysis|${u.asset}|${shownKey(u)}|${JSON.stringify(u.drawing.roles)}|${u.scale}`,
      () => analyse(drawing, u),
    );
  }

  private remember<T>(key: string, make: () => T): T {
    if (this.memo.has(key)) {
      const value = this.memo.get(key) as T;
      // Most recently used last.
      this.memo.delete(key);
      this.memo.set(key, value);
      return value;
    }
    const value = make();
    this.memo.set(key, value);
    while (this.memo.size > 24) this.memo.delete(this.memo.keys().next().value!);
    return value;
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
      if (this.disposed || entry.status === "ready") return;
      if (!bytes) entry.status = "missing";
      else {
        entry.drawing = parseDxf(bytes);
        entry.status = "ready";
      }
    } catch (error) {
      if (!(error instanceof DxfError)) console.error("Couldn't read an underlay drawing", error);
      entry.status = "missing";
    }
    this.bump();
  }

  private bump(): void {
    this.version.set(this.version.get() + 1);
  }

  dispose(): void {
    this.disposed = true;
    this.entries.clear();
    this.memo.clear();
  }
}

/** A key for what's shown: the hidden layers and where the drawing's middle is. */
function shownKey(u: DrawingUnderlay): string {
  return `${[...u.drawing.hidden].sort().join("\u0001")}|${u.drawing.origin.join(",")}|${u.pixels.join(",")}`;
}

function shownPaths(drawing: DxfDrawing, u: DrawingUnderlay): DxfPath[] {
  const hidden = new Set(u.drawing.hidden);
  return drawing.paths.filter((p) => !hidden.has(p.layer));
}

/** The layers given a role, among those shown. */
function layersWith(u: DrawingUnderlay, role: LayerRole, shown: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const [layer, r] of Object.entries(u.drawing.roles))
    if (r === role && shown.has(layer)) out.add(layer);
  return out;
}

function analyse(drawing: DxfDrawing, u: DrawingUnderlay): DrawingAnalysis {
  const [cx, cy] = drawingCentre(u);
  const k = u.scale;
  const local = (p: readonly [number, number]): Vec2 => [(p[0] - cx) * k, (p[1] - cy) * k];
  const hidden = new Set(u.drawing.hidden);
  const shown = new Set(drawing.layers.map((l) => l.name).filter((n) => !hidden.has(n)));
  const paths = drawing.paths.filter((p) => shown.has(p.layer));
  const toLocal = (list: readonly DxfPath[]): Segment[] =>
    segmentsOf(list).map(({ a, b }) => ({ a: local(a), b: local(b) }));

  const walls = layersWith(u, "walls", shown);
  const doors = layersWith(u, "doors", shown);
  const windows = layersWith(u, "windows", shown);
  const wallLayers = walls.size ? walls : shown;
  const arcs: Arc[] = drawing.arcs
    .filter((a) => (doors.size ? doors.has(a.layer) : shown.has(a.layer)))
    .map((a) => ({ centre: local(a.centre), radius: a.radius * k, from: local(a.from), to: local(a.to) }));
  const evidence: WallEvidence = {
    doors: toLocal(paths.filter((p) => doors.has(p.layer))),
    windows: toLocal(
      paths.filter((p) =>
        windows.size ? windows.has(p.layer) : !wallLayers.has(p.layer) && !doors.has(p.layer),
      ),
    ),
    arcs,
  };
  return {
    index: new LineworkIndex(toLocal(paths)),
    walls: findWalls(toLocal(paths.filter((p) => wallLayers.has(p.layer))), evidence),
    wallLayers: [...wallLayers],
  };
}
