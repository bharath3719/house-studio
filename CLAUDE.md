# CLAUDE.md

Guidance for Claude Code sessions in this workspace.

## What this is

A monorepo for a growing portfolio of top-tier products that share foundations. Read in this order:

1. `README.md`: products, layout, principles
2. `docs/ROADMAP.md`: what's now and next
3. The product's `README.md` and `docs/` (PRD, ARCHITECTURE, MILESTONES, …)

Current state: **house-studio M1 done (walls; doors and windows; rooms, slabs and levels; plan view and dimensions; wall types with layers; the timed demo run). M2 done: roofs; stairs and slab openings; materials; a tool library with WASD movement; furnishing; lighting; and the timed demo run. M3 (import v1 and exports) in progress: slice 1, image and PDF underlays with calibration and tracing, done; slice 2, DXF import, done; slice 3, imported models (glTF/GLB, OBJ, FBX, STL) and HDRI skies, done; slice 4, exports (glTF, OBJ, PNG render, PDF plan), done.** Packages `doc-model`, `engine-3d`, `file-io`, `geometry`, `ui` and the editor app `products/house-studio/apps/web` exist. Next is M3 slice 5: onboarding, sample projects, crash reporting and analytics. `e2e/exports.spec.ts` checks every export format. `e2e/demo.spec.ts` and `e2e/demo-m2.spec.ts` script the M1 and M2 demos end to end (sharing `e2e/demoHouse.ts`); keep them passing.

## Commands

```sh
pnpm install
pnpm dev          # editor at http://localhost:5173
pnpm check        # lint, format, typecheck, test, build (Turborepo)
pnpm e2e          # Playwright; set PW_CHANNEL=chrome to use installed Chrome instead of downloading Chromium
```

Windows note: pnpm's and Turborepo's task runners fail when the repo path is very long, because their binaries end up past the 260-character limit. If you see `ENOENT` for `turbo.exe` or "cannot find the path" from `pnpm -r`, the repo is too deep. Move it somewhere short like `C:\dev\Keystone`, or run each package's scripts from inside its folder with `pnpm exec`.

## Layout

- `products/<codename>/`: kebab-case codename. Each has `README.md` (status, doc index) and `docs/`.
- `packages/<name>/`: shared libraries published in-repo as `@keystone/<name>`. See `packages/README.md`.
- `docs/IDEAS.md`: idea backlog. New product ideas from the user go here using the template.
- `docs/decisions/NNNN-<slug>.md`: ADRs. Status `Proposed` → `Accepted` → `Superseded by NNNN`.

## Stack (ADR 0001 to 0009, all Proposed)

In use: pnpm 12 workspaces with a version catalog (`pnpm-workspace.yaml`) · Turborepo · TypeScript 6.0 strict (pinned below 6.1 until typescript-eslint supports TS 7) · React 19 + Vite 8 · Three.js r187 `WebGPURenderer` (WebGL2 fallback) · Vitest 5 + Playwright · ESLint 10 + Prettier · `clipper2-ts` (Clipper2 booleans) and `earcut` (triangulation with holes), plain JavaScript inside `@keystone/geometry` (ADR 0006) · `pdfjs-dist` (PDF pages to pictures, loaded only when a PDF is imported, ADR 0010) · `@keystone/file-io`'s own ASCII DXF reader and RGBE reader/writer, no dependencies (ADR 0011, 0012) · Three's model loaders (GLTF, OBJ/MTL, FBX, STL, EXR), loaded only when a file is imported, and GLTFExporter, loaded only to convert an import or export a GLB (ADR 0012, 0013) · `@keystone/file-io`'s own PDF 1.4 and OBJ/MTL writers, no dependencies, with `fflate`'s deflate handed in by the app (ADR 0013).
Planned: Manifold for 3D booleans, when something needs them (roof–wall cleanup, dormers); there's no WASM yet · Web Workers for geometry and parsing · Tauri for desktop · Python only for ML services.

Shared packages export TypeScript source directly (`"exports": "./src/index.ts"`); there is no package build step. `@keystone/engine-3d` also exports `./sun`, `./light` and `./panorama`, pure and Three-free, for domain code and unit tests. pnpm enforces a minimum release age on dependencies: don't add `minimumReleaseAgeExclude` entries; pick an older version instead.

## Code conventions

