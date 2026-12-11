# 0012: Imported models are GLB assets placed as furniture through a `Model` entity; HDRI skies light the house as photographed

- **Status:** Proposed
- **Date:** 2026-12-11

## Context

house-studio M3 slice 3 imports 3D models (glTF/GLB, OBJ, FBX and STL) "as furniture or reference geometry", and user HDRI skies (MILESTONES M3; IMPORT-PIPELINE §3). Interior designers have a manufacturer's sofa as a GLB or an FBX, homeowners find models online, and builders have an existing building or a site model to work beside. The M3 demo ends with a house furnished and exported, and the catalog of 34 parametric pieces (ADR 0008) can't cover what clients actually buy.

ADR 0008 left room for this: a piece's `item` can name something other than a catalog item. ADR 0010 keeps imported bytes beside the document as content-addressed assets. ADR 0009 made the sky procedural and said user `.hdr`/`.exr` files would come with assets.

What's expensive to change: what the document stores for a model (the file as it came, a converted copy, or meshes), how a placed model refers to it, how a model's own materials and a finish relate, and what an HDRI sky does to the sun.

## Decision

### Models

- **Every model is converted once at import into one self-contained GLB, kept as an asset.** The file is read in the browser with Three's loaders (loaded only when a model is imported): GLB and glTF (with Draco, using Three's own copy of its decoder, and meshopt compression; KTX2 textures are refused with a reason), OBJ with its MTL, FBX (binary and ASCII), and STL (binary and ASCII). Sidecar files dropped or picked with the model (a `.gltf`'s `.bin` and textures, an OBJ's `.mtl` and textures) are matched by file name; missing textures are reported and left out. Materials become glTF PBR materials (Phong and Lambert are mapped to metal-rough), textures are capped at 2048 px, and animations, cameras and lights are dropped. The GLB keeps the file's own units, axes and node hierarchy. Models over 2 million triangles are refused, and over 300 000 a notice warns that they'll be slow.
  - Display only ever reads GLB, with no decoders, so opening a project never loads the other loaders, Draco or meshopt.
  - The original file isn't kept. A converted GLB is what exports (slice 4) will write anyway.
