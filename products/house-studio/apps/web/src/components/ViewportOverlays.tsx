import { Kbd } from "@keystone/ui";
import { useEditor } from "../editor/context";
import type { EditorView } from "../editor/views";
import { useSignal } from "../lib/signal";
import { DimensionLayer } from "./DimensionLayer";
import { DrawingOverlay } from "./DrawingOverlay";
import { FirstSteps } from "./FirstSteps";
import { LevelBar } from "./LevelBar";
import { RoomLabels } from "./RoomLabels";
import { NorthArrow, SunBar } from "./SunAndSky";

/** Screen-space aids drawn over one view: room labels, dimensions, and the drawing overlay. */
export function ViewOverlays({ view }: { view: EditorView }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const plan = view === editor.planView;
  return (
    <>
      <RoomLabels view={view} />
      <DimensionLayer view={view} />
      <DrawingOverlay view={view} />
      {plan ? <NorthArrow /> : state.sunlight ? <SunBar /> : null}
    </>
  );
}

/** What sits over the whole viewport, whichever views are shown. */
export function ViewportOverlays() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const notice = useSignal(editor.notice);
  const needsWalls = state.tool === "door" || state.tool === "window" || state.tool === "roof";
  const empty = editor.elements().length === 0 || (needsWalls && editor.walls().length === 0);

  return (
    <>
      <LevelBar />
      <FirstSteps />
      {state.showPerf ? <PerfOverlay /> : null}
      {empty && state.tool !== "underlay" && state.tool !== "review" ? (
        <div className="viewport__hint">{emptyHint(state.tool, underlayKind(editor.shownUnderlays()))}</div>
      ) : null}
      {notice ? (
        <div
          key={notice.id}
          className={`toast toast--${notice.tone}`}
          role={notice.tone === "error" ? "alert" : "status"}
          data-testid="notice"
        >
          {notice.text}
          {notice.action ? (
            <button
              type="button"
              className="toast__action"
              data-testid="notice-action"
              onClick={() => notice.action?.run()}
            >
              {notice.action.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** What the active level's shown underlays are: none, pictures, or a CAD drawing among them. */
function underlayKind(underlays: readonly { drawing?: unknown }[]): "none" | "picture" | "drawing" {
  if (!underlays.length) return "none";
  return underlays.some((u) => u.drawing) ? "drawing" : "picture";
}

function emptyHint(tool: string, kind: "none" | "picture" | "drawing") {
  const underlay = kind !== "none";
  if (tool === "wall")
    return underlay
      ? "Click the plan's corners in turn: points snap to its walls, corners and ends"
      : "Click to place the first corner, then each corner in turn";
  if (tool === "block") return "Click the ground to place a block";
  if (tool === "dimension") return "Click two points, then where the dimension line goes";
  if (tool === "furniture") return "Click to place the chosen piece, or drag one in from the catalog";
  if (tool === "door" || tool === "window")
    return (
      <>
        Doors and windows go in walls. Press <Kbd>L</Kbd> to draw some first
      </>
    );
  if (tool === "roof")
    return (
      <>
        Roofs go over walls that enclose rooms. Press <Kbd>L</Kbd> to draw some first
      </>
    );
  if (kind === "drawing")
    return (
      <>
        Make walls in the underlay&apos;s panel builds the drawing&apos;s walls, or press <Kbd>L</Kbd> to
        trace them
      </>
    );
  if (underlay)
    return (
      <>
        Press <Kbd>L</Kbd> and click the plan&apos;s corners to trace its walls
      </>
    );
  return (
    <>
      Press <Kbd>L</Kbd> to draw walls, or drop a plan&apos;s picture, PDF or DXF here to trace it. Samples
      and shortcuts: <Kbd>?</Kbd>
    </>
  );
}

function PerfOverlay() {
  const editor = useEditor();
  const stats = useSignal(editor.stats);
  return (
    <dl className="perf" aria-label="Performance">
      <dt>Renderer</dt>
      <dd>{editor.backend}</dd>
      <dt>Frame (CPU)</dt>
      <dd>{stats ? `${stats.frameMs.toFixed(2)} ms` : "–"}</dd>
      <dt>Draw calls</dt>
      <dd>{stats?.drawCalls ?? "–"}</dd>
      <dt>Triangles</dt>
      <dd>{stats ? stats.triangles.toLocaleString() : "–"}</dd>
      <dt>Objects</dt>
      <dd>{stats?.objects ?? "–"}</dd>
    </dl>
  );
}
