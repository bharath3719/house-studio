# 0011: DXF drawings are underlays over the file as it is, with layer roles and walls found in their linework

- **Status:** Proposed
- **Date:** 2026-12-11

## Context

house-studio M3 slice 2 imports DXF files (PRD F-1.3; IMPORT-PIPELINE §5): "linework as an underlay that snaps exactly, with layers mapped to walls, doors and windows". Architects and builders mostly have CAD plans. DWG is closed and its readers are either expensive or GPL (MILESTONES risks), so DXF comes first.

Slice 1 (ADR 0010) put pictures on a level as `Underlay` entities over content-addressed assets, and snapped the wall tool to walls guessed from ink. A DXF is different: its lines are exact and in real units, it has layers that say what they draw, and it can be large (tens of megabytes, hundreds of thousands of objects).

What's expensive to change: what the document stores for a drawing (the file, a converted copy, or walls), how drawing coordinates map to the plan, and whether layers become elements at import or later.

## Decision

- **A DXF is kept as an asset exactly as it was imported, and shown by an `Underlay` with an optional `drawing` field** (schema v13; v12 loads unchanged).
  - The underlay's "pixels" are drawing units: `pixels` is the drawing's extent, `scale` is mm per drawing unit, and `drawing.origin` is the drawing point at the top-left corner. Position, rotation, opacity, Move, Straighten and Set scale work as they do for pictures.
  - `drawing.hidden` lists the layers not shown, and `drawing.roles` maps layer names to `walls`, `doors` or `windows`. Both are document state, so they undo and travel with the project.
  - Text assets compress well, so `.hsproj` deflates DXF entries (pictures stay stored).
- **Generic parsing lives in a new shared package, `@keystone/file-io`**, with no dependencies: an ASCII DXF reader that turns model space into polylines per layer (lines, arcs, circles, ellipses, splines, polylines with bulges, multilines, solids, leaders, text, nested and arrayed block inserts, dimensions' blocks), with the file's units (`$INSUNITS`), layers (colour, off, frozen), text and arcs. Binary DXF is refused with a reason. Paper space, invisible objects, hatches and meshes are left out. Extents ignore stray objects far from the rest.
  - The file is parsed once per asset per session, when it's imported or first shown, and kept in a small cache (`UnderlayDrawings`).
- **Placement:** drawings in the same coordinates line up. A drawing whose extents overlap an earlier drawing underlay's takes that one's scale and rotation and lands where its coordinates say. Otherwise a drawing near its origin puts its origin on the plan's origin, and one far away (survey coordinates) is centred in the view.
  - Units come from the file. When it doesn't say, they're guessed from its size (a house is 2 m to 400 m across), and the panel's Units choice fixes a wrong guess.
- **Display:** the plan draws each underlay's shown layers as one SVG path in drawing units with a non-scaling hairline, and its text as SVG text (at most 3000 items). 3D draws the same lines as one `LineSegments` just above the floor, a helper like the picture sheet.
- **Snapping is exact.** The wall tool snaps to the walls found in the drawing (centreline corners, ends and the centreline, with the thickness, labelled like traced walls) and to the linework itself ("Drawing point", "Drawing crossing", "Drawing line"). A wall corner counts as nearer by half its thickness, so a click inside a junction takes the centreline corner while a click on a face corner takes that point.
- **Walls are found in the linework, not drawn by the user, but only made when asked.** From the shown wall layers (every shown layer if none is marked):
  - parallel lines 50 to 600 mm apart with nothing between them pair into wall bands; bands stacked face to face (a cavity wall's leaves) merge;
  - collinear bands join across gaps that a door or window explains (a swing arc or door-layer lines in the gap; glazing lines along it), across a shared face line, or where another wall crosses;
  - ends carry to the centreline of a wall they run into, giving corners, T and X junctions.
  - **Make walls**, in the Underlay panel, builds them on the underlay's level as one undo step: walls in the wall tool's type (a variant for each thickness, rounded to 0.1 mm), centre-justified, split where they cross so they join, each turned so its exterior faces away from the space it encloses. Doors and windows found in a wall become openings of the default door, double door or window type with the drawn hinge and swing. A found wall along a wall already drawn isn't made again, but its openings go onto that wall where they fit.
- **Layer roles are guessed from layer names and remembered per browser.** AIA/NCS names and plain words in several languages (`A-WALL`, `Walls`, `Wände`, `MUR`, `A-DOOR`, `A-GLAZ`, `Fenster`…) give a starting role; annotation layers (`-PATT`, `-IDEN`, text, dimensions) get none. A role chosen in the panel is remembered in localStorage for layers of that name in later drawings (IMPORT-PIPELINE: "remembered per user").

## Alternatives considered

- **Convert the drawing to walls at import:** one click less, but every wrong guess becomes cleanup work, and nothing would be left to trace against. Keeping the drawing as an underlay and making walls on request lets the user check the roles first, undo, and still trace by hand where the guess is wrong.
- **Store parsed linework instead of the file:** loads faster, but fixes the parser's output into the document forever. Keeping the file means a better parser (curves, hatches, more entity types) improves old projects too.
- **Rasterise the DXF and reuse slice 1's tracing:** no new display or snapping code, but loses exactness, the point of CAD import.
- **A DXF library from npm** (`dxf-parser`, `dxf`): they parse but don't flatten blocks, bulges, splines, multilines and text into plan geometry, and most are unmaintained. A focused reader of about 1000 lines is easier to own.
- **Layer roles stored with the user's account:** there are no accounts until M6. localStorage per browser is enough until then; the roles also live in each project.

## Consequences

- Easier: a CAD plan becomes walls, doors and windows in a couple of clicks, exact to the drawing; hand tracing over it snaps exactly; a second floor's DXF lines up with the first. M4's recognition can reuse the wall finder for vector PDFs.
- Harder: a second underlay kind for every underlay feature (display, snapping, calibration) to handle. The wall finder is heuristic and will miss walls in some drawings (curved walls, walls drawn as hatched polygons, walls without both faces).
- Watch: parse time and memory for big drawings (parsing is on the main thread; a worker when it hurts); how well roles are guessed and walls found in real office drawings; drawings in survey coordinates far from the origin (handled by placement, but precision in 3D needs watching).