- **Editor core is framework-free** (`apps/web/src/editor/Editor.ts`); React reads it through `Signal`s and `useSignal`. 3D objects are never created in React components.
- **All document edits go through transactions** (`store.transact` or `store.begin` … `commit`). Pass a `mergeKey` for rapid repeated edits.
- **Tools** are state machines in `editor/tools.ts`; `onPointerDown` returning true claims the drag from the camera.
- **Keys:** W/A/S/D move the view while held, Q/E down and up (`MOVE_KEYS` by `KeyboardEvent.code`, through `EditorView.fly`), so tool shortcuts keep off those letters: V select, L wall, O door, N window, M dimension, R roof, T stair, I furniture, K paint, B block; Space turns furniture (the furniture tool's piece, or the selected pieces). The tool rail (`components/ToolRail.tsx`) opens into a library of each tool's types; a new tool with types adds them to `typeChoices` there.
- **Geometry is derived** in `editor/sceneSync.ts` from entities; never edit meshes directly. Wall joins are derived too (`domain/walls.ts`): never store them; edits that move walls must keep attached ends with them (`planWallMove`, `planEndpointMove`).
- **Openings live on their wall** (`domain/openings.ts`): `offset` is the centre along the host's reference line. Any edit that changes walls must also move their openings in the same transaction (the editor's `editWalls` / `fitOpeningsIn` do this); deleting walls deletes what they host. Wall meshes must stay closed (`isClosedMesh` in tests).
- **Wall types** (`domain/wallTypes.ts`, ADR 0004) are document entities with layers, exterior first; walls point at one with `typeId`, and `flipped` puts the exterior on the left face. A wall's `thickness` always equals its type's total: change thickness or layers only through the editor's wall-type commands (`setWallsType`, `setWallsThickness`, `updateWallType`, …); the `keepWallTypes` commit hook runs before the room and dimension hooks, copies library types in and repairs mismatches. Layer bands come from `layerBands`; plan styles and 3D surfaces are per layer, never per wall.
- **Levels:** walls, blocks and rooms carry a `level`; heights are above the level's floor, and objects are placed at its elevation in `sceneSync`. Walls only join walls on their own level (the domain functions group by level). Tools work on the active level (`editor.level`, `editor.levelWalls()`), and `editor.pick` only returns things on it.
- **Rooms are traced from walls** (`domain/rooms.ts`); the `Room` entity only keeps user data plus a point. The editor's commit hook (`keepRooms`, via `store.addCommitHook`) creates, re-anchors and removes rooms in the same transaction as any wall edit, so never create or delete rooms by hand. Rooms aren't elements: they're selectable (`isSelectable`) but not counted, moved or deleted.
- **Snapping** lives in `editor/snapping.ts` (pure, unit-tested); tools call `editor.snapAt`. Screen-space aids go through `editor.overlay`. Points on a wall snap to whole drawing steps from its nearer end.
- **Walls drawn across walls:** the wall tool splits a new wall where it crosses others (`crossingsAlong` in `domain/walls.ts`), since walls only join at shared points or where one ends on another. Moves and reshapes don't split.
- **Views:** the 3D viewport and the 2D plan are both `EditorView`s (`editor/views.ts`). Tools never touch a viewport directly: use `editor.groundAt`, `editor.toScreen`, `editor.pick` and `editor.setCursor`, which go to the view under the pointer, so every tool works in plan, 3D and split. Overlays (room labels, dimensions, drawing aids) render once per visible view and re-project on `view.version`; a hidden view draws none. Room labels take clicks only with the select tool (other tools click through them), and in 3D show only while their room is in sight (`view.inSight`).
- **The plan is drawn from a pure plan model** (`domain/planDrawing.ts`, ADR 0003): polygons and polylines in mm with a style, plus pick regions. Add plan symbols there, not in React; `PlanCanvas` only draws each style as one SVG path. The plan camera never moves on its own after it first fits.
- **Roofs** (`domain/roofs.ts`, ADR 0005) stand over a footprint and store an outline, one `slope`/`gable` kind per edge, pitch, overhang, thickness and base height; their faces come from `straightSkeleton` in `@keystone/geometry` (gables are weight 0). The `keepRoofs` commit hook, after `keepDimensions`, moves roofs onto their footprint when walls change, so never patch a roof's outline by hand; change edges only through the editor's roof commands (`setRoofShape`, `turnRoofs`, `setRoofEdge`), which refuse arrangements that can't be built. Roofs are elements (counted, deleted) but picked by a click and never dragged or nudged. Gable infill and plan lines are derived.
- **Stairs** (`domain/stairs.ts`, ADR 0006) stand on a level and climb to the floor of the level above, or by the level's own height on the top level.
  - The rise is derived, never stored; only `risers` is.
  - They store `shape`, `start`, `angle`, `side`, `width`, `going`, `split` and `gap`.
  - Their geometry, plan symbol and the openings they cut are derived in `sceneSync` with `subtractPolygons`, never stored. The openings go in the floor above and the room ceilings below it.
  - Change stairs only through the editor's stair commands (`updateStairs`, `setStairShape`, `turnStairs`, `flipStairs`), which refuse stairs that can't be built.
  - Stairs are elements: counted, moved with the selection and deleted.
  - Floors and ceilings with holes go through `@keystone/geometry` regions (`triangulateRegion`, `extrudeRegion`), which keep meshes closed.
