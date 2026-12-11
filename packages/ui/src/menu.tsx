import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "./icons";

export interface MenuAction {
  label: string;
  /** Shown on the right, e.g. "Ctrl+S". */
  shortcut?: string;
  onSelect: () => void;
  /** Set for a choice: true shows a tick. With `group`, it's one of a set (a radio). */
  checked?: boolean;
  /** Choices sharing a group are radios; without one, a checked item is a checkbox. */
  group?: string;
  disabled?: boolean;
  testId?: string;
}

export type MenuEntry = MenuAction | { separator: true } | { heading: string };

export interface MenuProps {
  /** The trigger's accessible name. */
  label: string;
  /** What the trigger shows. */
  trigger: ReactNode;
  entries: readonly MenuEntry[];
  testId?: string;
  /** Which edge of the trigger the menu lines up with. */
  align?: "start" | "end";
}

const isAction = (entry: MenuEntry): entry is MenuAction => "onSelect" in entry;

/**
 * A button that opens a list of commands. Arrow keys move through it, Enter picks, Escape or a click
 * elsewhere closes it, and focus goes back to the button.
 */
export function Menu({ label, trigger, entries, testId, align = "start" }: MenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const items = () => [
    ...(list.current?.querySelectorAll<HTMLButtonElement>("[data-menu-item]:not(:disabled)") ?? []),
  ];
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation(); // keep editor shortcuts out while the menu has the keyboard
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus();
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Escape") close(true);
    else if (e.key === "Tab") setOpen(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  return (
    <div className="ui-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className={`ui-menu__trigger${open ? " is-open" : ""}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-testid={testId}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={list}
          id={id}
          className={`ui-menu__list ui-menu__list--${align}`}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
        >
          {entries.map((entry, i) => {
            if ("separator" in entry) return <div key={i} className="ui-menu__sep" role="separator" />;
            if (!isAction(entry))
              return (
                <div key={i} className="ui-menu__heading" role="presentation">
                  {entry.heading}
                </div>
              );
            const choice = entry.checked !== undefined;
            return (
              <button
                key={i}
                type="button"
                data-menu-item
                data-testid={entry.testId}
                className="ui-menu__item"
                role={choice ? (entry.group ? "menuitemradio" : "menuitemcheckbox") : "menuitem"}
                aria-checked={choice ? entry.checked : undefined}
                disabled={entry.disabled}
                onClick={(e) => {
                  // From the keyboard (detail 0), focus goes back to the button; after a click it lets
                  // go, so Enter and Space reach the editor rather than reopening the menu.
                  close(e.detail === 0);
                  if (e.detail !== 0) button.current?.blur();
                  entry.onSelect();
                }}
              >
                <span className="ui-menu__check" aria-hidden>
                  {entry.checked ? <Icon name="check" size={14} /> : null}
                </span>
                <span className="ui-menu__label">{entry.label}</span>
                {entry.shortcut ? <span className="ui-menu__shortcut">{entry.shortcut}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
