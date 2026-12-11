# Feature ideas: `house-studio`

Status: Backlog · Last updated: 2026-12-11

Feature ideas from the user that aren't scheduled yet. Each one keeps what was asked, what already exists or is planned, and the questions to settle before it's built. When an idea is picked up, move its scope into the [PRD](PRD.md) and [Milestones](MILESTONES.md) and mark it `Scheduled` here.

Status: `Idea` → `Scheduled` (in a milestone) → `Done`, or `Parked`.

Two things several ideas need:

- **A plot (site) entity:** the land boundary, its size and setbacks. The pre-built houses (3) fit a house to it, and compound walls, gardens and pools (7) stand on it.
- **Moving around the house:** WASD movement (2) is done in the editor's views (`EditorView.fly`); the third-person walk (4) builds on it and adds collision with walls, doors and stairs.

---

## 1. More types for everything, and materials

- **Status:** Idea (wall types and materials done)
- **Asked (2026-12-06):** several types of walls, windows, doors, roofs, compound walls and so on, and a choice of materials. It must never be a bottleneck: good defaults, with no list of choices in the way. Whoever wants something different clicks to open the choices and picks a type or material.
- **What exists:** wall types with layers and a starter library of 7 ([ADR 0004](../../../docs/decisions/0004-wall-types-in-the-document.md)); a built-in library of 7 door and window types, with sizes kept on each opening; roofs in hip, gable, shed and flat, with any edge a slope or a gable; materials as document entities with a starter library of 36 and one picker for wall faces, room floors, ceilings and walls, roof coverings, stair treads and wall layers, behind a click, plus a paint tool ([ADR 0007](../../../docs/decisions/0007-materials-and-finishes.md), M2 slice 3). The tool rail opens into a library of every wall type, door and window type, roof shape and stair shape; a click starts drawing with one (2026-12-07).
- **To add:** door and window types as document entities with an editor, like wall types; more starter types for every element; compound wall types (see 7); the same material picker for openings and the site.
- **Principle for every picker:** defaults first, choices behind a click. Tools draw with a sensible type straight away, and the inspector shows the current type with a way to change it.

## 2. WASD movement

- **Status:** Done (2026-12-07; see [Milestones](MILESTONES.md))
- **Asked (2026-12-06):** move around the 3D view with W, A, S and D. Asked again (2026-12-07) for moving around the map.
- **Decided (2026-12-07):** WASD always moves, in 3D and the plan, whenever no text field has focus; Q and E go down and up, Shift is faster. The tools on those letters moved: wall to **L**, door to **O**, stair to **T**.
- **What exists:** in 3D the camera walks over the ground with its orbit target; in the plan the view pans and Q and E zoom. Keys are read by physical position.
- **Left for the walk mode (4):** mouse look and collision.

## 3. Pre-built houses

- **Status:** Idea; two sample projects to start from done (M3 slice 5, 2026-12-11: [ADR 0014](../../../docs/decisions/0014-onboarding-samples-and-telemetry.md))
- **Asked (2026-12-06):** choose a kind of house (1, 2 or 3 BHK, duplex, villa, other types) and the size of the land, and get a complete, good-looking house to start from.
- **Planned:** AI layout generation from a brief is P2 in the PRD. The samples (a family house and a city flat) are built by scripted editor runs, so more kinds of house can be added the same way.
- **Likely shape:** a library of designed templates first, fitted to the plot's size and setbacks, then generation from a brief. The result is an ordinary editable document (walls, openings, rooms, roofs, stairs), committed as one undo step.
- **Open questions:** which kinds of house and which regions come first; fitting templates to plots (stretching rooms within limits, or picking the nearest of several sizes); local rules such as setbacks, and whether to offer orientation preferences.

## 4. Walk through the house in third person

- **Status:** Idea
- **Asked (2026-12-06):** once the house is done, walk around it in a third-person view.
- **Planned:** walkthroughs in the PRD's Visualize pillar; walkthrough video in M5.
- **Needs:** a character and a follow camera, collision with walls, doors that open or let you through, stairs (M2 slice 2) and floors on every level, ceilings shown from inside, and the roof shown again once you're in. A first-person option comes almost for free.

## 5. Export the architectural plan

- **Status:** PDF floor plan done (M3 slice 4, 2026-12-11); drawing sets planned for M5
- **Asked (2026-12-06):** once the house is done, export its plan.
- **Planned:** PDF floor plan in M3; plans, elevations, sections and dimensions as PDF and DXF in M5. The plan view is drawn from a pure plan model so the same model feeds PDF and DXF export ([ADR 0003](../../../docs/decisions/0003-plan-view-svg-from-plan-model.md)).
- **Done in M3:** a PDF with one page per level at a standard scale, ISO and US paper sizes, room names and areas, dimensions, a north arrow and a title strip with a scale bar ([ADR 0013](../../../docs/decisions/0013-exports.md)).
- **Still to add:** a room schedule, and elevations, sections and DXF (M5).

## 6. Game-engine-quality renders on export

- **Status:** Planned, M5
- **Asked (2026-12-06):** the editor's graphics are good for building, but exports need striking, Unreal-Engine-class visuals.
- **Planned:** photo mode (path-traced stills with denoising) and walkthrough video in M5; the PRD's bar is Lumion and Twinmotion.
- **Open question:** whether a path tracer in the browser is enough, or whether exports also go to a server-side renderer for the best stills and videos. Decide with an ADR before M5.

## 7. Compound walls, pools, trees, gardens and lawns

- **Status:** Idea
- **Asked (2026-12-06):** build compound walls, pools, trees, gardens, lawns and more around the house.
- **Planned:** site and landscape tools are P2 in the PRD; a landscape designer is listed as a spin-off in [the idea backlog](../../../docs/IDEAS.md).
- **Likely shape:** a plot (see the top of this page) with ground surfaces (lawn, paving, gravel, soil) as regions; compound walls as wall types along the plot boundary, with gates as openings; pools as a cut in the ground with a coping and water; trees, plants and garden furniture from the asset library (M2 slice 4).
- **Open questions:** sloped land and terrain, or flat plots first; pools need real booleans in the ground, so Clipper2 or Manifold join `@keystone/geometry`. The PRD keeps multi-building site planning out of v1; one house on one plot isn't that.
