# Shared packages

Libraries shared across products, published inside the monorepo as `@keystone/<name>`.
`doc-model`, `engine-3d` and `ui` exist (M0); `geometry` arrived with M1, and `file-io` (DXF, then model and HDRI sniffing and RGBE, then PDF and OBJ writers) and `telemetry` with M3. The rest are planned and arrive with the milestone that first needs them.
Code starts inside a product and moves here as soon as a second product needs it, or when it is clearly product-agnostic from day one.

| Package               | Purpose                                                                                                                                                                                              | First consumer                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `@keystone/ui`        | Design system: tokens, components, panels, toolbars, dialogs, theming                                                                                                                                | house-studio                      |
| `@keystone/engine-3d` | Three.js scene management, camera rigs, lighting (sun, sky, HDRI skies, lamps), selection, picking, render (and pictures at any size); model files converted to GLB                                  | house-studio                      |
| `@keystone/geometry`  | 2D/3D geometry: polygons, offsets, booleans, extrusions, triangulation, snapping math                                                                                                                | house-studio                      |
| `@keystone/file-io`   | File readers and writers: ASCII DXF, Radiance RGBE (read and write), sniffing model and panorama files, PDF and OBJ/MTL writers; later an importer/exporter registry and worker-based parsers (IFC…) | house-studio                      |
| `@keystone/doc-model` | Document store, command pattern, undo/redo, commit hooks, change events, CRDT-ready data layout; content-addressed asset store (OPFS)                                                                | house-studio                      |
| `@keystone/telemetry` | Opt-in usage events and crash reports: consent, queue and batching, scrubbing, crash capture, browser wiring; no dependencies                                                                        | house-studio                      |
| `@keystone/auth`      | Accounts, sessions, org/team model                                                                                                                                                                   | first product with cloud features |
| `@keystone/config`    | Shared TS, ESLint, Prettier, Vitest configs                                                                                                                                                          | all                               |

## Rules

- A package has no dependency on any product.
- Every package has its own README, tests and a clear public API (`src/index.ts`).
- Breaking changes to a package update all consumers in the same change.
