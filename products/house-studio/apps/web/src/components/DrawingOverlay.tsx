import { distance, type Vec2 } from "@keystone/geometry";
import { isOpening, isWall } from "../domain/schema";
import { useEditor } from "../editor/context";
import type { SnapKind } from "../editor/snapping";
import type { EditorView } from "../editor/views";
import { useSignal } from "../lib/signal";
import { formatAngle, formatLength } from "../units";

interface Pt {
  x: number;
  y: number;
}

/** How far (px) a locked-direction guide runs past the point. */
const RAY_OVERSHOOT = 48;
/** Distance (px) of the dimension label from its segment. */
const LABEL_OFFSET = 22;
/** Half-length (px) of the ticks at the ends of a dimension line. */
const TICK = 5;

/**
 * Screen-space drawing aids over the viewport: the snap marker and its label, inference guides,
 * the live length/angle (or typed entry) of the segment being drawn, the end handles of a
 * selected wall, the distances either side of a door or window being placed, slid or selected, and
 * (in the plan) footprints of what a tool is about to place. All of it is on the active level, drawn
 * in one view and re-projected on every camera change so it stays pinned to the model.
 */
export function DrawingOverlay({ view }: { view: EditorView }) {
  const editor = useEditor();
  const overlay = useSignal(editor.overlay);
  const state = useSignal(editor.state);
  useSignal(view.version);
  const units = editor.units;

  const selected =
    state.tool === "select" && state.selection.length === 1
      ? editor.store.get(state.selection[0]!)
      : undefined;
  const handles: Vec2[] = isWall(selected) ? [selected.start, selected.end] : [];
  const dims = overlay?.dims ?? (isOpening(selected) ? editor.openingDims(selected.id) : []);
  if (!overlay && !handles.length && !dims.length) return null;

  const rect = view.host.getBoundingClientRect();
  if (!rect.width || !rect.height) return null; // hidden: laid out again when shown
  // Everything here is on the active level; heights are above its floor.
  const base = editor.elevation;
  const at = (p: Vec2, z = 0): Pt => {
    const s = view.toScreen([p[0], p[1], base + z]);
    return { x: s.x - rect.left, y: s.y - rect.top };
  };
  const shapes = view.kind === "plan" ? (overlay?.shapes ?? []) : [];
  const found = view.kind === "plan" ? (overlay?.found ?? []) : [];

  const segment = overlay?.segment;
  let label: { pos: Pt; text: string } | null = null;
  if (segment && distance(segment.from, segment.to) >= 1) {
    const a = at(segment.from);
    const b = at(segment.to);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let nx = -(b.y - a.y) / len;
    let ny = (b.x - a.x) / len;
    if (ny > 0) [nx, ny] = [-nx, -ny]; // keep the label above the line
    const angle = Math.atan2(segment.to[1] - segment.from[1], segment.to[0] - segment.from[0]);
    label = {
      pos: { x: (a.x + b.x) / 2 + nx * LABEL_OFFSET, y: (a.y + b.y) / 2 + ny * LABEL_OFFSET },
      text: `${formatLength(distance(segment.from, segment.to), units)} · ${formatAngle(angle < 0 ? angle + 2 * Math.PI : angle)}`,
    };
  } else if (segment?.typed) {
    const a = at(segment.from);
    label = { pos: { x: a.x, y: a.y - LABEL_OFFSET }, text: "" };
  }

  const marker = overlay?.marker;
  const markerPt = marker ? at(marker.point, marker.z) : null;
  // A marker found on a wall's top edge: a plumb line shows where the point lands on the ground.
  const markerBase = marker?.z ? at(marker.point) : null;

  const dimLines = dims.flatMap((dim) => {
    const a = at(dim.from, dim.z);
    const b = at(dim.to, dim.z);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1 && !dim.active) return [];
    const nx = len ? (-(b.y - a.y) / len) * TICK : 0;
    const ny = len ? ((b.x - a.x) / len) * TICK : TICK;
    return [{ dim, a, b, nx, ny, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }];
  });

  return (
    <div className="draw-overlay" aria-hidden>
      <svg className="draw-overlay__svg">
        {found.map((shape, i) => {
          const screen = shape.points.map((p) => at(p));
          const points = screen.map((s) => `${s.x},${s.y}`).join(" ");
          const className = [
            `draw-overlay__found draw-overlay__found--${shape.kind}`,
            shape.unsure ? "is-unsure" : "",
            shape.dropped ? "is-dropped" : "",
            shape.hot ? "is-hot" : "",
          ]
            .filter(Boolean)
            .join(" ");
          if (shape.kind === "line")
            return <polyline key={`found-${i}`} className={className} points={points} />;
          if (shape.kind !== "name")
            return <polygon key={`found-${i}`} className={className} points={points} />;
          // A room's name: its lettering's box, and the name it gives the room just below it.
          const x = screen.reduce((sum, s) => sum + s.x, 0) / screen.length;
          const y = Math.max(...screen.map((s) => s.y));
          return (
            <g key={`found-${i}`} className={className} data-testid="review-room">
              <polygon points={points} />
              <text x={x} y={y + 4} dominantBaseline="hanging" textAnchor="middle">
                {shape.text}
              </text>
            </g>
          );
        })}
        {shapes.map((shape, i) => (
          <polygon
            key={`shape-${i}`}
            className={`draw-overlay__shape${shape.invalid ? " is-invalid" : ""}`}
            points={shape.points
              .map((p) => {
                const s = at(p);
                return `${s.x},${s.y}`;
              })
              .join(" ")}
          />
        ))}
        {overlay?.guides.map((guide, i) => {
          const a = at(guide.from);
          let b = at(guide.to);
          if (guide.kind === "ray") {
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (len > 0)
              b = {
                x: b.x + ((b.x - a.x) / len) * RAY_OVERSHOOT,
                y: b.y + ((b.y - a.y) / len) * RAY_OVERSHOOT,
              };
          }
          return (
            <line
              key={i}
              className={`draw-overlay__guide draw-overlay__guide--${guide.kind}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
            />
          );
        })}
        {handles.map((p, i) => {
          const s = at(p);
          return (
            <rect
              key={i}
              className="draw-overlay__handle"
              x={s.x - 5}
              y={s.y - 5}
              width={10}
              height={10}
              rx={2}
            />
          );
        })}
        {markerPt && markerBase ? (
          <line
            className="draw-overlay__guide draw-overlay__guide--plumb"
            x1={markerPt.x}
            y1={markerPt.y}
            x2={markerBase.x}
            y2={markerBase.y}
          />
        ) : null}
        {markerBase ? (
          <circle
            className="draw-overlay__marker draw-overlay__marker--dot"
            cx={markerBase.x}
            cy={markerBase.y}
            r={2.5}
          />
        ) : null}
        {marker && markerPt ? <Marker kind={marker.kind} at={markerPt} /> : null}
        {dimLines.map(({ dim, a, b, nx, ny }, i) => (
          <g
            key={i}
            className={`draw-overlay__dim${dim.active ? " is-active" : ""}${dim.invalid ? " is-invalid" : ""}`}
          >
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            <line x1={a.x - nx} y1={a.y - ny} x2={a.x + nx} y2={a.y + ny} />
            <line x1={b.x - nx} y1={b.y - ny} x2={b.x + nx} y2={b.y + ny} />
          </g>
        ))}
      </svg>
      {dimLines.map(({ dim, mid }, i) =>
        dim.active ? (
          <span
            key={i}
            className={`draw-overlay__entry${dim.invalid ? " is-invalid" : ""}`}
            style={{ left: mid.x, top: mid.y }}
            data-testid="draw-entry"
          >
            {dim.text}
            <span className="draw-overlay__caret" />
          </span>
        ) : (
          <span
            key={i}
            className="draw-overlay__dimension"
            style={{ left: mid.x, top: mid.y }}
            data-testid="gap-dimension"
          >
            {dim.text}
          </span>
        ),
      )}
      {marker?.label && markerPt ? (
        <span
          className="draw-overlay__tag"
          data-testid="snap-tag"
          style={{ left: markerPt.x + 12, top: markerPt.y + 12 }}
        >
          {marker.label}
        </span>
      ) : null}
      {segment && label ? (
        segment.typed !== null ? (
          <span
            className={`draw-overlay__entry${segment.invalid ? " is-invalid" : ""}`}
            style={{ left: label.pos.x, top: label.pos.y }}
            data-testid="draw-entry"
          >
            {segment.typed}
            <span className="draw-overlay__caret" />
          </span>
        ) : (
          <span
            className="draw-overlay__dimension"
            style={{ left: label.pos.x, top: label.pos.y }}
            data-testid="draw-dimension"
          >
            {label.text}
          </span>
        )
      ) : null}
    </div>
  );
}

function Marker({ kind, at }: { kind: SnapKind; at: Pt }) {
  const { x, y } = at;
  switch (kind) {
    case "endpoint":
      return <rect className="draw-overlay__marker" x={x - 6} y={y - 6} width={12} height={12} />;
    case "midpoint":
      return (
        <path
          className="draw-overlay__marker"
          d={`M${x} ${y - 7}L${x + 7} ${y}L${x} ${y + 7}L${x - 7} ${y}Z`}
        />
      );
    case "onWall":
      return (
        <g className="draw-overlay__marker">
          <circle cx={x} cy={y} r={6} />
          <path d={`M${x - 4} ${y - 4}L${x + 4} ${y + 4}M${x + 4} ${y - 4}L${x - 4} ${y + 4}`} />
        </g>
      );
    case "aligned":
      return <circle className="draw-overlay__marker" cx={x} cy={y} r={5} />;
    case "trace":
      return (
        <g className="draw-overlay__marker draw-overlay__marker--trace">
          <rect x={x - 6} y={y - 6} width={12} height={12} transform={`rotate(45 ${x} ${y})`} />
          <path d={`M${x - 3} ${y}H${x + 3}M${x} ${y - 3}V${y + 3}`} />
        </g>
      );
    default:
      return <circle className="draw-overlay__marker draw-overlay__marker--dot" cx={x} cy={y} r={3.5} />;
  }
}
