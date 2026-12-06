# 0006: Stairs are entities on a level that climb to the next, cutting openings by polygon booleans

- **Status:** Proposed
- **Date:** 2026-12-07

## Context

house-studio M2 slice 2 adds stairs: straight, L and U, with openings cut automatically in the floor above (PRD P0, MILESTONES M2). Stairs go into saved files, so how they are stored is expensive to change. A stair also ties two levels together: how high it climbs depends on where the next floor is, and restacking levels must not leave it short. Openings are the first time a slab or floor needs a hole. Slabs and room floors so far are single polygons extruded or triangulated directly, and `@keystone/geometry` has no booleans or triangulation with holes. The architecture doc planned Clipper2 and Manifold via WASM for the moment something needed real booleans (ADR 0005 put that off until stairs).

## Decision

- **`Stair` is a document entity** with a name, a level, a `shape` (`"straight"`, `"L"` or `"U"`), a `start` point, an `angle` (the direction of the first flight), a `side` (`"left"` or `"right"`), `width`, `risers`, `going`, `split` and `gap`. Document schema v8; v7 documents load unchanged.
  - The stair is laid out in its own frame. x runs up the first flight from `start`, and y runs across it towards `side`, so `start` is a corner on its outer edge. L and U stairs turn towards `side`.
  - `split` is how many risers come before the landing, kept to at least one on each side of it.
  - `gap` is the space between a U's two flights.
  - Landings are square for an L. For a U they are as deep as a flight is wide and span both flights.
- **The rise is derived, never stored.** A stair climbs to the floor of the level above, or by its level's own height on the top level. Restacking or resizing levels changes its riser height, not its riser count.
  - New stairs get as few risers as keep each one under 180 mm.
  - The inspector warns past comfortable limits and offers the count that fits. The limits: risers over 220 mm, goings under 220 mm, steeper than 42°, or two risers plus a going outside 550–700 mm.
- **Geometry is derived.** The derived parts are:
  - the footprint (the union of flights and landing);
  - one closed solid per flight (a stepped top over a 150 mm waist) and one for the landing;
  - the walking line;
  - the plan symbol: treads under the plan cut solid, those above it dashed, a break line, the walking line with an arrow, and a circle at the foot.
- **Openings are derived too.** Each stair's footprint is cut out of the floor slab and the room floors of the level above, and out of the ceilings of rooms on its own level. In plan, the level above draws the footprint as a void with the whole stair seen from above. Nothing about openings is stored, so moving, reshaping or deleting a stair always leaves the floors right.
- **Polygon booleans come from `clipper2-ts`** (a TypeScript port of Clipper2, BSL-1.0), and triangulation with holes from **`earcut`** (ISC). Both are plain JavaScript in `@keystone/geometry` behind its own API: `unionPolygons`, `subtractPolygons`, `intersectPolygons`, `triangulateRegion` and `extrudeRegion`, working on `Region`s (an outer ring and its holes).
  - Ring points earcut skips on straight runs are put back, so caps meet extruded sides with no T-junctions and the solids stay closed.
- **Placing a stair:** the tool takes two clicks, the foot and then the way up. An L or U turns where the second click is. It lies on whichever side of its outer edge overlaps walls less, using `intersectPolygons` with the wall outlines.

## Alternatives considered

- **Store the rise (or the level it reaches):** a stored rise goes stale whenever levels are restacked. A stored target level adds a reference to repair when levels are deleted. Climbing to the next floor up covers houses with stacked levels, and a split-level stair can add a target later.
- **Store a riser height instead of a count:** stairs need a whole number of steps, and the rise isn't always a multiple of a chosen height. A count with a derived height always reaches the floor.
- **Store the openings as their own entities:** they would need the same keep-in-step hook as rooms and dimensions, and every stair edit would have to repair them. Openings drawn by hand (voids, lift shafts) may still become entities later, cut by the same booleans.
- **Clipper2 or Manifold as WASM:** the same algorithms, but with asynchronous loading and a WASM build to manage, for 2D booleans that a TypeScript port does fast enough on house-sized polygons. Manifold stays the plan for 3D booleans (roof–wall cleanup), when something needs them.
- **Our own booleans or hole bridging:** slab openings, rooms and stairs that overlap walls all need robust union and difference with degenerate cases (shared edges, touching corners). Clipper2 is the standard answer, and earcut is small and well tested.
- **Clipper2's own triangulation:** it is marked beta in the port, and it drops collinear points that the extruded sides need.

## Consequences

- Easier:
  - Floors with holes, and any later booleans in plan (voids, room areas less openings, roof outlines over part of a house) use one tested API.
  - Stairs stay right through level edits with no hook.
  - There is still no WASM dependency.
- Harder: `@keystone/geometry` now has two runtime dependencies to keep up to date. They add about 105 kB minified (30 kB gzipped) to the editor bundle, nearly all of it Clipper2.
- Watch:
  - Openings cover a stair's whole footprint, not just the part needing headroom.
  - Room areas don't yet subtract openings.
  - There are no winders, railings or balustrades yet.
  - A stair on the top level climbs to nowhere: it uses the level's own height, and there is no floor to open.
