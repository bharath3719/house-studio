# PRD: 3D House Builder (`house-studio`)

Status: Draft · Last updated: 2026-12-12

## 1. Vision

Anyone with a house in mind, or a plan on paper, can produce a precise, beautiful, editable 3D house in minutes, and take it all the way to a client-ready presentation without leaving the browser.

## 2. Users and jobs to be done

| User                                                   | Job                                                                          | What they have today                                                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Homeowner** planning a build or renovation (primary) | "Show me what my house / my renovation will look like before I spend money." | Builder's PDF or a photo of a plan; easy planners that can't import it |
| **Interior designer** (primary)                        | "Turn the client's floor plan into a furnished, rendered space fast."        | SketchUp + render plugins, slow manual modeling                        |
| **Small builder / contractor** (secondary in v1)       | "Show buyers the house, get quantities, iterate on layout."                  | Paper plans, expensive desktop CAD                                     |
| **Architect** (secondary)                              | "Quick concept massing and client visuals from early sketches."              | Revit/ArchiCAD: powerful but heavy for early stages                    |

**v1 focus (decided 2026-12-02): homeowners and interior designers.** When a feature trade-off comes up, it goes to whatever serves these two best. Small builders get the same features without dedicated work in v1. Architects come later. Pro-grade foundations (real units, IFC, precision) stay in place so we can move up-market. See Q1.

## 3. Positioning

| Product                                  | Strength                          | Gap we exploit                                                            |
| ---------------------------------------- | --------------------------------- | ------------------------------------------------------------------------- |
| SketchUp                                 | Flexible modeling, huge ecosystem | Not house-aware; walls/doors are manual geometry; rendering needs plugins |
| Chief Architect / Home Designer          | Deep residential features         | Desktop-only, dated UX, steep learning curve, costly                      |
| Planner 5D / Floorplanner / RoomSketcher | Very easy, web-based              | Shallow modeling, weak import, limited precision                          |
| Revit / ArchiCAD                         | Full BIM, industry standard       | Expensive, steep, overkill for homeowners and designers                   |
| Lumion / Twinmotion                      | Stunning visuals                  | Visualization only; need a model from elsewhere                           |

**Our wedge:** import anything → editable parametric house in minutes, with pro-level precision, consumer-level ease, and photoreal visuals in the browser.

## 4. Product pillars

1. **Model:** walls, openings, floors, ceilings, roofs, stairs, levels, rooms. Parametric and precise.
2. **Import:** plans (image, PDF, DXF/DWG), BIM (IFC), 3D models (glTF, OBJ, FBX, STL…). Output is native, editable elements. Details in [IMPORT-PIPELINE.md](IMPORT-PIPELINE.md).
3. **Furnish and finish:** asset library, PBR materials, lighting, sun study.
4. **Visualize:** real-time PBR, photo mode (path traced), walkthroughs, AR/VR.
5. **Document and export:** 2D plans, elevations, sections, dimensions; glTF/OBJ/IFC/DXF/PDF exports; quantities.
6. **Collaborate:** cloud projects, share links, comments, real-time co-editing.

## 5. Features by priority

**P0: MVP (milestones M0 to M3)**

- Wall tool: draw with snapping, angle/length entry, auto-joins (L/T/X), edit thickness/height/alignment; wall types with layers, shown in plan hatches and 3D
- Doors and windows hosted in walls, parametric sizes, type library
- Levels (storeys), floor slabs, ceilings; rooms auto-detected with name and area
- Synced 2D plan view and 3D view; dimensions
- Roofs generated from footprint (gable, hip, shed, flat); stairs (straight, L, U)
- Furniture/fixture library (a parametric starter catalog; glTF, OBJ, FBX and STL models imported as assets), drag and drop with snapping
- PBR materials for walls, floors, surfaces; sun position; interior lights
- Import v1: image/PDF underlay with scale calibration and trace tools (done, M3 slice 1: [ADR 0010](../../../docs/decisions/0010-underlays-and-project-assets.md)); DXF linework with layer mapping (done, M3 slice 2: [ADR 0011](../../../docs/decisions/0011-dxf-drawings-as-underlays.md)); glTF/OBJ/FBX/STL as assets or reference (done, M3 slice 3, with HDRI skies: [ADR 0012](../../../docs/decisions/0012-imported-models-and-hdri-skies.md))
- Undo/redo, autosave, local project files
- Export: glTF, OBJ, PNG render, PDF floor plan (done, M3 slice 4: [ADR 0013](../../../docs/decisions/0013-exports.md))
- Metric and imperial units
- Onboarding (a Start dialog, a first-steps list, Help with every shortcut), sample projects, and crash reports and usage analytics that are opt-in, anonymous and visible (done, M3 slice 5: [ADR 0014](../../../docs/decisions/0014-onboarding-samples-and-telemetry.md))

