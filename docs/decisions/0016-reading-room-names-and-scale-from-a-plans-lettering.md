# 0016: Room names and the scale are read from a plan's lettering in the browser, with no OCR library

- **Status:** Proposed
- **Date:** 2026-12-18

## Context

M4 asks for recognition of "walls, openings, rooms, labels, scale" (MILESTONES M4; IMPORT-PIPELINE §4). After slices 1 to 4, Find walls (ADR 0015) finds 97% of the benchmark's walls, but two steps are still left to the user:

- **The scale.** Recognition measures walls in millimetres, so Find walls waited until Set scale had been used: two clicks on the picture and a typed length.
- **Room names.** Rooms traced from the walls made were called "Room 1", "Room 2"…, though every plan letters its rooms' names.

Both are written on the drawing. Plans letter dimension strings along their dimension lines (`12'-6"`, `3600`), and the dimension lines run between extension lines a known length apart. Room names are lettered inside the rooms, from a small vocabulary.

What's expensive to change:

- whether text reading needs a library, a model or a server, which decides download size, privacy and hosting (ADR 0015 kept recognition in the browser with none of them);
- whether a scale read from the drawing goes into the document, and how it can be undone;
- how read names reach rooms, which `keepRooms` traces from walls and never takes by hand.

## Decision

- **Lettering is read by image analysis in the recognition worker, with no OCR library** (`editor/lettering.ts`, `glyphs.ts`, `roomNames.ts`, pure):
  - Lettering ink is taken darker than walls need and without closing, so letters a pixel apart stay apart. Long straight runs (walls, dimension and extension lines, underlines) are taken out, so letters touching them stand alone.
  - Pieces the size of a letter are chained into lines: side by side, about as tall, on one baseline. Lines are read along the page, up it and down it.
  - Each piece is a character, a mark (foot and inch marks, a hyphen, a full stop) or a small character (a fraction's digits), told apart by size and place. Characters are compared with single-stroke letterforms (capitals, digits, `&`, `/`) as a lettering guide or a CAD font draws them, fitted to the character's box, so only shape counts; a glyph's width tells narrow letters from wide ones. Pieces joined by a scan's blur are split where that reads better.
  - A line is read whole: as a dimension (feet and inches with fractions, millimetres or metres), a room's size, or words from a plan's vocabulary. The grammar and the vocabulary settle letters drawn alike (O and 0, B and 8, I and 1, S and 5). Lettering that reads as none of them is left alone.
- **Room names come from a fixed vocabulary** (`roomNames.ts`): phrases as plans letter them ("LIVING ROOM", "BED ROOM", "KITCHEN & DINING AREA", "CLO."), each with the name a room gets ("Living room", "Bedroom", "Kitchen and dining area", "Closet"). Other common plan words (fixtures, appliances, notes) are listed too, so they aren't forced into a name. The longest phrase wins, and a name lettered over two lines is one name.
- **The scale is read from the dimensions** (`editor/dimensionScale.ts`):
  - Each dimension string is measured along the line it's lettered on, between the lines crossing it at its ends, on the fainter ink map (dimension lines are drawn thin). Each side offers a few places it may end (the next crossings, the line's own end), and an end marked with an arrowhead, a tick or a dot counts for more.
  - The scale is the one most dimensions agree on, within 1.5%: misreadings, mismeasures and a drawing at another scale on the same sheet don't agree with it. Two dimensions at least must agree. Feet and inches win over bare numbers where both are read.
  - A scale at which the lettering wouldn't be 50 to 1500 mm tall in the building is wrong (lettering is 2 to 6 mm on paper, at 1:20 to 1:250).
  - With no scale read, nothing is guessed: Find walls asks for Set scale, as before.
