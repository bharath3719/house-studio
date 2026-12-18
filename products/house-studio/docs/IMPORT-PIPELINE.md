# Import pipeline: `house-studio`

Status: Draft · Last updated: 2026-12-18

## 1. Goal

**Any input becomes an editable native model.** Where we can understand the file (plans, CAD, BIM), we produce real walls, openings, slabs and rooms, not a frozen mesh. Where we can't (arbitrary 3D models), we keep it as a placeable asset or a reference to trace over.

## 2. Pipeline stages

```
 Detect ──▶ Parse ──▶ Normalize ──▶ Interpret ──▶ Review ──▶ Commit
 sniff       format     units, axes,   semantics:      user checks    native elements,
 bytes       parser     scale, origin  walls, doors,   with confidence one undo step
 + ext       (worker)                  rooms, assets   highlights
```

- **Detect:** sniff magic bytes plus extension; never trust the extension alone.
- **Parse:** format-specific parser in a Web Worker (or server-side for heavy or licensed formats), streaming with progress and cancel.
- **Normalize:** convert to millimetres, Z-up, sensible origin; read declared units (DXF `$INSUNITS`, IFC unit assignments, glTF metres) or ask the user to calibrate.
- **Interpret:** map content to native elements with a confidence score per element.
- **Review:** overlay results on the source; low-confidence items highlighted; quick fix tools (retype, merge, split, delete, redraw).
- **Commit:** a single command, so one undo removes the whole import.

## 3. Format matrix

| Format                           | What it gives us                                     | How we read it                                                                                               | Result                                                                                                                             | Phase                                  |
| -------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **JPG / PNG / WebP / HEIC**      | Raster floor plan, scan or phone photo               | Underlay + calibration (M3); ML recognition (M4)                                                             | Underlay → traced or auto-recognized walls, openings, rooms                                                                        | M3 / M4                                |
| **PDF**                          | Vector or scanned plans                              | pdf.js: vector path extraction; raster fallback to ML                                                        | Vector: linework → walls. Scanned: same as image                                                                                   | M3 / M4                                |
| **DXF**                          | 2D/3D CAD linework, layers, blocks                   | Open-spec parser in worker                                                                                   | Layers as underlay; layer mapping → walls/doors/windows; blocks → assets                                                           | M3                                     |
| **DWG**                          | AutoCAD native                                       | Options: ODA Drawings SDK (commercial), LibreDWG (GPL, isolated server-side converter), or ask users for DXF | Converted to DXF path                                                                                                              | M4+ (needs licensing decision, PRD Q4) |
| **IFC 2x3 / 4.x**                | Full BIM semantics                                   | web-ifc (WASM)                                                                                               | IfcWall → Wall, IfcDoor/IfcWindow → Opening, IfcSlab → Slab, IfcSpace → Room, IfcBuildingStorey → Level; unmapped → reference mesh | M4                                     |
| **glTF / GLB**                   | Meshes with PBR materials                            | Three.js GLTFLoader (+ Draco/meshopt; KTX2 not yet)                                                          | Asset (furniture) or reference geometry                                                                                            | M3 (done)                              |
| **OBJ (+MTL), FBX, STL**         | Meshes                                               | Three.js loaders                                                                                             | Asset or reference                                                                                                                 | M3 (done)                              |
| **HDR / EXR panoramas**          | Sky photographs                                      | Own RGBE reader; Three.js EXRLoader                                                                          | The sky, its sun and its light                                                                                                     | M3 (done)                              |
| **DAE, 3DS, PLY, others**        | Meshes                                               | assimp compiled to WASM                                                                                      | Asset or reference                                                                                                                 | Later                                  |
| **SketchUp SKP**                 | Groups, components, materials                        | SketchUp SDK (check licence terms), server-side                                                              | Mesh + component structure; optional wall inference                                                                                | Later                                  |
| **Revit RVT**                    | Not openly readable                                  | Ask users to export IFC                                                                                      | Via IFC                                                                                                                            | —                                      |
| **USDZ (Apple RoomPlan)**        | LiDAR room scans with semantic walls, doors, windows | USD parsing                                                                                                  | Native walls and openings; ideal for renovations                                                                                   | P2                                     |
| **Point clouds E57 / LAS / PLY** | Raw scans                                            | Streaming octree viewer; plane fitting                                                                       | Reference cloud + assisted wall fitting                                                                                            | P2                                     |

