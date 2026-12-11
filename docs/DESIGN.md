# Design principles

Last updated: 2026-12-11

Keystone products are professional tools. They should look like a team with a point of view made them, not like they were put together from framework defaults. The bar: a screen should hold up next to the same screen in Figma, Shapr3D, Rhino or Linear.

These rules apply to every product and to `@keystone/ui`. When a rule and a shipped screen disagree, the screen is the bug.

## What reads as generated

Avoid these. Each one was in house-studio on 2026-12-11.

- **The default framework look.** Blue-slate darks, a stock blue accent, every corner rounded 6 to 10 px with soft shadows, translucent cards floating over the canvas.
- **UI that narrates itself.** Paragraphs inside panels, a status line that lists every gesture, tooltips a sentence long, "Welcome to …" headings.
- **Everything on show.** Debug readouts (renderer, performance overlay, object counts), raw totals ("120800 mm"), every setting as a top-level button.
- **Stock marks.** A stock icon in a tinted rounded square as the logo; icons in tinted tiles on cards.
- **Loud destructive actions.** A red outlined button as the first thing in a panel.
- **Monospace for names and values** in an app that isn't about code.

## Words

- **Labels, not sentences.** A panel row is a label and a value. A tooltip is the control's name and its shortcut ("Wall (L)"), four words at most.
- **Explanations live in Help and in empty states.** A panel gets at most one line of helper text, and only where someone would otherwise be stuck.
- **The status line says the next step**, eight words at most, with modifier keys as key chips (a tool's `ToolHint`). It is not the manual.
- Sentence case. No "Welcome to", no exclamation marks, no "simply", "just" or "easy".

## Type and numbers

- One sans UI face. Every number uses tabular figures (`font-variant-numeric: tabular-nums`). Monospace is for code and file contents only.
- Show a figure in the unit a person would say: metres for a run of walls ("120.8 m"), millimetres for a thickness ("215 mm"). Fields show what can be typed back into them, so no thousands separators there.
- A strict type scale: 11 px labels, 12 px values and body, 13 px panel titles, nothing in between.

## Colour

- Neutral greys with no blue cast. One accent, used only for selection, the active tool and focus. Status colours only for status.
- The canvas (3D view, plan) is the subject. Chrome is quieter than the content it frames.

## Surfaces

- Panels are docked with hairline dividers. Over the canvas, only view controls pinned to its edges (the level list, the sun bar, the north arrow), transient popovers and dialogs. Those are opaque, with a hairline; no blur or translucency. Shadows only on things that float.
- Radius 4 px for controls, 6 px for popovers and dialogs. Pills only for toggles.

## Hierarchy

- Developer and diagnostic tools (performance overlay, renderer) go behind a menu or a dev flag.
- Rare commands go in menus; the top bar keeps what's used every minute. In house-studio the menu under the logo has New, Open, Save, Import, Export, units, performance stats and Help.
- Destructive commands are a quiet icon in the panel's header, never a red button first in the panel.

## Craft

- One icon set at one stroke width. Every interactive element has hover, active, focus and disabled states. Nothing moves under the pointer; nothing shifts layout when it updates.
- Before a UI change ships, look at it at 1280 × 800 and 1920 × 1080, in light and dark, and next to the equivalent screen of a reference tool.