- **A `Model` entity describes each imported model** (schema v14; v13 loads unchanged): a name, the `asset` holding its GLB, the `format` it came in, `unit` (mm per file unit), `up` (which of the file's axes points up: `+y` for glTF, OBJ and FBX, `+z` for STL), its `bounds` (mm, at its own size, in the plan's frame), its `outline` seen from above (closed rings around its footprint's centre, mm), the names of its `materials`, its `triangles`, and its `use`: `furniture` or `reference`.
  - Models are library entries like wall types and materials: not elements, never selected in a view, and kept when their last piece is deleted. An unused model can be removed from the catalog.
  - `bounds` and `outline` are measured from the converted GLB at import (parsed again by the same code that displays it, at the model's unit, so they're as precise in millimetres as the file) and stored. They're facts about bytes that never change, so they can't go stale, and the plan is drawn synchronously from the document, also when the model's bytes are missing. They're scaled when the unit changes and measured again only when `up` changes.
  - Importing a file whose GLB is already a model's asset (the same bytes) adds a piece of that model, keeping its units and up axis.
  - Units come from the file where it says (glTF is metres; FBX's unit scale) and are otherwise guessed from the model's size, as a piece of furniture or a building; the panel's Units choice fixes a wrong guess and resizes its pieces with it. Up is chosen from the format and can be changed.
- **A placed model is a `Furniture` piece whose `item` is `model:<id>`.** Pieces of imported models are counted, selected, moved, nudged, turned, deleted and hidden with their level like any furniture, show their outline in the plan (scaled to their size) and appear in the furniture catalog under **Imported**, to place more by a click or by dragging.
  - Size starts as the model's own; resizing scales the model, keeping its proportions unless that's switched off in the panel.
  - **Furniture** models stand against walls, slide into corners and line up beside pieces as catalog pieces do. **Reference** models (the default for anything over 5 m on a side: a building, a site) are placed at the file's own coordinates (its origin on the plan's origin, at the file's height, which may be below the floor) and never snap to walls. Changing the use changes how it snaps, and pieces below the floor come up to it when a model becomes furniture.
  - When a model's unit or up axis changes, every piece of it changes with it: furniture about its footprint's middle, reference pieces about the file's origin, so a site stays where it was put.
- **A model's materials are its finish slots.** Each of its materials is a slot (`m0`, `m1`, …) labelled with the file's material name, showing the model's own material until a library material is set; the paint tool paints the material clicked. A model without materials (STL) has one slot. Overridden surfaces get UVs projected in metres like every other surface (ADR 0007), so textures keep their real size.
- **Scene sync shares one parsed model per asset.** The GLB is flattened once into meshes per material, with node transforms baked in, and shared by every piece of every model on that asset; each piece is a group placing, scaling and turning them. A piece shows as a box of its size while its model loads, or if the bytes are missing. Edges are drawn for models up to 150 000 triangles, and selection outlines reuse the model's edges, or its box beyond that.

### HDRI skies

- **An HDRI is kept as an asset in one form: Radiance RGBE (`.hdr`), at most 2048 × 1024.** `.hdr` and OpenEXR (`.exr`) files are read at import (EXR's loader only then), scaled down if larger and written as RGBE. The project's `lighting.hdri` names it (`asset`, `name`, and `turn`, radians), as one undo step.
- **An HDRI sky lights the house as it was photographed.** With the sun lighting on, the panorama is the background and, prefiltered, the environment, both turned by `turn`. Its sun is found in it (the brightest spot well above the sky around it) and sets the sun light's direction and altitude, turned with it, so shadows fall the way the picture's light does. The site's time doesn't move it; the sun bar shows a turn slider instead of the time.
  - The picture decides the weather: clear with a sun found in it, overcast without (the panel's Sky choice is hidden while a picture is the sky).
  - Light levels stay physical: the panorama's sky, with its sun clipped so the sun isn't counted twice, is scaled so its light on the ground equals the modelled sky light for that weather at its sun's altitude, and the sun light and adapting exposure work as with the procedural sky (ADR 0009). A panorama with no sun found is lit as overcast at the site's sun altitude for the chosen time.
  - The ground becomes a shadow catcher, so the photograph's own ground shows with the house's shadows on it.
  - The sun position and light level are worked out when the panorama is loaded, not stored.

## Alternatives considered

- **Keep the original file and read it with its own loader each time:** no conversion loss, but every project would need every loader (FBX alone is ~200 KB) plus Draco, meshopt and KTX2 decoders, textures could be any size, and multi-file models (glTF with a `.bin`, OBJ with MTL and textures) would need several assets and name matching on every load. One GLB per model is one asset, one loader, and what exports want.
- **Bake units and the up axis into the GLB:** simpler display, but fixing a wrong guess would mean converting again into a new asset. Keeping them on the entity makes the fix a transform.
- **A separate entity for placed models** (`ModelInstance`) **or for reference geometry:** clean names, but selection, moving, nudging, deleting, level hiding, the inspector, the plan symbol, snapping and the catalog would all need doing twice. A piece is already "a thing from a library placed on a level at a size", which is what a placed model is.
- **A registry of model items read by the catalog lookup** is used rather than passing the document to every `furnitureItem` call: the editor refreshes it whenever `Model` entities change, so the plan, inspector, finishes, scene sync and tools treat model pieces like catalog pieces with no new parameters.
- **Measure the outline when the plan is drawn:** keeps the document free of derived data, but the plan model is synchronous and the GLB is parsed asynchronously, and the plan must still show a piece whose model failed to load. Measuring from immutable bytes once is safe to keep.
- **The model's materials only, no finishes:** an STL is a bare grey shape and a sofa can't be shown in the client's fabric. Slots per material keep the file's look by default.
- **HDRI as a backdrop with the site's sun kept:** the time slider would keep working, but the photograph's sun and the house's shadows would point different ways most of the day. Rotating the panorama to follow the computed sun swings the landscape round as the time changes. Letting the picture set the sun keeps everything in agreement, and the turn slider still chooses where shadows fall.
- **HDRI lighting with no sun light:** what model viewers do, but environment light casts no shadows, so a house looks flat.
- **Bundled HDRIs:** megabytes each to ship and a licence check per file; the procedural sky stays the default.

## Consequences

- Easier: a manufacturer's or downloaded model becomes furniture in one drop, with snapping, finishes, plan symbols and the catalog it already had; a site or existing building can be placed at its own coordinates to model beside; a client's own photograph of their sky lights the house. Exports (slice 4) get models already in glTF.
- Harder: conversion can change how a model looks (Phong to PBR, smaller textures); a document's look depends on assets in more places (models, HDRIs), all of which `.hsproj` files and the asset sweep must carry; big models cost frame time and picking time.
- Watch: frame time and picking with heavy models (no BVH or instancing yet); how often units and up are guessed wrong on real files; FBX files that Three's loader reads badly; whether people want the site's time with an HDRI after all.
