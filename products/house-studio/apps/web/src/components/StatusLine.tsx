import type { SaveState } from "@keystone/doc-model";
import { Kbd, StatusBar, StatusItem } from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import { formatCoordinate } from "../units";

const SAVE_LABELS: Record<SaveState, { text: string; title: string; tone: "muted" | "danger" }> = {
  saved: { text: "Saved", title: "Saved in this browser", tone: "muted" },
  pending: { text: "Saving…", title: "Saving in this browser", tone: "muted" },
  saving: { text: "Saving…", title: "Saving in this browser", tone: "muted" },
  error: { text: "Not saved", title: "Autosave failed", tone: "danger" },
};

export function StatusLine() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const cursor = useSignal(editor.cursor);
  const units = editor.units;
  const count = editor.elements().length;
  const hint = editor.activeTool.hint;
  const save =
    editor.storageName === "memory"
      ? { text: "Not saved", title: "This browser can't store projects", tone: "danger" as const }
      : SAVE_LABELS[state.saveState];

  return (
    <StatusBar>
      <span className="status-hint ui-status__item ui-status__item--grow" data-testid="tool-hint">
        <span className="status-hint__step">{hint.step}</span>
        {hint.keys.map(([key, action]) => (
          <span key={key} className="status-hint__key">
            <Kbd>{key}</Kbd>
            {action}
          </span>
        ))}
      </span>
      <StatusItem label="X">{cursor ? formatCoordinate(cursor[0], units) : "–"}</StatusItem>
      <StatusItem label="Y">{cursor ? formatCoordinate(cursor[1], units) : "–"}</StatusItem>
      {state.selection.length > 0 ? <StatusItem>{state.selection.length} selected</StatusItem> : null}
      <StatusItem testId="entity-count" tone="muted">
        {count} {count === 1 ? "object" : "objects"}
      </StatusItem>
      <span
        className={`ui-status__item ui-tone-${save.tone}`}
        title={save.title}
        data-testid="save-state"
        data-state={state.saveState}
      >
        {save.text}
      </span>
    </StatusBar>
  );
}
