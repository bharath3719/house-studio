# 0010: Underlays are document entities over images kept beside the document as content-addressed assets

- **Status:** Proposed
- **Date:** 2026-12-10

## Context

house-studio M3 starts with the manual-assisted import path (IMPORT-PIPELINE §5): place a floor-plan photo, scan or PDF on a level, set its scale from a known length, and trace walls over it. The M3 demo is "take a real floor-plan photo, trace it into a full 3D house, furnish and export in under 10 minutes", so this slice carries most of it. M4's automatic recognition will reuse the same underlay and review flow.

This is the first time the document refers to a user's binary file. A phone photo is 2 to 5 MB and a rendered PDF page about as much; imported furniture models (M3 slice 3) and HDRI skies will follow. Where those bytes live is expensive to change: it shapes autosave, `.hsproj`, undo, and M6's sync. ADR 0008 already sketched the answer for models (bytes beside the document under `assets/<hash>`); this ADR makes it concrete.

The app is still a static web app with no backend (ADR 0002), and autosave writes the whole document as JSON to OPFS about 300 ms after each commit.

## Decision

- **Assets are bytes kept beside the document, named by the SHA-256 of their content.** `@keystone/doc-model` gains an `AssetStore`: `put(bytes)` returns the id (64 hex characters), plus `get`, `has`, `ids` and `delete`, over a memory cache, with an OPFS `assets/` directory behind it where the browser allows (memory only otherwise, with a notice). Assets are immutable, so undo never touches them and two imports of one file share one copy.
  - The bytes are written before the entity that refers to them is committed, so a saved document never points at an asset that wasn't saved.
  - Nothing is deleted while the editor runs, since undo can bring a reference back. When a session starts, assets that the restored document doesn't use and that weren't written in the last hour are deleted. The hour lets another tab's fresh import survive.
  - What an asset is gets sniffed from its first bytes when it's read. No media type is stored, so an id is the whole reference.
  - `.hsproj` gains an `assets/<id>` entry for each asset the document uses, listed in the manifest. Already-compressed images are stored, not deflated again. The container version stays 1: older builds already refuse the newer document schema.
