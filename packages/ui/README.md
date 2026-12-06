# @keystone/ui

Design system seed for Keystone's editors: tokens (light and dark), app shell, toolbar, panels, fields and icons. Plain CSS with custom properties, no runtime styling library.

```tsx
import "@keystone/ui/styles.css";
import { AppShell, Toolbar, ToolButton, Panel, Field, CommitInput } from "@keystone/ui";
```

| Component                                   | Use                                                                                                               |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `AppShell`                                  | Top bar, tool rail, main canvas, side panel, status bar. Stacks the side panel below the canvas on narrow screens |
| `Toolbar`, `ToolButton`, `ToolbarSeparator` | Tool rails and action bars. `active` makes a button a toggle (`aria-pressed`)                                     |
| `Button`, `Segmented`                       | Actions and small option switches                                                                                 |
| `Panel`, `Field`                            | Inspector sections and labelled rows                                                                              |
| `CommitInput`                               | Edit-then-commit text input (Enter/blur commits, Escape reverts, invalid input flagged)                           |
| `ColorInput`                                | Colour swatch with hex value                                                                                      |
| `StatusBar`, `StatusItem`, `Kbd`            | Status line and keyboard hints                                                                                    |
| `Icon`                                      | 24-grid stroke icons; extend `paths` in `icons.tsx`                                                               |

Theme: follows the OS. Force it with `document.documentElement.dataset.theme = "light" | "dark"`.
