# 0013: Exports are written from what the editor already derives: the 3D scene for glTF, OBJ and renders, the plan model for PDF sheets

- **Status:** Proposed
- **Date:** 2026-12-11

## Context

house-studio M3 slice 4 adds exports: glTF, OBJ, a PNG render and a PDF floor plan (MILESTONES M3; PRD P0 "Export: glTF, OBJ, PNG render, PDF floor plan"). The M3 demo ends with a traced, furnished house being exported. Homeowners want a picture and a plan to show a builder; interior designers take the model on to Blender, SketchUp, Twinmotion or Lumion and send clients pictures and plans. The share and export rate is one of the PRD's success metrics.

The document is the source of truth and geometry is derived (ARCHITECTURE §1). Two derived forms already exist: the 3D scene that scene sync builds (closed wall meshes, floors, slabs, ceilings, roofs, stairs, furniture and imported models, with textured materials true to scale, ADRs 0004 to 0012), and the plan model, polygons and polylines in millimetres with a style, which ADR 0003 said would feed PDF export.

What's expensive to change: where exported geometry comes from (and so whether exports match what people see), what coordinate frames and units files are written in (people build pipelines on them), and whether PDF writing takes on a dependency.

## Decision

### Where exports come from

- **3D exports are copied from the scene scene sync built**, the same meshes and materials the 3D view draws, never rebuilt by a second path. A copy is made per export (geometry and materials shared, not cloned), so exporting never disturbs the view.
  - Exports carry **the whole model**: every level, its slabs, floors, ceilings, walls, doors and windows, roofs, stairs, blocks and furniture, whatever the view is hiding. The dialog can leave out roofs, furniture or levels.
  - **Drawing aids never go out:** edge lines, selection outlines, underlays, the grid, the ground and the sky.
  - Imported models must have loaded first; an export waits for them.
- **The PDF plan is laid out from the plan model.** A pure sheet model (`editor/planSheet.ts`) places each level's plan drawing on paper at a scale, with room names and areas, dimensions, a title block, a north arrow and a scale bar, in paper millimetres. The file writer only turns it into PDF.

### Formats

- **glTF 2.0, binary (`.glb`)**, written by Three's `GLTFExporter` (loaded only when exporting; it's already used to convert imports, ADR 0012).
  - Metres, y up, as the glTF spec says, under one root node named after the project. Inside it, one node per level, named after it, then one node per element, named after it ("Wall 3", "Kitchen", "Sofa 2"). Pieces that share geometry share it in the file.
  - Materials keep their library names. Their procedural textures go in as PNG, with `KHR_texture_transform` for their real-world repeat, so they stay true to scale.
  - Light fittings that are on export as `KHR_lights_punctual` point and spot lights, in candela.
- **OBJ, as a `.zip`** with the `.obj`, its `.mtl` and a `textures/` folder of PNGs, written by our own writer in `@keystone/file-io`.
  - Metres. Y up by default (Blender, 3ds Max, Twinmotion, Lumion); z up is a choice in the dialog (SketchUp, Rhino, CAD).
  - One `o` group per element, named "Level / Element". Each material's texture repeat is baked into the UVs, since OBJ can't say it. Colours are written in sRGB.
- **PNG render** from the live renderer: the 3D view's own camera, light, sky and exposure, rendered into the view's canvas at the size chosen, then put back.
  - Sizes: the view's own shape at twice its size (the default), 1920 × 1080, 3840 × 2160, or a square of 2048. The camera's aspect follows the size chosen; the vertical field of view stays.
  - No drawing aids. Edges are a choice (off by default). With the studio light the background can be transparent; with the sun the sky is part of the picture.
- **PDF floor plan**, one page per level, written by our own PDF 1.4 writer in `@keystone/file-io`.
  - Every page has the same scale and the same placement, so storeys line up page to page. The scale is the largest standard one that fits every level on the paper chosen (1:20 to 1:500 metric, 1/2" to 1/16" = 1'-0" imperial), or one picked in the dialog.
  - Paper: A4 to A1 for metric projects (A3 by default), Letter, Tabloid and ANSI C and D for imperial ones (Tabloid by default), turned to fit the plan.
  - Vector paths only: walls cut with their layers hatched (PDF tiling patterns sized in paper millimetres, like the app's screen-sized hatches), door swings, windows, stairs, furniture, roofs overhead dashed, room names and areas, and dimensions. The level below, underlays and the grid are left out.
  - **Print colours and pen widths are fixed** (wall outlines 0.5 mm, hatching and furniture 0.13 mm, and so on), whatever the app's theme.
  - Text is the standard Helvetica (regular and bold), not embedded, in WinAnsi encoding, so the writer needs no font files; characters WinAnsi lacks are written as "?".
  - Content streams are deflated with `fflate`, which the app hands to the writer, so `@keystone/file-io` stays free of dependencies.

### Behaviour

- **Exports aren't document state.** They make no undo step and change nothing in the project. The dialog's choices are remembered per browser.
- Files are saved the way projects are: the browser's save dialog where there is one, otherwise a download. The file name is the project's name and what the file holds: "Lake House plan.pdf", "Lake House render.png", "Lake House.glb", "Lake House (OBJ).zip". Inside the zip the OBJ and MTL are named without spaces ("Lake_House.obj"), since many readers end an `mtllib` name at the first space.

## Alternatives considered

- **Rebuild export geometry straight from the document:** would let exports run without a scene (a server, a worker), but meant a second mesh builder that drifts from what people see. Scene sync is already the derived geometry. A headless scene sync without a viewport stays possible later.
- **Three's `OBJExporter`:** writes no materials, no MTL and no textures, and can't bake texture repeats. The OBJ format is simple enough to write in a few hundred lines that can be unit-tested.
- **jsPDF or pdf-lib for PDF:** both are well tried, but they weigh 100 to 250 KB and we need only paths, two standard fonts, tiling patterns and opacity. A small writer keeps `@keystone/file-io` free of dependencies and is easy to test. It costs us font embedding when room names need scripts WinAnsi lacks (later, with a subsetted font).
- **The browser's print dialog for the plan (`window.print`):** no control over scale (browsers shrink to fit), paper, title block or layers, and not a file to send.
- **The plan as a picture (PNG) or an SVG file:** a picture isn't to scale and blurs when zoomed; SVG doesn't know paper sizes and many people can't open it. PDF is what builders and planners take. Both are easy later from the same sheet model.
- **A PNG from a render target read back:** WebGPU's renderer applies tone mapping and the output colour space only when it draws to the canvas, so a render target would need its own post pass to look like the view. Drawing into the canvas at the export size gives exactly what the view shows.
- **A path-traced still:** that's M5's photo mode (FEATURE-IDEAS 6). The real-time render is what M3 promises.
- **Other formats now (FBX, DAE, STL, USDZ, IFC, DXF):** USDZ comes with AR and DXF with drawing sets in M5, IFC in M4. glTF and OBJ open in every tool people named.

## Consequences

- Easier: one click gives a builder a PDF plan to scale with dimensions, a client a picture, and a designer the model with materials and lights in their own tool. Any later change to how things look in 3D or in the plan reaches exports with no extra work.
- Harder: exports need the editor and its renderer running, so batch or server exports would need a headless scene sync. Our PDF writer must be kept to the spec as features are added (fonts, images, layers).
- Watch: GLB size with many textures (each finish adds a PNG at its painted size); room names in scripts WinAnsi lacks; how Blender, SketchUp, Twinmotion and Lumion read the files (y or z up, `KHR_texture_transform`, light units); whether print pen widths suit real printers.
