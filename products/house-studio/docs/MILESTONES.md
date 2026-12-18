# Milestones: `house-studio`

Status: Draft · Last updated: 2026-12-18 (M4 slice 5: the scale and room names from the drawing)

Each milestone ends in a **demo**: something a real user can do end to end. **MVP = M0 to M3**, then private beta.

| Milestone | Status      |
| --------- | ----------- |
| M0        | Done        |
| M1        | Done        |
| M2        | Done        |
| M3        | Done        |
| M4        | In progress |
| M5 to M6  | Not started |

---

## M0: Foundations ✔ (2026-12-02)

- Monorepo scaffold: pnpm workspaces, Turborepo, TypeScript strict, ESLint, Prettier, Vitest, Playwright, CI
- App shell: Vite + React; `@keystone/ui` seed (tokens, layout, toolbar, panel, inspector)
- 3D viewport: orbit/pan/zoom, grid, units display, selection highlight, perf overlay
- `@keystone/doc-model` skeleton: entity store, commands, undo/redo, autosave to OPFS, save/open `.hsproj`

**Demo:** open the app, place an object, move it, undo/redo, reload the tab and it's still there.

**Delivered:** all of the above, with a `Block` (massing box) as the stand-in element. Extras beyond scope:

- Merged undo steps for rapid edits (nudges, colour picker)
- Metric and imperial units per project, with a length parser that accepts `1.2m`, `120cm`, `4' 6 1/2"`
- Hover highlight, x-ray selection outline, arrow-key nudging, multi-select (Shift-click, Ctrl+A)
- New project is undoable instead of a confirm dialog

**Verified:** 103 unit tests, 3 Playwright end-to-end tests (the demo above, delete-undo, unit entry), lint, types and build all pass. Checked by eye in light and dark mode on the WebGPU backend.

**Not verified:** the WebGL2 fallback path by eye, Safari and Firefox, the CI workflow itself (no git remote yet), and Save/Open through the browser file dialogs (the `.hsproj` format is unit-tested).

## M1: Core modeling ✔ (2026-12-06)

- ✔ Wall tool with snapping, inference guides, numeric length/angle entry
- ✔ Auto-joins (L/T/X), edit by dragging endpoints, thickness, height, justification; wall types with layers
- ✔ Doors and windows hosted in walls, parametric, starter type library
- ✔ Levels, floor slabs, ceilings; rooms auto-detected with names and areas
- ✔ Synced 2D plan view and 3D view; dimension tool