- **`Underlay` is a document entity** (schema v12): a name, the `level` it's on, the `asset` holding its image, the image's size in `pixels`, the model `position` of the image's centre (mm), a `scale` in mm per pixel, a `rotation` (radians counter-clockwise), an `opacity`, and for PDF pages `paper`, the page's printed size of a pixel (mm), so the drawing scale shows and can be typed as 1:N.
  - Underlays aren't elements: they aren't counted, aren't moved with a selection and never become geometry. They're picked from an Underlays panel (the level's list), never by a click in the view, so they don't get in the way of selecting, panning or box selection.
  - A selected underlay can be dragged by a press inside it where nothing else is, and nudged with the arrow keys. It can be deleted.
  - They show on their level only while it's the active level: in the plan above room floors and below everything else, and in 3D as a see-through picture just above the floor. A level-bar toggle hides them all (a view setting for the session, like roofs).
  - An underlay whose asset is missing (an autosave restored in a browser that lost its files) shows as an outlined box with its name, and can still be selected and deleted.
- **Import:** an Import button, dropping files on a view, or pasting an image.
  - PNG, JPEG, WebP, GIF, BMP and AVIF images are kept as they are, with no re-encoding. Only an image over 8192 px on a side is scaled down once.
  - A PDF page is rendered to PNG with pdf.js (`pdfjs-dist`, loaded only when a PDF is imported, with its worker). The page is rendered at up to 300 dpi and 6144 px on its longer side. A PDF with several pages first asks which one. The underlay keeps the picture, not the PDF, so showing a project never loads pdf.js. A PDF starts at 1:100 since its paper size is known; a photo starts 15 m across.
  - HEIC and TIFF are refused with a message saying what to export instead, since Chromium can't decode them.
  - File type is decided by magic bytes, never by the extension alone.
- **Calibration is three two-click steps, started from the underlay's panel**, each with snapping:
  - **Set scale:** click the two ends of a known length, type the length, Enter. The underlay scales about the first click. Import starts this step at once.
  - **Straighten:** click two points along a line that should be level or plumb. The underlay turns about the first so the line lies on the nearest axis. It stays still until the second click, so both clicks can snap onto the drawn line.
  - **Move:** click a point on the underlay, then where it belongs. The underlay follows the pointer between the clicks, so only walls already drawn snap for the second.
  - The panel also has opacity, width, rotation and, for PDF pages, the drawing scale.
- **Tracing snaps to the walls drawn in the underlay**, with no ML:
  - Each underlay's image is reduced once to an ink map of at most 3000 px on its longer side, separating dark ink from paper with an adaptive threshold (Bradley's local mean), so uneven light in photos is handled. A small closing then fills noise.
  - Under the pointer, rays through the nearest ink find the band it belongs to. A centreline is fitted through the middles of its cross-sections, and the band's thickness, its ends, and junctions where two bands cross are measured. A thin line with a parallel partner within 700 mm makes a hollow wall of the two.
  - The wall tool and the calibration steps offer these as snaps: corners and ends rank after the model's own endpoints, and centrelines rank with points on walls. The marker reads "Plan corner", "Plan wall" and so on, with the band's thickness. The dimension tool can take them later.
  - A traced corner or end within half the traced thickness of a wall already drawn lands on that wall, so a new wall joins it rather than stopping a few millimetres short.
  - New walls still take the wall tool's type. The traced thickness is shown so the right type can be picked.
  - Analysis runs in the browser on the main thread when an underlay is first traced. A worker comes when big scans make it slow.
  - M4 replaces this guesser with recognition, and keeps the flow.

## Alternatives considered

- **Images inline in the document as data URLs:** the simplest, and undo would be free. But every autosave would rewrite megabytes, the localStorage fallback would overflow, and M6's sync would carry blobs in every patch.
- **An `Asset` entity for every file now:** it would make metadata (original name, units, bounds) a document concern before anything needs it. Underlays carry what they need. Model import can add `Asset` entities for model metadata over the same ids and store.
- **Keep the PDF and render it on load:** pages could re-render sharper when zoomed in. But every project with a PDF underlay would load pdf.js (about 1.5 MB) and wait for rendering. Rendering once at 300 dpi is sharp enough to trace, and keeping the paper size keeps the drawing scale.
- **Snap to PDF vector linework:** exact for PDFs exported from CAD, but useless for scans and photos, the common case. Raster tracing handles both. Vector snapping can come with DXF linework (slice 2).
- **OpenCV.js for the image work:** an 8 MB WASM download for a threshold, a closing and some line probes.
- **Underlays picked by clicking them in the view:** an underlay covers the whole house, so clicks on empty space (deselect, pan, box select) would grab it. Picking from a list costs one click and never surprises.
- **IndexedDB for assets:** it works in more browsers than OPFS writing does, but autosave already uses OPFS. One storage path is simpler to reason about, and the memory fallback with a "save to a file" notice covers the rest for now.

## Consequences

- Easier: a photo or PDF becomes a scaled, straight underlay in a few clicks, and walls snap to what's drawn in it. Projects stay small JSON however many images they hold. Models and HDRIs (M3 slices 3 and 4) reuse the same store and file entries. M4's recognition gets its input and review canvas for free.
- Harder: a document is no longer self-contained JSON, so autosave, open, save and new project must keep the asset store in step. Tests need images (fixtures are drawn in the test). Tracing guesses can be wrong on busy drawings: dimension lines, hatching and furniture compete with walls.
- Watch: OPFS quota with many large imports; main-thread time analysing big scans; how often traced snaps pick the wrong band in real plans (the M3 demo run will tell); browsers without OPFS writing, where imports last only until reload.
