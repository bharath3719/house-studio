# Portfolio roadmap

Last updated: 2026-12-18

## Now

- **house-studio: M0 Foundations done (2026-12-02).** Monorepo, editor shell, WebGPU viewport, document store with undo/redo and autosave, `.hsproj` files. See [Milestones](../products/house-studio/docs/MILESTONES.md).
- **house-studio: M1 Core modeling done (2026-12-06).** Slice 1, walls, done (2026-12-02): wall tool with snapping, guides and typed lengths; L/T/X joins; move and reshape with joins kept. `@keystone/geometry` exists. Slice 2, doors and windows, done (2026-12-04): a starter library of 7 types, real holes in walls, placement by snapping or typed gaps, and openings that follow their walls. Slice 3, rooms, slabs and levels, done (2026-12-04): rooms traced from the walls that keep their names through edits, floors, slabs and ceilings, and levels to stack storeys. Slice 4, plan view and dimensions, done (2026-12-05): a 2D plan cut at 1.2 m with door swings and window symbols, every tool working in it, plan, 3D or both side by side, and dimensions that stay attached to walls and openings ([ADR 0003](decisions/0003-plan-view-svg-from-plan-model.md)). Close-out, wall types with layers, done (2026-12-05): layered types as document entities with a starter library, layer editing that changes every wall of a type, per-wall variants, exterior sides, hatched layers in the plan and layered faces in 3D ([ADR 0004](decisions/0004-wall-types-in-the-document.md)).
  Demo run, done (2026-12-06): a 2-storey, 3-bedroom house with 11 named rooms, 10 doors and 16 windows in 7.4 minutes, driven by Claude in the real editor; 118 actions when scripted as an e2e test, so roughly 8 to 12 minutes for a person who knows the tools (not yet timed with one). The run led to three fixes: points on walls snap to round distances with a live readout, a wall drawn across another joins it, and double-clicking a room label renames it ([Milestones](../products/house-studio/docs/MILESTONES.md#demo-run--2026-12-06)).
- **house-studio: M2 Roofs, stairs, furnishing, materials done (2026-12-10).** Slice 1, roofs, done (2026-12-06): a roof tool that covers a house's footprint in hip, gable, shed or flat, with pitch, overhang and any edge as a slope or a gable; roofs follow their walls; gable ends are filled in the walls' finishes; roofs show dashed in the plan and can be hidden. Shaped by a weighted straight skeleton in `@keystone/geometry`, with no WASM yet ([ADR 0005](decisions/0005-roofs-from-footprints-by-weighted-skeleton.md)). Slice 2, stairs and slab openings, done (2026-12-07): a stair tool for straight, L and U stairs that climb to the floor above, with risers fitted to the height and warnings past comfortable limits. Each stair cuts its opening in the floor above, in 3D and in the plan. Polygon booleans (Clipper2) and triangulation with holes (earcut) joined `@keystone/geometry`, still with no WASM ([ADR 0006](decisions/0006-stairs-and-slab-openings.md)). Slice 3, materials, done (2026-12-07): materials as document entities with a starter library of paints, tiles, woods, stones, metals and roof coverings; finishes on wall faces, room floors, ceilings and walls, roof coverings and stair treads, picked from a swatch grid behind a click or painted with a paint tool; textures drawn in the browser with world-scale UVs, so nothing is downloaded ([ADR 0007](decisions/0007-materials-and-finishes.md)). Between slices (2026-12-07): the tool rail opens into a library of every wall, door, window, roof and stair type, and W, A, S and D (with Q and E) move the view in 3D and the plan; the wall, door and stair keys moved to L, O and T. Slice 4, furnishing, done (2026-12-09): a furniture tool with a searchable catalog of 34 pieces for every room, placed by a click or by dragging a card onto the plan or 3D, that stand against walls and slide into corners; pieces resize without stretching, take any material in two named finishes, and show in the plan. The pieces are parametric code rather than model files, so nothing is downloaded; imported glTF models join in M3 ([ADR 0008](decisions/0008-furniture-from-a-parametric-catalog.md)). Slice 5, lighting, done (2026-12-09): the project has a site and a moment; the 3D view can show its sun (NOAA position, physical light with an adapting exposure), a procedural Preetham sky with clouds and an environment rendered from it, and fitted shadows; a sun bar drags the time through the day; light fittings in the catalog (ceiling, pendant, downlight, wall, table and floor lamps) light rooms at dusk and hang from their room's ceiling; the plan has a north arrow. Nothing is downloaded; user HDRI files come with M3 assets ([ADR 0009](decisions/0009-lighting-sun-sky-and-light-fittings.md)).
  Demo run, done (2026-12-10): the M1 house made a home with a U stair, a hip roof, finishes in nine rooms, 37 pieces of furniture and a light in every room, seen in London's evening sun and at night with its lamps on. It took 12.3 minutes driven by Claude in the built-in browser, about 5 of them driving and the rest fixing what the run found; 151 actions when scripted as an e2e test. The fixes:
  - room labels in 3D show only while their room is in sight;
  - slab edges take the finish of the wall below;
  - furniture lines up beside pieces along a wall, never overlapping them or leaving the wall;
  - in a corner, Space picks the wall a piece backs onto;
  - U stairs turn at least half way up;
  - two panel layouts no longer jump under the pointer.

  See the [Milestones](../products/house-studio/docs/MILESTONES.md#demo-run--2026-12-10).

- **house-studio: M3 Import v1 and exports done (2026-12-12): the MVP.** Slice 1, underlays and tracing, done (2026-12-10): a plan photo, scan or PDF page dropped on the plan becomes an underlay on its level. Two clicks and a typed length set its scale; two more straighten or move it. The wall tool then snaps to the walls drawn in it (corners, junctions, ends and their thickness), found in its pixels with no ML. Pictures are kept as content-addressed assets beside the document and inside `.hsproj` files, and pdf.js renders PDF pages ([ADR 0010](decisions/0010-underlays-and-project-assets.md)). Slice 2, DXF import, done (2026-12-11): a DXF becomes an underlay in its own units, drawn exactly in the plan and 3D, with its layers listed to hide and to mark as walls, doors or windows (guessed from their names and remembered). The wall tool snaps exactly to its walls and lines, and Make walls builds its walls, doors and windows in one undo step. `@keystone/file-io` exists, with an ASCII DXF reader ([ADR 0011](decisions/0011-dxf-drawings-as-underlays.md)). Slice 3, imported models and HDRI skies, done (2026-12-11): glTF/GLB, OBJ with its MTL, FBX and STL files dropped or imported become pieces of furniture, converted once to a GLB asset, with their outline in the plan, a card under Imported in the catalog, a finish slot per material, and units and up axis fixable in the panel; anything over 5 m is reference geometry placed at its file's coordinates. A Radiance or OpenEXR panorama becomes the sky: its own sun casts the shadows, turned with the picture, at physical light levels ([ADR 0012](decisions/0012-imported-models-and-hdri-skies.md)). Slice 4, exports, done (2026-12-11): Export (Ctrl+E) makes a PDF floor plan with a page per level at one standard scale on ISO or US paper, with layers hatched, room names and areas, dimensions, a north arrow and a title strip; a PNG of the 3D view at up to 4K; a GLB in metres with levels and elements by name, materials to scale and lamps as lights; and an OBJ zip with its MTL and textures, y or z up. Our own PDF and OBJ writers joined `@keystone/file-io` ([ADR 0013](decisions/0013-exports.md)). Slice 5, onboarding, samples, crash reports and analytics, done (2026-12-11): a Start dialog on a first visit offers drawing, tracing, opening a file or one of two samples (the Family house and a City flat), each opened in one undo step; a first-steps card ticks off six steps to a first house from the document; Help (?) has every shortcut and a Privacy tab. Crash reports are kept in the browser, scrubbed, with a recovery screen when the project can't be shown. Usage analytics are off until turned on, from a fixed vocabulary, and the Privacy tab shows exactly what would be sent; no build sends anything until the M6 API exists. `@keystone/telemetry` exists ([ADR 0014](decisions/0014-onboarding-samples-and-telemetry.md)). See the [Milestones](../products/house-studio/docs/MILESTONES.md#slice-5-onboarding-samples-crash-reports-and-analytics--2026-12-11).
  Design pass, done (2026-12-11): the editor no longer looks generated. Neutral greys with one accent, the platform's UI face, labels instead of paragraphs, a status line that gives the next step with its keys, rare commands in a main menu, and delete as a quiet icon. The rules for every product are in [docs/DESIGN.md](DESIGN.md).
  Demo run, done (2026-12-12): a 1950 USDA farmhouse plan, a public-domain scan, traced into a house of 11 walls, four named rooms, 5 doors and 13 windows under a gable roof, furnished with 31 pieces and a light in each room, then exported as a PDF plan, a PNG render, a GLB and an OBJ. Scripted as an e2e test it takes 149 actions, about 10 to 15 minutes for a person who knows the tools, so the 10-minute target holds only at the quick end (not yet timed with a person). The fixes all make tracing join up:
  - traced corners near junctions and a wall's middle are found to a fraction of a pixel;
  - traced walls come out square on a skewed scan;
  - partitions traced up to a wall join it, whether the ink stops short of it or runs past it;
  - Set scale snaps to the walls' outside faces, where plans give their sizes.

  See the [Milestones](../products/house-studio/docs/MILESTONES.md#demo-run--2026-12-12).

- **house-studio: M4 Import v2, automatic recognition, in progress.** Slice 1, Find walls, done (2026-12-12). A scanned or photographed plan with its scale set gets its walls, doors and windows found in the browser in a second or two, with no model and no server. They're found by image analysis in a Web Worker. They're drawn over the picture for review, with unsure ones flagged, and a click leaves any out. Make walls builds the rest as one undo step, squared to the plan with the picture turned to match.
  - On the M3 demo's scan it finds 96% of the walls and every door and window. A benchmark in CI holds it there ([ADR 0015](decisions/0015-floor-plan-recognition-in-the-browser.md)).
  - See the [Milestones](../products/house-studio/docs/MILESTONES.md#slice-1-find-walls--2026-12-12).

  Slice 2, benchmark plans and walls drawn hollow, done (2026-12-14). The benchmark grew to five USDA plan sheets from 1950 to 1976, with ground truth for 88 walls and 83 doors and windows. Three of them draw walls as two lines, and recognition found none of their walls; now it fills those walls in and reads them.
  - Across the five plans, 82% of walls are found: 96 to 100% on the two drawn solid, 64 to 75% on the three drawn hollow. Doors and windows in hollow walls are read much less well, mostly because annotation close to the walls reads as door swings.
  - See the [Milestones](../products/house-studio/docs/MILESTONES.md#slice-2-benchmark-plans-and-walls-drawn-hollow--2026-12-14).

  Slice 3, the hollow plans read better, done (2026-12-17). Walls at 45° are found (7184's bay). A door's swing must fit a circle about its hinge, and doors drawn opened part way are read. Windows drawn between a hollow wall's faces are left open and read, split at their mullions.
  - Across the five plans, 85% of walls are found: 96 to 100% on the two drawn solid, 71 to 83% on the three drawn hollow, whose wall precision rose from 35–60% to 65–77%.
  - In the hollow plans about half the doors and windows are found, and 35 to 44% of what's read as one is right (6 to 21% before).
  - See the [Milestones](../products/house-studio/docs/MILESTONES.md#slice-3-the-hollow-plans-read-better--2026-12-17).

  Slice 4, the hollow plans to 90%, done (2026-12-18). Hollow walls are carried across the annotation that breaks them (dimension dots, leaders, a dimension's lines between the faces) and along closet linings drawn against them. Doors drawn opened 45° or with a swing broken by a label are read, hatching isn't, and casement sashes swung open are one window.
  - Across the five plans, 97% of walls are found (85% before), which meets M4's ≥ 90% target on the benchmark: 96 to 100% on the solid plans, 93 to 100% on the hollow ones.
  - In the hollow plans 32 of 53 doors and windows are found (26 before), and 40 to 57% of what's read as one is right.
  - See the [Milestones](../products/house-studio/docs/MILESTONES.md#slice-4-the-hollow-plans-to-90--2026-12-18).

  Slice 5, the scale and room names from the drawing, done (2026-12-18). Find walls reads a plan's lettering in the browser, with no OCR library. It matches characters against single-stroke capitals and digits, and reads whole lines as dimensions or as room names from a plan's vocabulary ([ADR 0016](decisions/0016-reading-room-names-and-scale-from-a-plans-lettering.md)).
  - With no scale set, the scale is the one most dimension strings agree on, measured along their dimension lines, set as an undo step of its own. Set scale is only needed where too few agree.
  - Room names are reviewed with the walls, and Make walls names the rooms they enclose ("Bedroom 1", "Bedroom 2"). Found walls that stop within a wall's thickness of another now join it, so more rooms close.
  - Across the five plans, 43 of 50 room names are read with one wrong, and the scale is read on four within 2.2%; the fifth letters too few dimensions and asks for Set scale.
  - Names only reach rooms that close, and on the hollow plans few do yet.
  - See the [Milestones](../products/house-studio/docs/MILESTONES.md#slice-5-the-scale-and-room-names-from-the-drawing--2026-12-18).

- **Next action:** M4 slice 6: quick fixes in the review (join, extend, split), so the rooms of a found plan close and take their names. Then:
  - more of the hollow plans' doors and windows (windows drawn as one line, sliding doors);
  - IFC.

  The private beta waits until it's called for. Hosting is chosen (Cloudflare Pages, static), but nothing is deployed. Friction left from the three demo runs is listed in the milestones.

- Open decisions in [the PRD](../products/house-studio/docs/PRD.md#open-questions) still don't block M1.

## Next

- **house-studio private beta** of the MVP (M1 to M3): draw or import a floor plan, get a 3D house, furnish it, render it, export it. Hosted on Cloudflare Pages when it starts; still to decide: who is invited, and a timed run of the M3 demo by a person.
- **Shared foundation** extracted as it emerges: `@keystone/ui`, `@keystone/engine-3d`, `@keystone/geometry`, `@keystone/file-io`, `@keystone/doc-model`, `@keystone/telemetry`.

## Later

- house-studio M4's remaining slices (recognition quality and review tools, IFC, DWG), M5 (presentation and drawings), M6 (cloud and collaboration, public launch).
- Product #2, picked from [IDEAS.md](IDEAS.md).

## Shared foundation map

Which shared packages each product is expected to use. Add a column per product.

| Package               | Exists | house-studio |
| --------------------- | ------ | ------------ |
| `@keystone/ui`        | ✔ M0   | ✔            |
| `@keystone/engine-3d` | ✔ M0   | ✔            |
| `@keystone/doc-model` | ✔ M0   | ✔            |
| `@keystone/geometry`  | ✔ M1   | ✔            |
| `@keystone/file-io`   | ✔ M3   | ✔            |
| `@keystone/telemetry` | ✔ M3   | ✔            |
| `@keystone/auth`      | M6     | M6           |
