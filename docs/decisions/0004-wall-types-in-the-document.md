# 0004: Wall types are document entities with layers; walls keep their total thickness

- **Status:** Proposed
- **Date:** 2026-12-05

## Context

house-studio M1 closes with wall types: a wall is built from layers (render, brick, insulation, block, plaster…), and changing a type should change every wall of that type. Until now each wall stores its own `thickness`, and every piece of geometry code (join solver, openings, rooms, dimensions, snapping, plan drawing, meshing) reads it straight off the wall. Primary users are homeowners and interior designers (PRD Q1), who expect to set a wall's thickness directly, not open a type editor first. Types end up in saved files, so their shape is expensive to change later.

## Decision

- **`WallType` is a document entity:** a name and an ordered list of layers, each a material and a thickness in mm, listed from the exterior face to the interior face. Types are undoable, saved in `.hsproj` and edited like anything else. Document schema v6.
- **Walls reference a type and keep their total thickness:** a wall gets `typeId` and `flipped`; `thickness` stays on the wall and always equals its type's total. The editor keeps the two in step in the same transaction (the way dimension ends keep where they last resolved), so the join solver and the rest of the geometry code don't change and never need a type lookup.
- **A starter library in code, copied in on first use:** generic, brick cavity, rendered block, timber frame, concrete, and two partitions. Choosing a library type copies it into the document in the same undo step (a commit hook also catches walls created any other way). A saved house never changes when the built-in library does.
- **Layer materials are a built-in list in code** (name, surface colour, cut colour, plan hatch) until M2 brings document `Material`s. Layers store a material id, so M2 can map those ids to real materials.
- **Editing a wall's thickness makes a variant type:** the type's thickest layer grows or shrinks to match, and the walls switch to an existing type with exactly those layers or to a new one named after the original. Other walls of the original type don't change. Editing a type's layers changes every wall of that type, and their openings refit, as one undo step.
- **Which face is exterior:** the first layer is on the wall's right face (looking from start to end) unless `flipped` is set. Rooms drawn counter-clockwise get exterior faces outside; the wall tool sets `flipped` on the walls of a loop drawn clockwise, and the inspector can flip any wall.
- **Drawing:** in the plan, a cut wall is drawn as one band per layer with a hatch per material, under the wall's outline. In 3D, each long face shows the material on that side, the top shows the layers like a section cut, and ends and opening reveals show the layers. The mesh stays closed.
- **Migration from v5:** each distinct wall thickness becomes a single-layer generic type (200 mm uses the library's generic type), so old houses load unchanged.

## Alternatives considered

- **Thickness only on the type, resolved on read:** a single source of truth, but every geometry function would need the type map, and a wall whose type went missing would lose its shape. Keeping the total on the wall is a cached value with one owner (the editor), and it leaves the geometry code untouched.
- **Types only in a built-in library, referenced by id:** nothing to copy, but a library update would silently move walls in saved houses, and users couldn't make their own types.
- **Thickness editable only in the type editor (as in pro BIM tools):** cleanest model, but it puts a dialog between a homeowner and "make this wall thicker". Variant types keep the model while allowing the direct edit.
- **Working out the exterior face from rooms on every draw:** no flag to store, but the layers of a wall would flip when a room closes or opens elsewhere, which is surprising. A stored flag, set sensibly by the tool, is predictable.

## Consequences

- Easier: the geometry pipeline is unchanged; plans read like construction drawings; thickness edits stay one step for consumers; houses keep their look across library updates.
- Harder: `thickness` must never be patched without its type. Every edit that changes walls' thickness goes through the editor's wall-type commands, and the commit hook reassigns a type if something sets a thickness directly.
- Watch: variant types piling up from repeated thickness edits (they're reused when layers match exactly; a type list with delete-unused comes later); layer joins at corners are each wall's own bands meeting at the mitre, with no cleanup of matching layers across walls yet.
