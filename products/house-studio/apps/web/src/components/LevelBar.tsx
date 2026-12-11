import { Icon } from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import { formatLength } from "../units";

/**
 * The levels, top one first: click one to work on it (levels above it are hidden so you can see
 * in), add a level on top, show every level at once, hide roofs, or hide the level's underlays. PgUp and PgDn
 * step between levels too.
 */
export function LevelBar() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const levels = [...editor.levels()].reverse();
  return (
    <div className="level-bar" role="group" aria-label="Levels" data-testid="level-bar">
      <button
        type="button"
        className="level-bar__button level-bar__button--icon"
        title="Add a level on top"
        aria-label="Add level"
        data-testid="add-level"
        onClick={() => editor.addLevel()}
      >
        <Icon name="plus" size={16} />
      </button>
      {levels.map((level) => {
        const active = level.id === state.activeLevel;
        return (
          <button
            key={level.id}
            type="button"
            className={`level-bar__button${active ? " level-bar__button--active" : ""}`}
            aria-pressed={active}
            title={`${level.name}: floor at ${formatLength(level.elevation, editor.units)}`}
            data-testid="level-button"
            onClick={() => editor.setActiveLevel(level.id)}
          >
            {level.name}
          </button>
        );
      })}
      <button
        type="button"
        className="level-bar__button level-bar__button--icon"
        aria-pressed={state.showAllLevels}
        title={state.showAllLevels ? "Hide the levels above the active one" : "Show the levels above too"}
        aria-label="Show all levels"
        data-testid="show-all-levels"
        onClick={() => editor.toggleAllLevels()}
      >
        <Icon name={state.showAllLevels ? "eye" : "layers"} size={16} />
      </button>
      <button
        type="button"
        className="level-bar__button level-bar__button--icon"
        aria-pressed={state.showRoofs}
        title={state.showRoofs ? "Hide roofs, to see into the rooms" : "Show roofs"}
        aria-label="Show roofs"
        data-testid="show-roofs"
        onClick={() => editor.toggleRoofs()}
      >
        <Icon name="roof" size={16} />
      </button>
      {editor.underlays().length ? (
        <button
          type="button"
          className="level-bar__button level-bar__button--icon"
          aria-pressed={state.showUnderlays}
          title={state.showUnderlays ? "Hide the underlays" : "Show the underlays"}
          aria-label="Show underlays"
          data-testid="show-underlays"
          onClick={() => editor.toggleUnderlays()}
        >
          <Icon name="image" size={16} />
        </button>
      ) : null}
    </div>
  );
}
