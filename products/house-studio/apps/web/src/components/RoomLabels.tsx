import { useEditor } from "../editor/context";
import type { EditorView } from "../editor/views";
import { useSignal } from "../lib/signal";
import { formatArea } from "../units";

/**
 * Each room's name and area on the active level, at its most open point, in one view. Screen-space
 * like the drawing overlay, re-projected on every camera change. Clicking a label selects its room
 * (Shift adds it), handy since walls often hide a room's floor from the 3D camera, unless a piece of
 * furniture is under the click (a table, a ceiling light): then that is selected. Double-clicking it puts
 * the cursor in the room's name. While furniture is being placed they let clicks through.
 */
export function RoomLabels({ view }: { view: EditorView }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  useSignal(view.version);
  const rooms = editor.roomInfos();
  if (!rooms.length) return null;
  const rect = view.host.getBoundingClientRect();
  const z = editor.elevation;
  // Labels sit at each room's most open point, just where a table or a rug goes: while furniture is
  // being placed, clicks go through them to the view.
  const inert = state.tool === "furniture";
  return (
    <div className={`room-labels${inert ? " room-labels--inert" : ""}`}>
      {rooms.map((room, i) => {
        const s = view.toScreen([room.label[0], room.label[1], z]);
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
