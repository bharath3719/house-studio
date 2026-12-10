import type { Vec2 } from "@keystone/geometry";
import { dimensionGeometry, type DimensionGeometry } from "../domain/dimensions";
import { useEditor } from "../editor/context";
import { layoutDimension, type DimensionLayout } from "../editor/dimensionLayout";
import type { EditorView } from "../editor/views";
import { useSignal } from "../lib/signal";
import { formatLength } from "../units";

interface Shown {
  key: string;
  layout: DimensionLayout;
  text: string;
  state: "selected" | "hover" | "preview" | null;
}

/**
 * The dimensions on the active level, and the one being placed, drawn in one view: extension
 * lines, the dimension line with architectural ticks, and its value reading along the line.
 * Screen-space, so lines stay crisp and text stays readable at any zoom; ends attached to walls
 * are resolved as the walls stand now, so they follow edits live.
 */
export function DimensionLayer({ view }: { view: EditorView }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const hover = useSignal(editor.hover);
  const overlay = useSignal(editor.overlay);
  useSignal(view.version);

  const units = editor.units;
  const rect = view.host.getBoundingClientRect();
  if (!rect.width || !rect.height) return null; // hidden: laid out again when shown
  const z = editor.elevation;
  const project = (p: Vec2) => {
    const s = view.toScreen([p[0], p[1], z]);
    return { x: s.x - rect.left, y: s.y - rect.top };
  };
  const shown: Shown[] = [];
  const show = (key: string, geometry: DimensionGeometry, mode: Shown["state"]) => {
    const layout = layoutDimension(geometry, project);
    if (layout) shown.push({ key, layout, text: formatLength(geometry.value, units), state: mode });
  };
  for (const { dim, geometry } of editor.dimensionGeometries()) {
    show(dim.id, geometry, state.selection.includes(dim.id) ? "selected" : hover === dim.id ? "hover" : null);
  }
  const preview = overlay?.dimension;
  if (preview) show("preview", dimensionGeometry(preview, preview.start, preview.end), "preview");
  if (!shown.length) return null;

  return (
    <div className={`dims dims--${view.kind}`} aria-hidden>
      <svg className="dims__svg">
        {shown.map(({ key, layout, state: mode }) => (
          <g key={key} className={`dims__dim${mode ? ` is-${mode}` : ""}`}>
            {layout.extensions.map(([a, b], i) => (
              <line key={`e${i}`} className="dims__ext" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            ))}
            <line className="dims__line" x1={layout.a.x} y1={layout.a.y} x2={layout.b.x} y2={layout.b.y} />
            {layout.ticks.map(([a, b], i) => (
              <line key={`t${i}`} className="dims__tick" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            ))}
          </g>
        ))}
      </svg>
      {shown.map(({ key, layout, text, state: mode }) => (
        <span
          key={key}
          className={`dims__value${mode ? ` is-${mode}` : ""}`}
          style={{
            transform: `translate(${layout.label.x}px, ${layout.label.y}px) translate(-50%, -50%) rotate(${layout.angle}deg)`,
          }}
          data-testid={mode === "preview" ? "dimension-preview" : "dimension-label"}
        >
          {text}
        </span>
      ))}
    </div>
  );
}
