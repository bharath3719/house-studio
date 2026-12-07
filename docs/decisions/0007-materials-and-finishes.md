# 0007: Materials are document entities with procedural PBR textures; surfaces get finishes

- **Status:** Proposed
- **Date:** 2026-12-07

## Context

house-studio M2 slice 3 adds materials: PBR presets for paint, tile, wood and stone, and a way to put them on any surface (MILESTONES M2, PRD P0 "PBR materials for walls, floors, surfaces"). Until now, wall layers name one of eleven built-in colours (`WALL_MATERIALS`, ADR 0004), and floors, ceilings, roofs and stairs each have one fixed colour in the scene code. Materials end up in saved files, and every surface will refer to them, so how they're stored and referenced is expensive to change.

The user asked for choices that never get in the way: good defaults, with the list of choices behind a click (FEATURE-IDEAS 1). The primary users are homeowners and interior designers (PRD Q1), who think "paint this room sage green" and "tile the bathroom floor", not "assign material 14 to face 3". There are no texture assets in the repo, the asset pipeline (KTX2, CDN) doesn't exist yet, and ADR 0002 keeps the app a static web app.

## Decision

- **`Material` is a document entity:** a name, a `category` (paint, plaster, tile, wood, stone, masonry, concrete, metal, roofing, core), a base `color`, `roughness` and `metalness`, a `pattern` (`plain`, `tiles`, `brick`, `planks`, `stone`, `roofTiles`, `seams`) with the size of one unit (`patternSize`, mm, along and across), a `jointWidth` and `jointColor`, a tone `variation` between units, and the plan `hatch` it gets when a wall layer of it is cut. Document schema v9.
- **A starter library in code, copied in on first use,** the way wall types are (ADR 0004): about thirty presets across paint, plaster, tile, wood, stone, masonry, concrete, metal and roofing. The eleven built-in layer materials become library materials under the same ids (`brick`, `plaster`, …), so wall layers keep their references and v8 documents load unchanged; the v8 migration copies in the ones a document's layers use. A commit hook (`keepMaterials`) copies in any library material a layer or finish starts using, in the same undo step. Editing a material changes every surface that uses it; duplicating it makes a copy for just some surfaces.
- **Surfaces get finishes:** walls, rooms, roofs and stairs gain an optional `finishes` map from a surface slot to a material id.
  - Wall: `left` and `right` face.
  - Room: `floor`, `ceiling`, and `walls` (every wall face inside the room).
  - Roof: `covering`. Stair: `treads`.
  - A slot that isn't set shows its default. A wall face shows its type's outer layer on that side (as before); a room's floor, ceiling and walls, a roof's covering and a stair's treads show library defaults (oak floorboards, white paint, the wall's own face, clay roof tiles, oak treads).
  - **A wall face takes, in order:** its own finish, else the finish of the room it faces, else its type's layer. A face that runs past a T join into two rooms is split where the other wall meets it, so each room's part takes that room's finish. The split is derived from the room tracing (each traced room records which stretch of which wall face bounds it); nothing about it is stored.
- **Textures are procedural, made in the browser:** each material's pattern is laid out in code (`domain/materialPatterns.ts`, pure and seeded by the material, so a material always looks the same) and painted to a canvas as a colour map, with a normal map derived from the joints and grain. Every mesh gets world-scale UVs from a per-face planar projection (along the face's horizontal direction, and up the face or up the slope; plan x and y for floors), so a 600 mm tile is 600 mm on every surface and roof tiles run in courses up the slope. No image files, no downloads, no WASM.
- **Picking a material:** the inspector shows each surface's current finish with a swatch (the same procedural pattern), and a click opens the picker, grouped by category, with the selected material's colour, finish and pattern size editable underneath. A paint tool (**K**) paints whatever is clicked with the current material: a wall face, a floor, a roof or a stair; Shift-click on a wall paints every wall in that room, and Alt-click picks up the material under the pointer.

## Alternatives considered

- **Materials only in a code library, finishes referencing preset ids:** nothing to copy, but a library update would change the look of saved houses, and nobody could make "our sage green".
- **A colour override on each surface instead of materials:** the quickest way to paint, but the same green on four rooms would be four unrelated values; changing the scheme would mean finding them all. Materials with a usage count, edited once, are what interior designers expect, and the picker still makes a one-off colour two clicks.
- **Finishes stored per face piece (wall, side, room):** the most precise, but the pieces come and go as walls split and rooms merge, so stored keys would go stale. Wall-face finishes plus room finishes cover the real cases (an accent wall, a painted room) with keys that survive edits.
- **Texture images (photo-scanned PBR sets):** the best realism, but they need an asset pipeline, hosting, licences and loading states, and they don't recolour. Procedural patterns recolour and resize instantly, cost nothing to ship, and can be swapped for image sets per material later without changing the document.
- **Triplanar mapping in the shader:** no UVs to compute, but it blends on slopes (roof tiles would smear), differs between the WebGPU and WebGL2 node paths, and makes picking a texture position later harder. Per-face planar UVs are a few lines of pure code and unit-tested.

## Consequences

- Easier: every surface in the house can be finished from one picker; a palette lives in the document and is edited in one place; houses look textured with nothing to download; exports (M3) can bake the same UVs and canvases into glTF.
- Harder: anything that builds meshes must give them planar UVs; the room tracing must keep the wall stretches it walked, and wall meshes must split faces where those stretches change finish. Materials that a library update changes only reach documents that haven't copied them in yet.
- Watch: texture memory (one 512–1024 px colour and normal canvas per material in use; fine for a house, worth a cap later); a material used as both a wall layer and a finish changes both when edited (intended, and the usage count says so); unset slots follow the app's defaults, so a document that never chose a floor gets whatever the default is.