**Demo:** model a 2-storey, 3-bedroom house from scratch in under 15 minutes. See [the demo run](#demo-run--2026-12-06).

### Slice 1: Walls ✔ (2026-12-02)

- `@keystone/geometry`: vectors, line and segment intersection, polygons, ear-clipping triangulation, prism extrusion
- `Wall` entity (reference line, thickness, height, justification); document schema v2 with a v1 migration
- Join solver: L, T, X and n-way joins, mixed thicknesses and justifications, square-end fallback for joins sharper than about 15°
- Wall tool (`W`): click corners; click the first corner to close a room. Snaps to endpoints, midpoints and points on walls (at a wall's base or top edge), locks 0/45/90° directions (Shift: 15° steps, Alt: free), aligns with existing corners, with dashed guides and a live length/angle label. Type a length (`3.6m`, `12' 6"`) or `length<angle` and Enter. Backspace removes the last corner; the whole chain is one undo step
- Editing: select walls, drag to move (joined walls stretch to follow), drag end handles to reshape, inspector for length, angle, thickness, height and justification (several walls at once too), settings for new walls

**Verified:** 158 unit tests (including sampling tests that wall outlines tile with no gaps or overlaps for L, T, X, Y and mixed layouts) and 7 Playwright tests (4 new: closed room with typed lengths, undo/redo and reload; typed-entry feedback and Backspace; inspector edits; new-wall settings). Checked by eye in Chrome on WebGPU, light and dark: drawing a room by clicking and by typing, snapping from a wall's top edge, T joins, endpoint drag and wall move with neighbours following.

**Not yet:** wall types with layers (thickness lives on the wall for now; types will migrate it), walls crossing mid-span without a shared point don't join, very sharp joins (under about 15°) can leave a small notch at the outer corner.

**Next slice:** doors and windows hosted in walls (needs openings cut in wall geometry), then rooms, slabs and levels, then the 2D plan view.

### Slice 2: Doors and windows ✔ (2026-12-04)

- `Opening` entity hosted by a wall: type, centre offset along the wall's reference line, width, height, sill, hinge jamb and the face it opens towards. Document schema v3; v1 and v2 documents load unchanged, and openings whose wall is missing are dropped on load
- Starter type library (built in): single door, double door, sliding glass door, open passage; casement, fixed and sliding windows. Each has standard sizes and its own frame, leaf, glazing and handle model; hinged doors draw their swing on the floor
- Real holes: the wall mesher cuts a rectangular hole through the full thickness for each opening and the wall stays a closed solid of the right volume (tested at L corners, T joins, three-way joints and over random layouts)
- Door (`D`) and window (`N`) tools: hover a wall to preview with live gap dimensions to the nearest corner, joining wall or opening. Snaps to the middle between those or to whole 50 mm (1") gaps from the nearer one; type a distance from the nearer one and Enter. Doors open towards the side you point from. Tool settings pick the type and size of the next ones
- Openings keep 10 mm from corners, joining walls and each other. Ones that can't fit (say, after a wall gets shorter than a window) stay in the document uncut, drawn as red ghosts with an inspector warning
- Editing: select an opening and drag it along its wall (it stops at neighbours); inspector for name, type, width, height, sill, and left and right gaps (type a gap to move it there), swap hinge, open the other way. Sizes that don't fit are rejected
- Walls carry their openings: moving or reshaping a wall keeps each opening's distance from the wall end that didn't move, then shifts it the least distance needed to fit. Deleting a wall deletes what it hosts. Every edit is one undo step

**Verified:** 190 unit tests (32 new: opening placement, fitting and following, gap readouts, hole meshing with closed-mesh and volume checks, schema migration) and 9 Playwright tests (2 new: place a door and a window, edit them by gaps and size, refit when the wall shortens, undo, cascade delete and reload; tool type presets, a typed distance and dragging along the wall). Checked by eye in Chrome on WebGPU, light and dark: placing with live dimensions, holes from both faces, door swing flipping inside, gap and size edits, refit on reshape, drag stopping 10 mm from a neighbour, delete and undo, the conflict ghost and warning.

**Not yet:** opening types are a built-in library with sizes kept on each opening (a document-level type editor comes with wall types), openings are rectangular, and an opening can't span a place where another wall ends against its host. Not checked by eye: the WebGL2 fallback, Safari and Firefox.

**Next slice:** rooms, slabs and levels, then the 2D plan view (with door and window symbols).

### Slice 3: Rooms, slabs and levels ✔ (2026-12-04)

- `Level` entity: name, floor elevation, floor-to-floor height and slab thickness. Walls, blocks and rooms stand on a level, and walls only join walls on their own level. Document schema v4; older documents load with everything on a ground level
- Levels in use: a level bar in the viewport switches the level being worked on (also `PgUp` / `PgDn`), adds a level on top (one floor-to-floor height up) and can show every level at once. Levels above the active one are hidden so you can see in; only the active level can be picked; the grid moves to its floor; corners on the level below give alignment guides for stacking walls. The level inspector edits name, floor height, floor-to-floor and slab; changing a level's floor or height moves the levels above with it. Deleting a level deletes what's on it, as one undo step
- Rooms found from the walls: every area the walls on a level enclose is a room, traced along the walls' inner faces through L, T and n-way joins, around walls that jut in, less any free-standing walls inside. A `Room` keeps what the user gives it (name, ceiling height) and a point inside it
- Rooms follow their walls in the same undo step as the wall edit: closing an area creates "Room N", moving walls keeps the name, a wall across a room leaves the name on the part holding its label, deleting the wall between two rooms keeps the larger one's name, and opening a room up removes it
- Each room has a label with its name and area; clicking the label (or the floor) selects it. Room inspector: name, area, perimeter, level and ceiling height, for several rooms at once too. The project shows room count and total area
- Floors under each room, a floor slab under each enclosed group of walls (to their outer faces) hanging below the level's floor, and ceilings that face down only, so they never block the view from above
- Shared packages: `@keystone/doc-model` gained commit hooks (edits that run inside a transaction just before it commits, so derived entities stay in the same undo step); `@keystone/geometry` gained a label-point finder (pole of inaccessibility); `@keystone/engine-3d` picking skips hidden objects and lets the caller refuse a pick, and the grid can move to any height

**Verified:** 216 unit tests (26 new: room tracing with T and four-way joints, jutting and free-standing walls, L shapes; rooms followed through moves, splits, merges and opening up; level stacking; commit hooks; label points; schema v4 migration) and 11 Playwright tests (2 new: rooms created, split, renamed, moved, merged, undone and reloaded; levels added, drawn on, switched, hidden, restacked, deleted, undone and reloaded). Checked by eye in Chrome on WebGPU, light and dark, from screenshots of the test browser: a two-level house with floors and slabs, upper levels hidden from below, a selected room outlined, labels readable.

**Not yet:** rooms need walls all round (no room separation lines for open plans yet); labels show through walls; ceilings can't be seen from the orbit camera, so they matter once there is a walk mode and plan views; slabs are derived only (no slab editing or holes until stairs in M2); no copy-a-level yet; wall heights don't follow their level's height; at the default camera angle walls hide most floors, so labels are the easy way to pick rooms. Not checked by eye: the WebGL2 fallback, Safari and Firefox.

**Next slice:** the synced 2D plan view (walls cut at 1.2 m, door swings, room labels) and the dimension tool, which complete M1.

### Slice 4: Plan view and dimensions ✔ (2026-12-05)

Design in [ADR 0003](../../../docs/decisions/0003-plan-view-svg-from-plan-model.md): the plan is SVG drawn from a pure plan model, both views share one editor-view interface, and dimensions are attached to what they measure.

- Views: a Plan / 3D / Split switch in the top bar (`P` flips between plan and 3D). Split shows both side by side; input goes to the view under the pointer, and selection and hover show in both. The choice is kept per browser, not in the document
- The plan of the active level, cut 1.2 m above its floor: walls the plane cuts as solid poché, broken where doors and windows pass through; lower walls as outlines; door frames, swing arcs and open leaves; window frames and glass, with the wall faces seen below the sill; windows above the cut dashed; openings that don't fit in red; room floors and labels; blocks; the level below faintly; a grid with 1 m and 5 m lines. Line weights stay the same at any zoom. Drag empty space or right-drag to pan, wheel or pinch to zoom about the pointer, `F` fits. The plan fits the level when it first appears and on load, never on its own mid-edit
- Every tool works in the plan: draw walls by clicking or typing, place doors and windows with live gaps, pick by clicking inside or within 4 px of a door, window, wall or block (inside a room picks the room), drag to move, drag wall end handles, place blocks
- `Dimension` entity (document schema v5; v4 documents load unchanged) and the dimension tool (`M`): click two points, then where the line goes. It snaps to wall corners, wall ends, and door and window edges; straight across (0/45/90°) to a wall face; to any point on a face; then the grid. Shift: 15° steps; Alt: no snapping; Backspace steps back; Esc cancels. It measures along the direction from the first point to the second
- Dimensions are attached to what they snapped to (corners, faces, wall ends, jambs) and follow every edit in the same undo step; deleting a wall or opening deletes the dimensions attached to it. Drawn over both views with ticks, values reading left to right or bottom to top. Click the line or value to select; drag to move the line; the inspector shows the length, which ends are attached and the angle
- Shared packages: `@keystone/engine-3d` framing fits the narrower field of view (so tall split panes fit) and measures its container first (so fitting right after a layout change is right); `@keystone/ui` gained a dimension icon

**Verified:** 257 unit tests (41 new: plan drawing of walls, doors, windows cut and above the cut, low walls, conflicts, rooms, blocks and the level below; plan picking order; plan camera pan, zoom, fit and grid steps; dimension anchors, geometry, following edits and deletion with their walls; dimension snapping; dimension layout and hit testing; schema v5) and 13 Playwright tests (2 new: draw, place a door and a window, select and edit in the plan, split view with a 3D pick shown in the plan, zoom about the pointer, view and drawing kept over a reload; a corner-to-corner dimension stretched by a wall move, undone, selected by its value, deleted, undone, reloaded, shown in 3D and deleted with its wall). Checked by eye in Chrome on WebGPU: split view in dark (room, door swing and window from the plan, dimensions in both views) and light (room labels, both views fitted side by side).

**Not yet:** one dimension per pair of points (no chains, angular, radial or automatic dimensions); dimension values can't be typed to move what they measure; dimensions can't attach to blocks or room outlines; no box select in the plan; wall hatches and line weights by wall type wait for wall types; plan export to PDF comes in M3. Not checked by eye: the WebGL2 fallback, Safari, Firefox, touch input.

### Close-out: wall types with layers ✔ (2026-12-05)

Design in [ADR 0004](../../../docs/decisions/0004-wall-types-in-the-document.md): wall types are document entities with layers, each wall points at one, and the wall keeps its thickness as the type's total.

- `WallType` entity: a name and layers listed exterior first, each a built-in material and a thickness. Walls gain `typeId` and `flipped`. Document schema v6; the v5 migration turns each distinct wall thickness into a generic type ("Generic wall, 150 mm"), so walls keep their shape
- Starter library in code, copied into the document when first used: generic 200 mm, brick cavity, rendered block, timber frame, concrete, stud partition, block partition. Built-in materials (brick, blockwork, concrete, insulation, timber, cladding, render, plaster, plasterboard, air gap, generic), each with a face colour, a cut colour and a plan hatch
- Exterior side: a wall's exterior is its right face looking from start to end, unless flipped. The wall tool flips the walls of a room drawn clockwise, so exteriors face out either way; Flip in the inspector swaps one wall
- Inspector: a Type list (project types, then the library) for walls and for the wall tool; a Layers panel to rename the type, change each layer's material and thickness, reorder, add and remove layers, flip the wall and duplicate the type for the selected walls. It says how many walls an edit changes. Editing a type changes every wall of that type and refits their openings, as one undo step
- Typing a thickness for a wall (or the wall tool) gives it a variant type, "Brick cavity wall, 400 mm", with the thickest layer resized; a type with the same layers is reused instead of making another. The other walls of the type keep it
- Plan: each cut wall is drawn as one hatched band per layer (brick and timber diagonals, blockwork and insulation crosshatch, concrete dots, finishes and air plain) under the wall outline; generic walls stay plain poché. Hatch spacing stays the same at any zoom
- 3D: each long face shows that side's finish, the top shows the layers in cut colours, and wall ends and door and window reveals show each layer; the wall stays one closed solid
- Shared packages: `@keystone/ui` gained a `Select` (native, with option groups) and arrow, close, copy and flip icons

**Verified:** 269 unit tests (12 new: the type library and layer rules, layer bands with flipping and scaling, face materials, variants and reuse, the v5 migration in metric and imperial, load repair of missing types and mismatched thicknesses; layered wall meshes stay closed with the right volume at joins and openings, both ways round; one hatched band per layer around a door in the plan) and 15 Playwright tests (2 new: pick a layered type for a room, edit a layer for every wall, vary one wall's thickness, flip, undo, redo and reload; the tool's type for new walls, a clockwise room with brick still outside, and a tool thickness that draws with a variant). Checked by eye in Chrome on WebGPU, light and dark, from screenshots of a fresh browser: a brick cavity house with a stud partition, a door and two windows, in split, plan close-up and 3D, and the Layers panel. A real autosaved v5 document loaded through the migration with no errors.

**Not yet:** no layer priorities at joins: each wall's layers run to its join line, so they line up at a corner only when both walls have the same layers the same way round (mixed types meet band against band); variants can pile up, and there is no list of the project's types or a way to delete unused ones; materials were built in until M2 slice 3; walls lower than the plan cut are outlines without layers; only one wall type per wall (no stacked or sloped walls). Not checked by eye: the WebGL2 fallback, Safari, Firefox.

### Demo run ✔ (2026-12-06)

The M1 demo timed in Chrome on WebGPU, driving the real editor with mouse and keyboard from an empty project: a 10 × 8 m house on two storeys. Ground floor: living room, kitchen, hall, WC and study. Upper floor: three bedrooms, a bathroom, a landing and a corridor. Brick cavity outside walls, block partitions, 10 doors, 16 windows, every room named, two overall dimensions, then a look in 3D.

- **Time:** 7.4 minutes, by Claude driving the editor in a browser (about a minute of that was an input problem in the automation, not the editor). The same house, scripted as an e2e test, takes 118 actions (clicks, shortcuts and typed values); at 4 to 6 seconds an action, a person who knows the tools should take about 8 to 12 minutes. Not yet timed with a person.
- **Fixed from the run:**
  - Starting a wall on another wall landed wherever the pointer was (4490 mm instead of 4500), so every length, area and gap after it had decimals. Points on a wall now snap to whole drawing steps from its nearer end, and the wall tool shows that distance while hovering.
  - A wall drawn across another didn't join it, so the rooms on both sides disappeared and lost their names (here, the upstairs corridor wall across the bathroom wall). The wall tool now splits a new wall where it crosses others; Backspace takes it back whole.
  - Naming eleven rooms took three actions each. Double-clicking a room label now puts the cursor in its name.
- **Left as is**, for M2 or later: room labels show through walls in 3D; walls stop at their own height, so the slab edge shows as a grey band between storeys; there is no copy-a-level, so the upper outline is drawn again (quick, since it snaps to the corners below); the tool's wall type is picked again on each level; moving or reshaping a wall across another still doesn't join it.

**Verified:** 272 unit tests (3 new: where a new wall crosses others; on-wall snapping now tested for whole steps from the nearer end) and 17 Playwright tests (2 new: the whole demo, checking exact totals of 17 walls and 120 800 mm of wall, 11 rooms and 142.8 m², 10 doors and 16 windows, kept over a reload, and logging its action count; a wall drawn across another making four rooms, and Backspace taking a split wall back whole). Checked by eye in Chrome on WebGPU, dark and light: the demo house in plan and 3D, the distance readout on a wall, a wall drawn across the cross wall making rooms on both sides, and double-click renaming.

**Not verified:** a timed run by a person; the WebGL2 fallback, Safari and Firefox.

**Next:** M2.

## M2: Roofs, stairs, furnishing, materials ✔ (2026-12-10)

- Roof generator from footprint: gable, hip, shed, flat; overhangs and pitch
- Stairs: straight, L and U; auto openings in slabs above
- Furniture library with search, drag and drop, wall/floor snapping and shared geometry: a parametric starter catalog first, imported glTF models as assets in M3 ([ADR 0008](../../../docs/decisions/0008-furniture-from-a-parametric-catalog.md))
- PBR materials: paint, tile, wood, stone presets; per-face assignment
- Lighting: sun from location + date/time, interior lights, HDRI environments

**Demo:** a fully furnished, textured house that looks good in real time.

Slices, in order: 1 roofs; 2 stairs and slab openings; 3 materials; 4 furnishing and the asset library; 5 lighting; then the demo run.

### Slice 1: Roofs ✔ (2026-12-06)

Design in [ADR 0005](../../../docs/decisions/0005-roofs-from-footprints-by-weighted-skeleton.md): a roof is an entity over a footprint, each of its edges sloping or a gable, shaped by a weighted straight skeleton.

- `@keystone/geometry` gained `straightSkeleton(polygon, weights)`: a weighted straight skeleton as a wavefront simulation (edge, split and collapse events, parallel edges overtaking, forced events so it always moves on) that checks its own result and returns null rather than a wrong one
- `Roof` entity: outline, one slope-or-gable kind per edge, pitch, overhang, thickness and base height. Document schema v7 (v6 loads unchanged). Hip, gable, shed and flat are arrangements of edges, so any mix works
- Roof tool (**R**): hover inside a house to see the roof it would get, in 3D and the plan; click to add it. It covers everything the outside walls enclose, sits on the tallest wall under its edges, and picks the first arrangement of the chosen shape that can be built. Clicking a footprint that has a roof selects it
- Inspector: shape (Hip, Gable, Shed, Flat), Turn ridge (gables to the other wing ends, or a shed to the next edge it can slope from; hidden when there's no other way round), pitch, overhang, thickness, base height, the top height and roof area, and each edge as Slope or Gable. Edits that would leave a roof unbuildable are refused
- Roofs follow their walls: move, reshape or nudge a wall and the roof moves with it in the same undo step (and live while dragging); gables stay on the edges that carry on from gables
- 3D: covering, soffit and fascias as one closed solid; under each gable edge a panel as deep as the wall below, in its outside and inside finishes. Plan: the eave line, ridges, hips and valleys dashed. Roofs are picked by a click near their lines or in the overhang (a click inside a room still picks the room) and never dragged
- A Roofs toggle in the level bar hides every roof to see into the rooms; the roof tool turns roofs back on
- Shared packages: `@keystone/ui` gained roof and rotate icons, and segmented controls in a field share its width out

**Verified:** 311 unit tests (39 new: the skeleton on squares, rectangles, gables, sheds, L, T, plus, U and a narrow arm, at millimetre scale, refusing bad input, and fuzzed over 300 random stepped outlines with mixed weights, 300 star outlines and 300 outlines with gables at inside corners (right or null, and the near-upright retry always valid); roof shapes and turning, offsets, hip, gable, shed and flat geometry as closed solids with the right volume, L roofs in every shape, random stepped footprints in every shape, refusing unreachable edges and too much overhang, gable profiles and infill, the wall under an edge, following a footprint and carrying edges across; arranging and turning past unbuildable arrangements; the plan's roof lines, bounds and pick order; schema v7) and 18 Playwright tests (1 new: add a gable roof, a second click selecting it, turn the ridge, undo and redo, hip at 45° with the top height checked, a refused pitch, a wall moved 1 m taking the roof with it, undo and redo, hide and show, delete and undo, reload). Checked by eye in Chrome on WebGPU, dark and light: an L-shaped house with gable, turned, hip and shed roofs in 3D, split and plan, the preview while hovering, a wall nudge with the roof following, hide and show, and a reload. That check found and fixed three things: turning an L's gables put two side by side (now never), the shape control overflowed the inspector, and roof lines were invisible on the dark plan.

**Not yet:** no drawn roof outlines, so no lean-to over a lower wing and no roof over part of a house; roofs over separate footprints or levels don't join; walls don't rise to the roof (the gable panel belongs to the roof, so no windows in gables yet); no dormers, skylights or roof windows; the roof hides the rooms under it in 3D unless roofs are hidden; a gable at an inside corner, or a shed sloping from a short edge, can't always be built and is refused. Not checked by eye: the WebGL2 fallback, Safari, Firefox.

### Slice 2: Stairs and slab openings ✔ (2026-12-07)

Design in [ADR 0006](../../../docs/decisions/0006-stairs-and-slab-openings.md): a stair is an entity on a level that climbs to the floor of the next, and its footprint is cut out of the floor above by polygon booleans.

- `@keystone/geometry` gained regions, which are polygons with holes:
  - `unionPolygons`, `subtractPolygons` and `intersectPolygons`, on Clipper2 (`clipper2-ts`)
  - `triangulateRegion`, on earcut, with skipped points put back so solids stay closed
  - `extrudeRegion`
  - Both libraries are plain JavaScript, so there's still no WASM
- `Stair` entity: shape (straight, L or U), foot, direction, side, width, risers, going, risers to the landing, and the gap between a U's flights. Document schema v8 (v7 loads unchanged). The rise is derived: to the floor of the level above, or the level's own height on the top level
- Stair tool (**S**): click the foot, then the way up; an L or U turns where you click.
  - It snaps to corners and wall faces; Shift gives 15° steps. A preview shows in the plan and in 3D, before the first click and between clicks.
  - New stairs get as few risers as keep each one under 180 mm. They lie on whichever side of their edge keeps them out of walls.
  - Esc, Backspace or undo drops the foot.
- Inspector:
  - Fields: name, shape, width, risers, going, risers to the landing (L and U) and gap (U), with Turn (a quarter about its middle) and Flip (to turn the other way).
  - Readouts: riser height, rise, pitch and walking length.
  - Warnings past comfortable limits (risers over 220 mm, goings under 220 mm, steeper than 42°, or a stride outside 550 to 700 mm), with a button for the riser count that fits.
  - Edits that can't make a stair are refused.
- Stairs move with the selection (drag or nudge), are counted and deleted like other elements, and are counted in the project panel
- 3D:
  - Each flight is a closed stepped solid over a 150 mm waist, the landing is a box, and the treads are wood.
  - The stair's footprint is cut out of the floor slab and room floors of the level above, and out of the ceilings of rooms on its own level.
- Plan:
  - The stair is filled. Treads under the 1.2 m cut are solid and those above are dashed, with a break line, the walking line with an arrow, and a circle at the foot.
  - On the level above, the opening is drawn as a void with the whole stair seen from above.
- Shared packages: `@keystone/ui` gained a stair icon. The roof's triangle collector became a shared `meshSink` for roofs and stairs

**Verified:** 343 unit tests and 19 Playwright tests.

- 32 new unit tests:
  - Booleans with holes, notches, splits, islands in holes and empty input.
  - Triangulation area and kept collinear points.
  - Closed extrusions with the right volume.
  - Rise and riser counts.
  - Straight, L and U layouts and footprints, and landing clamping.
  - Closed solids for every shape, tread area and flight volume.
  - Plan lines at the cut and seen from above.
  - Warnings, quarter turns and flips, and schema v8.
- 1 new Playwright test:
  - Two levels, and Esc dropping a foot.
  - A straight stair along a wall that lies away from the wall, and its readouts.
  - An L with undo and redo, and a refused landing.
  - A U, then a turn and undo.
  - Too few risers warned and fixed.
  - The opening on the level above.
  - Select, nudge and undo; delete and undo; reload.

Checked by eye in the built-in browser on WebGPU, dark and light:

- Straight, L and U stairs in plan and 3D.
- The treads seen through the opening from above, and the void on the level above.
- An L placed against a wall turning away from it.
- A stair dragged across the room.

**Not yet:**

- No winders or spiral stairs, and no railings or balustrades.
- Openings cover the whole footprint rather than just where headroom needs them, and room areas don't subtract them.
- No openings drawn by hand (voids, lift shafts).
- A stair on the top level climbs its level's height to nowhere.
- Stairs aren't checked against walls, doors or each other once placed.

Not checked by eye: the WebGL2 fallback, Safari, Firefox, imperial units.

### Slice 3: Materials ✔ (2026-12-07)

Design in [ADR 0007](../../../docs/decisions/0007-materials-and-finishes.md): materials are document entities with procedural PBR textures, and walls, rooms, roofs and stairs get finishes.

- `Material` entity: name, category, colour, roughness, metalness, a pattern (plain, tiles, brick, boards, coursed stone, roof tiles, standing seam) with its unit size, joint width and colour, tone variation between units, and a plan hatch. Document schema v9: v8 loads with the layer materials it uses copied in.
- A starter library of 36 materials in code, copied into the document when first used (the `keepMaterials` commit hook, last after `keepRoofs`):
  - The eleven layer materials from ADR 0004, under the same ids.
  - Seven paints, five tiles, three wood floors, four stones, polished concrete, zinc and steel, and three roof coverings.
- Finishes:
  - Walls: each face. Rooms: floor, ceiling and walls (every wall face in the room). Roofs: covering. Stairs: treads.
  - Unset slots show a default: oak floors and treads, white ceilings, clay roof tiles, and wall faces their type's outer layer.
  - A wall face takes its own finish, else its room's wall finish, else its type's layer. A face that runs into two rooms past a T join is split where the other wall meets it, from the stretches the room tracing records; nothing about the split is stored.
- Textures are made in the browser: each pattern is laid out by seeded, pure code (`domain/materialPatterns.ts`) and painted to a canvas as a colour map, with a normal map from its joints and grain. Every mesh gets world-scale UVs from `planarUVs` in `@keystone/geometry`, so a 600 mm tile is 600 mm everywhere and roof tiles run up the slope. No image files and no WASM.
- Inspector: a Finishes panel for a selected wall (faces named by the room each looks into, or Outside), several walls (all faces), rooms, a roof or a stair.
  - Each finish is one row: a swatch, the material and where it comes from (default, the room, the wall type). A click opens the picker, grouped by category with the likeliest categories for that surface first.
  - Under the picker: Reset, and the material's name, colour, finish (matte, satin or gloss), pattern, unit size and joint colour, with how many surfaces and walls use it. Edits change every one of them; Duplicate makes a copy for just this surface.
  - Wall layers pick from the same materials, grouped by category.
- Paint tool (**K**): click a wall face, floor, roof or stair to finish it with the current material, in 3D or the plan. Shift-click a wall paints every wall in the room it faces; Alt-click picks up a material. The inspector shows the material and what a click would paint.
- Wall meshes split their long faces at given stations into parts that stay closed; a split inside an opening joins the part before it.
- Shared packages: `@keystone/geometry` gained `planarUVs`; `@keystone/ui` gained paint and chevron icons, and test ids on segmented controls and colour inputs.

**Verified:** 371 unit tests and 20 Playwright tests.

- 28 new unit tests:
  - The library: unique ids, valid looks, the old layer ids, defaults present.
  - Finish slots, setting and clearing them, defaults, `ensureMaterials` and usage counts.
  - Face parts: corners carried round, gaps between rooms, merging and overlaps.
  - Pattern layouts: deterministic, tile grids, brick bond on even courses, stone courses filling the repeat, bounded mosaics.
  - Planar UVs on level, upright and sloping faces.
  - Split wall faces closed with the right volume and part areas, with layers and a window; room spans at T joins; schema v9.
- 1 new Playwright test:
  - Room defaults, a tiled floor and sage walls, with undo and redo.
  - A wall's faces named by their rooms, one from the room and one from the wall type.
  - The paint tool on one face, Shift-click for a room's walls and Alt-click to pick up the floor tile, in the plan.
  - Reset a face back to its room; the 3D meshes carrying the paints and the tile.
  - Edit the tile's colour with undo and redo, rename it, share it with a second floor, duplicate it for that floor, and reload.

Checked by eye in the built-in browser on WebGPU, dark theme, on the autosaved house from earlier slices (four levels, stairs and a gable roof):

- Clay roof tiles on the roof, oak floorboards and treads, and the Finishes panel's defaults.
- The floor picker (wood, tile and stone first), a grey porcelain floor, sage room walls on the inside faces only, and the material editor.
- The paint tool naming its target and painting one outside face blue, kept through a reload.

That check found and fixed one thing: a library material jumped to the front of its group once used, moving under the pointer; swatches now keep the library's order.

**Not yet:**

- No image-based textures, so no photo-real wood or stone; patterns are drawn, and there's no herringbone, hex or chevron tile.
- No finishes on doors, windows, skirtings or the edges of floor slabs; gable panels take their wall's own face finish but not its room's; no finish on part of a face (a tiled splashback).
- Materials can't be deleted, and unused ones stay in the document once copied in.
- No texture rotation or offset per surface, and no displacement.

Not checked by eye: the light theme, the WebGL2 fallback, Safari, Firefox, imperial units.

### Between slices: tool library and WASD movement ✔ (2026-12-07)

Asked by the user before slice 4 (items 1 and 2 in [Feature ideas](FEATURE-IDEAS.md)).

- **Tool library:** a button at the top of the tool rail opens it into a 236 px panel listing every tool with what it places: the wall types (the project's and the starter library's, with thickness), the door and window types (with size), the four roof shapes and the three stair shapes. A click on one sets it for its tool and starts the tool; the tool's current type stays marked. Each group folds away, and the panel closes back to icons. Open or closed is a per-browser preference, like the views.
- **WASD movement:** holding **W**, **A**, **S** or **D** moves the view under the pointer whenever no text field has focus; **Q** and **E** go down and up, and Shift moves three times as fast. Keys are read by physical position (`KeyboardEvent.code`), so they sit under the left hand on any keyboard layout.
  - In 3D the camera walks over the ground, forward being where it looks, carrying the orbit target with it, at a speed scaled to how far away the target is; it never goes below 10 cm. Orbit, pan and zoom carry on from where it stopped.
  - In the plan the view pans north, west, south and east at 70% of its size a second, and Q and E zoom in and out about the middle.
  - Typed lengths still take letters (`12' 6"`) once a number is being typed.
- **New tool keys**, since W, D and S now move: **L** walls, **O** doors, **T** stairs. The others (V, N, M, R, K, B) are unchanged, and every tool is one click away on the rail.
- Shared packages: `@keystone/engine-3d` gained `walkDelta`, `walkSpeed` and `Viewport.walk`; `@keystone/ui` gained sidebar and chevron icons and test ids on tool buttons.

**Verified:** 379 unit tests and 22 Playwright tests.

- 8 new unit tests: walking forward, sideways and up, turning, looking straight down, the eye-height floor and walk speed; panning the plan at a steady speed at any zoom, and zooming about the middle.
- 2 new Playwright tests:
  - Open the library, pick a window type, a roof shape and a stair shape, and see each tool start with it; draw a wall with a picked brick cavity type; fold a group; open and closed survive reloads.
  - W, A, S and D pan the plan, Q and E zoom it, and typing in a field leaves it still; in 3D, W walks closer, D steps right and E rises; L, O and T pick their tools.
- Every earlier Playwright test, the M1 demo included, runs on the new keys.

Checked by eye in the built-in browser on WebGPU: the open library in the dark theme beside the 3D view, in imperial units, while a house was being drawn with it.

That check found and fixed two things:

- Door and window sizes in feet and inches squeezed their names out of the row; a size that doesn't fit now wraps under the name.
- A library wall type jumped to the top of the list once a wall used it, moving under the pointer; wall types now keep the library's order, as materials do.

**Not yet:**

- No mouse look: W walks toward where the orbit camera faces, and turning is still a left-drag orbit. There's no collision with walls or floors; that comes with the third-person walk (feature idea 4).
- The library lists types; it doesn't add or edit them (that stays in the inspector), and has no search or thumbnails.

### Slice 4: Furnishing and the furniture catalog ✔ (2026-12-09)

Design in [ADR 0008](../../../docs/decisions/0008-furniture-from-a-parametric-catalog.md): furniture is a document entity placed from a parametric catalog in code. There are no model files yet; imported glTF models join in M3 as `Asset` entities.

- `Furniture` entity: name, level, catalog item, position, height off the floor, rotation, size (width, depth, height) and two finishes. Document schema v10 (v9 loads unchanged). Pieces are elements: counted, selected, moved, nudged, deleted and hidden with their level.
- A catalog of 34 pieces in seven categories:
  - Living room: three-seat, two-seat and corner sofas, armchair, coffee and side tables, TV unit, wall TV, bookcase.
  - Dining: rectangular and round tables, chair, sideboard. Bedroom: double, king and single beds, bedside table, chest of drawers, wardrobe.
  - Kitchen: base, sink and wall units, cooker, fridge freezer, island. Bathroom: toilet, basin and vanity, bath, shower. Office: desk and chair. Decor: rug, floor lamp, plant.
  - Each piece is built from boxes, rounded boxes and elliptic frusta for its size, so a wider sofa gets more seat, not stretched arms. An item the app doesn't know shows as a plain box.
- Furniture tool (**I**): a catalog panel with search (names, rooms and keywords), category chips, and a card per piece drawn from its plan symbol with its size. Click a card, then the plan or 3D view; or drag a card onto either view.
  - A ghost follows the pointer. Near a wall face the piece turns its back to the wall and stands against it, its nearer side on whole drawing steps from the face's end; near a second wall it slides into the corner. Elsewhere it keeps its turn and snaps to the grid. **Space** turns it a quarter; Alt places it freely.
  - Room labels let clicks through while placing, since they sit where a table or rug goes.
  - The tool rail's library lists the seven categories; picking one opens the catalog on it.
- Dragging one piece with the select tool snaps it the same way; Space turns the selected pieces a quarter.
- Inspector: name, type (swapping keeps the place, the facing and any finish the new piece has a slot for), position, width, depth, height, height off the floor and rotation, with Turn. Several pieces edit together. The project panel counts furniture.
- Finishes: two slots per piece with names from the piece (Upholstery and Legs, Top and Base, Bedding and Frame, Fronts and Handles, Ceramic and Taps), defaulting to the piece's materials. The paint tool paints whichever slot is clicked.
  - The material library gained a Fabric and leather category (wools, linens, bouclé, velvets and two leathers), white ceramic, black metal, stainless steel and chrome, and solid oak, ash and walnut for furniture.
- 3D: each piece is one mesh per surface (its two slots, plus fixed materials for taps, hobs, screens and leaves), smooth where curved, with world-scale UVs. Geometry is shared by item and size, so every chair of one size uses one buffer. Wall units and the wall TV hang at their height.
- Plan: each piece's symbol is the outlines of its parts seen from above, drawn thin over the floor; pieces hung above the 1.2 m cut are dashed. The footprint picks it.
- Shared packages: `@keystone/engine-3d` picks report the part of an object that was hit (for painting a slot); `@keystone/ui` gained a sofa icon.

**Verified:** 394 unit tests and 25 Playwright tests.

- 15 new unit tests:
  - The catalog: unique ids, known categories and materials, minimum sizes; every piece built inside its size at its default, smallest and a large size; outward normals in runs by slot; search; unknown items as boxes.
  - Finish slots and defaults; footprints and symbols turning and moving with a piece; facing and quarter turns.
  - Placement: each wall's two faces, standing against the nearest face on whole steps, sliding into a corner and out of a wall it would run into, the grid away from walls, Alt, and no snapping from behind a wall or past its ends. Schema v10.
- 3 new Playwright tests:
  - Search, an empty search, categories; a sofa clicked near a wall standing against it facing the room; a king bed into a corner; an armchair dragged from the catalog onto the plan; width, finish, turn and type changes with undo; delete and undo; reload; the armchair's 3D meshes showing its finishes.
  - The tool rail's categories opening the catalog.
  - A rug placed by clicking on a room's label, and the project's furniture count.
- Every earlier Playwright test, the M1 demo included, still passes.

Checked by eye in the built-in browser on WebGPU, dark and light, metric and imperial: an 8 × 6 m room furnished with a sofa, a king bed in a corner, a dining table with chairs, and a kitchen run with a dashed wall unit, in the plan and 3D; a sofa dragged to the opposite wall turning to face the room; Space turns with undo; the paint tool painting the sofa's upholstery and telling a bed's frame from its bedding.

That check found and fixed four things:

- A click on a room's label while placing selected the room and swapped the catalog out for the room's inspector; labels now let placing clicks through.
- Table tops and legs used the floorboard woods, showing board joints and named "Oak floorboards"; furniture now defaults to new solid woods, and patterns with no joints draw no bevel between boards.
- The project panel didn't count furniture, and the paint tool's hints didn't say furniture can be painted.

**Not yet:**

- Pieces snap only beside pieces along the same wall (since the M2 demo run), not to pieces out in the room; nothing stops pieces overlapping each other or walls once placed.
- Pieces against a wall stay put when the wall moves; they don't follow it as openings do.
- No imported models (M3, as `Asset` entities), no licensed packs, and no per-part finishes beyond the two slots.
- No `InstancedMesh`; shared buffers only. Draw calls in a fully furnished 3-storey house aren't measured yet.
- No counters that join across units, no curtains or blinds hung on windows. (Light fittings that light the room came in slice 5.)

Not checked by eye: the WebGL2 fallback, Safari, Firefox, dragging a card onto the 3D view (the Playwright test drags onto the plan).

### Slice 5: Lighting ✔ (2026-12-09)

Design in [ADR 0009](../../../docs/decisions/0009-lighting-sun-sky-and-light-fittings.md): the project has a site and a moment; the sun, the sky and its environment are worked out from them in physical units; interior lights are light fittings from the furniture catalog.

- `Project` gained `site` (place, latitude, longitude, time zone, north) and `lighting` (date, time, sky, exposure, interior lamps); `Furniture` gained `light` (on, lumens, kelvin). Document schema v11 (v10 loads unchanged). Unset fields show defaults: a city picked from a list of about 90 by the browser's time zone (worked out locally), north up the plan, today at 15:00, a clear sky, lamps on Auto.
- `@keystone/engine-3d` gained, pure and unit-tested:
  - `solarPosition` and `sunTimes` (NOAA's equations, with refraction), and time-zone conversions that get daylight saving right.
  - `daylight` (sun and sky illuminance by altitude and sky kind, through twilight to night), `adaptedExposure`, `kelvinToRgb`, `candela`, and a CPU port of the Preetham sky's light (`preethamIrradiance`).
  - A `LightRig`: the studio rig, or the sun (colour and lux by altitude), a Preetham sky with clouds scaled to its illuminance, and a PMREM environment from that sky. The shadow box is fitted to the visible model. The exposure scales every light rather than the frame, so the grid and helper lines keep their colours. Lamps are batched (`DynamicLighting`), so adding one doesn't recompile materials.
- The sun button in the top bar switches the 3D view between the studio light and the site's sun, sky and lamps (kept per browser). A bar over the 3D view shows the place, the date, a time slider (dragging it is one undo step) and sunrise and sunset.
- The project inspector's **Sun and sky** panel has the 3D light, the place (by region), latitude and longitude (`33.87 S` or `-33.87`), time zone, north (degrees clockwise from up the plan), date, time (`3:05 pm` works), sky (clear, hazy, overcast), exposure in stops, lamps (Auto, On, Off), and where the sun is and when it rises and sets.
- Light fittings: the catalog's new Lighting category has a ceiling light, a pendant, a recessed downlight, a wall light, a table lamp and the floor lamp, each with a lamp (a spot shining down its cone, or a point), lumens and a colour temperature, and an opal diffuser that glows while it shines.
  - Ceiling fittings go to the middle of the room under the pointer and hang from that room's ceiling; they keep to the ceiling when moved, swapped or made taller.
  - Their **Light** panel switches them on or off and sets the brightness (lumens) and the colour (Warm, Soft, Neutral, Cool, or any kelvin).
  - On Auto, lamps come on when the sun is under 6°.
- The plan shows a north arrow, turned by the site's north.
- Room labels now let clicks through to a piece of furniture under them, so a light hung at a room's label (or a table under it) can be selected.
- Shared packages: `@keystone/engine-3d` exports `./sun` and `./light` as Three-free subpaths for domain code; `@keystone/ui` gained sun, bulb and compass icons.

**Verified:** 433 unit tests and 26 Playwright tests.

- 39 new unit tests:
  - The sun: Greenwich at the solstice, the equator at the equinox, Sydney's noon sun in the north, morning east and evening west, the equation of time, refraction at sunrise, London's midsummer sunrise and sunset, the right local day from Los Angeles to Apia, polar day and night at Tromsø, and time-zone conversions across a daylight-saving gap.
  - Light: daylight by altitude, haze and overcast, exposure, kelvin, candela; the Preetham port's colour, its dimming with the sun and its clouds.
  - The domain: default sites (a time-zone alias included), places, coordinates and north written and read, today's date across time zones, real dates, lighting defaults, clock times, sun directions with north turned, London's midsummer sun, lamps on Auto, every fitting's lamp inside its size and in range with a glowing diffuser, lamp overrides, room centres in a rectangle and an L, ceiling placement and height. Schema v11.
- 1 new Playwright test: London picked, a midsummer date and time with the sun's position and day checked; north turned and undone with the plan's arrow; the sun turned on in split view with its bar; dragging the time as one undo step; night with the exposure opened up; a ceiling light placed in the middle of a room at its ceiling, its lamp lit, its brightness and colour changed, an out-of-range colour refused, switched off and undone; Lamps Off and Auto; a reload keeping the site, the moment and the sun view; back to the studio light.
- Every earlier Playwright test, the M1 demo included, still passes.

Checked by eye in the built-in browser on WebGPU, on a furnished one-storey house: afternoon and noon sun with cast shadows and a blue sky with clouds; sunset with an orange horizon; night with a ceiling light lighting its room and its diffuser glowing; the Light panel; the plan's north arrow.

That check found and fixed four things:

- Shade came out strongly blue: the environment now keeps 40% of the sky's colour.
- At sunset the scene went black, because the sky shader dims itself as the sun sets and a fixed scale counted that twice; the sky is now scaled by its own light worked out on the CPU.
- At night the grid and helper lines blew out to white, because WebGPU applies the renderer's exposure to the whole frame; the exposure now scales the lights instead.
- 3000 K lamps looked orange; lamp colours now show halfway to white, as eyes adapted to lamplight see them.

**Not yet:**

- No user HDRI or EXR environments (with imported assets in M3), no cascaded shadow maps, no ambient occlusion: interiors lit by the sky look brighter than real ones, and rooms with no lamps go black at night.
- Lamps cast no shadows and don't light through walls correctly (light passes through walls with no shadow, though a wall's back face is unlit).
- Ceiling fittings don't follow a room's ceiling height when it changes later, only when placed, moved, swapped or resized.
- No sun-path diagram, no shadow study animation, no per-room lamp switching, and no light on the plan.
- The place list is a built-in set of cities; there's no map or search, though any latitude, longitude and time zone can be typed.

Not checked by eye: the WebGL2 fallback, Safari, Firefox, hazy and overcast skies, a wall light, a table lamp or a pendant lit at night, frame time with many lamps.

### Demo run ✔ (2026-12-10)

The M2 demo timed in the built-in browser on WebGPU, driving the real editor with mouse and keyboard from the M1 demo house. The house gets:

- a U stair in the hall, its front door slid along the wall to make room;
- a hip roof;
- floor and wall finishes in nine rooms;
- 37 pieces of furniture: a kitchen run, a dining table for four, a living room, a study, a WC, three bedrooms and a bathroom;
- a ceiling light in all eleven rooms.

Then it is seen in 3D in London's midsummer evening sun at 19:30, and at 22:00 with its 12 lamps on.

- **Time:** 12.3 minutes by Claude driving the editor in a browser.
  - About 7 of those minutes went on diagnosing and fixing what the run found, and on redoing the work it spoiled (the painting, and three pieces placed again). The driving itself took about 5 minutes.
  - Scripted as an e2e test (`e2e/demo-m2.spec.ts`), the M2 part takes 151 actions after the M1 house, which is drawn through the same steps as the M1 demo.
  - At 4 to 6 seconds an action, a person who knows the tools should take about 10 to 15 minutes. Not yet timed with a person.
- **Fixed from the run** (and while scripting it):
  - Room labels in 3D showed through walls, floors above and the roof (left as is in M1). A label now stands just under its room's ceiling and shows only while that point is in sight. Labels are laid out again when a hidden view is shown; they had stuck in the corner on switching to 3D. With every tool but select, clicks go through them; a label in the middle of the house had swallowed the roof tool's click.
  - The slab edge showed as a grey band between storeys (left as is in M1). It now takes the finish of the wall below, so the brick runs on from storey to storey.
  - Furniture didn't line up with pieces already along a wall, so a kitchen run had gaps and overlaps. A piece now slides against a neighbour's side within reach. It moves out of any piece it would overlap, the shorter way that keeps it on the wall face; the first try had pushed a floor lamp into the wall behind a sofa.
  - In a corner, the pointer's last few millimetres decided which wall a piece backed onto, and the fridge turned its door into the next unit. When the two walls are about as near, the piece's turn now decides, so Space picks the wall.
  - Rugs no longer stand against walls, which had cost them their turn.
  - A U stair's second flight could overshoot, and its landing didn't move when the risers changed. New U stairs now turn at least half way up, and changing the risers keeps the landing in proportion.
  - In the paint tool, the line saying what a click will paint changed height as the pointer left the view. The swatch grid jumped, so clicks landed between swatches; the line now always takes two lines.
  - The side panel now keeps room for its scrollbar, so its contents (the furniture categories) don't rewrap as the scrollbar comes and goes.
- **Left as is,** for later:
  - The M1 house had no room for a stair until its front door slid along. Nothing warns that a room is too small for a stair.
  - An inspector field keeps focus after Enter, so the next key pressed (a tool shortcut, Delete) goes to the field until Escape.
  - In a small window the levels panel covers the plan's top-left corner, and zoom to fit doesn't allow for it.
  - In the plan, a click on a piece standing over a wall selects the wall.
  - A drag that starts on a wall in 3D moves the wall, even when an orbit was meant. Undo takes it back.
  - The furnished house makes 1211 draw calls (38.9k triangles); furniture meshes aren't merged or instanced yet. Frame time wasn't measured, since the browser pane was hidden.

**Verified:** 437 unit tests and 27 Playwright tests.

- 4 new unit tests: sliding against a piece along the face; never overlapping one, and ignoring pieces out in the room; sliding out of a piece without leaving the face or going into the wall across it; a piece's turn picking the wall in a corner.
- 1 new Playwright test, the M2 demo. It checks:
  - the stair's risers, landing, riser height and pitch, and that it lies inside the hall;
  - the void upstairs and the roof's top height;
  - where the fridge, the cooker, the sink, the floor lamp and the rug end up, and which way they face;
  - 48 pieces, 1 stair, 1 roof and 93 objects;
  - the evening sun with no lamps on and no labels through the roof;
  - 12 lamps at 22:00;
  - everything kept over a reload.
- The M1 demo now shares its house-drawing steps with it (`e2e/demoHouse.ts`) and still passes with 118 actions. The stairs test checks the landing following the risers.
- Checked by eye in the built-in browser on WebGPU, dark theme:
  - the evening and night views of the whole house;
  - the ground floor at night with each room's label;
  - labels hidden under the floor above and the roof;
  - brick running on past the floor between storeys;
  - the furnished plan.

**Not verified:** a timed run by a person; the WebGL2 fallback, Safari and Firefox; frame time with the house furnished and lit.

**Next:** M3.

## M3: Import v1 + exports ✔ (2026-12-12) → **MVP, private beta**

- Image/PDF underlay with scale calibration and trace tools
- DXF import: layers as underlay, layer → element mapping
- glTF/GLB, OBJ, FBX, STL as furniture or reference geometry
- Exports: glTF, OBJ, PNG render, PDF floor plan
- Onboarding, sample projects, crash reporting, analytics (privacy-respecting)

**Demo:** take a real floor-plan photo, trace it into a full 3D house, furnish and export in under 10 minutes. See [the demo run](#demo-run--2026-12-12).

Slices, in order: 1 image and PDF underlays with calibration and tracing; 2 DXF import; 3 imported models (glTF/GLB, OBJ, FBX, STL) as furniture or reference, with user HDRI skies; 4 exports (glTF, OBJ, PNG render, PDF plan); 5 onboarding, sample projects, crash reporting and analytics; a design pass; then the demo run.

### Slice 1: Underlays and tracing ✔ (2026-12-10)

Design in [ADR 0010](../../../docs/decisions/0010-underlays-and-project-assets.md): pictures are kept beside the document as content-addressed assets, and an `Underlay` entity places one on a level.

- **Project assets.** `@keystone/doc-model` gained an `AssetStore`: bytes named by their SHA-256, in an OPFS `assets/` folder behind a memory cache (memory only where the browser can't write OPFS files, with a notice). A picture is stored before the commit that uses it. Unused assets more than an hour old are deleted when a session starts. `.hsproj` files carry an `assets/<id>` entry for each one used, listed in the manifest; images are stored, not compressed again, and the container stays version 1.
- **`Underlay` entity,** document schema v12 (v11 loads unchanged): a name, its level, its asset, the picture's size in pixels, where its centre is, mm per pixel, a rotation, an opacity, and for a PDF page the paper size of a pixel. Underlays aren't objects: they aren't counted or moved with a selection.
- **Import** from the top bar's Import button, the Underlays panel, by dropping files on the plan or 3D (they land where dropped) or by pasting a picture.
  - PNG, JPEG, WebP, GIF, BMP and AVIF are kept as they are; only a picture over 8192 px is shrunk.
  - A PDF page is rendered at 300 dpi (at most 6144 px) with pdf.js (`pdfjs-dist` 6.4, loaded only for a PDF). A PDF with several pages asks which, with thumbnails. A page starts at 1:100 and a photo 15 m across.
  - Files are told apart by their first bytes. HEIC and TIFF are refused with what to export instead; a dropped `.hsproj` opens.
- **Calibration:** Set scale (it starts as soon as a picture is imported: click two ends of a length you know, type it), Straighten (two clicks along a line that should be level or plumb) and Move (a point on the picture, then where it belongs). Each click snaps. The **Underlay** panel has the name, opacity, width, the drawing scale (1:N, for PDF pages), the rotation, the three steps and Delete. A selected underlay drags with the select tool and nudges with the arrow keys; it's selected from the level's **Underlays** panel, never by a click in the view.
- **Display:** in the plan over room floors and under everything else, at its opacity, inverted in the dark theme; in 3D a see-through sheet just above the floor that never gets in the way of picking. Underlays show only on the active level, and a level-bar button hides them all. A picture missing from the browser shows as an outlined box with its name.
- **Tracing:** the wall tool snaps to the walls drawn in the picture. The marker reads "Plan corner", "Plan wall end" or "Plan wall", with the drawn thickness.
  - The picture is reduced once to an ink map (Bradley's adaptive threshold, so uneven light doesn't matter, then a closing).
  - Under the pointer, the band of ink there gets a centreline fitted through the middles of its cross-sections and a median thickness. Corners, T and X junctions (from either wall), free ends at door openings, and hollow walls drawn as two lines are found.
  - Thin lines (door leaves, dimension lines, text) aren't walls.
  - A traced corner within half a wall's thickness of a wall already drawn lands on it, so new walls join.
- Shared packages: `@keystone/geometry` gained `rotate`; `@keystone/ui` gained import, image, ruler and move icons.

**Verified:** 483 unit tests and 30 Playwright tests.

- 46 new unit tests:
  - assets: SHA-256 ids, storing, sharing, deleting and sweeping by age;
  - underlays: placing, scaling and turning about a point, straightening, drawing scales, names, schema v12 and levels repaired;
  - file sniffing and `.hsproj` files with assets;
  - tracing: ink in uneven light, pinholes, centrelines, L corners, T junctions from both walls, crossings, free ends, a band at 10°, hollow walls, lone lines and marks ignored, a noisy band;
  - trace snaps ranked against the grid and walls already drawn, and corners moved onto a wall beside them.
- 3 new Playwright tests:
  - A plan picture drawn in the test:
    - imported with the Import button, its scale set from two traced corners and a typed 6 m;
    - turned 3° by hand, then straightened by two clicks along a wall and moved by a corner onto (0, 4 m);
    - traced with rough clicks into a 6 × 4 m room and a partition making two rooms, every wall end within 6 mm;
    - hidden and shown again, kept over a reload, deleted from the panel and undone.
  - A two-page PDF written by hand: the page picker, page 2 at 1:100 and 300 dpi, then 1:50 typed.
  - A HEIC photo refused with a reason.
- Every earlier Playwright test, both demos included, still passes.

Checked by eye in the built-in browser on WebGPU, in the dark and light themes. The plan was a 1600 × 1200 px JPEG drawn to look scanned: turned 2°, unevenly lit and noisy, with door swings, windows, a dimension line, room names and furniture outlines. It was dropped on the plan, then:

- Set scale from two corners and 10 m gave 10.0005 mm a pixel (10 drawn), and Straighten gave 1.975° (2° drawn).
- The L-shaped outline traced in 7 clicks to within 3 mm of the drawing, and three partitions joined it into 4 rooms.
- The picture came back after a reload, and showed in 3D as a sheet under the house.

That check, and writing the tests, found and fixed five things:

- Straighten turned the picture with the pointer before the second click, which moved the line away from the pointer. The picture now stays still until the second click, which snaps onto the drawn wall like the first.
- A click on a wall beside where a partition ends against it found only that wall, so the partition started 48 mm off the junction. Tracing now looks along both faces for a wall ending there.
- A traced corner a few millimetres off a wall traced earlier left the new wall unjoined, so rooms didn't split. It now lands on that wall.
- With the picture still selected, the wall tool's panel and its type picker stayed hidden while tracing. A selected underlay now gives way to the drawing tool's panel.
- Backspace at the start of a calibration step would have deleted the underlay; it now only steps back.

**Not yet:**

- The dimension tool doesn't snap to the drawing. New walls take the wall tool's type rather than the traced thickness; the marker shows it so the right type can be picked.
- Tracing reads pixels only: no snapping to a PDF's vector linework, and no curved walls. On busy drawings (hatching, dense dimensions) snaps may find the wrong line; not yet tried on real plans.
- Ink maps are made on the main thread, taking tens of milliseconds the first time a big scan is traced.
- No cropping, and no per-underlay hiding or locking.
- In 3D the picture's lines fade at grazing angles.
- Where the browser can't write OPFS files, imported pictures last until a reload unless the project is saved to a file.

Not checked by eye: a real phone photo or architect's PDF, a PDF with many pages, a scan over 8000 px, Safari, Firefox and the WebGL2 fallback.

### Slice 2: DXF import ✔ (2026-12-11)

Design in [ADR 0011](../../../docs/decisions/0011-dxf-drawings-as-underlays.md): a DXF is kept as an asset as it was imported, and an underlay with a `drawing` field shows it in its own units.

- **`@keystone/file-io`** (new shared package, no dependencies): an ASCII DXF reader. It flattens model space into polylines per layer: lines, arcs, circles, ellipses, splines, polylines with bulges, multilines, solids, leaders, text and MTEXT, nested and arrayed block inserts, and dimensions' blocks, with objects in their own coordinate systems mapped right (mirrored arcs). It reads the file's units, its layers (colour, off, frozen) and extents that ignore strays. Paper space, hatches and meshes are left out; a binary DXF or a damaged file is refused with a reason.
- **Drawing underlays,** document schema v13 (v12 loads unchanged): "pixels" are drawing units and the scale is mm per unit, so position, rotation, opacity, Set scale, Straighten and Move work as for pictures. `drawing` keeps the drawing point at the top-left, the hidden layers and each layer's role. DXF files are deflated inside `.hsproj` files.
- **Import** from the Import buttons, by dropping or pasting, like pictures (files told apart by their first bytes, past any DXF comments).
  - Units come from the file, else they're guessed from its size (a house is 2 to 400 m across); the panel's Units choice fixes a wrong guess.
  - A drawing near its origin puts that on the plan's origin; one far away is centred in the view; one in the same coordinates as an earlier drawing lines up with it.
  - Layers off in the file start hidden. The notice says how many layers there are, the units, and which layers Make walls will use.
- **Display:** the plan draws the shown layers as hairlines, with the drawing's text; 3D draws the same lines just above the floor in the plan's line colour for the theme.
- **Layers** in the Underlay panel: each can be hidden and marked Lines, Walls, Doors or Windows. Roles are guessed from layer names (AIA names such as `A-WALL`, `A-DOOR` and `A-GLAZ`, and plain words in English, German, French, Spanish, Italian, Dutch and Polish; annotation layers such as `-PATT` and `-IDEN` get none). A role chosen is remembered in the browser for layers of that name in later drawings.
- **Exact snapping:** the wall tool snaps to the walls found in the drawing (centreline corners, ends and centrelines, labelled "Plan corner" and so on with their thickness) and to its linework ("Drawing point", "Drawing crossing", "Drawing line"). A click inside a junction takes the centreline corner; a click on a face corner takes that point.
- **Make walls** builds the walls found on the wall layers (every shown layer if none is marked), as one undo step.
  - Walls are found as pairs of parallel lines 50 to 600 mm apart with nothing between (stacked leaves merge), joined across gaps a door or window explains (a swing arc or door lines in the gap, glazing along it), across shared face lines and where walls cross. Ends carry to the walls they run into, giving corners, T and X junctions.
  - Walls take the wall tool's type (a variant for each thickness), centre-justified, split where they cross, with each exterior facing away from the space it encloses. Doors and windows found become openings with the drawn width, hinge and swing.
  - A found wall along a wall already drawn isn't made again; its doors and windows go onto that wall where they fit.
- Also: Ctrl+Z and other shortcuts now work straight after ticking a checkbox (only Space and the arrows stay with it). Underlay frames in 3D are plain lines, since WebGPU draws no line loops (slice 1's picture frames logged an error).

**Verified:** 532 unit tests and 32 Playwright tests.

- 49 new unit tests:
  - the DXF reader: sniffing, text encodings, units, layers, CRLF, bulges, polylines, mirrored arcs, ellipses and splines, nested inserts turned and scaled, arrays, self-inserting and missing blocks, dimensions, paper space, hatches and invisible objects, text and MTEXT, multilines, strays, the size limit and damaged files;
  - finding walls: a room, shared corners, T junctions, crossings, a door with its hinge and swing, a window's glazing, a double door, an arc that isn't a door, an empty gap, cavity and plastered walls, lone, far, thin and jamb lines ignored, a turned plan, split face lines; the linework index;
  - drawing underlays: drawing to plan and back, scale limits, units known and guessed, placement near and far from the origin and lined up with an earlier drawing; layer roles guessed and remembered;
  - drawing snaps: centreline corners, face corners, centrelines, points and lines; DXF sniffing; a drawing underlay in an `.hsproj` file.
- 2 new Playwright tests:
  - A DXF written in the test (walls with a door and a window, a table, a note on a layer that's off): placed in millimetres on its own coordinates, layers listed with roles guessed and the note hidden, a layer hidden and undone, the wall tool snapping to a drawing point and to centreline corners exactly. Make walls then adds three walls and the window and puts the door on the wall already drawn, with the drawn hinge and swing and exteriors facing out; one undo step, redone, and kept over a reload.
  - A binary DXF refused with a reason.
- Every earlier Playwright test, both demos included, still passes.

Checked by eye in the built-in browser on WebGPU, in the dark and light themes, with an L-shaped ground floor written in the browser: 300 mm outer walls with cleaned-up T junctions, two 100 mm partitions, three doors with swings, three windows, a sofa and a bed as blocks (one turned), dimensions, room names, a hatch and an MTEXT title. Dropped on the plan, it was read in millimetres with six layers and roles guessed for walls, doors and windows. Make walls built 8 walls exactly on the drawn centrelines, 3 doors with the drawn hinges and swings, 3 windows and 3 rooms, every exterior facing out, and it all came back after a reload. That check found and fixed two things: the drawing's lines didn't show in 3D in the dark theme (drawn in a dark ink colour), and the frame logged a WebGPU error.

**Not yet:**

- Blocks stay linework: furniture blocks don't become furniture (imported models come in slice 3).
- Walls drawn as one closed polygon per wall with hatching, curved walls, and walls with only one face drawn aren't found; trace those by hand.
- Openings take the default door, double door and window types, sill and height; windows don't read their sill from the drawing.
- Parsing runs on the main thread: a big drawing (tens of megabytes) pauses the editor while it's read.
- No binary DXF and no DWG (PRD Q4).
- The dimension tool doesn't snap to drawings yet.

Not checked by eye: a real architect's DXF, a drawing in feet and inches, survey coordinates far from the origin, Safari, Firefox and the WebGL2 fallback.

### Slice 3: Imported models and HDRI skies ✔ (2026-12-11)

Design in [ADR 0012](../../../docs/decisions/0012-imported-models-and-hdri-skies.md): every model is converted once into a GLB asset, a `Model` entity describes it, and its pieces are furniture.

- **Reading models** (`convertModel` in `@keystone/engine-3d`, Three's loaders loaded only for an import): GLB and glTF (with their `.bin` and textures, Draco and meshopt; KTX2 refused with a reason), OBJ with its MTL and textures, FBX (binary and ASCII) and STL (binary and ASCII). Files dropped or picked together are matched by name; a missing texture is left out and named in the notice. Phong and Lambert materials become metal-rough, textures are capped at 2048 px, cameras, lights, lines, skins and morphs are dropped, and over 2 million triangles is refused (over 300 000 a notice warns).
- **`Model` entity,** document schema v14 (v13 loads unchanged): a name, its GLB `asset`, the `format`, `unit` (mm per file unit), `up` (which file axis is up), `bounds` and an `outline` seen from above (traced from its triangles by `silhouette`, new in `@keystone/geometry`), its material names, triangles and `use`.
  - Units come from the file (glTF metres, FBX's unit scale), else are guessed from the size, as furniture or a building; the notice says when it's a guess.
  - The same file imported again adds a piece of the same model.
- **Pieces** are `Furniture` with `item: "model:<id>"`: counted, selected, moved, nudged, turned, deleted, on levels, with their outline in the plan and a card under **Imported** in the catalog (an unused model has a remove button there).
  - A furniture model stands against walls and into corners like a catalog piece. Anything over 5 m on a side starts as **reference**: placed at its file's coordinates, below the floor if the file says so, never against walls.
  - Sizes keep their proportions (Keep proportions in the panel turns that off).
  - The **Imported model** panel changes the file's units and up axis for every piece (reference pieces keep the file's origin in place), and its use.
- **Finishes:** each of the model's materials is a slot named after it, showing the file's own material until a library material is set from the panel or the paint tool; set ones get UVs in metres.
- **Display:** `ModelLibrary` parses each GLB once (`readGlb`: world transforms baked in, one geometry per material) and shares it between pieces; a piece shows as a box while loading or if its file is missing. Edges are drawn up to 150 000 triangles, and selection outlines reuse them.
- **HDRI skies:** a Radiance `.hdr` or OpenEXR `.exr` panorama (dropped, imported, or from **Import HDRI** in Sun and sky) is kept as RGBE, at most 2048 px wide, and named in the project's lighting.
  - `analysePanorama` finds its sun and how much light its sky gives. The sun light comes from the picture's sun, turned with the picture by **Turn sky** (in the panel and the sun bar, one undo step a drag), and the picture decides the weather: clear with a sun, overcast without.
  - Its sky is scaled to a real sky's light at that sun's altitude (sun clipped from the environment so it isn't counted twice). The ground becomes a shadow catcher, so the photograph's own ground shows the house's shadow.
  - Remove goes back to the modelled sky.
- `@keystone/file-io` gained RGBE reading and writing, panorama sniffing and model sniffing (GLB, glTF, OBJ, MTL, FBX, STL, binary STL by its length); file names containing brackets or dots no longer break numbering (`nextName`).

**Verified:** 578 unit tests and 36 Playwright tests.

- 46 new unit tests:
  - silhouettes: rectangles, L shapes, separate parts, holes, edge-on triangles, specks;
  - RGBE: run-length and flat, bottom row first, damaged files, shrinking; OpenEXR, GLB, FBX, STL (binary by its length), glTF, OBJ and MTL sniffing;
  - model conversion: an ASCII STL, an OBJ's materials from its MTL in order, an OBJ whose MTL is missing, node transforms baked in, a glTF's missing `.bin` named, empty, oversized and KTX2 models refused;
  - panoramas: Three's equirectangular directions and turns, no sun in an even sky, a sun found and clipped, spots below the horizon or too faint ignored;
  - models in the domain: up axes, unit guesses, measuring, fitting a piece, placement, the file's origin kept, items, slots and finishes, assets; the HDRI sun turned with the picture; names with brackets; file sniffing in the app.
- 4 new Playwright tests:
  - An OBJ stool with its MTL, written in the test: imported with both files, guessed in metres to the millimetre, two finish slots showing Oak and Linen, feet and back by undo, a proportional resize, a fabric on one material only, under Imported in the catalog, the import undone as one step and redone, kept over a reload.
  - A 20 × 12 m STL site: reference geometry at its file's coordinates 500 mm below the floor, made furniture (brought up) and back, and turned y up with the file's origin kept.
  - An MTL alone and a square HDR refused with reasons.
  - An HDR panorama with a sun, written in the test: its sun 28° up in the south, a quarter turn moving it east and undone, kept over a reload, removed and undone; a panorama without a sun gives overcast light.
- Every earlier Playwright test, both demos included, still passes.

Checked by eye in the built-in browser on WebGPU: a chair OBJ with Oak and Linen materials dropped on the plan came in at 480 × 480 × 920 mm with its outline in the plan; an afternoon-sky HDR dropped after it put the sun 35° up in the south-west, with the chair's shadow on the photograph's ground and the sky behind it. That check found and fixed one thing: the model was measured in its file's units rounded to a tenth before scaling, so a 920 mm chair in metres came in at 900 mm; it's now measured at its unit.

**Not yet:**

- No BVH or instancing: very heavy models cost frame time and picking time; parsing runs on the main thread.
- Models keep only what glTF PBR can say; KTX2 textures, animations and FBX's less common materials don't come through.
- Model pieces don't follow walls (like all furniture), and reference geometry doesn't cut floors or join walls.
- An HDRI sky ignores the site's time (the picture's sun is the sun); interiors lit by it are brighter than real ones, as with the modelled sky.

Not checked by eye: real manufacturer GLB and FBX files, a large site model, real HDRI photographs, Safari, Firefox and the WebGL2 fallback.

### Slice 4: Exports ✔ (2026-12-11)

Design in [ADR 0013](../../../docs/decisions/0013-exports.md): exports are written from what the editor already derives, the 3D scene for glTF, OBJ and pictures, the plan model for PDF sheets. **Export** in the top bar (Ctrl+E) opens a dialog with four formats, each with a few choices that have defaults. The choices are remembered per browser, and exporting changes nothing in the project.

- **PDF floor plan:** one page per level, every level at the same scale and in the same place, so storeys line up page to page.
  - The largest standard scale that fits (1:20 to 1:500, or 1/2" to 1/16" = 1'-0"), or one chosen. A4 to A1, or Letter, Tabloid and ANSI C and D (A3 or Tabloid to start), turned to suit the plan.
  - Walls cut with their layers hatched, doors, windows, stairs, furniture and the roof outline, in fixed print colours and pen widths. Room names and areas, dimensions, a north arrow turned with the site, and a title strip: project, level, scale and paper, a scale bar, the date and the sheet number.
  - Room names, dimensions, furniture and the roof outline can each be left out. The dialog says how many pages, which paper and scale, and warns when the plan runs off the paper.
- **PNG picture:** the 3D view's camera, light and sky at twice the view's size, 1920 × 1080, 3840 × 2160 or 2048 square, with no grid, labels or selection, even when only the plan is on screen. Edges are a choice; with the studio light the background can be see-through.
- **glTF (`.glb`):** metres, y up, under a root named after the project, one node per level and one per element by name ("Wall 3", "Sofa 2"). Materials keep their library names, textures stay to scale (`KHR_texture_transform`), and light fittings that are on become `KHR_lights_punctual` lights in candela. Roofs, furniture, lights and other levels can be left out.
- **OBJ (`.zip`):** the OBJ, its MTL and PNG textures, in metres with y up (Blender, 3ds Max, Twinmotion, Lumion) or z up (SketchUp, Rhino). One `o` per element, named "Level / Element"; texture repeats are baked into the UVs.
- `@keystone/file-io` gained a PDF 1.4 writer (paths, Helvetica in WinAnsi, tiling patterns, opacity, deflate passed in) and an OBJ and MTL writer. `@keystone/engine-3d`'s viewport renders pictures at any size (`renderImage`), and `@keystone/ui` gained an export icon.

**Verified:** 626 unit tests and 37 Playwright tests.

- 48 new unit tests:
  - the PDF writer: pages in millimetres, paths and text, WinAnsi characters and text widths, patterns and opacity, deflated streams;
  - the OBJ writer: faces with UVs and normals, material groups, unique material names, MTL colours, opacity and textures;
  - plan sheets: scale and orientation picked to fit or kept when chosen, plans too big for any scale, levels lined up page to page, print styles without the level below or misfits, furniture, roofs, rooms and dimensions left out, the title strip, long names cut short, the north arrow turned with the site, imperial scales and paper;
  - the export tree: drawing aids, hidden parts and empty groups left out, geometry shared and materials copied once, glowing diffusers, lamps as lights aimed down, levels and names, the glTF root; OBJ frames, normals, texture repeats and flips, meshes split where their materials repeat differently;
  - settings, file names, render sizes, and a plan PDF read back with pdf.js.
- 1 new Playwright test: an 8 × 6 m house with a door, a window, a roof and a ceiling light, exported as a PDF (1 page, A3 landscape at 1:50, its words read back), a 1920 × 1080 PNG from the plan view, a GLB with its levels, elements, named materials and one light (then again without roofs or lights), and an OBJ zip with z up. Paper and scale choices are kept over a reload.
- Every earlier Playwright test, both demos included, still passes.

Checked by eye in the built-in browser on WebGPU, on an 8 × 6 m house with a partition, a door, two windows, a gable roof, a dimension, an imported chair and an HDRI sky: the PDF, opened back with pdf.js, showed the walls, door swing, windows, dashed roof, room names, dimension, title strip, scale bar and north arrow at 1:50 on A3; the PNG matched the 3D view; the GLB and the OBJ zip had every level, element and texture. That check led to four fixes: room names now sit on a white patch so lines don't run through them, dimensions print with their ticks and extension lines, the GLB lost an unnamed node between its root and the levels, and the OBJ no longer repeats its `o` line for each material of an element. Writing the tests led to two more: the PDF scaled millimetres to points to three places, about 0.05 mm out across an A3 sheet (now six), and the files inside the OBJ zip kept the project's spaces, which end `mtllib` names in many readers (now underscores).

**Not yet:**

- Text is Helvetica in WinAnsi, not embedded: room names in scripts it lacks (Greek, Cyrillic, Chinese and so on) print as "?".
- glTF lights follow each fitting's own on or off, not the sun panel's Lamps setting.
- Exports run on the main thread and need the editor and its renderer; a big project pauses the page while its GLB or zip is made, and every painted texture adds to the file.
- No elevations, sections, DXF or SVG drawings and no path-traced stills (M5), no IFC (M4).

Not checked by eye: the files opened in Blender, SketchUp, Twinmotion or Lumion; the PDF printed on paper; imperial sheets; Safari and Firefox (which download rather than show a save dialog); the WebGL2 fallback.

### Slice 5: Onboarding, samples, crash reports and analytics ✔ (2026-12-11)

Design in [ADR 0014](../../../docs/decisions/0014-onboarding-samples-and-telemetry.md): onboarding teaches through the real tools, samples are saved documents built by scripted runs of the editor, and crash reports and usage analytics are opt-in, anonymous and visible.

- **Start dialog:** opens by itself on a browser's first visit when the project is empty, with four ways in: Draw a house (the wall tool and the first steps), Trace a plan (the import picker), Open a project, or a sample. Once closed it stays closed; **Help** in the top bar and **?** open it again. Its other tabs are **Shortcuts** (every key, the tools' taken from the tool rail) and **Privacy**.
- **First steps:** a card at the bottom left with six steps to a first house (walls, a room, a door and a window, a roof, furniture, an export), ticked from the document as it changes, so undo unticks them. Each step's button starts its tool. It shows after Draw a house until it's closed (per browser). An empty project's hint now points to samples and shortcuts under ?.
- **Samples:** the Family house (the M2 demo's house, its first floor named: 2 storeys, 3 bedrooms, 143 m², London on a summer evening) and the City flat (1 level, 2 bedrooms, 80 m², New York on a spring morning).
  - Each opens in 3D with its sun and every level showing, as one undo step that replaces the project; a notice says undo brings back what was there.
  - Each is its own chunk (16 and 27 KB of JSON) with a 640 × 360 WebP thumbnail made by the PNG export.
  - They're built by Playwright runs with `WRITE_SAMPLES=1`, never by hand; `apps/web/src/samples/README.md` says how.
- **Crash reports** come from uncaught errors and rejections, render errors (an error boundary), a lost GPU device and a project that can't open at start.
  - A report has the kind, the message scrubbed of paths, URLs, email addresses, quoted file names and long numbers, a stack cut down to the app's own files, the version and build, the browser and OS families, the renderer, view and tool, how many of each kind of thing the project has, and the last 10 usage events. The same error twice in a session is one report.
  - The last 10 are kept in the browser whether or not sharing is on, and listed under Privacy to download or copy.
  - An error during use shows "Something went wrong. Your work is saved." with Details; a lost GPU offers Reload.
  - A render crash, or a project that won't open, shows a recovery screen: Reload, Download the project (a `.hsproj` made from what's saved in the browser), Start with an empty project (the project is set aside, never deleted, and Privacy offers it) and Download the report.
- **Usage analytics, off until turned on:** one switch, offered in the Start dialog (unless the browser sends Global Privacy Control or Do Not Track) and under Privacy.
  - Eight events from a fixed vocabulary with no free text: the session's start, new and opened projects, samples, the first use of each tool, imports and exports and whether they worked, and the first steps with their minutes.
  - With it on, Privacy shows exactly what waits and what has been sent. Turning it off deletes the install id and the queue.
  - Nothing is sent unless the build names an endpoint (`VITE_TELEMETRY_URL`). None does until M6's API, so this build sends nothing and Privacy says so.
- `@keystone/telemetry` is new, with no dependencies: consent, the queue and batching, crash reports, scrubbing, browser and OS families, and the browser wiring. The app's version is 0.3.0 plus the short commit, shown under Privacy. `@keystone/engine-3d`'s viewport reports a lost GPU device (`onDeviceLost`), and `@keystone/ui` gained help, keyboard, shield and check icons.

**Verified:** 658 unit tests and 42 Playwright tests (with 3 more that run only with `WRITE_SAMPLES`).

- 32 new unit tests:
  - telemetry: scrubbing messages (paths with spaces in them too) and stacks from V8, Firefox and Safari, browser and OS families, sharing on and off with its install id, the queue's limits and batches, failed sends dropped, crash reports deduplicated, capped and kept, and the envelope;
  - first steps ticked from a document;
  - every sample card has a document, and each document is whole: its rooms match its walls, walls match their types, openings sit on walls, furniture and materials are known, and no imported files are needed.
- 5 new Playwright tests: a first visit opens the Start dialog, a sample opens and undoes in one step and is kept over a reload, and the dialog isn't shown again; Draw a house ticks the first steps as walls, a room, a door and a window go in, and closed they stay closed; Help opens from the top bar and ? shows the shortcuts; sharing is off until turned on, then Privacy shows what waits (never the project's name), and off deletes the queue and install id, with no request leaving the page; a crash is kept and scrubbed, the editor carries on, and the report survives a reload.
- 3 Playwright runs that write the samples: the City flat built in the plan, and a thumbnail for each sample, opened through the Start dialog.
- Every earlier Playwright test, both demos included, still passes.

Checked by eye in the built-in browser on WebGPU: the Help dialog's three tabs; the Family house (93 objects, 48 pieces of furniture, 11 rooms, the 19:30 sun) and the City flat (59 objects, 39 pieces, 5 rooms) opened, undone in one step and redone; ? opening the shortcuts. That check led to three fixes: the thumbnails are now taken from cameras set in degrees after the first ones came out far off and lit from behind, the flat's card said 78 m² where its rooms add up to 80.4, and a sample opened with only the active level showing. Writing the tests led to two more: a path ending in a file name with spaces was only half scrubbed ("<path> plan.hsproj"), and the folded tool rail's buttons had no test ids.

**Not yet:**

- Nothing is sent anywhere until a build names an endpoint, which waits for the M6 API. Production stacks are minified, and source maps aren't shipped yet.
- The samples use no imported files (pictures, models or skies), so tracing has no sample yet; the M3 demo run's plan picture could become one.
- Help and the samples are in English only, with metric facts.

Not checked by eye: the recovery screen after a real render crash or lost GPU (the tests throw errors in the page), Global Privacy Control or Do Not Track hiding the offer, Safari and Firefox, the WebGL2 fallback.

### Design pass ✔ (2026-12-11)

Before the demo run, the editor was held to the rules in [docs/DESIGN.md](../../../docs/DESIGN.md): it read as generated, with framework-default colours, a paragraph in every panel, a status line that tried to list every gesture, and debug readouts in the chrome.

- **Tokens** (`@keystone/ui`): neutral greys with no blue cast (a touch warm, like paper, in light); one accent, for selection, the active tool and focus; radii of 3 to 6 px; opaque surfaces with no blur; the platform's own UI face, with values in it in tabular figures rather than monospace. The plan's dark colours lost their blue cast too.
- **Top bar:** the logo opens a main menu (`Menu`, new in `@keystone/ui`) with New, Open, Save to file, Import, Export, units, performance stats and Help. The bar keeps the project name, undo and redo, the view switch, sunlight, Import, Help and an Export button. The logo is a wall corner with a door swing in the text colour, not a house in a blue tile.
- **Status line:** each tool's `hint` is a `ToolHint`: the next step in eight words or fewer, and the keys that change it as key chips ("Click corners, or type a length", Shift 15°, Alt No snap, Backspace Undo corner, Esc Finish). The renderer's name moved to the performance stats.
- **Inspector:** about twenty helper paragraphs and the per-tool instruction panels (Placing doors, Drawing walls, Adding roofs, Adding stairs, Painting, Controls) are gone; Help's Shortcuts gained the mouse gestures and the few tips they held. Delete is a trash icon in each object panel's header, no longer a red button (first thing in the Level panel). The Project panel has the units switch and gives the run of walls in metres ("17 · 120.8 m"); its autosave and renderer rows are gone.
- **Level list:** opaque, with a hairline; the active level is marked by a short accent rule rather than a filled blue pill; add, show all, roofs and underlays sit in a row under the levels.
- **Room labels** are lettering on the drawing in the plan and a small flat tag in 3D.
- **Start dialog:** "New project" rather than "Welcome to House Studio", one-line descriptions, plain icons rather than tinted tiles.
- Found on the way: the active Help tab and Help's links used the colour meant for text on an accent fill, so they were nearly invisible; and after picking from a menu, focus would have stayed on its button, where Enter (confirming a typed length) would open it again.

**Verified:** every unit test, and every Playwright test in Chrome (41; the 3 that write samples skip without `WRITE_SAMPLES`). Every spec now sets its units through the main menu (`e2e/units.ts`), so the menu is exercised in each one. One test changed beyond that: the levels test clicked a wall exactly at the edge of a room label, which the system UI font made a hair wider, so it now clicks the wall further along.

Checked by eye in the built-in browser at 1440 × 900 and 800 × 500, dark and light: the plan and 3D with the Family house, the main menu, Help's Start tab, a wall selected, the Project panel.

**Not yet:**

- The Export dialog, material picker, furniture catalog and Sun and sky panels took the new tokens, but their layout wasn't reworked.
- Tooltips are still the browser's own, and some choices still carry long ones (the Sun and sky light choices, roof and stair shapes, the wall's line, the underlay steps).
- Not checked in Safari or Firefox, or at 1920 × 1080.

### Demo run ✔ (2026-12-12)

The M3 demo, driven in the built-in browser on WebGPU. The plan is a real one: Plan No. 7048 from a 1950 USDA booklet of farmhouse plans, a public-domain scan, 2746 × 3568 px, with the plan in one corner of the page ([fixtures](../apps/web/e2e/fixtures/README.md)). It is imported, scaled from its 28' front, and traced into:

- 11 walls: an L-shaped timber-frame outline of six walls, and five stud partitions;
- four rooms named from the plan: a living room open to the kitchen and hall, a bath and two bedrooms, about 80 m² in all;
- 5 doors and 13 windows where the plan has them;
- a gable roof;
- 31 pieces of furniture: a kitchen run of five, a dining table for four, a living room, a bathroom and two bedrooms, and a ceiling light in each room.

Then it is seen in 3D and exported as a PDF plan, a PNG render, a GLB and an OBJ zip.

- **Time:** not a clean timing.
  - Claude drove for about 30 minutes in two stretches. Most of the first went on finding why traced partitions didn't join the walls they ran to (the fixes below), with a break between.
  - Scripted as an e2e test (`e2e/demo-m3.spec.ts`), it takes 149 actions from opening the scan to the last export.
  - At 4 to 6 seconds an action, a person who knows the tools would take 10 to 15 minutes, so the 10-minute target is met only at the quick end. Most actions are single clicks with a tool already chosen (13 windows, 31 pieces); the slow ones are finding each piece in the catalog. Not yet timed with a person.
- **Fixed from the run** (and while scripting it):
  - Near a junction, a traced corner took the middle of the ink across both walls; the kitchen wall came out 113 mm off its ink. A trace now runs from the narrowest cross-section near the pointer, which is the wall's own.
  - A wall's middle was measured from wherever in a pixel the pointer fell, so it could be half a pixel off (a few millimetres at this scale). Cross-sections are now measured from pixel centres.
  - The page is scanned about 0.3° askew, so traced walls came out a little off square. A traced corner within 3° of the drawing's axes from the last corner is squared up onto them, and lines up with corners already drawn.
  - Partitions traced up to a wall stopped short of it or ran past it, so the rooms either side didn't close. Now:
    - a traced corner beside a drawn wall moves along the traced wall onto it, within half the two walls' thickness;
    - where the traced wall's line meets a drawn wall is offered as a corner, even where the ink stops short;
    - with a direction locked, its meeting with the traced wall wins over a wall end or jamb in the ink just beside the line (every door leaves two);
    - a wall drawn across free ends just short of it or just past it moves them onto itself, so they join it in a T with no gap or stub (`endsWithin`).
  - Set scale snapped to the corner of the walls' centrelines, but plans give overall sizes to outside faces, so the scale came out about 2% short. Set scale now offers the traced walls' face corners ("Plan face corner").
  - After Set scale the underlay stayed selected, and the wall tool showed its panel rather than the settings for new walls. Choosing any tool but select or the underlay tool now clears the selection; doors, windows, paint and furniture already did.
- **Left as is,** for later:
  - The scan is about 3% short from front to back; an underlay has one scale for both directions.
  - Zoom to fit (F) frames the whole page, not the plan in its corner. Cropping an underlay is still to come (slice 1).
  - In 3D the page's plane dwarfs the house until the underlay is hidden.
  - The snap label shows the traced wall's thickness, but new walls take their type's; nothing offers the traced thickness.
  - After Set scale, dragging the selected underlay moves it rather than panning the plan; Escape first.
  - Ceiling lights snap to a room's centre only within reach, so in a long open-plan room a light hangs where it's clicked.
  - Nothing stops a piece of furniture standing in front of a door.

**Verified:** 668 unit tests (449 in the editor) and every Playwright test in Chrome (44; the 3 that write samples skip without `WRITE_SAMPLES`).

- 10 new unit tests:
  - squaring a traced corner onto the drawing's axes;
  - joining a traced wall onto a drawn wall its ink stops short of;
  - where a traced wall meets a drawn wall under the pointer;
  - the locked direction winning over an end or jamb beside the line;
  - face corners for Set scale, and where two walls' faces meet;
  - a traced corner to a tenth of a pixel wherever in a pixel the pointer is;
  - three for `endsWithin`: ends just past and just short, and the ends it leaves.
- 2 new Playwright tests:
  - The M3 demo. It checks:
    - the scale from the 28' front;
    - every traced wall square, and four rooms;
    - 11 walls, 5 doors, 13 windows, a roof, 31 pieces and 61 objects;
    - the PDF's words, the PNG's signature, the GLB's level and element names with nothing from the scan, and the OBJ zip's files and roof;
    - everything, the scan included, kept over a reload.
  - A wall drawn across partitions that stop 30 mm short of it or run 30 mm past it joins both, making four rooms.
- The M1 and M2 demos still pass with 118 and 151 actions.
- Checked by eye in the built-in browser on WebGPU, dark theme:
  - the traced plan over the scan;
  - the furnished plan;
  - the house in 3D;
  - the Export dialog's PDF settings (one A3 page at 1:50).

  The exports themselves were made by the e2e test, not downloaded in the browser.

**Not verified:** a timed run by a person; a phone photo of a plan (perspective, uneven light) rather than a clean scan; the exported files opened in other apps (the test reads their contents); the WebGL2 fallback, Safari and Firefox.

**Next:** the private beta, then M4. On 2026-12-12 M4 went first: the beta waits (hosting chosen, Cloudflare Pages, but nothing deployed).

## M4: Import v2, automatic recognition (the differentiator)

- Floor-plan recognition: image/PDF → walls, openings, rooms, labels, scale ([pipeline](IMPORT-PIPELINE.md#4-floor-plan-recognition-the-differentiator-m4))
- Review UI with confidence highlighting and quick-fix tools
- IFC import and export
- DWG import, once the licensing route is decided (PRD Q4)
- Import accuracy benchmark in CI

**Demo:** upload a typical residential plan, get a corrected 3D model in under 3 minutes; ≥ 90% of walls right before review.

### Slice 1: Find walls ✔ (2026-12-12)

Design in [ADR 0015](../../../docs/decisions/0015-floor-plan-recognition-in-the-browser.md): recognition runs in the browser by image analysis, with no model and no server, and what it finds is reviewed before anything is made.

- **Recognition** (`editor/recognition.ts`, pure):
  - Strokes at least a wall thick are kept, by an opening with a disc, from distance transforms.
  - The drawing's direction comes from their edges. They're read into bands of steady thickness along it and across it.
  - Bands join across gaps that a door swing or a window's lines explain. Swings are read from a fainter ink map, since they're often drawn light.
  - Ends carry to the walls they meet. The biggest group of joined walls is the plan, which leaves out a page's perspective, site plan and lettering.
  - Free ends then run on through drawn doors and windows to the next wall. This finds walls that are nothing but openings, such as an entrance with a window and a door.
  - Every wall and opening has a confidence; under 0.7 is flagged.
- **Find walls,** in the Underlay panel of a picture or PDF page, once its scale is set.
  - It runs in a Web Worker, the app's first: 1 to 2 s for a 3000-pixel scan.
  - It opens the review in the plan view. Found walls and openings are drawn over the picture: what will be made in the accent colour, what's unsure in the warning colour.
  - A click leaves a wall or an opening out (dashed) or puts it back.
  - The panel counts walls kept, doors, windows and what's to check, with Make walls (Enter) and Cancel (Esc).
- **Make walls** goes through the builder DXF drawings use, now shared, as one undo step:
  - the wall tool's type, with a variant for each thickness; thicknesses within 15% are settled to one, in 5 mm steps;
  - walls split where they cross, exteriors facing out, and none made where a wall is already drawn within half a thickness;
  - doors as single doors, double doors or open passages, with the drawn hinge and swing, and windows as the default window.
  - A scan turned under 5° gives walls squared to the plan, and the picture turns with them in the same step.
- **Benchmark in CI** (`apps/web/benchmark/`): the M3 demo's scan, read as the editor reads it, scored against ground truth drawn from it (`e2e/fixtures/usda-plan-7048.truth.json`: 23 walls, 21 doors and windows).
  - 96% of walls found and 93% wall precision, by length within 65 mm.
  - 21 of 21 doors and windows found (100%), with 86% precision.
  - Floors of 90%, 88%, 90% and 80% fail the build.
- Also: a `recognize` usage event (counts, whether walls were made, seconds), named in the Privacy note and ADR 0014's list; Help's Shortcuts list the review's keys; the test hook reads the review (`review()`).

**Verified:** 685 unit tests and the Playwright suite.

- 17 new unit tests:
  - synthetic plans: a box with a door, a window and a partition with its door, found closed at its corners with hinges and swings; a drawing turned 2°; a page of hatching and lettering with no walls; a picture's luminance read into ink;
  - recognition's limits; whether a picture's scale is set; found walls in the plan, mirrored door sides, ink-map scale, squaring a turned scan and leaving one turned 10°; settling thicknesses;
  - the review: picking walls and openings, leaving them out and putting them back, and how it's drawn;
  - the benchmark.
- 1 new Playwright test, on the scan:
  - Find walls is refused until the width is set;
  - over 30 walls are found, with at least 9 doors and 14 windows;
  - a click leaves the longest wall out and puts it back;
  - Enter makes the walls with the picture turned with them, as one undo step;
  - Escape drops a second review.

Checked by eye in the built-in browser on WebGPU, dark theme, with the scan imported and scaled from its 28' front:

- The review took 1.3 s in the worker (dev build). It found 41 walls, 18 doors and 17 windows, 12 flagged.
- The fireplace and the "PLAN" lettering beside the house were flagged; four clicks left them out.
- Enter made 43 walls, all square, with doors swinging as drawn. The picture turned 0.11° with them, and one undo took it all back.

**Not yet:**

- Diagonal and curved walls aren't found; neither are walls drawn as two thin lines (hollow).
- No scale from the drawing: Set scale first. No room names, dimension strings, stairs or fixtures (no text reading).
- Furniture arcs and dashed lines can still read as openings; low walls (a porch's) and closet fronts come out as walls to leave out.
- Phone photos (perspective, uneven light) aren't corrected first.
- The benchmark has one plan; more truth files are the next need.
- No vector reading of PDF pages: a PDF is recognized from its picture.

### Slice 2: Benchmark plans and walls drawn hollow ✔ (2026-12-14)

One plan was the biggest risk to the ≥ 90% target, so the benchmark came first. Four more plans showed that recognition only read walls drawn solid: three of them draw walls as two lines, and it found none of their walls. This slice reads those. Reading room names and the scale from the drawing's text, quick fixes in the review and IFC move to later slices.

- **Benchmark of five plans** (`apps/web/benchmark/`): every scan in `e2e/fixtures/` with a `.truth.json` beside it. The new four are USDA plan sheets from the Internet Archive, public domain like the first; the fixtures README lists their sources.
  - 7049 (1950): walls drawn solid, on a page with a perspective and a future wing drawn thin.
  - 7181 (1965, revised 1986): walls drawn hollow; a sheet with a basement plan, a perspective and a window schedule.
  - 7184 (1969, revised 1986): walls drawn hollow, the outer ones with brick veneer (three lines), and a bay at 45°.
  - 7213 (1976): walls drawn hollow; a sheet with foundation and electrical plans drawn solid at half the scale.
  - 88 walls and 83 doors and windows in all, drawn by hand from the scans and checked against overlays of each.
  - Each plan has its own floors, and the share of walls found across them has one too. `RECOGNITION_OVERLAY=<folder>` draws each plan's truth and what was found over its scan.
- **Walls drawn hollow** (`hollowWalls` in `editor/recognition.ts`) are filled in before bands are read, so the rest of recognition reads them as walls drawn solid:
  - faces are two lines of one weight, 75 to 400 mm apart (`minHollow`, `maxHollow`), or three with a veneer or cavity line between, running along the drawing or across it for at least three times that;
  - they're carried across lines that cross the wall (leaders, dimensions) and walls that meet it, for up to the wall's thickness;
  - a fine line beside a wall (a dimension) and a dashed one (wall cupboards) aren't faces;
  - two lines between thick ink at both ends are a window in a solid wall, and stay empty.
- **The plan** is now the biggest group of joined walls with every group within a door leaf (1.2 m) of it. A fireplace or a stair had split 7181's plan, and only its top half was kept.

| Plan | Walls drawn    | Walls found | Wall precision | Doors and windows found | Their precision |
| ---- | -------------- | ----------- | -------------- | ----------------------- | --------------- |
| 7048 | solid          | 96%         | 93%            | 21 of 21                | 86%             |
| 7049 | solid          | 100%        | 96%            | 11 of 11                | 87%             |
| 7181 | hollow         | 64%         | 60%            | 4 of 17                 | 6%              |
| 7184 | hollow, veneer | 74%         | 35%            | 10 of 22                | 21%             |
| 7213 | hollow         | 75%         | 60%            | 5 of 12                 | 15%             |

Across the five plans, 82% of walls are found, against the 90% target; before this slice the three hollow plans scored 0%. The build fails under 80%.

**Verified:** 694 unit tests, among them 9 new ones, and the Playwright suite (45 tests).

- A hollow version of the synthetic plan: its faces filled through crossings and junctions, and its door, window and partition door left open; a fine dimension line and dashed cupboards beside its walls left empty; the same five walls found, as thick as their faces are apart, with the same door, door and window.
- Four more benchmark plans, and the share across them.

**Not yet:**

- Hollow plans are read less well than solid ones, and their doors and windows much less well:
  - annotation drawn close to walls (callouts, dimension text and leaders) reads as door swings, so most doors and windows found in them are wrong;
  - windows drawn with frames between the faces are often missed;
  - kitchen counters, bath fixtures and tables drawn with two lines read as walls.
- In a hollow wall, a window drawn as the faces running on with one glass line between is filled in as wall.
- Diagonal walls (7184's bay) and curved walls still aren't found.
- Everything slice 1 left: no scale or room names from the drawing's text, no quick fixes in the review, no correction of phone photos, no vector reading of PDF pages.

### Slice 3: The hollow plans read better ✔ (2026-12-17)

Slice 2 left the three hollow plans at 64 to 75% of walls, and most of the doors and windows read in them were wrong. This slice works through what their overlays showed, with the two solid plans held where they were.

- **Walls at 45°.** Walls drawn hollow are filled in along the drawing and at 45° to it, and bands are read both ways.
  - A wall at 45° is kept only where it closes a corner between walls along the drawing's axes. It must also be twice as long as a wall must be, mostly solid, and not crowded: hatching, a perspective's shading and stair breaks run at 45° too.
  - 7184's bay is found.
  - Hollow faces run straight: faces drifting across the grid are a wall at another angle, so a chain of faces is cut where it turns into one.
- **Door swings fit a circle.** The ink read as a swing must fit a circle about the hinge, about the door's width across (a least-squares fit). The corner of a box (a window well, a cupboard), a callout and dimension text bend through the same radii, but not round the hinge.
  - A door drawn opened 45° or 60° has its leaf where its swing ends.
  - A pair of doors needs leaves of 360 mm or more, wider than a cupboard's.
- **Windows in hollow walls.** Faces run on across a window drawn between them (glass lines, or glass run into the faces), so a wall that's mostly window is still one, and the window is left open to be read.
  - A window's frame and glass drawn close read as a bar thinner than the wall. The bar's runs are the windows, so a mullion drawn in outline splits them.
  - Lines between a wall's faces must be no heavier than the faces to be a veneer or a cavity; heavier ones are glass.
- **Less read as walls.**
  - A line is one wall's face: where two runs of faces share a line (a wall, and the closet beside it read up to its rod or shelf), the one half as wide again is dropped, unless one run spans both (a veneer).
  - A thinner band inside a thicker wall (a sill) is dropped, and so are bands along the picture's edge (a scanner's dark margin, 15 px on 7184).
- **The plan** is the drawing that weighs most: its solid wall by length and twice by thickness, scaled by the share of its walls not crowded by parallel bands.
  - A frame's rules and shelves are long and thin, and a perspective's hatching crowds itself.
  - A band only crowds one of up to twice its weight, so a shelf drawn fine beside a wall leaves the wall counted.
  - An end short of a wall by less than an opening runs on to it, unless either is crowded.
- **Truth fixes** found by checking the scans: 7184's bay had the windows in its sides left out and its centrelines 5 px off their faces; 7213's wall between the bedrooms was 10 px off.

| Plan | Walls drawn    | Walls found | Wall precision | Doors and windows found | Their precision |
| ---- | -------------- | ----------- | -------------- | ----------------------- | --------------- |
| 7048 | solid          | 96%         | 96%            | 21 of 21                | 95%             |
| 7049 | solid          | 100%        | 96%            | 11 of 11                | 85%             |
| 7181 | hollow         | 71%         | 74%            | 8 of 17                 | 37%             |
| 7184 | hollow, veneer | 74%         | 77%            | 11 of 24                | 44%             |
| 7213 | hollow         | 83%         | 65%            | 7 of 12                 | 35%             |

Across the five plans, 85% of walls are found (82% before), against the 90% target. The floors rose with the scores; the build fails under 83% across the plans.

The passes at 45° make recognition take half as long again: 2.3 to 4.2 s a plan in the benchmark.

**Verified:** 700 unit tests, among them 6 new ones, and the Playwright suite (45 tests).

- A door drawn opened 60°, read with its leaf where its swing ends.
- A dark margin along the picture's edges, left out.
- A box with a corner cut at 45°, drawn solid and hollow, with the bay found and joined at both ends; strokes at 45° beside it left out.
- A hollow wall whose faces run on across a window drawn as a bar: two windows read, either side of a mullion drawn in outline.

**Not yet:**

- The hollow plans are short of the target, at 71 to 83% of walls:
  - walls broken where a callout or a jamb's nib crosses them;
  - closets;
  - 7184's bay back, broken by a dimension line drawn close to it.
- About half the doors and windows in hollow walls are found, and under half of what's read as one is right: swings broken by text, partial arcs that fit a circle off the hinge, windows drawn as one line.
- Some counters and fixtures drawn with two lines still read as walls (wall precision 65 to 77% on the hollow plans).
- Walls at other angles and curved walls aren't found. A wall at 45° reads a pixel thinner each side; settling thicknesses puts it with its neighbours.
- 7049's opening precision slipped from 87% to 85%.
- Everything slice 1 left: no scale or room names from the drawing's text, no quick fixes in the review, no correction of phone photos, no vector reading of PDF pages.

### Slice 4: The hollow plans to 90% ✔ (2026-12-18)

Slice 3 left the three hollow plans at 71 to 83% of walls. Their overlays showed walls broken where annotation crosses them, closets and counters drawn against them, and doors drawn in ways the swing reader didn't know. This slice reads those, with the two solid plans held where they were.

- **Walls broken by annotation.** A run of hollow faces now bridges up to twice the wall's thickness, and always less than three quarters of the narrowest opening: a dimension's heavy dot, a leader, a wall meeting it.
  - Faces are matched against the last few columns they were seen in, since a line crossing a wall shifts a face by a pixel or two. Where a wall's faces are read twice a pixel apart, the longer run takes them.
  - A face drawn heavier than a fine veneer line beside it stopped the search for the wall's other face. It doesn't now.
  - A dimension crossing a wall draws short lines between its faces. A "window" narrower than any opening is filled in.
  - Dashed and faint lines still aren't faces: at most a quarter of a run may be gaps shorter than the wall's thickness, and at least 60% must be drawn. Longer gaps are walls meeting the faces or marks drawn over them.
  - A run that ends on a window, with a casement's heavy sash past it, is trimmed back to its last clean faces.
- **Closets, counters and fixtures.**
  - A closet's lining or a cupboard's back drawn heavy against a face, outside the wall, carries the run of faces on while the other face runs clean. It's marked apart, so it isn't read as a wall of its own.
  - A run of faces must be drawn clean along a wall's thickness and 15% of its length, so a window's frame with a heavy sill isn't a wall.
  - A run inside a wider one that shares one of its faces makes the wider one no wall when that's half as wide again (a closet's shelf line read as the wall's face). Unless a third run fills the rest: a veneer.
- **More doors and windows.**
  - A door drawn opened 45°: its swing, from the closed door to its leaf, is too short to fix a circle's radius by its bend. So its ink must keep one distance from a point within a few pixels of the hinge. It scores a little below a door drawn wide open.
  - A swing broken once by a label or a dimension: two runs from the closed door to the open one, drawn along 60% of it, with the leaf drawn open.
  - Hatching (a chimney's masonry) isn't a swing: a swing's rays cross one line, a line's width deep, at half its angles or more.
  - Casement windows: two or more single swings side by side, between mullions thinner than the wall, are one window with its sashes drawn swung open.
  - A wall running on from a free end reads a door hung short of the wall it meets, where a line crosses the wall at the door's far jamb. The stub past it is wall: too short to read (a jamb drawn in outline), or with just its two faces drawn along it. A wall that turns a corner to run on takes only swings drawn whole.

| Plan | Walls drawn    | Walls found | Wall precision | Doors and windows found | Their precision |
| ---- | -------------- | ----------- | -------------- | ----------------------- | --------------- |
| 7048 | solid          | 96%         | 96%            | 21 of 21                | 95%             |
| 7049 | solid          | 100%        | 95%            | 11 of 11                | 85%             |
| 7181 | hollow         | 93%         | 83%            | 11 of 17                | 48%             |
| 7184 | hollow, veneer | 96%         | 86%            | 13 of 24                | 57%             |
| 7213 | hollow         | 100%        | 65%            | 8 of 12                 | 40%             |

Across the five plans, 97% of walls are found (85% before), so the ≥ 90% target is met on the benchmark, and each hollow plan is at 93% or more. In the hollow plans 32 of 53 doors and windows are found (26 before), and 40 to 57% of what's read as one is right (35 to 44% before). The floors rose with the scores; the build fails under 95% across the plans.

Recognition takes about as long as before, 2.4 to 4.3 s a plan in the benchmark. A swing's three readings share one sampling of its ink, and faces are looked up in a column by binary search.

**Verified:** 706 unit tests, among them 6 new ones, and the Playwright suite (45 tests).

- A door drawn opened 45°, and one whose swing a label breaks, read as doors; hatching where a swing would be, read as none.
- Two casement sashes swung open either side of a mullion, read as one window.
- Hollow walls filled in: one with a face heavier than the veneer line beside it, one with a closet's lining against a face (marked as lining), one with a dimension's lines between its faces, and one under a dimension's heavy dot.

**Not yet:**

- Three walls aren't found: 7181's 0.8 m wall between the dining and living rooms (79% of it), 7184's 0.4 m closet side (shorter than three thicknesses, which a wall must be), and 7048's kitchen closet front.
- About 60% of the doors and windows in hollow walls are found, and under 60% of what's read as one is right: windows drawn as one line, a row of windows read as one, sliding doors, and swings near annotation.
- Counters and fixtures drawn with two lines still read as walls in 7213 (65% wall precision).
- 7049's wall precision slipped from 96% to 95%.
- Walls at other angles and curved walls aren't found.
- Everything slice 1 left: no scale or room names from the drawing's text, no quick fixes in the review, no correction of phone photos, no vector reading of PDF pages.

### Slice 5: The scale and room names from the drawing ✔ (2026-12-18)

Slices 1 to 4 left the user two steps the drawing itself answers: setting the scale before Find walls, and naming the rooms. This slice reads both from the plan's lettering, in the browser and with no OCR library ([ADR 0016](../../../docs/decisions/0016-reading-room-names-and-scale-from-a-plans-lettering.md)).

- **Reading lettering** (`editor/lettering.ts`, `glyphs.ts`, pure, in the recognition worker):
  - Long straight lines are taken out, so letters touching them stand alone. Letter-sized pieces are chained into lines along the page, up it and down it.
  - Characters are compared with single-stroke capitals and digits fitted to their box. Foot and inch marks, hyphens and a fraction's small digits are told by size and place, and pieces a scan's blur has joined are split.
  - A line is read whole: a dimension (feet and inches with fractions, millimetres or metres), a room's size, or words from a plan's vocabulary (`roomNames.ts`). The grammar and the vocabulary settle O and 0, B and 8, I and 1.
  - Room names are phrases from that vocabulary, the longest first ("LIVING ROOM", not "LIVING" and a stray "ROOM"), on one line or over two. Each gives the name a room takes: "BED ROOM" is Bedroom, "CLO." is Closet.
- **The scale from the dimensions** (`editor/dimensionScale.ts`): each dimension is measured along its line, between the lines crossing it at its ends, where arrowheads, ticks and dots count for more. The scale is the one most dimensions agree on within 1.5%, two at least. A scale at which the lettering wouldn't be lettering-sized is refused.
- **Find walls without Set scale.** It's offered as soon as a picture has loaded.
  - With no scale set, it reads one from the dimensions first and sets it as an undo step of its own, then measures the walls at it. The panel says how many dimensions it came from. Where too few agree, it asks for Set scale, as before.
  - The review shows each room name read within the walls found: its lettering boxed and the name below it. A click leaves a name out or puts it back, and the panel counts the names kept.
  - Make walls names the rooms the walls enclose. Each new room takes the name lettered in it, a room's name before a closet's. Names that repeat are numbered in reading order ("Bedroom 1", "Bedroom 2"), except closets, linen cupboards, stores, pantries and porches. Rooms already there keep their names.
- **Found walls join where their bands touch.** Make walls, for pictures and DXF drawings, moves an end that stops short of a wall or pokes past it, within half of each thickness, onto that wall, and closes a corner where both ends stop short (`joinFoundEnds`). Those walls had overlapped without joining, which left the rooms either side open.
- **The benchmark reads lettering too.** Each truth file lists the plan's room names where they're lettered, 50 across the five plans.
- Also: the `recognize` usage event counts room names and says whether the scale was read, as the Privacy note and ADR 0014 now say. The test hook's `review()` has the names and how many dimensions the scale came from.

| Plan | Room names read | Their precision | Scale read                   |
| ---- | --------------- | --------------- | ---------------------------- |
| 7048 | 9 of 10         | 100%            | 1.5% off, from 3 dimensions  |
| 7049 | 7 of 7          | 100%            | not read: too few agree      |
| 7181 | 8 of 11         | 100%            | 0.6% off, from 11 dimensions |
| 7184 | 14 of 14        | 100%            | 2.2% off, from 17 dimensions |
| 7213 | 5 of 8          | 83%             | 1.5% off, from 10 dimensions |

Across the five plans, 43 of 50 room names are read (86%), and every scale read is within 2.2% of the truth's. Hand-drafted sheets aren't drawn exactly to scale: 7184's dimensions along its rooms add up to 2% more than its overall 60'-0", which the truth's scale comes from. Each plan has floors a little under its scores, and a scale read must be within 3%; 7049's must not be read wrong. Reading the lettering adds 1.2 to 1.7 s a plan.

**Verified:** 739 unit tests, among them 28 new ones and the lettering benchmark's five plans, and the Playwright suite (46 tests).

- Lettering: dimensions in feet and inches with their marks and fractions, in millimetres, lettered up the page, and with digits a scan's blur joined; room names of one word or two and over two lines; nothing read on a page with no lettering; the longest phrase first; which names are numbered.
- The scale: a dimension measured between its extension lines; the scale most agree on, along and up the page; one that doesn't agree left out, and none from one alone; none at which the lettering wouldn't be lettering-sized.
- Rooms named by the labels inside them; repeats numbered in reading order, but not closets; a name a room already has numbered; a room's name before a closet's; rooms already there left alone.
- Room names in the plan, turned with the walls and left out beyond the walls found; picked, left out and drawn in the review.
- Found walls joined: a wall stopping short or poking past, a corner where both stop short, a wall already drawn joined onto; ends out of reach, ends a wall meets, walls along one another and short walls left alone.
- 1 new Playwright test, on the 7048 scan with no scale set:
  - Find walls reads the scale from the dimensions, within 3% of the 28' front's, as an undo step of its own;
  - at least 8 room names, among them Kitchen, Bath, Bedroom, Hall and Closet, are drawn for review;
  - a click leaves the bath's name out;
  - Make walls names Bedroom 1 and Bedroom 2, and the bath stays unnamed;
  - undo takes the walls back, then the scale.

Checked by eye in the built-in browser, dark theme:

- 7048 with no scale set: the scale read from 3 dimensions, then 51 walls, 13 doors, 19 windows and 10 room names in the review. Make walls closed 9 rooms; both bedrooms, the bath and a closet took their names.
- 7184: the scale read from 17 dimensions and all 14 room names. Make walls closed 3 rooms.

**Not yet:**

- Names only reach rooms that close, and on the hollow plans few do: 3 on 7184. Walls read twice side by side (a veneer read as a second wall) and walls missed round a fireplace or a chimney leave rooms open, and so does 7048's living room. Quick fixes in the review (join, extend, split) are the next need.
- Names missed: 7048's LIVING ROOM, drawn faint; 7181's LAUNDRY, LINEN and COATS; 7213's UTILITY and BATHROOM, and its KITCHEN & over DINING AREA, read as Dining area.
- The vocabulary is English. Lower case, script and lettering at other angles aren't read.
- 7049 letters few dimensions, its longest across shrubs, so its scale isn't read and it needs Set scale.
- Find walls reads the lettering when the scale is set too, for the names: 1.2 to 1.7 s more.
- Room sizes ("12'-0" x 14'-6"") are read but not used to check the scale or the rooms.
- Everything slice 4 left: three walls not found, doors and windows in hollow walls, counters read as walls in 7213, walls at other angles, no correction of phone photos, no vector reading of PDF pages.

## M5: Presentation and documentation

- Photo mode (path-traced stills with denoising)
- Walkthrough and flythrough video export; WebXR VR; USDZ for AR on phones
- 2D drawings: plans, elevations, sections, dimensions → PDF and DXF
- View-only share links (3D in the browser, no account needed)

**Demo:** produce a client-ready package (renders, video, drawings, share link) from one project.

## M6: Cloud and collaboration → **public launch**

- Accounts, teams, cloud projects, version history
- Real-time co-editing (Yjs), presence, comments pinned in 3D
- Billing for the freemium tiers (PRD Q3)
- Asset marketplace groundwork

**Demo:** two people edit the same house live from different machines.

---

## Later (P2)

AI layout generation from a brief · cost estimation and bill of materials · LiDAR (RoomPlan USDZ) and point-cloud import · plugin API · site and landscape tools · daylight and energy analysis.

Unscheduled feature ideas live in [FEATURE-IDEAS.md](FEATURE-IDEAS.md).

## Top risks and mitigations

| Risk                                       | Mitigation                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Recognition accuracy too low to impress    | Ship manual-assisted import first (M3); review UI makes partial results useful; benchmark from day one |
| Wall-join and roof geometry edge cases     | Fuzz tests, golden tests, robust 2D booleans (Clipper2), fallbacks that never crash the model          |
| Browser performance on large projects      | Instancing, LOD, worker-based regeneration, perf budgets in CI; Tauri desktop for heavy users          |
| DWG licensing cost or GPL obligations      | DXF-first; formal licensing review before M4                                                           |
| Dataset licences block commercial training | Verify licences before use; collect opt-in data from beta                                              |
| Scope creep toward full BIM                | Out-of-scope list in the PRD; every new feature must serve a primary user's job                        |