## 4. Floor-plan recognition (the differentiator, M4)

Turns an image or scanned PDF into walls, doors, windows and rooms.

1. **Preprocess:** deskew, perspective-correct phone photos, denoise, binarize, crop to the plan area.
2. **Segment and detect:** a segmentation model for walls, doors, windows and room regions; an object detector for symbols (door swings, stairs, sanitary fixtures, kitchen units).
3. **Read text:** OCR for dimension strings and room labels. A vision-language model (e.g. Claude) as a second pass to read awkward labels, interpret dimension chains and sanity-check the overall layout.
4. **Infer scale:** from recognized dimensions (solve for px→mm across several dimensions, reject outliers), or the user clicks two points and enters a known length.
5. **Vectorize:** skeletonize wall masks into centerlines with thickness; regularize (snap to orthogonal and dominant angles, merge collinear segments, close small gaps).
6. **Build the model:** wall graph → joins → room faces; place openings on host walls with widths from detections; carry over room names from OCR.
7. **Score:** confidence per element plus an overall score; low-confidence areas flagged for review.

**Data and models**

- Start from published approaches and public datasets (CubiCasa5K, R2V, RPLAN). **Check each dataset's licence for commercial use before training on it.**
- Fine-tune on our own data, collected only with explicit user opt-in.
- Serve via ONNX on a GPU service first; consider ONNX Runtime Web (WebGPU) in the browser later for privacy and offline use.

**Status (2026-12-18):** the first version runs in the browser, with no model and no server ([ADR 0015](../../../docs/decisions/0015-floor-plan-recognition-in-the-browser.md), [ADR 0016](../../../docs/decisions/0016-reading-room-names-and-scale-from-a-plans-lettering.md), M4 slices 1 to 5). It covers steps 1 and 3 to 7 for drawn plans by classical image analysis, in a Web Worker:

- Thick ink is kept, and walls drawn hollow (two lines a wall's thickness apart) are filled in, leaving windows drawn between their faces open, then read into bands along the drawing's two directions and at 45° to them. The scan's skew is found from their edges, and the walls come out squared to the plan with the picture turned to match.
- Bands join across door swings (whose ink must fit a circle about the hinge) and window lines, and carry to the walls they meet. The heaviest drawing of joined walls is the plan, with the groups within a door leaf of it.
- Lettering is read with no OCR library: characters are matched against single-stroke capitals and digits, and whole lines are read as dimensions or as words from a plan's vocabulary. The scale is the one most dimension strings agree on, measured along their dimension lines; room names come from the vocabulary's phrases.
- Every wall, opening and room name has a confidence. Find walls, in the Underlay panel, reads the scale first if it isn't set and shows them for review: unsure ones are flagged, and a click leaves any out. Make walls builds the rest with the builder DXF drawings use, joins ends that stop within a wall's thickness of another, and names the rooms they enclose.
- Not yet: a vision-language second pass for awkward lettering, lettering in other languages or at other angles, symbols (stairs, fixtures), walls at other angles and curved walls, phone-photo correction, and vector PDF linework. A segmentation model can replace the band finding later behind the same output and review.

**Benchmark (tracked in CI)**

- Wall IoU and centerline accuracy; door/window precision and recall; room count and area error (%); time from upload to corrected model.
- Target: ≥ 90% of walls correct before review on typical residential plans.
- Now: five USDA plan sheets (1950 to 1976), two with walls drawn solid and three hollow, each with hand-drawn ground truth (`apps/web/e2e/fixtures/*.truth.json`), scored by `apps/web/benchmark/recognition.test.ts`: walls found and wall precision (by length within 65 mm), door and window recall and precision. It fails under floors set just below each plan's scores. 97% of walls are found across them: 96 to 100% on the solid plans, 93 to 100% on the hollow ones, where about 60% of the doors and windows are found and 40 to 57% of what's read as one is right.

## 5. Manual-assisted import (M3, ships before ML)

Robust, always-available path that also becomes the correction tool for M4:

- Place an image/PDF/DXF as an **underlay** on a level, set opacity, rotate, and **calibrate scale** with two points and a known length.
- **Trace tools** snap to underlay edges and DXF linework: click along walls, auto-detect thickness from parallel lines.
- **DXF layer mapping:** "layer A-WALL → walls, A-DOOR → doors", remembered per user.

**Status (2026-12-10):** image and PDF underlays, calibration and tracing are in ([ADR 0010](../../../docs/decisions/0010-underlays-and-project-assets.md), M3 slice 1):

- Pictures are kept as content-addressed assets beside the document and in `.hsproj` files.
- A PDF page is rendered once at 300 dpi and keeps its paper size, so its drawing scale can be typed.
- Set scale (two clicks and a typed length), Straighten and Move calibrate an underlay.
- The wall tool snaps to the drawn walls' corners, junctions, ends and centrelines, found in the picture's pixels with the drawn thickness shown. Hollow walls drawn as two lines count.
- HEIC and TIFF are refused for now, since browsers can't decode them.
- This path is a direct editor command, not yet an `Importer` (§7), and runs on the main thread.

**Status (2026-12-11):** DXF import is in ([ADR 0011](../../../docs/decisions/0011-dxf-drawings-as-underlays.md), M3 slice 2):

- A DXF is kept as it is, as an asset, and shown by an underlay in its own units (from `$INSUNITS`, or guessed from its size and fixed in the panel). Drawings in the same coordinates line up with each other.
- Generic parsing is in `@keystone/file-io` (ASCII DXF; binary DXF is refused with a reason). Parsing runs on the main thread when a drawing is imported or first shown.
- Layers can be hidden, and each can be marked as drawing walls, doors or windows. Roles are guessed from layer names (AIA names and plain words in several languages) and the ones chosen are remembered per browser.
- The wall tool snaps exactly to the walls found in the linework (centreline corners, ends, centrelines, with their thickness) and to the drawing's points, crossings and lines.
- **Make walls** builds the walls found on the wall layers, with their doors and windows, on the underlay's level as one undo step.
- Blocks aren't turned into assets yet (furniture comes with slice 3's model import).

