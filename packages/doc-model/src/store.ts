import { deepEqual, deepFreeze } from "./data";
import type {
  ChangeEvent,
  ChangeListener,
  ChangeSource,
  Command,
  CommitOptions,
  Entity,
  EntityChange,
  EntityId,
} from "./types";

export interface DocStoreOptions {
  /** Maximum number of undo steps kept. Default 200. */
  historyLimit?: number;
  /** How long after a commit a same-key commit still merges into it. Default 1000 ms. */
  mergeWindowMs?: number;
  /** Clock, injectable for tests. */
  now?: () => number;
}

/**
 * Fields that may be patched on an entity. Distributes over unions, so with
 * `E = Wall | Door` a patch may carry any Wall fields or any Door fields.
 */
export type EntityPatch<E extends Entity> = E extends Entity ? Partial<Omit<E, "id" | "kind">> : never;

/**
 * Runs inside a transaction just before it commits, and may edit it further. Use it to keep
 * derived entities consistent with what the transaction changed, in the same undo step.
 */
export type CommitHook<E extends Entity> = (tx: Transaction<E>) => void;

/** Combines two consecutive change lists into one net change list. */
function mergeChanges<E extends Entity>(
  older: readonly EntityChange<E>[],
  newer: readonly EntityChange<E>[],
): EntityChange<E>[] {
  const byId = new Map<EntityId, { before: E | undefined; after: E | undefined }>();
  for (const c of older) byId.set(c.id, { before: c.before, after: c.after });
  for (const c of newer) {
    const existing = byId.get(c.id);
    if (existing) existing.after = c.after;
    else byId.set(c.id, { before: c.before, after: c.after });
  }
  const merged: EntityChange<E>[] = [];
  for (const [id, { before, after }] of byId) {
    if (!deepEqual(before, after)) merged.push({ id, before, after });
  }
  return merged;
}

/**
 * The document: a flat map of immutable entities plus undo/redo history.
 *
 * All edits go through a {@link Transaction}. A transaction applies its changes live
 * (so views update while dragging) and becomes one undoable {@link Command} on commit.
 */
export class DocStore<E extends Entity = Entity> {
  private readonly entities = new Map<EntityId, E>();
  private readonly listeners = new Set<ChangeListener<E>>();
  private readonly commitHooks = new Set<CommitHook<E>>();
  private undoStack: Command<E>[] = [];
  private redoStack: Command<E>[] = [];
  private active: Transaction<E> | null = null;
  private readonly historyLimit: number;
  private readonly mergeWindowMs: number;
  private readonly now: () => number;
  private lastCommitAt = -Infinity;
  private _version = 0;

  constructor(options: DocStoreOptions = {}) {
    this.historyLimit = options.historyLimit ?? 200;
    this.mergeWindowMs = options.mergeWindowMs ?? 1000;
    this.now = options.now ?? (() => Date.now());
  }

  /** Increments on every change, including live transaction edits. */
  get version(): number {
    return this._version;
  }

  get size(): number {
    return this.entities.size;
  }

  get(id: EntityId): E | undefined {
    return this.entities.get(id);
  }

  has(id: EntityId): boolean {
    return this.entities.has(id);
  }

  all(): E[] {
    return [...this.entities.values()];
  }

  ofKind<K extends E["kind"]>(kind: K): Extract<E, { kind: K }>[] {
    return this.all().filter((e): e is Extract<E, { kind: K }> => e.kind === kind);
  }

  // ── Transactions ──────────────────────────────────────────────

  get inTransaction(): boolean {
    return this.active !== null;
  }

  /** Starts a transaction. Only one can be active at a time. */
  begin(label: string): Transaction<E> {
    if (this.active) throw new Error(`Transaction "${this.active.label}" is still active`);
    this.active = new Transaction(this, label);
    return this.active;
  }

  /** Runs `fn` in a transaction and commits it. Rolls back if `fn` throws. */
  transact(label: string, fn: (tx: Transaction<E>) => void, options?: CommitOptions): Command<E> | null {
    const tx = this.begin(label);
    try {
      fn(tx);
    } catch (error) {
      tx.cancel();
      throw error;
    }
    return tx.commit(options);
  }

  // ── History ───────────────────────────────────────────────────

  get canUndo(): boolean {
    return this.active !== null || this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.active === null && this.redoStack.length > 0;
  }

  get undoLabel(): string | undefined {
    return this.active?.label ?? this.undoStack.at(-1)?.label;
  }

  get redoLabel(): string | undefined {
    return this.redoStack.at(-1)?.label;
  }

  /** Undoes the last command. If a transaction is in progress, cancels it instead. */
  undo(): boolean {
    if (this.active) {
      this.active.cancel();
      return true;
    }
    const command = this.undoStack.pop();
    if (!command) return false;
    this.redoStack.push(command);
    this.applyStates(
      command.changes.map((c) => ({ id: c.id, state: c.before })),
      "undo",
    );
    return true;
  }

  redo(): boolean {
    if (this.active) return false;
    const command = this.redoStack.pop();
    if (!command) return false;
    this.undoStack.push(command);
    this.applyStates(
      command.changes.map((c) => ({ id: c.id, state: c.after })),
      "redo",
    );
    return true;
  }

  clearHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.lastCommitAt = -Infinity;
  }

  // ── Loading ───────────────────────────────────────────────────

  /** Replaces the whole document and clears history. */
  load(entities: readonly E[]): void {
    if (this.active) this.active.cancel();
    const next = new Map<EntityId, E>();
    for (const entity of entities) next.set(entity.id, deepFreeze(entity));
    const ids = new Set([...this.entities.keys(), ...next.keys()]);
    const changes: EntityChange<E>[] = [];
    for (const id of ids) changes.push({ id, before: this.entities.get(id), after: next.get(id) });
    this.entities.clear();
    for (const [id, e] of next) this.entities.set(id, e);
    this.clearHistory();
    this.emit("load", changes);
  }

  /**
   * Adds a hook that runs inside every transaction just before it commits (not on cancel, undo,
   * redo or load: those restore states that were already consistent). Returns a remover.
   */
  addCommitHook(hook: CommitHook<E>): () => void {
    this.commitHooks.add(hook);
    return () => this.commitHooks.delete(hook);
  }

  // ── Events ────────────────────────────────────────────────────

  subscribe(listener: ChangeListener<E>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ── Internals (used by Transaction) ───────────────────────────

  /** @internal */
  _write(id: EntityId, state: E | undefined): EntityChange<E> {
    const before = this.entities.get(id);
    if (state === undefined) this.entities.delete(id);
    else this.entities.set(id, deepFreeze(state));
    return { id, before, after: state };
  }

  /** @internal */
  _runCommitHooks(tx: Transaction<E>): void {
    for (const hook of [...this.commitHooks]) hook(tx);
  }

  /** @internal */
  _emit(source: ChangeSource, changes: EntityChange<E>[]): void {
    this.emit(source, changes);
  }

  /** @internal */
  _finish(tx: Transaction<E>, command: Command<E> | null): void {
    if (this.active !== tx) return;
    this.active = null;
    if (!command) return;

    const now = this.now();
    const top = this.undoStack.at(-1);
    const canMerge =
      command.mergeKey !== undefined &&
      top?.mergeKey === command.mergeKey &&
      this.redoStack.length === 0 &&
      now - this.lastCommitAt <= this.mergeWindowMs;

    if (canMerge && top) {
      const changes = mergeChanges(top.changes, command.changes);
      this.undoStack.pop();
      if (changes.length > 0) this.undoStack.push({ ...command, changes });
    } else {
      this.undoStack.push(command);
      if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    }
    this.redoStack = [];
    this.lastCommitAt = now;
  }

  private applyStates(states: { id: EntityId; state: E | undefined }[], source: ChangeSource): void {
    const changes = states.map(({ id, state }) => this._write(id, state));
    this.emit(source, changes);
  }

  private emit(source: ChangeSource, changes: EntityChange<E>[]): void {
    this._version++;
    const event: ChangeEvent<E> = { source, changes, version: this._version };
    for (const listener of [...this.listeners]) listener(event);
  }
}

/**
 * A group of edits that becomes a single undo step.
 * Edits apply immediately; `commit()` records them, `cancel()` rolls them back.
 */
export class Transaction<E extends Entity = Entity> {
  private readonly originals = new Map<EntityId, E | undefined>();
  private done = false;

  constructor(
    private readonly store: DocStore<E>,
    readonly label: string,
  ) {}

  get(id: EntityId): E | undefined {
    return this.store.get(id);
  }

  /** Creates or replaces an entity. */
  put(entity: E): void {
    this.write(entity.id, entity);
  }

  /** Shallow-merges fields into an existing entity. */
  update(id: EntityId, patch: EntityPatch<E>): void {
    const current = this.store.get(id);
    if (!current) throw new Error(`Cannot update missing entity ${id}`);
    this.write(id, { ...current, ...patch } as E);
  }

  delete(id: EntityId): void {
    if (!this.store.has(id)) return;
    this.write(id, undefined);
  }

  /** The net effect so far: each touched entity that differs from before the transaction. */
  changes(): EntityChange<E>[] {
    const changes: EntityChange<E>[] = [];
    for (const [id, before] of this.originals) {
      const after = this.store.get(id);
      if (!deepEqual(before, after)) changes.push({ id, before, after });
    }
    return changes;
  }

  /**
   * Runs the store's commit hooks, then records the net effect as one command.
   * Returns null if nothing actually changed.
   */
  commit(options: CommitOptions = {}): Command<E> | null {
    this.assertOpen();
    if (this.originals.size) {
      try {
        this.store._runCommitHooks(this);
      } catch (error) {
        this.cancel();
        throw error;
      }
    }
    this.done = true;
    const changes = this.changes();
    const command: Command<E> | null =
      changes.length > 0 ? { label: options.label ?? this.label, changes, mergeKey: options.mergeKey } : null;
    this.store._finish(this, command);
    this.store._emit("commit", changes);
    return command;
  }

  /** Restores every touched entity to its state before the transaction. */
  cancel(): void {
    if (this.done) return;
    this.done = true;
    const changes: EntityChange<E>[] = [];
    for (const [id, before] of this.originals) changes.push(this.store._write(id, before));
    this.store._finish(this, null);
    this.store._emit("cancel", changes);
  }

  private write(id: EntityId, state: E | undefined): void {
    this.assertOpen();
    if (state !== undefined && state.id !== id) throw new Error("Entity id cannot change");
    if (!this.originals.has(id)) this.originals.set(id, this.store.get(id));
    const change = this.store._write(id, state);
    this.store._emit("live", [change]);
  }

  private assertOpen(): void {
    if (this.done) throw new Error(`Transaction "${this.label}" is already finished`);
  }
}
