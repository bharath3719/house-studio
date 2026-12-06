# 0005: Roofs are entities over a footprint, shaped by a weighted straight skeleton

- **Status:** Proposed
- **Date:** 2026-12-06

## Context

house-studio M2 opens with roofs: hip, gable, shed and flat, with pitch and overhang, generated from the house's footprint (PRD P0). Roofs go into saved files, so how they are stored is expensive to change. They also have to stay right as walls move, the way rooms, openings and dimensions already do. The architecture doc planned a straight skeleton for hips, plane intersection for gables and sheds, and Manifold booleans for hard cases. `@keystone/geometry` is plain TypeScript with no WASM yet (ADR 0002), and nothing else needs booleans so far.

## Decision

- **`Roof` is a document entity** with a name, a level, an `outline` (the walls' outer faces, counter-clockwise), one `edges` entry per outline edge (`"slope"` or `"gable"`), `pitch` (radians), `overhang`, `thickness` (measured square to the slope) and `baseHeight` (where the underside meets the outline, above the level's floor). Document schema v7; v6 documents load unchanged. "Hip", "gable", "shed" and "flat" are names for arrangements of edges, not a stored type, so any mix of sloping and gable edges is a valid roof.
- **It follows its footprint.** A footprint is the outline round a group of joined walls that encloses rooms (the same one the slab uses). After any wall edit, a commit hook (`keepRoofs`, after the room and dimension hooks) moves each roof onto the footprint that holds its probe point (a point well inside its old outline), in the same undo step. Each new edge takes the kind of the nearest old edge running the same way, and edges at inside corners never become gables. Scene sync does the same on the fly, so a roof follows a wall while it is dragged. A roof over no footprint keeps its outline until walls close round it again.
- **One geometry method for every shape: a weighted straight skeleton** in `@keystone/geometry` (`straightSkeleton`). The outline is pushed out by the overhang to the eave line; each edge's wavefront moves in at `1 / tan(pitch)` for a slope and 0 for a gable, so a node's time is its height. Gables, sheds and flats are weights, not separate algorithms. The skeleton checks its own result (every node lies on its faces' planes, and the faces tile the polygon) and returns null rather than a wrong roof.
- **Where the exact skeleton fails** (a gable meeting an inside corner, about 3% of random cases), the roof retries with a near-zero weight (1e-5) in place of 0. If the gable faces then cover real area in plan, part of the outline isn't reached by any slope (a shed sloping from a short edge of an L), and the roof refuses to build. The editor refuses edits that would cause that, and the inspector explains it.
- **Derived, never stored:** the mesh (top, soffit and the plumb edges as one closed solid), the gable infill (an upright panel as deep as the wall under it, in that wall's finishes), and the ridges, hips and valleys drawn dashed in the plan. A roof is selectable and deletable like any element, but it is picked by a click and never dragged.

## Alternatives considered

- **Store the roof's faces or mesh:** fast to load, but every wall move would need a regeneration step anyway, and saved houses would carry geometry that goes stale.
- **A `shape` field (hip, gable, shed, flat) instead of per-edge kinds:** simpler to show, but it can't say which ends are gables on an L or U, and every mixed roof would need a new value. Per-edge kinds cover them all; the shape is worked out for the inspector.
- **Separate algorithms per shape (skeleton for hips, plane intersection for gables and sheds), as first planned:** more code paths that must agree at the edges (gables on one wing of an L, hips on the other), each with its own failures. The weighted skeleton does all of them with one tested path.
- **Clipper2 or Manifold via WASM for roofs now:** brings booleans we will need for stair holes and roof–wall cleanup, but nothing in this slice needs them, and it would mean taking on WASM loading before there's a reason. They can still come in for stairs.
- **A user-drawn roof outline:** needed for lean-tos and roofs over part of a house, but harder to keep in step with walls. Following the footprint covers the common case first; a drawn outline can be added as an option later (the entity already stores an outline).

## Consequences

- Easier: roofs stay right through every wall edit with no extra work in tools; new arrangements are just new edge kinds; the plan and 3D come from the same geometry; there's still no WASM dependency.
- Harder: the skeleton is ours to keep correct. It is covered by fuzz tests (random stepped and star outlines, mixed weights, gables at inside corners) and checks itself, so a failure shows as "can't be built" rather than a broken roof.
- Watch: arrangements the near-zero fallback can't build; roofs of different levels or footprints don't merge; walls don't rise to meet the roof: a panel belonging to the roof fills the space under each gable edge, so a window can't go in a gable yet; a roof hides the rooms under it in 3D, hence a show/hide toggle.
