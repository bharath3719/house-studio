# Architecture: `house-studio`

Status: Draft · Last updated: 2026-12-18 · Stack per [ADR 0002](../../../docs/decisions/0002-web-first-typescript-threejs.md) · Plan view per [ADR 0003](../../../docs/decisions/0003-plan-view-svg-from-plan-model.md) · Wall types per [ADR 0004](../../../docs/decisions/0004-wall-types-in-the-document.md) · Roofs per [ADR 0005](../../../docs/decisions/0005-roofs-from-footprints-by-weighted-skeleton.md) · Stairs per [ADR 0006](../../../docs/decisions/0006-stairs-and-slab-openings.md) · Materials per [ADR 0007](../../../docs/decisions/0007-materials-and-finishes.md) · Furniture per [ADR 0008](../../../docs/decisions/0008-furniture-from-a-parametric-catalog.md) · Lighting per [ADR 0009](../../../docs/decisions/0009-lighting-sun-sky-and-light-fittings.md) · Underlays and assets per [ADR 0010](../../../docs/decisions/0010-underlays-and-project-assets.md) · DXF drawings per [ADR 0011](../../../docs/decisions/0011-dxf-drawings-as-underlays.md) · Imported models and HDRI skies per [ADR 0012](../../../docs/decisions/0012-imported-models-and-hdri-skies.md) · Exports per [ADR 0013](../../../docs/decisions/0013-exports.md) · Onboarding, samples and telemetry per [ADR 0014](../../../docs/decisions/0014-onboarding-samples-and-telemetry.md) · Floor-plan recognition per [ADR 0015](../../../docs/decisions/0015-floor-plan-recognition-in-the-browser.md) · Reading lettering per [ADR 0016](../../../docs/decisions/0016-reading-room-names-and-scale-from-a-plans-lettering.md)

## 1. The one rule

**The parametric document is the source of truth. Geometry is derived and disposable. Renderers are views.**

Users edit _intent_ (a wall from A to B, 200 mm thick, 2.7 m high, with a 900 mm door at 1.2 m). Meshes, 2D drawings, quantities and exports are all computed from that intent. This keeps edits exact, makes undo trivial, keeps files small, and makes collaboration possible.

## 2. System overview