- **Find walls reads lettering on every run, and the scale when it isn't set** (`readPicture` in `editor/pictureReading.ts`, run in the worker):
  - **The scale goes into the document as an undo step of its own,** "Set underlay scale from its dimensions", before the review opens, so undoing Make walls keeps it and one more undo takes it back. The review panel says how many dimensions it came from.
  - **Room names join the review.** Each is drawn over the picture as a box round its lettering with the name it gives below, and a click leaves it out or puts it back, like a wall. Only names within the walls found are kept: a sheet's title block, schedules and legends letter room names too.
  - **Make walls names the rooms it encloses.** The kept names go to `keepRooms` (`reconcileRooms`'s `labels`) in the same transaction: each names the smallest new room it's in, a room with several takes a room's name before a closet's, and names that repeat are numbered in reading order ("Bedroom 1", "Bedroom 2"), except closets, linen cupboards, stores, pantries and porches. Rooms that already existed keep their names. A name whose room doesn't close is dropped: names are never stored.
- **Found walls join where their bands touch.** Make walls (for pictures and DXF drawings) moves a found wall's free end onto a wall it stops short of or pokes past, when their bands still overlap (half of each thickness), so rooms close and can take their names (`joinFoundEnds` in `domain/walls.ts`). A corner where both ends stop short closes where the lines cross. Walls already drawn are joined onto but never moved.
- **The benchmark scores lettering too.** Each `.truth.json` lists its plan's room names where they're lettered. Per plan, the share of names read (each as the name it gives, within 1 m), the share of names read within the plan that are right, and the scale read (within 3% of the truth's, or none) must stay above floors.
- **Usage:** `recognize` also counts the room names found and says whether the scale was read (ADR 0014's list and the Privacy note).

## Alternatives considered

- **An OCR library in the browser** (Tesseract.js): it reads printed text well, but it's a WASM engine and a language model of several megabytes, it's trained on typeset text rather than hand lettering, and it reads one orientation at a time. It returns words without the dimension grammar, which is what settles 0 from O and 8 from B on plans. We'd still need the vocabulary and the dimension reader.
- **A vision-language model** (e.g. Claude) on the picture: it reads names and dimensions well, but it needs a server or an API key, costs money per import and sends the user's plans away. It may come back as an optional second pass once there's a server (M6).
- **Reading text from a PDF's vector content:** exact where a PDF is drawn in CAD, but scans saved as PDFs have no text, and most plans people have are scans. It's a later addition for vector PDFs, behind the same `Lettering` result.
- **Guessing the scale from wall thickness** (an exterior wall is about 300 mm): one number for every plan, wrong by 20% or more between timber, brick and veneer walls. Dimensions are what plans give their sizes by.
- **Making the scale part of the review instead of the document:** the walls are measured at it, so it would have to be applied at Make walls anyway, and a picture left at its import scale would show the wrong size while the review is open. An undo step of its own is simpler and visible.
- **Storing read names on the picture** for rooms that close later: names would be document data nobody can see or edit. Dropping names whose rooms don't close keeps the document to what the user made.

## Consequences

- Easier:
  - A plan with dimensions needs no Set scale: Find walls goes from import to a review in one click. Rooms the walls enclose come out named.
  - The lettering reader is pure and has no dependencies, so it runs in the worker, in unit tests and in the benchmark in Node.
- Harder:
  - The vocabulary is English, as US and UK plans letter it. Other languages need their own phrases, and a name outside the vocabulary isn't read.
  - Letterforms are single-stroke capitals; script, italic or decorative lettering and lower case are read poorly or not at all. Lettering at angles other than along, up or down the page isn't read.
  - Find walls takes 1.2 to 1.7 s longer on a 3000-pixel scan, for the lettering.
  - Names only reach rooms that close, so a missed wall loses a name until quick fixes in the review exist.
- Watch:
  - scales read wrong (the benchmark's floors allow 3%; hand-drafted sheets aren't drawn exactly to scale) and how often people set the scale again after it was read;
  - names left out in the review (the `recognize` event's counts), which show misreadings.