**Status (2026-12-11):** 3D models and HDRI skies are in ([ADR 0012](../../../docs/decisions/0012-imported-models-and-hdri-skies.md), M3 slice 3):

- glTF/GLB, OBJ with its MTL, FBX and STL are read with Three's loaders, loaded only for an import, with the files dropped or picked together, and converted once to a GLB asset in the file's own units and axes. Units come from the file or are guessed from the size; the up axis from the format. Both can be fixed in the panel.
- A `Model` entity keeps what was measured (box, outline from above, materials), and its pieces are furniture: snapped against walls, or, for reference geometry over 5 m, placed at the file's coordinates.
- `.hdr` and `.exr` panoramas are kept as RGBE, at most 2048 px wide, and become the sky, their sun found in them.
- Files are told apart by their first bytes (binary STL by its length); a lone MTL or a picture that isn't a panorama is refused with a reason. This path is a direct editor command too, on the main thread.

## 6. Large files, safety and privacy

- Parsers run in Web Workers; heavy or licensed conversions run server-side in isolated, resource-limited containers.
- Validate size and type; enforce memory budgets; stream where possible; files above a threshold go server-side.
- Uploaded files are private, encrypted at rest, deletable by the user, and never used for training without opt-in.

## 7. Importer interface

```ts
interface Importer {
  id: string; // "dxf", "ifc", "floorplan-raster"
  extensions: string[];
  sniff(head: Uint8Array): boolean; // magic-byte check
  parse(file: Blob, ctx: ImportContext): Promise<ImportResult>;
}

interface ImportContext {
  targetLevel: string;
  units?: Units; // user override
  signal: AbortSignal;
  progress(fraction: number, label?: string): void;
}

interface ImportResult {
  elements: DraftElement[]; // native elements, each with confidence 0..1
  underlays: Underlay[]; // images / linework for tracing
  assets: AssetRef[]; // meshes kept as furniture or reference
  detectedUnits: Units | null;
  warnings: ImportWarning[];
}
```

Importers live in `@keystone/file-io` when generic (glTF, OBJ, DXF parsing) and in `house-studio` when they interpret house semantics (DXF layers → walls, IFC → native, floor-plan recognition).
