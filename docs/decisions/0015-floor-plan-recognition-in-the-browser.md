# 0015: Floor-plan recognition runs in the browser by image analysis, with a review before anything is made

- **Status:** Proposed
- **Date:** 2026-12-12

## Context

house-studio M4 is about automatic recognition: a picture of a floor plan becomes walls, doors and windows (MILESTONES M4; IMPORT-PIPELINE §4). Its demo asks for ≥ 90% of walls right before review on a typical residential plan.

M3 already has the pieces around it:

- Pictures and PDF pages are underlays with a scale (ADR 0010).
- Tracing reads an ink map of the picture.
- DXF drawings get walls found in their linework, which **Make walls** builds as one undo step (ADR 0011).

IMPORT-PIPELINE planned recognition as a segmentation model on a GPU service, trained on public datasets. None of that exists yet:

- There's no server. The private beta is a static site on Cloudflare Pages.
- There's no licensed training data. CubiCasa5K, the best-known set, is for non-commercial use only.
- There's no opt-in data collection.

What's expensive to change:

- where recognition runs (browser or server), which decides privacy and hosting cost;
- whether its results go into the document directly or through a review;
- how found walls become document walls.

## Decision

- **Recognition runs in the browser, by classical image analysis, with no model and no server** (`editor/recognition.ts`, pure).
  - Strokes at least a wall thick are kept. This is a morphological opening by a disc, made from distance transforms.
  - The drawing's main direction comes from the edges of those strokes. They are read along it and across it into bands of steady thickness.
  - Bands on one line join across gaps that a door's swing or a window's lines explain. Wall ends carry to the walls they meet.
  - The biggest group of joined walls is the plan. Free ends then run on through drawn doors and windows to the next wall, which finds walls made of nothing but openings.
  - Door swings are read from a second, fainter ink map (`FAINT_INK`), since swings are often drawn light.
  - Every wall and opening gets a confidence from 0 to 1. Below `UNSURE` (0.7) it's flagged for review.
- **Limits.** Walls run along the drawing's two main directions; diagonal and curved walls aren't found yet.
  - Recognition needs the picture's scale. Thickness (50 to 600 mm), opening width (300 to 5000 mm) and door leaf (up to 1200 mm) are given in millimetres and turned into pixels (`recognitionOptions`).
  - So **Find walls** is offered once Set scale has been used: a picture still at its import scale says to set the scale first.
- **It runs in a module Web Worker**, the app's first (`editor/recognition.worker.ts`).
  - A 3000-pixel scan takes 1 to 2 s, which would freeze the editor on the main thread.
  - The worker gets the picture's luminance at the ink map's size and makes both ink maps itself.
  - Where Workers don't exist (unit tests), it runs in place.
- **Results go through a review and are never stored.** The review is editor state (`editor.review`), drawn in the plan over the picture:
  - each found wall and opening, sure ones in the accent colour and unsure ones in the warning colour;
  - a click leaves a wall or an opening out, or puts it back;
  - **Make walls** (Enter) builds what's kept, and Cancel (Esc) drops it all.
  - Leaving the review for another tool drops it too.
- **Make walls is one undo step, through the same builder as a DXF's Make walls.**
  - Walls come in the wall tool's type, with a variant for each thickness. Thicknesses found within 15% of each other are settled to one value, rounded to 5 mm, so a plan gets two or three types, not twenty.
  - Walls are split where they cross, turned so their exterior faces out, and not made again where a wall is already drawn along them. Their openings go onto that wall instead.
  - Doors become the default door, double door or open passage; windows become the default window.
  - A scan that's slightly turned (under 5°) gives walls a little off square. The walls are squared to the plan's axes, and the picture is turned with them in the same step, so they stay on its lines.
- **A benchmark is in CI** (`apps/web/benchmark/`, run by Vitest with the unit tests).
  - It reads the M3 demo's scan exactly as the editor does. `@napi-rs/canvas` decodes it; it's a dev dependency already in the lockfile through `pdfjs-dist`.
  - It scores the result against ground truth drawn by hand from the scan (`e2e/fixtures/usda-plan-7048.truth.json`): walls found and wall precision, both by length within 65 mm; door and window recall and precision, by place, width and kind.
  - It fails under floors set a little below the current scores.
- **Usage:** one event, `recognize`, carries counts only (walls and openings found, how many were left out, whether walls were made, seconds taken). It's added to ADR 0014's list and the Privacy note.

## Alternatives considered

- **A segmentation model, served from a GPU service** (the original plan):
  - It's better on messy drawings and phone photos.
  - But it needs a server, which the beta doesn't have, and every user's plans would leave their machine.
  - Training data with a commercial licence doesn't exist yet.
  - It stays the plan for later: a model can replace the band-finding stages behind the same output (walls, openings and confidences), and the review, builder and benchmark carry over.
- **A model in the browser** (ONNX Runtime Web on WebGPU): this is private and offline, but it has the same data problem, and it's a large download for a step most projects run once.
- **A vision-language model** (e.g. Claude) on the picture: it needs an API key or a server and costs money per import. It doesn't give pixel-exact geometry. It's better kept as a later second pass for room names and dimension strings.
- **Making walls straight away, without a review:** one click less, but every wrong guess becomes cleanup, and the user can't see what was unsure. A review where a click leaves things out is cheap, and it's what M4's "review UI with confidence highlighting" asks for.
- **Running on the main thread:** simpler, but it freezes the editor for one to two seconds on a big scan.

## Consequences

- Easier:
  - A clean scan or drawn plan becomes walls, doors and windows in a few clicks, offline and private.
  - The benchmark shows when a change makes recognition worse.
  - The builder is shared, so DXF and recognized walls behave the same.
- Harder:
  - Heuristics need tuning per drawing style, and each fix risks another plan. The benchmark has one plan, so more truth files are the next need.
  - Phone photos (perspective, uneven light), diagonal and curved walls, and plans without a scale aren't handled.
- Watch:
  - time on large scans and low-end laptops;
  - false openings from furniture arcs and dashed lines;
  - the share of found walls people leave out (the `recognize` event), against the ≥ 90% target.
