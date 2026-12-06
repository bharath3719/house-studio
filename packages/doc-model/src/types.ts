export type EntityId = string;

/** Every document entity has a stable id and a kind. Entities are immutable plain data. */
export interface Entity {
  readonly id: EntityId;
  readonly kind: string;
}

/** One entity's state before and after a change. `undefined` means it did not exist. */
export interface EntityChange<E extends Entity = Entity> {
  readonly id: EntityId;
  readonly before: E | undefined;
  readonly after: E | undefined;
}

/**
 * Where a change came from.
 * - `live`: an in-progress transaction (e.g. a drag). Not yet in history.
 * - `commit`: a transaction was committed to history.
 * - `cancel`: an in-progress transaction was rolled back.
 * - `undo` / `redo`: history navigation.
 * - `load`: the whole document was replaced.
 */
export type ChangeSource = "live" | "commit" | "cancel" | "undo" | "redo" | "load";

export interface ChangeEvent<E extends Entity = Entity> {
  readonly source: ChangeSource;
  readonly changes: readonly EntityChange<E>[];
  readonly version: number;
}

/** A committed, undoable unit of work. */
export interface Command<E extends Entity = Entity> {
  readonly label: string;
  readonly changes: readonly EntityChange<E>[];
  /** Consecutive commits with the same key, close in time, merge into one undo step. */
  readonly mergeKey?: string;
}

export interface CommitOptions {
  /**
   * Merge into the previous command if it has the same key and was committed
   * within the store's merge window. Use for rapid repeated edits (nudges, colour pickers, typing).
   */
  mergeKey?: string;
  /** Overrides the transaction's label, for when the right wording is only known at commit (e.g. "Draw 4 walls"). */
  label?: string;
}

export type ChangeListener<E extends Entity = Entity> = (event: ChangeEvent<E>) => void;
