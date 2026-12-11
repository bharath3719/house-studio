import type { Viewport } from "@keystone/engine-3d";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  LineBasicMaterial,
  Line,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Texture,
} from "three";
import type { UnderlayEntity } from "../domain/schema";
import { isDrawingUnderlay, underlaySize, type DrawingUnderlay } from "../domain/underlays";
import type { UnderlayDrawings } from "./underlayDrawings";
import type { UnderlayImages } from "./underlayImages";

/** Underlays float this far above their level's floor (room floors are 2 mm up), mm. */
const UNDERLAY_Z = 4;

export interface UnderlaySceneSource {
  underlays(): readonly UnderlayEntity[];
  /** Whether an underlay is on screen: on the active level, with underlays shown. */
  shown(underlay: UnderlayEntity): boolean;
  /** The floor height of a level, mm. */
  elevation(levelId: string): number;
}

interface Shown {
  group: Group;
  /** What it was built from: the asset and whether its picture had loaded. */
  key: string;
  material?: MeshBasicMaterial | LineBasicMaterial;
  texture?: Texture;
  geometry?: BufferGeometry;
}

/** A unit square (−½ to ½) whose UVs put an ImageBitmap's top row at the top: bitmaps aren't flipped on upload. */
function planeGeometry(): BufferGeometry {
  const geometry = new PlaneGeometry(1, 1);
  const uv = geometry.getAttribute("uv") as BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  return geometry;
}

/** A unit square, closed by repeating its first corner (WebGPU has no line loops). */
const OUTLINE = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0]);

/**
 * Underlays in the 3D view (ADR 0010): a see-through picture just above the floor of the active level,
 * unlit so it reads the same in any light. They're helpers: never picked, never hiding labels, never
 * casting shadows. A picture that hasn't loaded, or is missing, shows as its outline.
 */
export class UnderlayScene {
  private readonly shown = new Map<string, Shown>();
  private readonly plane = planeGeometry();
  private readonly outline = new BufferGeometry().setAttribute("position", new BufferAttribute(OUTLINE, 3));
  private readonly outlineMaterial = new LineBasicMaterial({
    color: "#8a93a3",
    transparent: true,
    opacity: 0.8,
  });

  /** The colour drawings' linework is drawn in: the plan's thin line colour, which suits the theme. */
  private lineColor: string;

  constructor(
    private readonly viewport: Viewport,
    private readonly images: UnderlayImages,
    private readonly drawings: UnderlayDrawings,
    private readonly source: UnderlaySceneSource,
    lineColor = "#8a93a3",
  ) {
    this.lineColor = lineColor;
  }

  /** Recolours drawings' linework, when the theme changes. */
  setLineColor(color: string): void {
    this.lineColor = color;
    for (const entry of this.shown.values())
      if (entry.key.startsWith("drawing:") && entry.material instanceof LineBasicMaterial)
        entry.material.color.set(color);
    this.viewport.requestRender();
  }

  /** Brings the 3D view up to date with the document's underlays. Cheap: there are only ever a few. */
  sync(): void {
    const underlays = this.source.underlays();
    const ids = new Set(underlays.map((u) => u.id));
    for (const id of [...this.shown.keys()]) if (!ids.has(id)) this.drop(id);
    for (const u of underlays) {
      if (isDrawingUnderlay(u)) {
        this.syncDrawing(u);
        continue;
      }
      const bitmap = this.images.bitmap(u.asset);
      const key = `${u.asset}:${bitmap ? "ready" : this.images.status(u.asset)}`;
      let entry = this.shown.get(u.id);
      if (!entry || entry.key !== key) {
        this.drop(u.id);
        entry = this.build(key, bitmap);
        this.shown.set(u.id, entry);
        this.viewport.add(u.id, entry.group);
      }
      const [width, height] = underlaySize(u);
      entry.group.position.set(u.position[0], u.position[1], this.source.elevation(u.level) + UNDERLAY_Z);
      entry.group.rotation.set(0, 0, u.rotation);
      entry.group.scale.set(width, height, 1);
      entry.group.visible = this.source.shown(u);
      if (entry.material) entry.material.opacity = u.opacity;
    }
    this.viewport.requestRender();
  }

  /** A CAD drawing: its shown linework as lines, in drawing units scaled to mm, and its outline. */
  private syncDrawing(u: DrawingUnderlay): void {
    const lines = this.drawings.lines3d(u);
    const key = `drawing:${u.asset}:${lines ? "ready" : this.drawings.status(u.asset)}:${u.drawing.hidden.join("\u0001")}:${u.drawing.origin.join(",")}:${u.pixels.join(",")}`;
    let entry = this.shown.get(u.id);
    if (!entry || entry.key !== key) {
      this.drop(u.id);
      const group = new Group();
      group.userData.helper = true;
      const frame = new Line(this.outline, this.outlineMaterial);
      frame.userData.helper = true;
      frame.scale.set(u.pixels[0], u.pixels[1], 1);
      group.add(frame);
      entry = { group, key };
      if (lines) {
        const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(lines, 3));
        const material = new LineBasicMaterial({
          color: this.lineColor,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        });
        const segments = new LineSegments(geometry, material);
        segments.userData.helper = true;
        segments.renderOrder = 1;
        segments.frustumCulled = false;
        group.add(segments);
        entry.geometry = geometry;
        entry.material = material;
      }
      this.shown.set(u.id, entry);
      this.viewport.add(u.id, entry.group);
    }
    entry.group.position.set(u.position[0], u.position[1], this.source.elevation(u.level) + UNDERLAY_Z);
    entry.group.rotation.set(0, 0, u.rotation);
    entry.group.scale.set(u.scale, u.scale, 1);
    entry.group.visible = this.source.shown(u);
    if (entry.material) entry.material.opacity = u.opacity;
  }

  private build(key: string, bitmap: ImageBitmap | null): Shown {
    const group = new Group();
    group.userData.helper = true;
    const lines = new Line(this.outline, this.outlineMaterial);
    lines.userData.helper = true;
    group.add(lines);
    if (!bitmap) return { group, key };
    const texture = new Texture(bitmap);
    texture.flipY = false;
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    const material = new MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    });
    const mesh = new Mesh(this.plane, material);
    mesh.userData.helper = true;
    mesh.renderOrder = 1;
    group.add(mesh);
    return { group, key, material, texture };
  }

  private drop(id: string): void {
    const entry = this.shown.get(id);
    if (!entry) return;
    this.viewport.remove(id);
    entry.material?.dispose();
    entry.texture?.dispose();
    entry.geometry?.dispose();
    this.shown.delete(id);
  }

  dispose(): void {
    for (const id of [...this.shown.keys()]) this.drop(id);
    this.plane.dispose();
    this.outline.dispose();
    this.outlineMaterial.dispose();
  }
}
