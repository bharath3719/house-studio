import { Icon } from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";
import { formatLength } from "../units";

/**
 * The levels, top one first: click one to work on it (levels above it are hidden so you can see
 * in). Under them: add a level on top, show every level at once, hide roofs, or hide the level's
 * underlays. PgUp and PgDn step between levels too.
 */
export function LevelBar() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const levels = [...editor.levels()].reverse();
  return (
    <div className="level-bar" role="group" aria-label="Levels" data-testid="level-bar">
      <div className="level-bar__levels">
        {levels.map((level) => {
          const active = level.id === state.activeLevel;
          return (
            <button
              key={level.id}
              type="button"
              className={`level-bar__level${active ? " level-bar__level--active" : ""}`}
              aria-pressed={active}
              title={`${level.name} · ${formatLength(level.elevation, editor.units)}`}
              data-testid="level-button"
              onClick={() => editor.setActiveLevel(level.id)}
            >
              {level.name}
            </button>
          );
        })}
      </div>
      <div className="level-bar__actions">
        <button
          type="button"
          className="level-bar__icon"
          title="Add level"
          aria-label="Add level"
          data-testid="add-level"
          onClick={() => editor.addLevel()}
        >
          <Icon name="plus" size={15} />
        </button>
        <button
          type="button"
          className="level-bar__icon"
          aria-pressed={state.showAllLevels}
          title="Show all levels"
          aria-label="Show all levels"
          data-testid="show-all-levels"
          onClick={() => editor.toggleAllLevels()}
        >
          <Icon name="layers" size={15} />
        </button>
        <button
          type="button"
          className="level-bar__icon"
          aria-pressed={state.showRoofs}
          title="Show roofs"
          aria-label="Show roofs"
          data-testid="show-roofs"
          onClick={() => editor.toggleRoofs()}
        >
          <Icon name="roof" size={15} />
        </button>
        {editor.underlays().length ? (
          <button
            type="button"
            className="level-bar__icon"
            aria-pressed={state.showUnderlays}
            title="Show underlays"
            aria-label="Show underlays"
            data-testid="show-underlays"
            onClick={() => editor.toggleUnderlays()}
          >
            <Icon name="image" size={15} />
          </button>
        ) : null}
      </div>
    </div>
  );
}
