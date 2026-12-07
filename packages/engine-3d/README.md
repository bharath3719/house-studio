# @keystone/engine-3d

Three.js viewport for design tools: WebGPU renderer with automatic WebGL2 fallback, orbit/pan/zoom camera with walking (`walk`, `walkDelta`, `walkSpeed`), lighting with soft shadows, ground grid and axes, entity objects keyed by id, picking, selection/hover outlines, and render stats.

```ts
import { Viewport } from "@keystone/engine-3d";

const viewport = await Viewport.create(container);
viewport.add("block_1", mesh); // mesh positioned in model space: mm, Z-up
viewport.setSelection(["block_1"]);
const hit = viewport.pick(event.clientX, event.clientY); // { id, point } | null
const ground = viewport.pickGround(event.clientX, event.clientY); // [x, y, z] mm
viewport.onStats((s) => console.log(s.backend, s.drawCalls));
viewport.walk(forward, right, up); // metres, forward along the ground where the camera looks
```

## Conventions

- **Model space** is millimetres, Z-up. Three's world is metres, Y-up. `modelRoot` does the conversion, so app code never touches world units. `modelToWorld` / `worldToModel` are there for the rare case that needs them.
- **Rendering is on demand.** Call `requestRender()` after changing anything the viewport doesn't know about (e.g. an object's material). Adding, removing, selection and camera moves already request a frame.
- **The caller owns entity objects.** `remove(id)` detaches; disposing geometry and materials is the caller's job.
- Children marked `userData.helper = true` are ignored by picking and highlighting.
