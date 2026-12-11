import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Icon, type IconName } from "./icons";

// ── Toolbar ─────────────────────────────────────────────────────

export interface ToolbarProps {
  label: string;
  orientation?: "horizontal" | "vertical";
  children: ReactNode;
}

export function Toolbar({ label, orientation = "horizontal", children }: ToolbarProps) {
  return (
    <div
      className={`ui-toolbar ui-toolbar--${orientation}`}
      role="toolbar"
      aria-label={label}
      aria-orientation={orientation}
    >
      {children}
    </div>
  );
}

export function ToolbarSeparator() {
  return <span className="ui-toolbar__sep" role="separator" />;
}

export interface ToolButtonProps {
  icon: IconName;
  label: string;
  shortcut?: string;
  /** Set for toggle/tool buttons; leave undefined for plain actions. */
  active?: boolean;
  disabled?: boolean;
  showLabel?: boolean;
  /** A compact button, e.g. for a panel header's actions. */
  small?: boolean;
  onClick: () => void;
  testId?: string;
}

export function ToolButton({
  icon,
  label,
  shortcut,
  active,
  disabled,
  showLabel,
  small,
  onClick,
  testId,
}: ToolButtonProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      className={`ui-tool${active ? " is-active" : ""}${showLabel ? " ui-tool--labelled" : ""}${small ? " ui-tool--small" : ""}`}
      aria-label={label}
      aria-pressed={active}
      aria-keyshortcuts={shortcut}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={small ? 16 : 18} />
      {showLabel ? <span className="ui-tool__label">{label}</span> : null}
    </button>
  );
}

// ── Buttons ─────────────────────────────────────────────────────

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "primary" | "danger" | "ghost";
  icon?: IconName;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "default",
  icon,
  children,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`ui-button ui-button--${variant}${className ? ` ${className}` : ""}`}
      {...rest}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
}

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string; title?: string }[];
  onChange: (value: T) => void;
  testId?: string;
}

export function Segmented<T extends string>({ label, value, options, onChange, testId }: SegmentedProps<T>) {
  return (
    <div className="ui-segmented" role="radiogroup" aria-label={label} data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          title={option.title}
          className={option.value === value ? "is-active" : undefined}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export interface ChoiceListProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string; detail?: string }[];
  onChange: (value: T) => void;
  testId?: string;
}

/** A vertical single-choice list, for picking one of a handful of named options (e.g. a door type). */
export function ChoiceList<T extends string>({
  label,
  value,
  options,
  onChange,
  testId,
}: ChoiceListProps<T>) {
  return (
    <div className="ui-choices" role="radiogroup" aria-label={label} data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className={option.value === value ? "is-active" : undefined}
          onClick={() => onChange(option.value)}
        >
          <span className="ui-choices__label">{option.label}</span>
          {option.detail ? <span className="ui-choices__detail">{option.detail}</span> : null}
        </button>
      ))}
    </div>
  );
}

export interface SelectProps<T extends string> {
  value: T | "";
  options: readonly { value: T; label: string; group?: string }[];
  onChange: (value: T) => void;
  /** Shown when `value` is none of the options, e.g. "Mixed" for a multi-selection. */
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  testId?: string;
}

/**
 * A compact dropdown, for picking one of many options (a wall type, a material). Options with a
 * `group` are listed under that heading, in the order the groups first appear.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  placeholder,
  id,
  ariaLabel,
  testId,
}: SelectProps<T>) {
  const groups: { name: string | undefined; options: SelectProps<T>["options"][number][] }[] = [];
  for (const option of options) {
    const group = groups.find((g) => g.name === option.group);
    if (group) group.options.push(option);
    else groups.push({ name: option.group, options: [option] });
  }
  const known = options.some((o) => o.value === value);
  const render = (list: SelectProps<T>["options"]) =>
    list.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ));
  return (
    <span className="ui-select">
      <select
        id={id}
        aria-label={ariaLabel}
        data-testid={testId}
        value={known ? value : ""}
        onChange={(e) => onChange(e.target.value as T)}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {known ? null : (
          <option value="" disabled>
            {placeholder ?? ""}
          </option>
        )}
        {groups.map((g) =>
          g.name === undefined ? (
            render(g.options)
          ) : (
            <optgroup key={g.name} label={g.name}>
              {render(g.options)}
            </optgroup>
          ),
        )}
      </select>
    </span>
  );
}

// ── Fields ──────────────────────────────────────────────────────

export interface FieldProps {
  label: string;
  children: (id: string) => ReactNode;
}

/** A labelled row. The child render function receives the id to put on its control. */
export function Field({ label, children }: FieldProps) {
  const id = useId();
  return (
    <div className="ui-field">
      <label className="ui-field__label" htmlFor={id}>
        {label}
      </label>
      <div className="ui-field__control">{children(id)}</div>
    </div>
  );
}

export interface CommitInputProps {
  /** The formatted current value, shown when not editing. */
  value: string;
  /** Called on Enter or blur with the typed text. Return false to reject it. */
  onCommit: (text: string) => boolean;
  id?: string;
  ariaLabel?: string;
  /** Short label shown inside the input on the left, e.g. "X". */
  prefix?: string;
  testId?: string;
  /** The input element, e.g. to focus it from outside. Focusing selects its text. */
  inputRef?: Ref<HTMLInputElement>;
}

/**
 * A text input that edits a value and commits it on Enter or blur.
 * Escape reverts. Rejected input is flagged on Enter and reverted on blur.
 */
export function CommitInput({ value, onCommit, id, ariaLabel, prefix, testId, inputRef }: CommitInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  const commit = (): boolean => {
    if (draft === null || draft === value) {
      setDraft(null);
      return true;
    }
    const accepted = onCommit(draft);
    if (accepted) setDraft(null);
    setInvalid(!accepted);
    return accepted;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      if (commit()) event.currentTarget.select();
    } else if (event.key === "Escape") {
      setDraft(null);
      setInvalid(false);
      event.currentTarget.blur();
    }
    event.stopPropagation(); // keep editor shortcuts out of text entry
  };

  return (
    <span className={`ui-input${invalid ? " is-invalid" : ""}`}>
      {prefix ? (
        <span className="ui-input__prefix" aria-hidden>
          {prefix}
        </span>
      ) : null}
      <input
        ref={inputRef}
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        value={draft ?? value}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setDraft(e.target.value);
          setInvalid(false);
        }}
        onFocus={(e) => e.target.select()}
        onBlur={() => {
          if (!commit()) {
            setDraft(null);
            setInvalid(false);
          }
        }}
        onKeyDown={onKeyDown}
      />
    </span>
  );
}

export interface ColorInputProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  ariaLabel?: string;
  testId?: string;
}

export function ColorInput({ value, onChange, id, ariaLabel, testId }: ColorInputProps) {
  return (
    <span className="ui-color">
      <input
        id={id}
        type="color"
        data-testid={testId}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="ui-color__value">{value.toUpperCase()}</span>
    </span>
  );
}
