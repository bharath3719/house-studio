# 0015: Floor-plan recognition runs in the browser by image analysis, with a review before anything is made

- **Status:** Proposed
- **Date:** 2026-12-12; updated 2026-12-14 (M4 slice 2: walls drawn hollow, five benchmark plans), 2026-12-17 (M4 slice 3: walls at 45°, door swings fitted to a circle, windows in hollow walls) and 2026-12-18 (M4 slice 4: walls broken by annotation, closet linings, swings opened part way or broken, casements; M4 slice 5: the scale and room names read from the lettering, in ADR 0016; found walls joined where their bands touch)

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
  - Walls drawn hollow (two lines of one weight a wall's thickness apart, 75 to 400 mm, or three with a veneer between) are filled in first, so they read as walls drawn solid (`hollowWalls`). Their faces are followed along and across the drawing and carried across what crosses them or meets them (lines, a dimension's dot, walls) for up to twice the wall's thickness, always less than an opening. A fine line beside a wall (a dimension) or a dashed or faint one (wall cupboards) isn't a face, and two lines between thick ink at both ends are a window in a solid wall, left empty. Faces run on across a window drawn between them, which is left open, so a wall that's mostly window is still read as one; lines between them narrower than any opening (a dimension crossing) are filled in. Heavier ink drawn against a face outside the wall (a closet's lining) carries the faces on and is kept apart (`lining`), so it isn't read as a wall itself. Plans mix the two styles (closets drawn solid in a hollow plan), so both are read on every plan.
  - The drawing's main direction comes from the edges of those strokes. They are read along it, across it and at 45° to it into bands of steady thickness. A wall at 45° is kept only where it closes a corner between walls along the drawing's axes, since hatching, shading and stair breaks run at 45° too. Bands along the picture's edge are a scanner's margin and are dropped.
  - Bands on one line join across gaps that a door's swing or a window's lines explain. Wall ends carry to the walls they meet.
  - The plan is the drawing of joined walls that weighs most, with every group within a door leaf of it: a fireplace, a stair or a doubtful junction can break a plan's walls into groups. A drawing weighs its solid wall by length and twice by thickness (a frame's rules and shelves are long and thin), scaled by the share of its walls not crowded by parallel bands (a perspective's hatching crowds itself). Free ends then run on through drawn doors and windows to the next wall, which finds walls made of nothing but openings.
  - Door swings are read from a second, fainter ink map (`FAINT_INK`), since swings are often drawn light. A swing's ink must fit a circle about the hinge (a least-squares fit), which a box's corner or a callout doesn't, and a door drawn opened part way has its leaf where its swing ends. A swing too short to fix a radius (a door opened 45°) must keep one distance from a point by the hinge; one broken once by a label must run from the closed door to the open one; and rays that cross more than one line, or ink deeper than a line, at most angles are hatching, not a swing. Two or more swings side by side between mullions thinner than the wall are casement sashes: one window.
  - Every wall and opening gets a confidence from 0 to 1. Below `UNSURE` (0.7) it's flagged for review.
- **Limits.** Walls run along the drawing's two main directions or at 45° to them; walls at other angles and curved walls aren't found yet.
  - Recognition needs the picture's scale. Thickness (50 to 600 mm), opening width (300 to 5000 mm) and door leaf (up to 1200 mm) are given in millimetres and turned into pixels (`recognitionOptions`).
  - So a picture still at its import scale has its scale read from its dimensions first, and Find walls asks for Set scale when none can be read (ADR 0016).
- **It runs in a module Web Worker**, the app's first (`editor/recognition.worker.ts`).
  - A 3000-pixel scan takes 2.4 to 4.3 s (the passes at 45° add half again), which would freeze the editor on the main thread.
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
  - Since ADR 0016, an end that stops short of a wall or pokes past it, while their bands still overlap, is moved onto it, so rooms close.
  - Doors become the default door, double door or open passage; windows become the default window.
  - A scan that's slightly turned (under 5°) gives walls a little off square. The walls are squared to the plan's axes, and the picture is turned with them in the same step, so they stay on its lines.
- **A benchmark is in CI** (`apps/web/benchmark/`, run by Vitest with the unit tests).
  - It reads scans exactly as the editor does. `@napi-rs/canvas` decodes them; it's a dev dependency already in the lockfile through `pdfjs-dist`.
  - Each scan in `e2e/fixtures/` with a `.truth.json` beside it is a benchmark plan: five USDA plan sheets from 1950 to 1976 (public domain), two with walls drawn solid and three with walls drawn hollow, with 88 walls and 85 doors and windows between them.
  - It scores each against ground truth drawn by hand from its scan: walls found and wall precision, both by length within 65 mm; door and window recall and precision, by place, width and kind.
  - It fails under floors set a little below each plan's scores, and under a floor for the share of walls found across all of them.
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
  - Heuristics need tuning per drawing style, and each fix risks another plan; the five benchmark plans catch most of that. Hollow plans are read less well than solid ones (71 to 83% of walls against 96 to 100%), and their doors and windows much less well: about half are found, and under half of what's read as one is right.
  - Phone photos (perspective, uneven light), walls at angles other than 45° and curved walls aren't handled. Plans without dimensions to read still need Set scale (ADR 0016).
- Watch:
  - time on large scans and low-end laptops;
  - false openings from furniture arcs and dashed lines;
  - the share of found walls people leave out (the `recognize` event), against the ≥ 90% target.
