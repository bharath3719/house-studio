# house-studio: 3D House Builder

**Status:** M1 Core modeling done (walls, doors and windows, rooms and levels, plan view and dimensions, wall types with layers, and the demo run); M2 done (roofs, stairs, materials, furnishing, lighting, and the demo run); M3 done (underlays and tracing, DXF import, imported models with HDRI skies, exports, onboarding with samples, crash reports and analytics, a design pass, and the demo run): the MVP; M4 in progress (slice 1: Find walls, automatic recognition of a scanned plan's walls, doors and windows; slice 2: a benchmark of five plans and walls drawn hollow; slice 3: the hollow plans read better, with walls at 45°; slice 4: the hollow plans to 90% of walls; slice 5: the scale and room names read from the drawing) · **Codename:** `house-studio` (placeholder name)

Design top-tier 3D houses in the browser. Draw walls, rooms, roofs and stairs with real precision, or **import what you already have** (a photo of a floor plan, a PDF, DXF/DWG, IFC, or 3D models) and get an **editable** parametric house, not a dead mesh. Furnish it, light it, render it photoreal, export drawings and models.

## Docs

| Doc                                        | What's in it                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| [PRD](docs/PRD.md)                         | Users, positioning, features by priority, quality bar, metrics, open questions          |
| [Architecture](docs/ARCHITECTURE.md)       | System design, document model, geometry pipeline, rendering, persistence, collaboration |
| [Import pipeline](docs/IMPORT-PIPELINE.md) | Every supported format, how each is read, floor-plan recognition, review flow           |
| [Milestones](docs/MILESTONES.md)           | M0 to M6 with scope and exit demos. MVP = M0 to M3                                      |
| [Feature ideas](docs/FEATURE-IDEAS.md)     | Unscheduled feature ideas, what already covers them, and open questions                 |

## Key bets

1. **Import is the wedge.** Fastest path from "the plan I have" to "a 3D house I can edit".
2. **Parametric model is the source of truth.** Walls know their openings, rooms know their walls; geometry is regenerated, never hand-edited.
3. **Pro precision, consumer UX.** Real units, snapping and numeric input like CAD, with the approachability of a consumer app.
4. **Photoreal in the browser.** No install, no render farm for good-looking results.

## Run it

```sh
pnpm install
pnpm dev                                   # http://localhost:5173
pnpm --filter @house-studio/web test       # unit tests
pnpm --filter @house-studio/web e2e        # Playwright (PW_CHANNEL=chrome to use installed Chrome)
```

Try it: on a first visit the Start dialog offers a sample house or flat in one click (**Help** in the top bar, or **?**, opens it again, with every shortcut); undo takes a sample back out. Draw a house there shows six first steps that tick themselves off. Press **L** and click to place corners; click the first corner to close a room. While drawing, type a length (`3.6m`, `12' 6"`, or `4000<90` for an angle) and press Enter. Press **V**, select a wall, drag it (joined walls follow) or drag its end handles; edit length, thickness and height in the inspector. Pick a wall type (brick cavity, timber frame, stud partition, …) in the inspector or for the wall tool; the Layers panel edits the type's layers for every wall of that type, and **Flip** swaps which side is outside. Press **O** for doors or **N** for windows and click a wall: they snap to the middle or to round distances from the nearest corner, or type a distance and press Enter. Select one to drag it along its wall or set its size, type and gaps in the inspector; reshape the wall and its openings come along. Closing walls makes a room with its area; click its label to name it, and split or merge rooms by adding or deleting walls. Use the level bar at the top left (or **PgUp** / **PgDn**) to add a level on top and draw on it; levels above the one you're on are hidden. Switch to **Plan** or **Split** in the top bar (**P** flips between plan and 3D): every tool works in the plan; drag empty space to pan and scroll to zoom. In either view, hold **W**, **A**, **S** and **D** to move around, **Q** and **E** to go down and up, with Shift for faster. The button at the top of the tool rail opens it into a list of every wall type, door, window, roof shape and stair shape: click one to start drawing with it. Press **M** and click two corners, then where the line goes, to add a dimension; it stays attached as walls move. Press **R** and click inside a house to roof it: pick hip, gable, shed or flat, the pitch and the overhang in the inspector before or after, turn the ridge, or make any edge a gable; the roof follows the walls, and the roof button in the level bar hides roofs to see into the rooms. Press **T** for a stair: click its foot, then the way it goes up (an L or U turns where you click). It climbs to the floor of the level above and opens that floor. The inspector sets its shape, width, risers and going, and warns when the steps are uncomfortable. Select a room, wall, roof or stair and its Finishes panel shows what each surface is finished with: click one to pick another material (tiles, wood, stone, paint, …) or edit its colour and pattern for every surface using it. Or press **K** and click surfaces to paint them; Shift-click a wall paints the whole room and Alt-click picks up a material. Press **I** for furniture: search the catalog, then click a piece into the plan or 3D (or drag its card there); near a wall it stands against it, and **Space** turns it. Press the sun button in the top bar to see the house in its site's sunlight: the bar under the 3D view drags the time through the day, and the project inspector's Sun and sky panel sets the place, date, sky and which way north is. Lights from the catalog's Lighting category shine as the sun goes down; a ceiling light goes to the middle of a room and hangs from its ceiling, and its Light panel sets brightness and colour. To trace an existing plan, drop a photo, scan or PDF of it on the view (or use the Import button): click the two ends of a length you know and type it to set its scale, then press **L** and click the plan's corners; they snap to the walls drawn in it. Or press **Find walls** in its panel: the walls, doors and windows found in it are drawn over it, unsure ones in orange; click any to leave it out, then press Enter to make the rest. Its panel straightens and moves it, and the Underlays panel lists each level's. **B** places massing blocks. **Ctrl+Z** / **Ctrl+Shift+Z** undo and redo. Reload: your work is still there. The menu under the logo has New, Open, Save, Import, Export, the units and performance stats. Help's Privacy tab has the switch for anonymous usage and crash reports (off until you turn it on), shows exactly what would be sent, and keeps crash reports to download.

## Layout

```
products/house-studio/
  apps/web/                 the editor (Vite + React + Three.js)
    src/domain/             house document schema (Project, Level, Wall, WallType, Material, Opening, Room, Roof, Stair, Furniture, Block, Dimension, Underlay), underlay placement, wall types and layers, materials, finishes and pattern layouts, wall joins, openings, rooms, roofs, stairs, furniture catalog and placement, site, sun and light fittings, levels, wall meshing, plan drawing, dimension anchors
    src/editor/             framework-free editor core: Editor, views (3D and plan), plan camera, tools, snapping, tracing, floor-plan recognition (in a worker) and its review, scene sync, material textures, underlay pictures
    src/components/         React UI: top bar, tool rail, inspector, material picker, furniture catalog, sun bar and panels, status line, plan canvas, drawing overlay, room labels, dimensions, level bar, PDF page picker, Help (Start, Shortcuts, Privacy), first steps, crash screen
    src/onboarding/         first steps from the document, per-browser onboarding state
    src/samples/            sample projects: saved documents, thumbnails, their cards (built by scripted runs, see its README)
    src/telemetry.ts        usage event vocabulary and the app's telemetry (@keystone/telemetry)
    src/project/            .hsproj file format, browser save/open, file sniffing, picture and PDF import, crash rescue downloads
    e2e/                    Playwright tests; fixtures/ has the scans and their ground truth
    benchmark/              recognition benchmark (Vitest): five scans scored against their ground truth
  apps/desktop/             Tauri shell, later
  services/api/             projects, assets, import jobs, later
  services/recognizer/      floor-plan recognition ML service (Python), later: recognition runs in the browser for now (ADR 0015)
  docs/
```
