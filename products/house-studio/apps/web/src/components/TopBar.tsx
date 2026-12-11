import { CommitInput, Icon, Segmented, ToolButton, Toolbar, ToolbarSeparator } from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import type { ViewMode } from "../editor/views";
import type { UnitSystem } from "../units";

const UNIT_OPTIONS = [
  { value: "metric", label: "m", title: "Metric (mm, m)" },
  { value: "imperial", label: "ft", title: "Imperial (feet, inches)" },
] as const satisfies readonly { value: UnitSystem; label: string; title: string }[];

const VIEW_OPTIONS = [
  { value: "plan", label: "Plan", title: "2D plan (P switches between plan and 3D)" },
  { value: "3d", label: "3D", title: "3D view (P switches between plan and 3D)" },
  { value: "split", label: "Split", title: "Plan and 3D side by side" },
] as const satisfies readonly { value: ViewMode; label: string; title: string }[];

export function Brand() {
  return (
    <div className="brand">
      <span className="brand__mark">
        <Icon name="logo" size={16} />
      </span>
      <span className="brand__name">House Studio</span>
    </div>
  );
}

export function TopBar() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const importing = useSignal(editor.importing);
  const project = editor.project;

  return (
    <>
      <Brand />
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
      <Toolbar label="Project">
        <ToolButton icon="newFile" label="New project" onClick={() => editor.newProject()} />
        <ToolButton
          icon="open"
          label="Open project"
          shortcut="Ctrl+O"
          onClick={() => void editor.openFromFile()}
        />
        <ToolButton
          icon="save"
          label="Save project"
          shortcut="Ctrl+S"
          onClick={() => void editor.saveToFile()}
        />
        <ToolButton
          icon="import"
          label={
            importing
              ? "Importing…"
              : "Import a plan to trace (picture, PDF, DXF), a 3D model (glTF, OBJ, FBX, STL) or an HDRI sky, or drop one on the view"
          }
          testId="import-underlay"
          disabled={importing}
          onClick={() => void editor.importFromFile()}
        />
        <ToolButton
          icon="export"
          label="Export a floor plan (PDF), a picture (PNG) or the 3D model (glTF, OBJ)"
          shortcut="Ctrl+E"
          testId="export-open"
          onClick={() => editor.openExport()}
        />
        <ToolbarSeparator />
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
      <Segmented
        label="Units"
        value={project.unitSystem}
        options={UNIT_OPTIONS}
        onChange={(unitSystem) => editor.updateProject({ unitSystem }, "Change units")}
      />
      <ToolButton
        icon="sun"
        label={state.sunlight ? "Sun and sky: on (studio light when off)" : "Sun and sky"}
        testId="sunlight-toggle"
        active={state.sunlight}
        onClick={() => editor.toggleSunlight()}
      />
      <ToolButton
        icon="gauge"
        label="Performance overlay"
        active={state.showPerf}
        onClick={() => editor.togglePerf()}
      />
      <ToolButton
        icon="help"
        label="Help: ways to start, samples, shortcuts and privacy"
        shortcut="?"
        testId="help-open"
        onClick={() => editor.openHelp("start")}
      />
    </>
  );
}
