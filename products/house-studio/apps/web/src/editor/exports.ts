import { objName, PT_PER_MM, writeObj, writePdf, type PdfDocument } from "@keystone/file-io";
import { strToU8, zipSync, zlibSync, type Zippable } from "fflate";
import type { Group } from "three";
import type { UnitSystem } from "../units";
import {
  type PaperId,
  PRINT_HATCHES,
  scaleLabel,
  SHEET_DEFAULTS,
  type PlanSheets,
  type SheetOptions,
} from "./planSheet";
import { asGltfRoot, flattenForObj, objFrame, texturePng, type ObjUp } from "./sceneExport";

/**
 * Exports (ADR 0013): the choices the export dialog remembers per browser, and turning what the editor
 * gathers into file bytes.
 */

export type ExportFormat = "glb" | "obj" | "png" | "pdf";

export type RenderSizeId = "view" | "hd" | "uhd" | "square";

export const RENDER_SIZES: readonly { id: RenderSizeId; label: string; title: string }[] = [
  { id: "view", label: "View ×2", title: "The 3D view's shape at twice its size" },
  { id: "hd", label: "1920 × 1080", title: "Full HD" },
  { id: "uhd", label: "3840 × 2160", title: "4K" },
  { id: "square", label: "2048 × 2048", title: "Square" },
];

/** A render size in pixels; "view" doubles the 3D view's size (or full HD while it has none). */
export function renderSize(
  id: RenderSizeId,
  view: { width: number; height: number },
): { width: number; height: number } {
  if (id === "hd") return { width: 1920, height: 1080 };
  if (id === "uhd") return { width: 3840, height: 2160 };
  if (id === "square") return { width: 2048, height: 2048 };
  if (view.width < 16 || view.height < 16) return { width: 1920, height: 1080 };
  return { width: Math.round(view.width * 2), height: Math.round(view.height * 2) };
}

export interface ExportSettings {
  readonly format: ExportFormat;
  /** glTF and OBJ. */
  readonly model: {
    readonly levels: "all" | "active";
    readonly roofs: boolean;
    readonly furniture: boolean;
    /** glTF only: light fittings that are on become lights. */
    readonly lights: boolean;
    /** OBJ only. */
    readonly up: ObjUp;
  };
  readonly render: {
    readonly size: RenderSizeId;
    readonly edges: boolean;
    /** Studio light only: no background behind the house. */
    readonly transparent: boolean;
  };
  readonly plan: Omit<SheetOptions, "paper"> & {
    /** Null: the project's units choose (A3 or Tabloid). */
    readonly paper: PaperId | null;
    readonly levels: "all" | "active";
  };
}

export const EXPORT_DEFAULTS: ExportSettings = {
  format: "pdf",
  model: { levels: "all", roofs: true, furniture: true, lights: true, up: "y" },
  render: { size: "view", edges: false, transparent: false },
  plan: { ...SHEET_DEFAULTS, paper: null, levels: "all" },
};

const STORAGE_KEY = "house-studio.export";

const FORMATS: readonly ExportFormat[] = ["glb", "obj", "png", "pdf"];

/** Settings read back, each group merged over the defaults so new choices get theirs. */
export function parseExportSettings(text: string | null): ExportSettings {
  if (!text) return EXPORT_DEFAULTS;
  try {
    const saved = JSON.parse(text) as Partial<ExportSettings>;
    return {
      format: FORMATS.includes(saved.format as ExportFormat) ? saved.format! : EXPORT_DEFAULTS.format,
      model: { ...EXPORT_DEFAULTS.model, ...saved.model },
      render: { ...EXPORT_DEFAULTS.render, ...saved.render },
      plan: { ...EXPORT_DEFAULTS.plan, ...saved.plan },
    };
  } catch {
    return EXPORT_DEFAULTS;
  }
}

export function loadExportSettings(): ExportSettings {
  try {
    return parseExportSettings(localStorage.getItem(STORAGE_KEY));
  } catch {
    return EXPORT_DEFAULTS;
  }
}

export function saveExportSettings(settings: ExportSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private windows may refuse; the choices just aren't remembered.
  }
}

/** What each format's file is called, its type for the save dialog, and what it holds. */
export const EXPORT_FILES: Readonly<
  Record<ExportFormat, { suffix: string; extension: string; mime: string; description: string }>
> = {
  glb: { suffix: "", extension: ".glb", mime: "model/gltf-binary", description: "glTF binary model" },
  obj: { suffix: " (OBJ)", extension: ".zip", mime: "application/zip", description: "OBJ model in a zip" },
  png: { suffix: " render", extension: ".png", mime: "image/png", description: "PNG picture" },
  pdf: { suffix: " plan", extension: ".pdf", mime: "application/pdf", description: "PDF floor plan" },
};

/** A name without the characters file systems refuse, and single spaces. */
const safeName = (name: string) =>
  name
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A safe file name for an export of the project, e.g. "Lake House plan.pdf". */
export function exportFileName(project: string, format: ExportFormat): string {
  const base = safeName(project) || "Untitled house";
  const file = EXPORT_FILES[format];
  return `${base}${file.suffix}${file.extension}`;
}

/** The export tree as a GLB: metres, y up, under a root named after the project. */
export async function encodeGlb(tree: Group, name: string): Promise<Uint8Array> {
  const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  const result = await new GLTFExporter().parseAsync(asGltfRoot(tree, name), {
    binary: true,
    onlyVisible: true,
    maxTextureSize: 2048,
    animations: [],
  });
  return new Uint8Array(result as ArrayBuffer);
}

/** The export tree as a zip of an OBJ, its MTL and its textures as PNG, in metres with y or z up. */
export async function encodeObjZip(tree: Group, name: string, up: ObjUp): Promise<Uint8Array> {
  // The files inside go without spaces: `mtllib` names end at the first one in many readers.
  const base = objName(safeName(name) || "house");
  const flat = flattenForObj(tree, objFrame(up));
  const comment = `${name}: exported by House Studio, metres, ${up} up`;
  const files = writeObj(flat.meshes, flat.materials, { mtlFile: `${base}.mtl`, comment });
  const zip: Zippable = {
    [`${base}.obj`]: strToU8(files.obj),
    [`${base}.mtl`]: strToU8(files.mtl),
  };
  for (const { file, texture } of flat.textures) {
    const png = await texturePng(texture);
    // PNGs are compressed already.
    if (png) zip[file] = [png, { level: 0 }];
  }
  return zipSync(zip, { level: 6 });
}

/** Plan sheets as a PDF: one page per level, in millimetres, content deflated. */
export function encodePlanPdf(
  sheets: PlanSheets,
  project: string,
  units: UnitSystem,
  created = new Date(),
): Uint8Array {
  const doc: PdfDocument = {
    unit: PT_PER_MM,
    title: `${project}: floor plans`,
    subject: `${sheets.pages.map((p) => p.name).join(", ")} at ${scaleLabel(sheets.scale, units)} on ${sheets.paper.label}`,
    creator: "House Studio",
    created,
    patterns: PRINT_HATCHES,
    pages: sheets.pages,
  };
  return writePdf(doc, { deflate: (bytes) => zlibSync(bytes, { level: 6 }) });
}
