import type { KeyValueStorage } from "./storage";
import type { DocStore } from "./store";
import type { ChangeSource, Entity } from "./types";

export type SaveState = "saved" | "pending" | "saving" | "error";

export interface AutosaveOptions {
  storage: KeyValueStorage;
  key: string;
  /** Produces the text to store. Called only when a save actually runs. */
  serialize: () => string;
  /** Debounce delay after the last change. Default 300 ms. */
  delayMs?: number;
  onStateChange?: (state: SaveState, error?: unknown) => void;
}

export interface Autosave {
  /** Saves now if there are unsaved changes. Resolves when the write finishes. */
  flush(): Promise<void>;
  stop(): void;
  readonly state: SaveState;
}

const SAVE_ON: ReadonlySet<ChangeSource> = new Set(["commit", "undo", "redo", "load"]);

/** Persists the document after every committed change, debounced, with writes never overlapping. */
export function startAutosave<E extends Entity>(store: DocStore<E>, options: AutosaveOptions): Autosave {
  const delay = options.delayMs ?? 300;
  let state: SaveState = "saved";
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<void> = Promise.resolve();

  const setState = (next: SaveState, error?: unknown) => {
    state = next;
    options.onStateChange?.(next, error);
  };

  const run = (): Promise<void> => {
    chain = chain.then(async () => {
      if (!dirty) return;
      dirty = false;
      setState("saving");
      try {
        await options.storage.write(options.key, options.serialize());
        setState(dirty ? "pending" : "saved");
      } catch (error) {
        dirty = true;
        setState("error", error);
      }
    });
    return chain;
  };

  const unsubscribe = store.subscribe((event) => {
    if (!SAVE_ON.has(event.source)) return;
    if (event.source === "commit" && event.changes.length === 0) return;
    dirty = true;
    if (state !== "saving") setState("pending");
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  });

  return {
    get state() {
      return state;
    },
    flush() {
      clearTimeout(timer);
      return run();
    },
    stop() {
      clearTimeout(timer);
      unsubscribe();
    },
  };
}
