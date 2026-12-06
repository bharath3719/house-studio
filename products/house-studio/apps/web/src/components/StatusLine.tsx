import type { SaveState } from "@keystone/doc-model";
import { StatusBar, StatusItem } from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import { formatCoordinate } from "../units";

const SAVE_LABELS: Record<SaveState, { text: string; tone: "success" | "muted" | "danger" }> = {
  saved: { text: "Saved in this browser", tone: "success" },
  pending: { text: "Saving…", tone: "muted" },
  saving: { text: "Saving…", tone: "muted" },
  error: { text: "Autosave failed", tone: "danger" },
};

export function StatusLine() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const cursor = useSignal(editor.cursor);
  const units = editor.units;
  const count = editor.elements().length;
  const save =
    editor.storageName === "memory"
      ? { text: "Not saved: browser storage unavailable", tone: "danger" as const }
      : SAVE_LABELS[state.saveState];

  return (
    <StatusBar>
      <StatusItem grow tone="muted">
        {editor.activeTool.hint}
      </StatusItem>
      <StatusItem label="x">{cursor ? formatCoordinate(cursor[0], units) : "–"}</StatusItem>
      <StatusItem label="y">{cursor ? formatCoordinate(cursor[1], units) : "–"}</StatusItem>
      <StatusItem testId="entity-count">
        {count} {count === 1 ? "object" : "objects"}
      </StatusItem>
      {state.selection.length > 0 ? <StatusItem>{state.selection.length} selected</StatusItem> : null}
      <span
        className={`ui-status__item ui-tone-${save.tone}`}
        data-testid="save-state"
        data-state={state.saveState}
      >
        {save.text}
      </span>
      <StatusItem tone="muted">{editor.backend}</StatusItem>
    </StatusBar>
  );
}
