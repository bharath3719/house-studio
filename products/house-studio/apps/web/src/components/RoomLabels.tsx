import { useEditor } from "../editor/context";
import type { EditorView } from "../editor/views";
import { useSignal } from "../lib/signal";
import { formatArea } from "../units";

/** How far below its room's ceiling a label stands in 3D, mm; it shows while that point is in sight. */
const LABEL_DROP = 300;

/**
 * Each room's name and area on the active level, at its most open point, in one view. Screen-space
 * like the drawing overlay, re-projected on every camera change; in 3D only rooms in sight are labelled,
 * so labels don't show through walls, floors above or roofs. Clicking a label selects its room
 * (Shift adds it), handy since walls often hide a room's floor from the 3D camera, unless a piece of
 * furniture is under the click (a table, a ceiling light): then that is selected. Double-clicking it puts
 * the cursor in the room's name. With any other tool than select they let clicks through.
 */
export function RoomLabels({ view }: { view: EditorView }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  useSignal(view.version);
  const rooms = editor.roomInfos();
  if (!rooms.length) return null;
  const rect = view.host.getBoundingClientRect();
  // A hidden view has nowhere to put them; it re-projects when it is shown.
  if (!rect.width || !rect.height) return null;
  const z = editor.elevation;
  // Labels sit at each room's most open point, just where a table or a rug goes, a roof is clicked for or
  // a floor painted: with any tool but select, clicks go through them to the view.
  const inert = state.tool !== "select";
  // In 3D a label shows only while its room can be seen: not through walls, floors above or the roof. It
  // stands just under the room's ceiling (which faces down, so it hides nothing from above): over the
  // furniture, and in sight over the room's walls from all but the lowest views.
  const points = rooms.map((r): [number, number, number] => [
    r.label[0],
    r.label[1],
    view.kind === "3d" ? z + editor.ceilingAt(r.label) - LABEL_DROP : z,
  ]);
  const seen = view.inSight(points);
  return (
    <div
      className={`room-labels${inert ? " room-labels--inert" : ""}${view === editor.planView ? " room-labels--plan" : ""}`}
    >
      {rooms.map((room, i) => {
        if (!seen[i]) return null;
        const s = view.toScreen(points[i]!);
        const x = s.x - rect.left;
        const y = s.y - rect.top;
        if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
        const selected = room.id !== null && state.selection.includes(room.id);
        return (
          <button
            key={room.id ?? `new-${i}`}
            type="button"
            className={`room-label${selected ? " room-label--selected" : ""}`}
            style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
            data-testid="room-label"
            disabled={room.id === null}
            onClick={(e) => {
              if (!room.id) return;
              const id = editor.furnitureAt(view, e.clientX, e.clientY) ?? room.id;
              if (e.shiftKey) editor.toggleSelected(id);
              else editor.select([id]);
              e.currentTarget.blur();
            }}
            onDoubleClick={() => {
              if (room.id) editor.renameRoom(room.id);
            }}
          >
            <span className="room-label__name">{room.name}</span>
            <span className="room-label__area">{formatArea(room.area, editor.units)}</span>
          </button>
        );
      })}
    </div>
  );
}
