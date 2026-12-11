import {
  Button,
  CommitInput,
  Icon,
  Menu,
  Segmented,
  ToolButton,
  Toolbar,
  type MenuEntry,
} from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import type { ViewMode } from "../editor/views";

const VIEW_OPTIONS = [
  { value: "plan", label: "Plan", title: "Plan (P)" },
  { value: "3d", label: "3D", title: "3D (P)" },
  { value: "split", label: "Split", title: "Plan and 3D" },
] as const satisfies readonly { value: ViewMode; label: string; title: string }[];

export function Brand() {
  return (
    <div className="brand">
      <Icon name="logo" size={18} />
      <span className="brand__name">House Studio</span>
    </div>
  );
}

export function TopBar() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const importing = useSignal(editor.importing);
  const project = editor.project;

  // Things done once a session or once a project: in the menu, not on the bar.
  const entries: MenuEntry[] = [
    { label: "New project", onSelect: () => editor.newProject(), testId: "menu-new" },
    { label: "Open…", shortcut: "Ctrl+O", onSelect: () => void editor.openFromFile() },
    { label: "Save to file…", shortcut: "Ctrl+S", onSelect: () => void editor.saveToFile() },
    { separator: true },
    { label: "Import…", onSelect: () => void editor.importFromFile(), disabled: importing },
    { label: "Export…", shortcut: "Ctrl+E", onSelect: () => editor.openExport() },
    { separator: true },
    { heading: "Units" },
    {
      label: "Metric",
      group: "units",
      checked: project.unitSystem === "metric",
      testId: "units-metric",
      onSelect: () => editor.updateProject({ unitSystem: "metric" }, "Change units"),
    },
    {
      label: "Imperial",
      group: "units",
      checked: project.unitSystem === "imperial",
      testId: "units-imperial",
      onSelect: () => editor.updateProject({ unitSystem: "imperial" }, "Change units"),
    },
    { separator: true },
    { label: "Performance stats", checked: state.showPerf, onSelect: () => editor.togglePerf() },
    { label: "Help and shortcuts", shortcut: "?", onSelect: () => editor.openHelp("start") },
  ];

  return (
    <>
      <Menu
        label="Main menu"
        testId="main-menu"
        trigger={
          <>
            <Icon name="logo" size={18} />
            <span className="brand__name">House Studio</span>
            <Icon name="chevronDown" size={14} />
          </>
        }
        entries={entries}
      />
      <span className="topbar__slash" aria-hidden>
        /
      </span>
      <div className="topbar__name">
        <CommitInput
          ariaLabel="Project name"
          testId="project-name"
          value={project.name}
          onCommit={(text) => {
            const name = text.trim();
            if (!name) return false;
            if (name !== project.name) editor.updateProject({ name }, "Rename project");
            return true;
          }}
        />
      </div>
      <Toolbar label="History">
        <ToolButton
          icon="undo"
          label={state.undoLabel ? `Undo ${state.undoLabel}` : "Undo"}
          shortcut="Ctrl+Z"
          disabled={!state.canUndo}
          onClick={() => editor.undo()}
        />
        <ToolButton
          icon="redo"
          label={state.redoLabel ? `Redo ${state.redoLabel}` : "Redo"}
          shortcut="Ctrl+Shift+Z"
          disabled={!state.canRedo}
          onClick={() => editor.redo()}
        />
      </Toolbar>
      <div className="topbar__spacer" />
      <Segmented
        label="View"
        value={state.viewMode}
        options={VIEW_OPTIONS}
        onChange={(mode) => editor.setViewMode(mode)}
      />
      <span className="topbar__sep" aria-hidden />
      <Toolbar label="Project">
        <ToolButton
          icon="sun"
          label="Sunlight"
          testId="sunlight-toggle"
          active={state.sunlight}
          onClick={() => editor.toggleSunlight()}
        />
        <ToolButton
          icon="import"
          label={importing ? "Importing…" : "Import"}
          testId="import-underlay"
          disabled={importing}
          onClick={() => void editor.importFromFile()}
        />
        <ToolButton
          icon="help"
          label="Help"
          shortcut="?"
          testId="help-open"
          onClick={() => editor.openHelp("start")}
        />
      </Toolbar>
      <Button
        icon="export"
        data-testid="export-open"
        title="Export (Ctrl+E)"
        onClick={() => editor.openExport()}
      >
        Export
      </Button>
    </>
  );
}
