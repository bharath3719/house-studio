import type { Vec2 } from "@keystone/geometry";
import { memo, useMemo, type ReactNode } from "react";
import { PLAN_STYLES, type PlanDrawing, type PlanRegion, type PlanStyle } from "../domain/planDrawing";
import { useEditor } from "../editor/context";
import { planGridSteps, type PlanCamera, type ViewSize } from "../editor/planCamera";
import { useSignal } from "../lib/signal";

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

/** SVG path data for polygons and polylines in model coordinates. */
function pathData(rings: readonly { points: readonly Vec2[]; closed: boolean }[]): string {
  let d = "";
  for (const { points, closed } of rings) {
    if (points.length < 2) continue;
    d += `M${fmt(points[0]![0])} ${fmt(points[0]![1])}`;
    for (let i = 1; i < points.length; i++) d += `L${fmt(points[i]![0])} ${fmt(points[i]![1])}`;
    if (closed) d += "Z";
  }
  return d;
}

/** One path per style, so the plan is a handful of DOM nodes however big the house. */
const PlanPaths = memo(function PlanPaths({ drawing }: { drawing: PlanDrawing }) {
  const paths = useMemo(() => {
    const byStyle = new Map<PlanStyle, { points: readonly Vec2[]; closed: boolean }[]>();
    for (const item of drawing.items) {
      const list = byStyle.get(item.style);
      if (list) list.push(item);
      else byStyle.set(item.style, [item]);
    }
    return PLAN_STYLES.flatMap((style) => {
      const items = byStyle.get(style);
      return items ? [{ style, d: pathData(items) }] : [];
    });
  }, [drawing]);
  return (
    <>
      {paths.map(({ style, d }) => (
        <path key={style} className={`plan__${style}`} d={d} data-testid={`plan-${style}`} />
      ))}
    </>
  );
});

/** Grid lines and the origin axes, in screen space so they stay one pixel wide. */
function PlanGrid({ camera, size }: { camera: PlanCamera; size: ViewSize }) {
  const { minor, major } = planGridSteps(camera.scale);
  const { width, height } = size;
  const s = camera.scale;
  const x0 = camera.cx - width / 2 / s;
  const x1 = camera.cx + width / 2 / s;
  const y0 = camera.cy - height / 2 / s;
  const y1 = camera.cy + height / 2 / s;
  const sx = (x: number) => fmt(width / 2 + (x - camera.cx) * s);
  const sy = (y: number) => fmt(height / 2 - (y - camera.cy) * s);
  let minorD = "";
  let majorD = "";
  for (let x = Math.ceil(x0 / minor) * minor; x <= x1; x += minor) {
    const line = `M${sx(x)} 0V${height}`;
    if (Math.abs(x % major) < 1e-6) majorD += line;
    else minorD += line;
  }
  for (let y = Math.ceil(y0 / minor) * minor; y <= y1; y += minor) {
    const line = `M0 ${sy(y)}H${width}`;
    if (Math.abs(y % major) < 1e-6) majorD += line;
    else minorD += line;
  }
  return (
    <g aria-hidden>
      <path className="plan__grid" d={minorD} />
      <path className="plan__grid plan__grid--major" d={majorD} />
      <path className="plan__axis plan__axis--x" d={`M0 ${sy(0)}H${width}`} />
      <path className="plan__axis plan__axis--y" d={`M${sx(0)} 0V${height}`} />
    </g>
  );
}

/**
 * Hatch patterns for wall layers. Tiles are laid out in screen pixels (the transform undoes the
 * plan's zoom and flip), so hatching keeps the same density at any zoom.
 */
function PlanHatches({ scale }: { scale: number }) {
  const screen = `scale(${1 / scale} ${-1 / scale})`;
  const tile = (name: string, size: number, angle: number, body: ReactNode) => (
    <pattern
      id={`plan-hatch-${name}`}
      className={`plan-hatch--${name}`}
      patternUnits="userSpaceOnUse"
      width={size}
      height={size}
      patternTransform={`${screen} rotate(${angle})`}
    >
      <rect className="plan-hatch__bg" width={size} height={size} />
      {body}
    </pattern>
  );
  return (
    <defs>
      {tile("brick", 5, 45, <path d="M0 2.5H5" />)}
      {tile("timber", 5, -45, <path d="M0 2.5H5" />)}
      {tile("block", 7, 45, <path d="M0 3.5H7M3.5 0V7" />)}
      {tile("insulation", 4, 45, <path d="M0 2H4M2 0V4" />)}
      {tile(
        "concrete",
        6,
        0,
        <>
          <circle cx="1.5" cy="1.5" r="0.7" />
          <circle cx="4.5" cy="4.5" r="0.7" />
        </>,
      )}
    </defs>
  );
}

/** Outlines of the selected and hovered entities, over the plan. */
function PlanHighlights({
  regions,
  selection,
  hover,
}: {
  regions: readonly PlanRegion[];
  selection: readonly string[];
  hover: string | null;
}) {
  const selected = new Set(selection);
  const shown = regions.filter((r) => selected.has(r.id) || r.id === hover);
  if (!shown.length) return null;
  // Rooms, then roofs, then the rest, so a selected wall's outline draws over a selected room's tint.
  const order = (r: PlanRegion) => (r.kind === "room" ? 0 : r.kind === "roof" ? 1 : 2);
  shown.sort((a, b) => order(a) - order(b));
  return (
    <>
      {shown.map((r) => (
        <path
          key={r.id}
          className={`plan__highlight plan__highlight--${r.kind}${selected.has(r.id) ? " is-selected" : " is-hover"}`}
          d={pathData([
            { points: r.polygon, closed: true },
            ...(r.lines ?? []).map((points) => ({ points, closed: false })),
          ])}
        />
      ))}
    </>
  );
}

/**
 * The active level as an architectural plan: walls cut at 1.2 m with their layers hatched, door swings,
 * window symbols, room floors, blocks, roofs overhead dashed and the level below faintly, over a grid. Drawn from the
 * editor's plan drawing through the plan view's camera; pan and zoom only change one transform.
 */
export function PlanCanvas() {
  const editor = useEditor();
  const plan = editor.planView;
  const drawing = useSignal(editor.planDrawing);
  const camera = useSignal(plan.camera);
  const size = useSignal(plan.size);
  const { selection } = useSignal(editor.state);
  const hover = useSignal(editor.hover);
  if (!size.width || !size.height) return null;
  const s = camera.scale;
  const transform = `matrix(${s} 0 0 ${-s} ${size.width / 2 - camera.cx * s} ${size.height / 2 + camera.cy * s})`;
  return (
    <svg className="plan" width={size.width} height={size.height} data-testid="plan-canvas" aria-label="Plan">
      <PlanHatches scale={s} />
      <PlanGrid camera={camera} size={size} />
      <g transform={transform}>
        <PlanPaths drawing={drawing} />
        <PlanHighlights regions={drawing.regions} selection={selection} hover={hover} />
      </g>
    </svg>
  );
}
