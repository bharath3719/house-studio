# @keystone/geometry

Framework-free 2D/3D geometry for every product: vectors, lines, polygons, polygon booleans, triangulation, extrusion and straight skeletons. No Three.js dependency; renderers turn the output into their own buffers.

```ts
import { extrudePolygon, intersectLines, triangulate, signedArea } from "@keystone/geometry";

const hit = intersectLines([0, 0], [1, 0], [5, -5], [0, 1]); // { point: [5, 0], s: 5, t: 5 }
const mesh = extrudePolygon(outline, 0, 2700); // flat-shaded triangles + face groups
```

## What's here

| Module        | Contents                                                                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vec2`        | `Vec2` tuples and the usual ops: `add`, `sub`, `dot`, `cross`, `perp`, `normalize`, `angleOf`, …                                                                                                                                                                                                                    |
| `lines`       | Line/line and segment/segment intersection with parameters, closest point on a segment                                                                                                                                                                                                                              |
| `polygon`     | Signed area, winding, centroid, containment, perimeter, duplicate removal, self-intersection test                                                                                                                                                                                                                   |
| `triangulate` | Ear clipping for simple polygons without holes; keeps collinear vertices so caps meet sides cleanly                                                                                                                                                                                                                 |
| `extrude`     | Vertical prism from a polygon: closed, outward-facing, flat normals, face groups; `meshVolume` check                                                                                                                                                                                                                |
| `skeleton`    | Weighted straight skeleton of a counter-clockwise polygon: one face per edge, each edge moving in at its own speed (0 stays put), node times as heights; checks itself and returns null rather than a wrong result. Roofs are built from it                                                                         |
| `regions`     | Polygons with holes (`Region`): union, difference and intersection (`unionPolygons`, `subtractPolygons`, `intersectPolygons`, on Clipper2), triangulation with holes that keeps every ring point (`triangulateRegion`, on earcut), and closed extrusion (`extrudeRegion`). Stair openings in floors are cut with it |

## Design notes

- **Plain data.** Points are `readonly [x, y]` tuples, so they go straight into documents and JSON.
- **Units-agnostic.** Products pass their own units (house-studio uses millimetres).
- **Robust over clever.** Degenerate input returns empty results instead of throwing; geometry code must never crash the model.
- **Dependencies:** `clipper2-ts` (a TypeScript port of Clipper2) and `earcut`, both plain JavaScript and used only inside `regions`, so products only see this package's API ([ADR 0006](../../docs/decisions/0006-stairs-and-slab-openings.md)).
- **Planned:** offsets (Clipper2 has them) and Manifold for 3D booleans, when something needs them.