```
┌──────────────────────────── Browser (later also Tauri shell) ─────────────────────────────┐
│                                                                                            │
│  UI (React)  ──commands──▶  Document store  ──change events──▶  Dependency graph            │
│  panels, tools,             (normalized entities,               (what must regenerate)      │
│  inspectors                  undo/redo, autosave)                       │                   │
│      ▲                              ▲                                   ▼                   │
│      │                              │ draft elements          Geometry workers (WASM)      │
│      │                              │                         Clipper2 · Manifold · earcut │
│  Viewports ◀── scene sync ◀─────────┼──────────────── meshes / 2D linework ◀────┘          │
│  3D (Three.js WebGPU/WebGL2)        │                                                      │
│  2D plan (SVG from a plan model)    │                                                      │
│                                     │                                                      │
│  Import workers ── parse/normalize ─┘   Local storage: OPFS / IndexedDB (local-first)      │
└──────────────────────────────────────┬─────────────────────────────────────────────────────┘
                                       │ sync (M6: Yjs CRDT over WebSocket)
┌──────────────────────────────────────┴─────────────────────────────────────────────────────┐
│ Backend (M3+ minimal, M6 full): API (TypeScript) · Auth · Projects & versions · Asset library│
│ Import job queue · Recognizer service (Python, GPU, ONNX) · Postgres · S3-compatible storage │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. Document model

Flat, normalized, ID-keyed entities. No array-index references, so the same layout works with a CRDT later.

- **Units:** lengths in millimetres (numbers), angles in radians, Z-up in the model (converted to Three's Y-up at the render boundary).
- **Hierarchy:** `Project → Building → Level → Elements`. Elements reference their level by ID. (M1 has no `Building` yet: levels belong to the project.)
- **Element types:** `Wall`, `Opening` (door/window, hosted by a wall), `Slab` (floor), `Ceiling`, `Roof`, `Stair`, `Column`, `Beam`, `Room` (derived, user-annotatable), `Furniture` (a catalog piece, or a piece of an imported `Model`), `Dimension`, `Label`, `Underlay` (imported image/linework for tracing).
- **Types and styles:** `WallType` (layers: e.g. plaster + brick + insulation), `OpeningType`, `Material`. Elements reference types, so changing a type updates every instance. `WallType` is a document entity (`domain/wallTypes.ts`): a name and layers listed exterior first, each a material id and a thickness. A starter library lives in code and a library type is copied into the document when first used, so documents never depend on the code's library. A wall's `thickness` always equals its type's total: the editor keeps them in step (the `keepWallTypes` commit hook), and typing a different thickness gives the wall a variant type with its thickest layer resized. Today `OpeningType` is a built-in starter library in code (`domain/openingTypes.ts`) that sets an opening's look and default size; the size itself lives on each opening. `Material` is a document entity too (`domain/materials.ts`): name, category, colour, roughness, metalness, a pattern with its unit size, joints and tone variation, and a plan hatch. A starter library is copied in on first use by the `keepMaterials` commit hook, which runs last. Walls, rooms, roofs, stairs and furniture carry an optional `finishes` map from a slot (a wall's `left`/`right` face; a room's `floor`, `ceiling`, `walls`; a roof's `covering`; a stair's `treads`; a piece's `main` and `trim`) to a material id; unset slots show a default. A wall face takes its own finish, else the wall finish of the room it faces, else its type's outer layer.

```jsonc
{
  "id": "level-ground", "kind": "Level", "name": "Ground floor",
  "elevation": 0, "height": 2900, "slabThickness": 200
}
{
  "id": "wall_8f2c", "kind": "Wall", "name": "Wall 1", "level": "level-ground",
  "start": [0, 0], "end": [6000, 0], "typeId": "walltype-brick-cavity",
  "thickness": 315, "height": 2700, "justify": "center", "flipped": false
}
{
  "id": "walltype-brick-cavity", "kind": "WallType", "name": "Brick cavity wall",
  "layers": [
    { "material": "brick", "thickness": 100 }, { "material": "air", "thickness": 50 },
    { "material": "insulation", "thickness": 50 }, { "material": "block", "thickness": 100 },
    { "material": "plaster", "thickness": 15 }
  ]
}
{
  "id": "open_1a9d", "kind": "Opening", "name": "Door 1", "host": "wall_8f2c",
  "typeId": "door-single", "offset": 1200, "width": 900, "height": 2100, "sill": 0,
  "hinge": "start", "side": "right"
}
{
  "id": "room_4b1e", "kind": "Room", "name": "Living", "level": "level-ground",
  "point": [3000, 2000], "ceilingHeight": 2700
}
{
  "id": "dim_7c30", "kind": "Dimension", "level": "level-ground",
  "start": [-100, -100], "end": [6100, -100], "angle": 0, "offset": -800,
  "startAnchor": { "kind": "corner", "wall": "wall_8f2c", "corner": "rightStart" },
  "endAnchor": { "kind": "corner", "wall": "wall_8f2c", "corner": "rightEnd" }
}
```

These are what M1 stores today (schema v6). `start`/`end` are the drawn **reference line**; `justify` says which face it runs along (`left`, `center` or `right`, looking from start to end). A wall's exterior (its type's first layer) is its right face unless `flipped`; the wall tool flips rooms drawn clockwise so exteriors face out. Heights are above the level's floor. The v5 migration gave every wall a generic type for its thickness.

### Wall graph

Walls form a planar graph: endpoints are nodes, walls are edges. Joins are **derived from geometry, never stored**: walls whose endpoints coincide (within 1 mm) are joined, and so is a wall whose endpoint lies on another wall's reference line (a T). Code: `apps/web/src/domain/walls.ts`.

- **Joins:** at each joint the walls are sorted by angle; each neighbouring pair meets where the left face of one crosses the right face of the next. That mitres L joins and handles n-way joins and mixed thicknesses. A through wall at a T or X contributes two virtual ends and stays whole; the walls ending on it trim to its face. Where three or more walls end at one point, each outline includes the joint so the outlines tile the centre. Corners further than 4 thicknesses from the joint (joins sharper than about 15°) fall back to square ends, and any invalid outline falls back to the wall's rectangle. No 2D booleans are needed for joins, rectangular openings, rooms, slabs or roofs (all traced, meshed or built from a skeleton directly, see §4, Rooms and Roofs below); Clipper2 came in with stairs, for the openings they cut in floors ([ADR 0006](../../../docs/decisions/0006-stairs-and-slab-openings.md)).
- **Drawing across walls:** walls only join at shared points or where one ends on another, so the wall tool splits a new wall where it crosses existing walls on its level (`crossingsAlong`); the pieces end on the wall they cross, which makes an X join and lets rooms form on both sides. Backspace takes a split wall back whole. Moving or reshaping a wall across another doesn't split it, so those still don't join.
- **Editing keeps joins:** before an edit, the editor records which wall ends are attached to the edited walls (coincident, or on them at a T). After the edit, coincident ends move with the edited end and T ends slide onto the new line. Moving a wall stretches its neighbours; dragging a corner moves every wall that meets there.
- **Joins are per level:** walls only join walls on their own level, even where corners line up with the level below.

### Openings

An opening is a rectangular hole through its host wall's full thickness. `offset` is its centre, measured along the host's reference line from the start; `width`, `height` and `sill` are the rough opening; `hinge` is the jamb a door hangs from; `side` is the face a door opens towards and the face its gaps are measured along. Code: `domain/openings.ts` (pure, unit-tested) and `editor/openingPlacement.ts`.

- **Where it may go:** the wall's clear span (between its end joins, so never through a corner) minus the stretches where other walls end against either face (T joins), keeping 10 mm from those and from other openings. `resolveOpenings` turns a wall's openings into cuts; any that don't fit are reported as conflicts, stay in the document uncut and are drawn as red ghosts.
- **Gaps** run along the `side` face to the nearest limit either way: a corner, a wall ending against that face, or another opening. Placing snaps to the middle between the limits (within 12 px) or to whole drawing steps (50 mm, or 1") from the nearer limit; typed distances are from the nearer limit too.
- **Following wall edits:** every edit that changes walls also moves their openings in the same transaction. An opening keeps its distance from the wall end that didn't move (`followOpenings`), then any that no longer fit move the least distance to where they do (`fitOpenings`). Deleting a wall deletes its openings.

### Rooms

A room is an area enclosed by walls on one level. Its outline, area and floor are derived; the `Room` entity keeps what the user gives it (name, ceiling height) and a `point` inside it. Code: `domain/rooms.ts` (pure, unit-tested).

- **Tracing:** the join solver's joints are the nodes of a planar graph, and each wall is split into edges at the joints along it. Walking every edge in both directions, always turning as sharply left as possible, traces each face once. Counter-clockwise faces are rooms; the clockwise face around each group of joined walls is its footprint. Corners come from the join solver (where neighbouring faces meet), so a room's outline runs exactly along its walls' inner faces and around walls that jut in. A group of walls standing free inside a room is subtracted from its area. Areas under 0.05 m² are slivers, not rooms. Each room also records the stretch of each wall face it walked (`spans`, along the wall from its start, between joint stations), which is where its wall finish goes.
- **Which room is which:** a room is the area its point lies in. If two rooms' points fall in one area (the wall between them went), the one that was larger keeps it and the other is removed. A room whose point ends up in no area (the whole room moved) takes the free area sharing the most wall faces with what it enclosed before. Areas left over become new rooms, "Room 1", "Room 2"… Each room's point then moves to its area's most open point (pole of inaccessibility), which is also where its label goes.
- **Kept in the same undo step:** the editor registers a doc-model commit hook that runs inside every transaction just before it commits. If the transaction changed walls, it re-traces the levels it touched (before and after) and creates, re-anchors or removes rooms accordingly. Undo and redo just restore states that were already consistent. Loading a document does the same pass once (`prepareDocument`).
- **While dragging,** scene sync traces rooms every frame and matches them the same way against what each room enclosed in the previous frame, so floors and labels follow live; rooms are written to the document on commit.

### Levels

A `Level` has a floor elevation, a floor-to-floor height (where a level added above starts) and a slab thickness. Elements stand on a level and store heights above its floor, so changing a level's elevation moves everything on it without touching its elements. Changing a level's elevation or height moves the levels above by the same amount, so they keep their spacing. The editor works on one level at a time: tools draw on it at its elevation, only its elements can be picked (anything else in the way blocks the pick), levels above it are hidden unless all are shown, and the grid moves to its floor. Code: `domain/levels.ts`.

### Dimensions

A `Dimension` measures the distance between two points along a fixed direction (`angle`), drawn as a line `offset` to the side. Each end can be attached to something, so the dimension follows edits: a wall outline corner (follows joins, thickness and justification), a wall end, a point on a wall face (stored as a distance from the nearer end of the wall, so it stays put when the far end moves), or a door or window jamb on one face. `start` and `end` keep where the ends were last resolved. A commit hook (`keepDimensions`, beside `keepRooms`) moves attached ends in the same undo step as any wall or opening edit, and deletes a dimension when what it's attached to is deleted. Code: `domain/dimensions.ts` (pure, unit-tested); snapping for the dimension tool in `editor/dimensionSnap.ts`.

### Roofs

A `Roof` stands over a footprint on its level. It stores its `outline` (the walls' outer faces), one kind per outline edge (`slope` or `gable`), `pitch`, `overhang`, `thickness` (square to the slope) and `baseHeight` (where its underside meets the outline). Hip, gable, shed and flat are arrangements of edge kinds (`roofEdgesFor`), not a stored type. Code: `domain/roofs.ts` (pure, unit-tested); the skeleton is `straightSkeleton` in `@keystone/geometry`.

- **Shape:** the outline is pushed out by the overhang to the eave line (mitred corners), and a weighted straight skeleton of the eave line gives the faces: each edge moves in at `1 / tan(pitch)` if it slopes and 0 if it's a gable, so a node's time is its height above the eaves. The underside is those faces, set so they meet the outline at `baseHeight`; the top is the underside lifted by the plumb depth (`thickness / cos(pitch)`); plumb strips close it at the eaves and under gables, so the mesh is one closed solid. A flat roof is the eave line extruded. The skeleton checks its result and returns null if it can't follow an arrangement exactly; the roof then retries with a weight of 1e-5 for gables, and refuses to build if those nearly upright faces cover real area in plan (part of the outline no slope reaches).
- **Following the walls:** a commit hook (`keepRoofs`, after `keepDimensions`) moves each roof on a level whose walls changed onto the footprint holding its probe point (its old outline's pole of inaccessibility), and carries edge kinds across by matching each new edge to the nearest old one running the same way; a gable never lands on an edge at an inside corner. Scene sync does the same live while dragging (`followFootprint`), so the stored outline only changes on commit.
- **Derived pieces:** gable infill (an upright profile under each gable edge, as deep as the wall under that edge and in its finishes, `gableProfile` and `wallUnderEdge`), and the ridges, hips and valleys drawn dashed in the plan with the eave line. A roof is picked in the plan near its lines or inside its eaves but outside rooms, and in 3D by a click; it is never dragged.

### Stairs

A `Stair` stands on a level and climbs to the floor of the level above, or by its level's own height on the top level. Its riser height follows the levels, so it is never stored. It stores its `shape` (`straight`, `L` or `U`), `start`, `angle`, `side`, `width`, `risers`, `going`, `split` (risers before the landing) and `gap` (between a U's flights). Code: `domain/stairs.ts` (pure, unit-tested).

- **Layout:** in the stair's own frame, x runs up the first flight from `start` and y runs across it towards `side`, so `start` is a corner on its outer edge.
  - An L turns at a square landing and runs on along y.
  - A U turns at a landing as deep as a flight is wide and comes back `gap` beside the first flight.
  - `stairGeometry` gives the flights, the landing, the footprint (the union of their rectangles), the walking line, and the riser height, pitch and walking length. It returns null for sizes that can't make a stair.
- **Derived pieces:**
  - One closed solid per flight (its stepped profile over a 150 mm waist square to the slope, extruded across) and one for the landing.
  - The plan symbol (`stairPlanLines`): treads whose tops are under the plan cut are solid and the rest dashed, with a break line at the cut, the landing, the walking line with an arrow, and a circle at the foot.
  - Warnings past comfortable limits (`stairWarnings`).
- **Openings:** scene sync subtracts each stair's footprint from the slab and room floors of the level above, and from the ceilings of rooms on its own level (`subtractPolygons` in `@keystone/geometry`). Nothing about openings is stored. The level above draws the opening in plan as a void, with the whole stair seen from above.
- **Placing:** the editor drafts a stair from two clicks (`draftStair`): the foot, then the direction (for L and U, also where it turns).
  - It takes as few risers as keep each under 180 mm.
  - It takes the side that overlaps wall outlines less (`intersectPolygons`).
  - Stairs move with the selection. Turn and Flip are `turnedStair` and `flippedStair`.

### Furniture

Design in [ADR 0008](../../../docs/decisions/0008-furniture-from-a-parametric-catalog.md). A `Furniture` piece stands on a level and stores a catalog `item` id, `position` (the centre of its footprint), `elevation` above the floor, `rotation` (at 0 its front faces −y), `size` (width, depth, height) and optional `finishes`. Code: `domain/furnitureCatalog.ts`, `domain/furnitureModel.ts` and `domain/furniture.ts` (pure, unit-tested).

- **Catalog:** items are code, referenced by id and never copied in. Each has a category, keywords, a default and a minimum size, whether it hangs on a wall (and how high), two finish slots with names and default materials, and a builder that turns a size into parts (boxes, rounded boxes, elliptic frusta) in the piece's frame, each in a slot or a fixed material. An unknown id builds a plain box.
- **Derived pieces:** `furnitureMesh` turns parts into one surface mesh in runs by surface (`main`, `trim`, `material:<id>`), and `furniturePlanStrokes` gives the plan symbol: the parts' outlines seen from above. Scene sync caches the mesh by item and size, shared by every piece like it, and builds one mesh per run; the hit mesh's `userData.part` tells the paint tool which slot was clicked. In the plan, pieces above the cut are dashed and the footprint is the pick region.
- **Placing:** `placeFurniture` stands a piece against the nearest wall face within reach (back to the face, its nearer side on whole steps from the face's end), slides it into a corner against a second face, or keeps its rotation on the grid; `wallFaces` takes the faces from the level's wall outlines. Pieces already along the face at the same height (`others`: base units, not the wall units over them; not rugs or ceiling fittings) work like the second face: a side within reach slides against theirs, and a piece is pushed out of any it would overlap the shorter way that keeps it on the face between the walls across it, so a kitchen run or a bedside table lines up without steps. Where two faces are about as near (in a corner, within a quarter of the reach), the piece backs onto the one its current turn faces away from, so Space picks the wall rather than the pointer's last few millimetres. Flat items (`flat` in the catalog: the rug) never stand against walls; they keep their turn on the grid. The furniture tool and the select tool's single-piece drag both go through the editor's `snapFurniture`, with reach measured in screen pixels.

- **Imported models** (ADR 0012): code in `@keystone/engine-3d` (`convertModel`, `readGlb`), `domain/models.ts` (pure, unit-tested), `editor/modelLibrary.ts` and `project/importModel.ts`.
  - A `Model` entity (schema v14) describes a model converted once to a GLB asset: `unit`, `up`, `bounds` and `outline` (measured at import from the GLB, at its unit), material names, triangles and `use` (`furniture` or `reference`). Change them only through `setModelUnit`, `setModelUp` and `setModelUse`, which change every piece with the model (reference pieces keep the file's origin: `modelOrigin`, `placeAtOrigin`).
  - A piece of a model is a `Furniture` with `item: "model:<id>"`. `setImportedModels` (called by the editor whenever `Model` entities change) registers `modelItem`s so `furnitureItem` finds them: size, outline as plan parts, `flat` for reference, one slot per material (`m0`, `m1`, …; `itemSlots`, `slotSpec`). An unknown model id shows as a box.
  - `addModel` stores the GLB, then commits the model (unless the same asset has one) and a first piece as one undo step; `modelPlacement` puts reference pieces at the file's coordinates. `ModelLibrary` parses each asset once, flattened per material, and scene sync places it with `modelFitMatrix` (up axis, unit, footprint centre and underside to the origin, stretched to the size); finished slots use `metricPart`, the same geometry with UVs in metres.

### Lighting

Design in [ADR 0009](../../../docs/decisions/0009-lighting-sun-sky-and-light-fittings.md). Code: `domain/lighting.ts` (pure, unit-tested), the sun and light models in `@keystone/engine-3d` (`sun.ts`, `light.ts`, `preetham.ts`, pure and unit-tested, importable as `@keystone/engine-3d/sun` and `/light` without Three), and its `LightRig`.

- **Site and moment:** the `Project` entity's optional `site` (place, latitude, longitude, IANA time zone, `north` in the plan) and `lighting` (date, clock time, sky, exposure in stops, interior lamps auto/on/off), schema v11. Unset fields show defaults: `siteOf` picks a listed city by the browser's time zone, `lightingOf` today at 15:00 under a clear sky. The editor's `updateSite`, `setSitePlace` and `updateLighting` validate and write them; the sun bar's time slider merges its edits into one undo step.
- **The sun:** `sunState` turns the site's clock time into a UTC instant with the platform's time-zone data, runs NOAA's solar position (`solarPosition`, `sunTimes`), and turns azimuth and altitude into a model-space direction with `north`. Nothing about it is stored.
- **Light fittings:** furniture catalog items in a Lighting category with a `light` (point or downward spot, its place in the piece's frame for a size, lumens, kelvin). A piece's optional `light` overrides on/off, lumens and kelvin (`fittingLight`); the editor's `setFurnitureLight` keeps them in range. Ceiling fittings snap to a room's centre (`roomCentre`, `placeCeilingFitting`) and take their height off the floor from that room's ceiling (`ceilingElevation`), when placed, moved, swapped or resized. Scene sync adds each fitting's lamp (a `PointLight` or `SpotLight` with its candela in `userData`, no shadows, a reach from its intensity) and gives its opal glass a glowing material; lamp colours show halfway to white.
- **View preference:** whether the 3D view shows the studio light or the sun is per browser (`loadSunlight`); the editor hands the viewport a `SunLighting` (direction, altitude, sky, exposure, whether lamps shine, and an HDRI `panorama`) or null.
- **HDRI skies** (ADR 0012): `lighting.hdri` names an RGBE asset (`asset`, `name`, `turn`), changed through `setSkyPicture`, `turnSky` and `removeSky`. `SkyPanoramas` reads each once, `analysePanorama` (`@keystone/engine-3d/panorama`, pure) finds its sun, the clip level and its sky light, and makes a background and a sun-clipped environment texture. With a sun found, `panoramaSunState` replaces the site's sun with the picture's, turned with it, and the weather is clear; without one it's overcast at the site's sun. `LightRig` scales the panorama to the modelled sky light, turns background and environment by `turn`, and swaps the ground for a shadow catcher.

### Underlays

Design in [ADR 0010](../../../docs/decisions/0010-underlays-and-project-assets.md). Code: `domain/underlays.ts` (pure, unit-tested), `editor/trace.ts` (pure, unit-tested), `editor/underlayImages.ts`, `editor/underlayScene.ts`, `project/sniff.ts`, `project/importPicture.ts` and `project/pdf.ts`.

- **Entity:** an `Underlay` (schema v12) stands on a level and stores its picture's `asset` id, its size in `pixels`, the plan `position` of its centre, `scale` (mm per pixel), `rotation` and `opacity`; a PDF page also stores `paper` (mm of paper per pixel), so the drawing scale is `scale / paper`. Underlays aren't elements and never become geometry. They aren't picked by clicks in a view: the Underlays panel selects them, and a selected one drags with the select tool and nudges.
- **Import:** `sniff` reads a file's first bytes. `readPicture` keeps browser images as they are (shrinking only past 8192 px) and renders a PDF page with pdf.js at 300 dpi, asking for a page through `editor.pagePick`. `addUnderlay` stores the bytes as an asset first, then commits the underlay as one undo step.
- **Calibration:** the underlay tool (no key; started from the panel, and Set scale right after an import) runs Set scale, Straighten and Move with two snapped clicks each. The editor's `calibrateUnderlay`, `straightenUnderlay`, `moveUnderlay`, `updateUnderlay`, `setUnderlayWidth` and `setUnderlayDrawingScale` validate and write them.
- **Showing:** `UnderlayImages` loads each asset once into an object URL (the plan's SVG `<image>`), a bitmap of at most 4096 px (the 3D texture) and, when first traced, an ink map. `UnderlayScene` keeps a textured, unlit, see-through plane per underlay 4 mm above its level's floor, marked `helper` so picking passes through it. Only the active level's underlays show, unless hidden from the level bar (session state).
- **Tracing:** `inkMap` separates ink from paper with Bradley's adaptive threshold and a closing, at most 3000 px on a side. `traceAt` finds the band of ink under the pointer from runs in 90 directions, fits its centreline through the middles of its cross-sections with a median thickness, and returns a corner (L, T from either wall, X), a free end or the nearest point on the centreline; two parallel thin lines make a hollow wall, and lone thin lines are ignored. `snapPoint` offers these with `trace` snaps (corners and ends after the model's endpoints, centrelines with points on walls), moving a corner onto a wall already drawn within half the traced thickness. The wall tool and the underlay tool ask for them.
- **DXF drawings** (ADR 0011): code in `@keystone/file-io` (`parseDxf`), `domain/linework.ts` and `domain/drawingLayers.ts` (pure, unit-tested), `editor/underlayDrawings.ts`, `editor/drawingTrace.ts` and `project/importDrawing.ts`.
  - An underlay with a `drawing` field (schema v13) shows a DXF kept as an asset. Its "pixels" are drawing units: `pixels` is the drawing's extent, `scale` mm per unit, and `drawing.origin` the drawing point at its top-left. `drawingToPlan` / `planToDrawing` map drawing points, and `localToPlan` / `planToLocal` map the drawing's local frame (mm from its middle, unturned), where analysis is done and cached.
  - `drawing.hidden` lists hidden layers and `drawing.roles` marks layers as walls, doors or windows (guessed by `guessLayerRole`, remembered per browser by `rememberRole`). Change them only through `setDrawingLayer`, and units through `setUnderlayUnits`.
  - `UnderlayDrawings` parses each asset once and gives the plan one SVG path (and text) per underlay, 3D one `LineSegments`, and snapping an analysis: a `LineworkIndex` of the shown linework and the walls `findWalls` finds on the wall layers (bands of parallel lines joined across door and window gaps and junctions, ends carried to the walls they meet). `traceLinework` offers those walls' corners, ends and centrelines and the linework's points, crossings and lines as `trace` snaps.
  - `makeWallsFromDrawing` turns the found walls into walls, doors and windows in one transaction: split where they cross, turned so exteriors face out, skipping walls already drawn (their openings go onto those).

### Materials and finishes

Design in [ADR 0007](../../../docs/decisions/0007-materials-and-finishes.md). Code: `domain/materials.ts` and `domain/materialPatterns.ts` (pure, unit-tested), `editor/materialTextures.ts`.

- **Materials:** `Material` entities, copied in from a starter library of 53 on first use, the way wall types are. Wall layers and finishes refer to them by id; an id the document lacks shows as generic. The editor's `updateMaterial` changes one for every surface and layer using it (`materialUsage` counts them); `duplicateMaterial` copies one onto some surfaces.
- **Finishes:** an optional `finishes` map on walls (`left`, `right`), rooms (`floor`, `ceiling`, `walls`), roofs (`covering`), stairs (`treads`) and furniture (`main`, `trim`). Unset slots show defaults (`FINISH_DEFAULTS`, or the catalog item's for furniture; room walls have none). The editor's `setFinish` sets or clears slots on many targets as one undo step.
- **Wall faces:** scene sync matches rooms before building walls, collects each face's stretches from the rooms around it, and turns them into parts with `faceParts`: a stretch that reaches a wall end runs on round the corner, and gaps between rooms count as outside. Each part takes the face's own finish, else its room's wall finish, else the type's outer layer on that side. The wall mesher splits the face at the parts' stations.
- **Textures:** `patternLayout` lays out one seamless repeat of a pattern (tiles, brick and roof-tile bonds on even courses, staggered boards, random-length stone courses, standing seams), seeded by the material so it always looks the same. `FinishMaterials` paints it to a canvas as a colour map, derives a normal map from a height canvas (Sobel), and keeps one `MeshStandardMaterial` per material, repainted when its look changes. The inspector's swatches come from the same painter.
- **UVs:** every mesh gets `planarUVs` from `@keystone/geometry`, in metres: level faces use plan x and y, upright and sloping faces run u along the face and v up it. Texture repeat is set from each material's real repeat size, so patterns are true to scale on every surface.

## 4. Geometry pipeline

1. **Edit** produces a patch to the document.
2. **Dependency graph** finds what's affected: a moved wall invalidates itself, its joined neighbours, hosted openings, rooms bounded by it, slabs and roofs over that footprint.
3. **Workers regenerate** only those elements:
   - Walls: 2D footprint from the join solver → solid with holes for openings → per-layer faces for materials. Today this runs on the main thread: any wall or opening change re-solves every outline (cheap: O(walls × joints)) and rebuilds only walls whose outline, height or cuts changed (`editor/sceneSync.ts`). The mesher (`domain/wallMesh.ts`) works in the wall's own frame: each long face is split into columns at the openings' edges and each solid cell is triangulated as a strip that picks up its neighbours' corners, so there are no T-junctions; the caps are the outline split where openings reach the floor or top; then the ends and the reveals. Each triangle goes into a group by surface: the two long faces show that side's finish, split into parts at the stations where the rooms they face change (from the spans the room tracing records, `faceParts`), and the caps, ends, reveals, sills and heads are split at the layer boundaries (`layerBands`), so the top shows each layer in its cut colour and ends and reveals show each layer. The result is closed, so later booleans and exports can rely on it. Openings are small groups of boxes (frame, leaf, glass, handle) from `domain/openingModel.ts`, updated in place.
   - Floors, slabs and ceilings: today derived per level from the traced rooms and footprints. Each room gets a floor just above the level's floor and a ceiling at its ceiling height that faces down only (so it never hides the view from above); each footprint gets a slab extruded from the level's floor down by its slab thickness. Where a slab's edge stands on a wall of the level below, it is dressed in the finish that wall shows outside (`slabBands`, as gable ends are), textured like wall faces so brick or render runs on past the floor between storeys. Slabs and ceilings live in one group per level beside the entities; floors are pickable under their room's id. Stairs cut their footprints out of the slab and room floors of the level above, and out of the room ceilings on their own level. The polygon less the openings (`subtractPolygons`, Clipper2) is triangulated with holes (`triangulateRegion`, earcut) or extruded (`extrudeRegion`). Later: editable slabs, and openings drawn by hand.
   - Roofs: a weighted straight skeleton of the eave line gives every shape (hip, gable, shed and mixes; see Roofs in §3), meshed directly as a closed solid with gable infill, on the main thread. Each roof rebuilds only when its placed outline, settings or the walls under its gables change. Manifold may come in for roof–wall cleanup and dormers.
   - Stairs: each flight is a closed stepped solid and the landing a box (`stairSolids`, see Stairs in §3), built on the main thread. Each stair rebuilds only when its fields or its rise change. The floors and ceilings it cuts rebuild when its footprint moves.
   - Furniture: built from its catalog item's parts for its size (see Furniture in §3), cached by item and size and shared between pieces; moving or turning a piece only moves its object, and a new finish rebuilds its meshes on the same shared geometry.
4. **Cache** per element, keyed by a hash of its parameters plus its dependencies' hashes.
5. **Scene sync** swaps the affected `BufferGeometry` objects in the 3D scene and line sets in the 2D view.

Budget: < 50 ms from edit to updated frame for a typical edit. Hot paths can move to Rust/WASM later without touching the document model.

## 5. Rendering

- **Real-time:** Three.js `WebGPURenderer` with WebGL2 fallback. PBR materials (today: procedural colour and normal maps per material, see Materials and finishes in §3), HDRI environment, cascaded shadow maps, SSAO, TAA, tone mapping. Physically based sun from location + date/time.
- **Lighting today** (`LightRig` in `@keystone/engine-3d`, ADRs 0009 and 0012): a studio rig (hemisphere and a directional light over a shadow-only ground), or the site's sun. Sun mode keeps the same directional light (so materials never recompile), sets its colour and illuminance from the altitude (`daylight`, lux, times `RENDER_UNITS_PER_LUX`), draws a Preetham `SkyMesh` scaled to the sky's illuminance (`preethamIrradiance`) over a lit ground, and renders that sky without its sun disc, at 40% of its colour, into a PMREM environment, throttled while the time is dragged. The shadow box is fitted to the visible model in the light's frame whenever the sun or the content moves (`contentChanged`). The exposure (`adaptedExposure`, adapting part of the way to the ground's illuminance, plus the project's stops) scales every light rather than the renderer's output, so helper colours stay exact. Lamps are batched by `DynamicLighting` (up to 64 point and 64 spot lights without recompiling); `applyLamps` sets their intensity and their diffusers' glow from `userData` whenever objects are added or the lighting changes. An HDRI sky replaces the Preetham sky with the photograph, prefiltered from a copy with its sun clipped (ADR 0012). No cascades, no SSAO.
- **Scale:** `InstancedMesh` for repeated assets (today furniture shares geometry buffers but draws one object per piece, ADR 0008), LOD for furniture, frustum culling, texture compression (KTX2/Basis), meshopt-compressed glTF.
- **Photo mode:** progressive path tracer (three-gpu-pathtracer or equivalent) on the same scene, with denoising.
- **2D plan view** ([ADR 0003](../../../docs/decisions/0003-plan-view-svg-from-plan-model.md)): `domain/planDrawing.ts` turns the active level into a plan model, a list of polygons and polylines in millimetres, each with a style: walls cut by a horizontal plane 1.2 m above the floor as solid poché, broken where openings pass through it; walls lower than the cut as outlines; door and window frames and glass from the same part models as the 3D view; door swings and open leaves; the wall faces seen below a window; openings the plane misses dashed; openings that don't fit in red; room floors, blocks, and the level below faintly. It also returns pick regions (openings, then walls, blocks, rooms). The React plan canvas draws it as SVG, one path per style inside a single model-to-screen transform, with non-scaling strokes so line weights stay in screen pixels; pan and zoom only change that transform. Each cut wall piece is drawn as one band per layer, styled by its material's hatch (brick, blockwork, concrete, insulation, timber, finish, air; generic walls stay solid poché), under a separate wall outline; hatches are SVG patterns sized in screen pixels. The same plan model feeds the PDF floor plan (M3, see Exports below) and will feed DXF export (M5).
- **Exports** ([ADR 0013](../../../docs/decisions/0013-exports.md)): code in `editor/sceneExport.ts`, `editor/planSheet.ts` (pure, unit-tested), `editor/exports.ts` and the editor's `exportFile`; the writers are in `@keystone/file-io` (`writePdf`, `writeObj`, no dependencies). Exports change nothing in the document; the dialog's choices are kept per browser.
  - **3D:** scene sync lists every element's object by level (`exportEntries`, `levelGroup`), and `buildExportTree` copies them, level by level, into a tree named for people ("Ground floor" / "Wall 3"): geometry shared, materials copied once each and named after their library material, lamps that are on turned into lights in candela, and drawing aids (lines, sprites, materials marked `aid`, hidden children) left out. glTF takes the tree under a root that turns millimetres, z up into metres, y up (`asGltfRoot`, Three's `GLTFExporter`); OBJ takes it flattened into metres, y or z up (`flattenForObj`), each texture's repeat baked into the UVs, zipped with its MTL and PNG textures.
  - **PNG:** the viewport's `renderImage` draws the 3D view's camera, light and sky into its canvas at the size asked for, with the grid, edges and selection hidden, takes the picture and puts the view back; it works with the 3D view hidden.
  - **PDF:** `layoutSheets` puts each level's plan model on paper at one scale and place for every level (the largest standard scale that fits, or one chosen), in print styles and widths with hatches as tiling patterns, and adds room names and areas, dimensions, a north arrow and a title strip with a scale bar, in paper millimetres. `encodePlanPdf` writes it with Helvetica (not embedded) and deflated content.
  - Files are saved like projects: the save dialog is asked for first (browsers allow it only straight after a click), then the bytes are made.

## 6. Interaction

- **Tools** are explicit state machines (idle → placing → dragging → committing) so they are testable and cancellable.
- **Snapping engine** (`editor/snapping.ts`, pure and unit-tested): endpoints, midpoints, points on walls (a whole drawing step, 50 mm or 1", from the nearer end, which the wall tool shows as a live distance), locked directions (0/45/90°, or 15° steps with Shift) meeting walls or alignment lines, alignment with existing corners, grid; Alt turns it off. Distances are judged in screen pixels, and wall features are tested at both base and top so snapping works on the 3D view. Still to add: perpendicular, parallel and wall-wall intersections.
- **Views:** the 3D viewport and the 2D plan are both `EditorView`s (`editor/views.ts`): each says where a model point is on screen, where a screen point meets a horizontal plane, and what is under a screen point. Tools only use that interface, so every tool works in either view, and with both side by side (split view) input goes to the view under the pointer. The plan view (`editor/planView.ts`) has its own camera (centre and pixels per millimetre, `editor/planCamera.ts`): drag empty space or right-drag to pan, wheel or pinch to zoom about the pointer. It fits the level when it first appears and on load, never on its own mid-edit. Which views are shown is a per-browser preference, not part of the document.
- **Keyboard movement:** holding W, A, S or D moves the view under the pointer, frame by frame, through `EditorView.fly(forward, right, up, seconds)`; Q and E are down and up, Shift is three times as fast. Keys are matched by `KeyboardEvent.code` (`MOVE_KEYS` in `Editor.ts`), after the tool's own key handling, so typed lengths keep their letters; text fields never move the view. In 3D the camera and orbit target walk together over the ground at a speed scaled to the orbit distance (`walkDelta`, `walkSpeed` in `@keystone/engine-3d`), never below 10 cm; in the plan, `flyPlan` pans by 70% of the view a second and zooms about the middle. Tool shortcuts keep off those letters: V select, L wall, O door, N window, M dimension, R roof, T stair, K paint, B block.
- **Tool rail:** icons, or opened, a library of what each tool places (wall types, door and window types, roof and stair shapes; `typeChoices` in `components/ToolRail.tsx`). Picking one sets the tool's settings and starts the tool. Open or closed is a per-browser preference.
- **Drawing overlay:** the snap marker, its label, dashed guides, the live length/angle and opening gap dimensions, room labels and dimensions are drawn in screen space (SVG and HTML over each view), described in plan coordinates and re-projected on every camera change. Dimensions are picked there too, by their line or value, before the view's own picking. A hidden view draws none of them; the 3D viewport announces a view change when it is shown again, so they are laid out afresh. In 3D a room label stands 1.2 m above its floor and shows only while that point is in sight (`EditorView.inSight`, a ray from the camera against shown objects), so labels don't show through walls, floors above or roofs.
- **Numeric input:** type a length (any unit) or `length<angle` at any time while drawing, then Enter. Placing a door or window, type its distance from the nearer limit. Inspector fields accept any unit too.
- **Selection:** GPU picking in 3D, spatial index (R-tree) in 2D; box select; filter by type. Today: raycast picking in 3D and region picking in the plan (inside a door, window, wall or block first, then within 4 px of one, then the room the point is in), both limited to the active level; rooms are also picked by their label, dimensions by their line or value.

## 7. State, undo and persistence

- **Commands:** every change is a command that produces forward and inverse patches (Immer-style). Undo/redo replays patches. Imports and multi-step tools commit as one command. Commit hooks let derived entities that must be stored (rooms) be updated inside the same command.
- **Local-first:** the document lives in memory and persists continuously to OPFS/IndexedDB. Works offline.
- **Assets** (ADR 0010): binary files the document refers to (underlay pictures, DXF drawings, model GLBs and HDRI skies; `documentAssets` lists them) live beside it in an `AssetStore` from `@keystone/doc-model`, named by the SHA-256 of their bytes, in OPFS `assets/` behind a memory cache. They're immutable, so undo never touches them; they're written before the commit that refers to them, and unused ones older than an hour are swept when a session starts.
- **Project file:** `.hsproj`, a zip containing `document.json` and an `assets/<id>` entry for each asset the document uses (listed in the manifest; already-compressed images stored as they are, drawings deflated); thumbnails later. Versioned schema with migrations.
- **Crashes** (ADR 0014): autosave keeps every commit, so a crash loses nothing committed. A project that can't be shown at start is set aside in storage (never deleted) and the editor starts empty; reports are kept on the device and shared only with consent.
- **Samples** (ADR 0014) are saved documents bundled with the app, each its own chunk, opened as one command that replaces the document.
- **Cloud (M6):** projects sync to the backend; version history is snapshots plus patch logs.

## 8. Collaboration (M6)

Yjs CRDT mapped onto the flat entity maps. Presence (cursors, selections), comments pinned to 3D positions or elements. Geometry is never synced; each client regenerates it from the shared document.

## 9. Extensibility

Importers, exporters, element generators and tools register through typed interfaces from day one, even though a public plugin API is P2. Example importer interface: [IMPORT-PIPELINE.md §7](IMPORT-PIPELINE.md#7-importer-interface).

## 10. Code ownership

| Lives in `packages/`                                                     | Lives in `products/house-studio/`                          |
| ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Scene management, camera rigs, picking, gizmos (`engine-3d`)             | Walls, openings, rooms, roofs, stairs (`src/domain`)       |
| Polygons, booleans, extrusion, triangulation, snapping math (`geometry`) | Join solver, roof generators, plan-drawing generator       |
| Document store, commands, undo, CRDT adapter (`doc-model`)               | House schema and migrations                                |
| Generic parsers (`file-io`: DXF today), importer registry later          | Semantic interpretation (DXF layers → walls, IFC → native) |
| Design system (`ui`)                                                     | Editor layout, tool palettes, inspectors                   |
| Consent, event queue, scrubbing, crash reports (`telemetry`)             | Usage event vocabulary, Start dialog, first steps, samples |

## 11. Testing and quality gates

- **Geometry golden tests:** fixed inputs → snapshot of vertex counts, volumes, areas, and watertightness.
- **Join and roof fuzzing:** randomized wall layouts must never produce self-intersecting or non-manifold output.
- **Import benchmark:** a curated set of real plans and files with expected results; accuracy tracked in CI from M4.
- **Visual regression:** rendered reference scenes compared per change.
- **Performance budgets:** frame time, edit latency and bundle size checked in CI; regressions fail the build.
- **E2E:** Playwright drives core flows (draw a house, import a plan, export).
