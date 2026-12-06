# 0002: Web-first TypeScript + Three.js for 3D products; Tauri for desktop

- **Status:** Proposed
- **Date:** 2026-12-01

## Context

The house builder needs real-time 3D, precise CAD-style interaction, heavy file parsing and a rich UI. Its target users (homeowners, designers, small builders) benefit from zero-install access and easy sharing. Some users will want offline desktop use and local access to large files.

## Decision

- **Language:** TypeScript (strict) across front end and API.
- **UI:** React + Vite. 3D viewports are managed imperatively outside React's render cycle for performance; React drives panels and tools.
- **3D:** Three.js with `WebGPURenderer` and WebGL2 fallback. Path-traced photo mode on the same scene.
- **Geometry:** WASM libraries: Clipper2 (2D booleans and offsets), Manifold (robust 3D booleans), earcut (triangulation). Hot paths may move to a Rust/WASM core later behind the same API.
- **Workers:** geometry regeneration and file parsing run in Web Workers.
- **Desktop:** Tauri shell around the same web app when offline/large-file needs justify it.
- **Backend:** TypeScript API; Python only for ML services (floor-plan recognition), served via ONNX. Postgres + S3-compatible storage.

## Alternatives considered

- **Unity / Unreal:** great rendering, but weak for CAD-style UI and precise editing, heavy web builds, engine licensing terms. Better suited to games than design tools.
- **Native C++ / Qt:** maximum performance, but no zero-install, slower iteration, harder sharing. Can revisit for specific heavy modules via WASM.
- **Babylon.js:** a strong, viable engine. Three.js wins on ecosystem breadth (path tracer, IFC tooling, loaders, community) and hiring.
- **Electron instead of Tauri:** larger bundles and memory use; Tauri is lighter and uses the system webview.

## Consequences

- Easier: instant access, share links, one codebase for web and desktop, fast iteration.
- Harder: browser memory limits and GPU variability; we need strict performance budgets and a server-side path for very large imports.
- Watch: WebGPU support on older devices (keep the WebGL2 fallback tested), and WASM bundle sizes (lazy-load geometry and importer modules).