**P1: differentiation and launch (M4 to M6)**

- Automatic floor-plan recognition from image/PDF with review UI
- IFC import and export; DWG import (route TBD, see Q4)
- Photo mode (path-traced stills), walkthrough video, WebXR / USDZ AR
- Elevations and sections; PDF/DXF drawing sets
- Accounts, cloud projects, version history, share links
- Real-time co-editing, comments pinned in 3D

**P2: later**

- AI layout generation from a brief ("3 bed, 2 bath, ~170 m², open kitchen")
- Cost estimation and bill of materials
- LiDAR import (Apple RoomPlan USDZ), point clouds (E57/LAS/PLY)
- Plugin/extension API, asset marketplace
- Site and landscape tools; daylight and energy analysis

Unscheduled feature ideas (more types and materials behind a click, pre-built houses fitted to a plot, a third-person walk, compound walls, pools and gardens) are kept in [FEATURE-IDEAS.md](FEATURE-IDEAS.md) until they're picked up.

## 6. Quality bar (non-functional)

- **Precision:** stored in millimetres; dimensions exact to 1 mm; no drift from repeated edits.
- **Performance:** 60 fps orbiting a furnished 3-storey house (~2,000 elements, ~500 furniture instances) on a mid-range laptop with integrated GPU. Any edit regenerates affected geometry in under 50 ms.
- **Load:** editor interactive in under 3 s on broadband; typical project opens in under 2 s.
- **Reliability:** autosave every change; no data loss on crash or tab close; every import is a single undo step.
- **Offline:** core modeling works offline (local-first).
- **Privacy:** uploaded plans and projects are private by default; never used for training without explicit opt-in. Usage analytics and crash reports are shared only once switched on, never carry names, files or plans, and the app shows exactly what it sends.
- **Accessibility:** full keyboard operation of tools and panels; WCAG AA for UI chrome.

## 7. Success metrics

| Metric                                            | Target                     |
| ------------------------------------------------- | -------------------------- |
| Time to first 3D house, from blank                | < 10 min for a new user    |
| Time to corrected 3D house, from an imported plan | < 3 min (M4)               |
| Auto-recognition: walls correct before review     | ≥ 90% on our benchmark set |
| Week-4 retention of activated users               | ≥ 30%                      |
| Share/export rate per active project              | ≥ 40%                      |

## 8. Out of scope for v1

Structural engineering calculations, MEP (plumbing, electrical, HVAC) design, permit-grade construction documents, full BIM authoring, and multi-building site planning.

## 9. Open questions

| #   | Question                                                                                       | Recommendation / decision                                                                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Primary v1 user: prosumer (homeowners, designers, small builders) or professional architects?  | **Decided 2026-12-02:** homeowners and interior designers first; pro-grade foundations kept                                                                                            |
| Q2  | Platform: web-first or desktop-first?                                                          | Web-first, Tauri desktop shell later ([ADR 0002](../../../docs/decisions/0002-web-first-typescript-threejs.md))                                                                        |
| Q3  | Business model?                                                                                | Freemium: free modeling; paid imports (auto-recognition), photo mode, pro exports, collaboration                                                                                       |
| Q4  | DWG route: commercial ODA SDK, GPL LibreDWG as an isolated server-side converter, or DXF-only? | DXF in MVP; decide before M4 with a licensing review                                                                                                                                   |
| Q5  | Furniture/asset library source?                                                                | Own starter set (built as a parametric catalog, [ADR 0008](../../../docs/decisions/0008-furniture-from-a-parametric-catalog.md)) + licensed packs + user uploads; brand catalogs later |
| Q6  | Final product name?                                                                            | Decide before private beta                                                                                                                                                             |
| Q7  | Default units by region?                                                                       | Auto from locale, switchable per project                                                                                                                                               |
| Q8  | Where is the private beta hosted?                                                              | **Decided 2026-12-12:** Cloudflare Pages, as a static site. Nothing deployed yet: M4 went first, and the beta starts when it's called for                                              |
