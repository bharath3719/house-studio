# @keystone/file-io

Framework-free readers for the files products import. No dependencies and no DOM: readers take bytes and return plain data, so they run in tests, workers and the main thread alike.

```ts
import { parseDxf, sniffDxf, DxfError } from "@keystone/file-io";

if (sniffDxf(bytes.subarray(0, 512)) === "ascii") {
  const drawing = parseDxf(bytes); // { units, layers, paths, arcs, texts, inserts, bounds, … }
}
```

## What's here

| Module | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dxf`  | ASCII DXF: `sniffDxf` (ASCII, binary or not a DXF, from the first bytes, past any comments), `decodeDxf` (UTF-8, else the file's `$DWGCODEPAGE`, else Windows-1252) and `parseDxf`. Model space is flattened into polylines per layer: lines, arcs, circles, ellipses, splines (rational, by de Boor), polylines with bulges, 3D polylines, multilines, solids, traces, 3D faces, leaders, text and MTEXT (`plainMText` strips its codes), nested and arrayed block inserts (scale, rotation, layer 0 inheriting the insert's layer, cycles and depth guarded), and the blocks dimensions draw. Objects in an object coordinate system are mapped to world coordinates (the arbitrary axis algorithm, so mirrored arcs come out right). It reports the drawing's units from `$INSUNITS` (`dxfUnits`), whether it's metric, its layers (colour via `aciColour` or true colour, off or frozen, objects on each), the arcs it drew (for door swings), its texts, its top-level inserts and robust extents that ignore stray objects far from the rest. Paper space, invisible objects, hatches and meshes are left out and counted in `skipped`. A binary DXF or a damaged file throws `DxfError` with a reason. Drawings over 3 million points stop there and say `truncated` |

## Design notes

- **Plain data.** Points are `readonly [x, y]` tuples in the file's own units; products scale them.
- **Forgiving.** Unknown objects are skipped, not fatal; only a file that can't be a DXF throws.
- **Planned:** binary DXF, an importer registry with format sniffing, and parsers in workers (glTF, OBJ, IFC…) as products need them ([ADR 0011](../../docs/decisions/0011-dxf-drawings-as-underlays.md) for DXF).