- **Materials** (`domain/materials.ts`, ADR 0007) are document entities; a starter library is copied in on first use by the `keepMaterials` commit hook, which runs last. Wall layers and finishes refer to them by id.
  - Finishes are an optional `finishes` map: walls `left`/`right`, rooms `floor`/`ceiling`/`walls`, roofs `covering`, stairs `treads`, furniture `main`/`trim`. Unset slots show `FINISH_DEFAULTS` (furniture: its catalog item's defaults). Change them only through `setFinish`, and materials through `updateMaterial` / `duplicateMaterial`.
  - A wall face takes its own finish, else its room's `walls` finish, else its type's outer layer. Faces are split by room in `sceneSync` (`faceParts` from the rooms' `spans`); never store the split.
  - Every mesh needs `planarUVs` (metres) so textures stay true to scale. Textures are drawn in `editor/materialTextures.ts` from `patternLayout`; there are no image files.
  - The paint tool (**K**) paints what `paintTargetAt` returns.
- **Furniture** (`domain/furniture.ts`, `furnitureCatalog.ts`, `furnitureModel.ts`, ADR 0008) stands on a level and names a catalog `item`; it stores `position` (footprint centre), `elevation`, `rotation` (front faces −y at 0), `size` and `finishes` (`main`, `trim`).
  - Catalog items are code, referenced by id and never copied into the document. Item ids are permanent; an unknown id shows as a plain box. A new item needs a builder whose parts stay inside its size, a plan symbol and tests (`furniture.test.ts` checks every item).
  - Its mesh and plan symbol are derived from the item's parts for its size; scene sync shares meshes by item and size, so never mutate a furniture geometry.
  - Placing and single-piece drags go through `editor.snapFurniture` (`placeFurniture`): against wall faces, into corners and beside pieces already along the face (never overlapping them, never leaving the face), else the grid. In a corner the piece's turn picks the wall (Space); `flat` catalog items (rugs) never stand against walls. Change pieces through `addFurniture`, `updateFurniture`, `resizeFurniture`, `turnFurniture` and `setFurnitureItem`.
  - Furniture are elements: counted, moved with the selection, nudged and deleted. They don't follow walls that move.
- **Lighting** (`domain/lighting.ts`, ADR 0009): the `Project`'s optional `site` (place, latitude, longitude, IANA time zone, `north` in the plan) and `lighting` (date, clock time, sky, exposure stops, interior `auto`/`on`/`off`); unset fields show defaults (`siteOf`, `lightingOf`). Change them only through `updateSite`, `setSitePlace` and `updateLighting` (pass a `mergeKey` for sliders).
  - The sun's position is derived (`sunState`), never stored. Whether the 3D view shows the sun or the studio light is a per-browser preference (`toggleSunlight`), not document state.
  - Light fittings are furniture catalog items with a `light` spec; a piece's optional `light` overrides on, lumens and kelvin, changed only through `setFurnitureLight`. Ceiling items (`mount: "ceiling"`) snap to a room's centre and take their elevation from its ceiling (`furnitureElevation`); keep that when adding ways to move or resize them.
  - Lamps in the scene are Three lights with `userData.candela`, and glowing materials carry `userData.glow`; the viewport's `LightRig` sets their intensity. The exposure scales the lights, never `renderer.toneMappingExposure` (WebGPU applies that to the whole frame, helpers included). Lamps cast no shadows, so they never recompile materials.
- **Underlays and assets** (`domain/underlays.ts`, `editor/trace.ts`, ADR 0010): an `Underlay` places a picture (a project asset) on a level with `position` (centre), `scale` (mm per pixel), `rotation`, `opacity` and, for PDF pages, `paper`.
  - Pictures live in the `AssetStore` (`@keystone/doc-model`, SHA-256 ids, OPFS). Put the bytes before committing the entity that refers to them; never delete assets while the editor runs (undo can bring references back). `.hsproj` carries `assets/<id>` entries.
  - Underlays aren't elements (not counted, not moved with a selection) and are never picked by a click in a view: the Underlays panel selects them. Change them through `updateUnderlay`, `calibrateUnderlay`, `straightenUnderlay`, `moveUnderlay`, `setUnderlayWidth` and `setUnderlayDrawingScale`; imports go through `importFiles` (drop, paste, the Import button), one undo step per picture.
  - Their 3D planes are `userData.helper`, so picking and `inSight` pass through them.
  - Tracing reads the picture's ink map; a tool asks for trace snaps with `editor.snapAt(p, { trace: true, … })`, never while the underlay itself is following the pointer.
  - **DXF drawings** (ADR 0011) are underlays with a `drawing` field over the DXF kept as an asset: "pixels" are drawing units, `scale` is mm per unit, `drawing.origin` is the drawing point at the top-left, and `drawing.hidden` / `drawing.roles` hold layer settings (change them only through `setDrawingLayer`, units through `setUnderlayUnits`). Parsing (`@keystone/file-io`) and analysis are cached per asset in `editor.drawings` (`UnderlayDrawings`), never stored. Analysis works in the drawing's local frame (`planToLocal` / `localToPlan`); `domain/linework.ts` finds walls and openings, `editor/drawingTrace.ts` turns them and the linework into trace snaps, and `makeWallsFromDrawing` builds walls, doors and windows in one transaction. Underlay code that handles pictures must handle drawings too (`isDrawingUnderlay`, `scaleLimits`, `editor.underlayStatus`).
- **Imported models** (`domain/models.ts`, `editor/modelLibrary.ts`, ADR 0012): a model is converted once to a GLB asset (`convertModel` in `@keystone/engine-3d`) in its file's own units and axes; a `Model` entity keeps `unit`, `up`, `bounds`, `outline`, material names and `use` (`furniture` or `reference`). Change them only through `setModelUnit`, `setModelUp`, `setModelUse` and `removeModel` (refused while pieces use it), which keep every piece in step.
  - A piece of a model is `Furniture` with `item: "model:<id>"` (`modelItemId`). `furnitureItem` finds model items through the registry the editor refreshes with `setImportedModels` on every `Model` change: never build model items by hand. Model finish slots are `m0`, `m1`, … (one per material, `itemSlots` / `slotSpec`), showing the file's own material until set; code that lists a piece's slots must use `itemSlots`, not `main`/`trim`.
  - Imports go through `importFiles`: files dropped with a model (textures, MTL, `.bin`) are its parts; `addModel` puts the GLB in the asset store, then commits the model and a first piece as one undo step. Reference pieces may sit below the floor (negative `elevation`); furniture may not.
  - Scene sync shares one parsed model per asset (`ModelLibrary`, `modelFitMatrix`); never mutate its geometries or materials. Finished slots use `metricPart` (UVs in metres).
- **HDRI skies** (ADR 0012): `lighting.hdri` (`asset`, `name`, `turn`) names an RGBE asset; change it only through `setSkyPicture`, `turnSky` and `removeSky`. Its sun and light are derived (`SkyPanoramas`, `analysePanorama`), never stored; with a sun, `editor.sunState()` is the picture's (`panoramaSunState`) and the weather is clear, without one it's overcast. Assets a document needs come from `documentAssets` (underlays, models, the sky).
- **Exports** (`editor/sceneExport.ts`, `editor/planSheet.ts`, `editor/exports.ts`, ADR 0013) are written from what the editor already derives; they change nothing in the document and make no undo step. The dialog's choices are per browser (`exportSettings`, `updateExportSettings`).
  - 3D exports copy scene sync's objects (`exportEntries`, `levelGroup`, `buildExportTree`); never build export geometry another way. Drawing aids never go out: lines, sprites and meshes whose material has `userData.aid`, so mark new helper materials that way. A material named for people in exports carries `userData.exportName`; library materials go by their name.
  - The PDF is laid out from the plan model by `layoutSheets`, in paper mm; a plan style missing from `PRINT_STYLES` is left off the sheet, so add one for a new style that should print.
  - `exportFile` asks for the save target before it makes the bytes (browsers show the save dialog only straight after a click).
- **Dimensions** (`domain/dimensions.ts`) attach their ends to wall corners, faces, ends and opening jambs. The `keepDimensions` commit hook moves attached ends and deletes dimensions whose wall or opening is gone, in the same transaction; never patch them by hand. Dimensions are annotations: selectable and deletable, but not elements (not counted, not moved with a selection).
- Add a `data-testid` for anything e2e tests must read. E2E tests can find a model point on screen with `window.houseStudioTest.toScreen(x, y, z)` or `toPlan(x, y)`, read the materials the selected objects' meshes show with `selectedMeshMaterials()`, read how the 3D view is lit with `lighting()` (with `sky` for an HDRI), and read copies of the walls, openings, underlays, imported models and furniture with `walls()`, `openings()`, `underlays()`, `models()` and `furniture()` (all read-only).

## Rules

- **Products never import from each other.** Promote shared code to `packages/` instead.
- **Keep docs true.** When scope or a decision changes, update the PRD / MILESTONES / ADR in the same change, and bump its "Last updated" date.
- **Expensive-to-reverse choices get an ADR** before code depends on them.
- **Open questions** live in each PRD's "Open questions" table. When the user decides one, record the answer there (and in an ADR if architectural).
- **house-studio specifics:** the parametric document is the source of truth; geometry is derived. Lengths are stored in millimetres, model is Z-up. Every import commits as a single undo step.
