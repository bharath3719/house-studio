# 0003: The 2D plan view is SVG line art drawn from a pure plan model

- **Status:** Proposed
- **Date:** 2026-12-05

## Context

house-studio M1 needs a 2D plan view kept in step with the 3D view: walls cut at 1.2 m, door swings, window symbols, room labels and dimensions, with every tool (walls, doors, windows, selection, dimensions) working in it. Later milestones export the same drawing to PDF (M3) and to PDF/DXF drawing sets (M5). The architecture sketch assumed an orthographic camera in the Three.js viewport.

Two things push against that sketch. WebGPU and WebGL draw lines one pixel wide, so architectural line weights, dashes and hatches need a custom line renderer. And a camera looking down at the 3D meshes picks the top of the wall above a door, not the door, and draws a render from above rather than a plan.

## Decision

- A pure function (`domain/planDrawing.ts`) turns one level of the document into a **plan model**: styled polygons and polylines in model millimetres (cut wall poché split at openings, window and door symbols taken from the same part models as the 3D view, swings, room fills, blocks, the level below as a faint underlay), plus hit regions for picking. It has no DOM or Three.js dependency.
- The plan view renders that model as **SVG**: one path per style inside a single model-to-screen transform, with non-scaling strokes so line weights stay in screen pixels. Text (room labels, dimension values) stays screen-sized and is drawn in screen space, like the 3D overlays.
- The editor sees views through one small interface (screen to model, model to screen, pick, cursor, camera controls). The 3D viewport and the plan view both implement it, so tools are written once and work in either; both views can be shown side by side.
- **Dimensions** are document entities that can be attached to wall corners, wall faces, wall ends and door or window jambs, so they follow edits; deleting what a dimension is attached to deletes the dimension too. They are drawn in screen space in both views.

## Alternatives considered

- **Orthographic Three.js camera over the 3D scene:** tools would work unchanged, but plans need clipping at the cut plane, separate symbol geometry and a thick-line renderer (Line2 has its own WebGPU material path), and the result still isn't reusable for PDF or DXF.
- **Canvas 2D:** fast, but every pan or zoom redraws everything, hit testing and accessibility are all hand-written, and it's harder to test end to end than DOM.
- **Unattached dimensions (two fixed points):** simpler, but they go stale the moment a wall moves, which defeats them in a parametric editor.

## Consequences

- Easier: crisp line weights, dashes and fills at any zoom; the plan model feeds PDF and DXF export later; plan drawing and picking are unit-testable without a browser.
- Harder: two renderers to keep consistent; symbols are derived from the 3D part models so they can't drift, but styles live in CSS.
- Watch: SVG performance on very large plans (thousands of items). Paths are merged by style, so node counts stay low; if that isn't enough, the same plan model can be drawn to a canvas.
