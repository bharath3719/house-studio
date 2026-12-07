import { ToolButton, Toolbar, ToolbarSeparator } from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";

export function ToolRail() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  return (
    <Toolbar label="Tools" orientation="vertical">
      <ToolButton
        icon="cursor"
        label="Select"
        shortcut="V"
        active={state.tool === "select"}
        onClick={() => editor.setTool("select")}
      />
      <ToolButton
        icon="wall"
        label="Wall"
        shortcut="W"
        active={state.tool === "wall"}
        onClick={() => editor.setTool("wall")}
      />
      <ToolButton
        icon="door"
        label="Door"
        shortcut="D"
        active={state.tool === "door"}
        onClick={() => editor.setTool("door")}
      />
      <ToolButton
        icon="window"
        label="Window"
        shortcut="N"
        active={state.tool === "window"}
        onClick={() => editor.setTool("window")}
      />
      <ToolButton
        icon="dimension"
        label="Dimension"
        shortcut="M"
        active={state.tool === "dimension"}
        onClick={() => editor.setTool("dimension")}
      />
      <ToolButton
        icon="roof"
        label="Roof"
        shortcut="R"
        active={state.tool === "roof"}
        onClick={() => editor.setTool("roof")}
      />
      <ToolButton
        icon="stair"
        label="Stair"
        shortcut="S"
        active={state.tool === "stair"}
        onClick={() => editor.setTool("stair")}
      />
      <ToolButton
        icon="paint"
        label="Paint"
        shortcut="K"
        active={state.tool === "paint"}
        onClick={() => editor.setTool("paint")}
      />
      <ToolButton
        icon="cube"
        label="Block"
        shortcut="B"
        active={state.tool === "block"}
        onClick={() => editor.setTool("block")}
      />
      <ToolbarSeparator />
      <ToolButton icon="frame" label="Zoom to fit" shortcut="F" onClick={() => editor.frame()} />
      <ToolButton
        icon="trash"
        label="Delete selection"
        shortcut="Delete"
        disabled={state.selection.length === 0}
        onClick={() => editor.deleteSelection()}
      />
    </Toolbar>
  );
}
