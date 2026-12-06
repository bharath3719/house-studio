import { describe, expect, it, vi } from "vitest";
import { DocStore } from "./store";
import type { ChangeEvent, Entity } from "./types";

interface Box extends Entity {
  kind: "Box";
  x: number;
  tags?: string[];
}
interface Note extends Entity {
  kind: "Note";
  text: string;
}
type E = Box | Note;

const box = (id: string, x = 0): Box => ({ id, kind: "Box", x });

function setup() {
  const store = new DocStore<E>();
  const events: ChangeEvent<E>[] = [];
  store.subscribe((e) => events.push(e));
  return { store, events };
}

describe("DocStore transactions", () => {
  it("applies edits live and commits them as one command", () => {
    const { store, events } = setup();
    const tx = store.begin("Add boxes");
    tx.put(box("a"));
    tx.put(box("b", 5));
    expect(store.size).toBe(2);
    expect(events.map((e) => e.source)).toEqual(["live", "live"]);

    const command = tx.commit();
    expect(command?.label).toBe("Add boxes");
    expect(command?.changes).toHaveLength(2);
    expect(events.at(-1)?.source).toBe("commit");
    expect(store.canUndo).toBe(true);
    expect(store.inTransaction).toBe(false);
  });

  it("can relabel the command at commit time", () => {
    const { store } = setup();
    const tx = store.begin("Draw wall");
    tx.put(box("a"));
    tx.put(box("b"));
    expect(tx.commit({ label: "Draw 2 walls" })?.label).toBe("Draw 2 walls");
    expect(store.undoLabel).toBe("Draw 2 walls");
  });

  it("records only the net change when an entity is touched many times", () => {
    const { store } = setup();
    store.transact("Add", (tx) => tx.put(box("a", 0)));
    const command = store.transact("Drag", (tx) => {
      for (let x = 1; x <= 10; x++) tx.update("a", { x });
    });
    expect(command?.changes).toEqual([{ id: "a", before: box("a", 0), after: box("a", 10) }]);
  });

  it("returns null and records nothing when values end where they started", () => {
    const { store } = setup();
    store.transact("Add", (tx) => tx.put(box("a", 0)));
    const command = store.transact("Wiggle", (tx) => {
      tx.update("a", { x: 3 });
      tx.update("a", { x: 0 });
    });
    expect(command).toBeNull();
    expect(store.undoLabel).toBe("Add");
  });

  it("cancel restores every touched entity", () => {
    const { store, events } = setup();
    store.transact("Add", (tx) => tx.put(box("a", 1)));
    const tx = store.begin("Edit");
    tx.update("a", { x: 99 });
    tx.put(box("b"));
    tx.delete("a");
    tx.cancel();
    expect(store.get("a")).toEqual(box("a", 1));
    expect(store.has("b")).toBe(false);
    expect(events.at(-1)?.source).toBe("cancel");
    expect(store.undoLabel).toBe("Add");
  });

  it("rolls back and rethrows when transact's callback throws", () => {
    const { store } = setup();
    expect(() =>
      store.transact("Broken", (tx) => {
        tx.put(box("a"));
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.size).toBe(0);
    expect(store.inTransaction).toBe(false);
  });

  it("allows only one active transaction", () => {
    const { store } = setup();
    store.begin("First");
    expect(() => store.begin("Second")).toThrow(/still active/);
  });

  it("rejects edits after the transaction finished", () => {
    const { store } = setup();
    const tx = store.begin("Once");
    tx.commit();
    expect(() => tx.put(box("a"))).toThrow(/already finished/);
  });

  it("freezes entities so they cannot be mutated in place", () => {
    const { store } = setup();
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", x: 0, tags: ["t"] }));
    const a = store.get("a") as Box;
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(a.tags)).toBe(true);
  });

  it("filters by kind", () => {
    const { store } = setup();
    store.transact("Add", (tx) => {
      tx.put(box("a"));
      tx.put({ id: "n", kind: "Note", text: "hi" });
    });
    expect(store.ofKind("Note").map((n) => n.text)).toEqual(["hi"]);
  });
});

describe("DocStore commit hooks", () => {
  it("lets a hook see the net changes and add edits to the same undo step", () => {
    const { store } = setup();
    store.addCommitHook((tx) => {
      const moved = tx.changes().filter((c) => c.after?.kind === "Box");
      if (moved.length) tx.put({ id: "log", kind: "Note", text: `${moved.length} moved` });
    });
    store.transact("Add", (tx) => tx.put(box("a")));
    expect(store.get("log")).toEqual({ id: "log", kind: "Note", text: "1 moved" });
    store.undo();
    expect(store.get("a")).toBeUndefined();
    expect(store.get("log")).toBeUndefined();
  });

  it("does not run on cancel, undo or redo, nor for empty transactions", () => {
    const { store } = setup();
    const hook = vi.fn();
    store.addCommitHook(hook);
    store.begin("Nothing").commit();
    const tx = store.begin("Cancelled");
    tx.put(box("a"));
    tx.cancel();
    expect(hook).not.toHaveBeenCalled();
    store.transact("Add", (t) => t.put(box("b")));
    store.undo();
    store.redo();
    expect(hook).toHaveBeenCalledTimes(1);
  });

  it("rolls the transaction back if a hook throws", () => {
    const { store } = setup();
    const remove = store.addCommitHook(() => {
      throw new Error("bad");
    });
    expect(() => store.transact("Add", (tx) => tx.put(box("a")))).toThrow("bad");
    expect(store.get("a")).toBeUndefined();
    expect(store.inTransaction).toBe(false);
    remove();
    store.transact("Add", (tx) => tx.put(box("a")));
    expect(store.get("a")).toBeDefined();
  });
});

describe("DocStore history", () => {
  it("undoes and redoes commands in order", () => {
    const { store } = setup();
    store.transact("Add", (tx) => tx.put(box("a", 0)));
    store.transact("Move", (tx) => tx.update("a", { x: 10 }));
    store.transact("Delete", (tx) => tx.delete("a"));

    expect(store.undo()).toBe(true);
    expect(store.get("a")).toEqual(box("a", 10));
    expect(store.undo()).toBe(true);
    expect(store.get("a")).toEqual(box("a", 0));
    expect(store.redoLabel).toBe("Move");
    expect(store.redo()).toBe(true);
    expect(store.get("a")).toEqual(box("a", 10));
    expect(store.redo()).toBe(true);
    expect(store.has("a")).toBe(false);
    expect(store.redo()).toBe(false);
  });

  it("clears the redo stack when a new command is committed", () => {
    const { store } = setup();
    store.transact("Add", (tx) => tx.put(box("a")));
    store.undo();
    expect(store.canRedo).toBe(true);
    store.transact("Add other", (tx) => tx.put(box("b")));
    expect(store.canRedo).toBe(false);
  });

  it("undo during a transaction cancels the transaction", () => {
    const { store } = setup();
    store.transact("Add", (tx) => tx.put(box("a", 0)));
    const tx = store.begin("Drag");
    tx.update("a", { x: 50 });
    expect(store.undoLabel).toBe("Drag");
    store.undo();
    expect(store.get("a")).toEqual(box("a", 0));
    expect(store.undoLabel).toBe("Add");
  });

  it("trims history beyond the limit", () => {
    const store = new DocStore<E>({ historyLimit: 3 });
    for (let i = 0; i < 5; i++) store.transact(`Add ${i}`, (tx) => tx.put(box(`b${i}`)));
    let undos = 0;
    while (store.undo()) undos++;
    expect(undos).toBe(3);
    expect(store.size).toBe(2);
  });

  it("emits undo/redo events with the affected entities", () => {
    const { store, events } = setup();
    store.transact("Add", (tx) => tx.put(box("a")));
    store.undo();
    store.redo();
    expect(events.slice(-2).map((e) => [e.source, e.changes.map((c) => c.id)])).toEqual([
      ["undo", ["a"]],
      ["redo", ["a"]],
    ]);
  });
});

describe("DocStore merging", () => {
  function clocked() {
    let t = 0;
    const store = new DocStore<E>({ now: () => t, mergeWindowMs: 1000 });
    store.transact("Add", (tx) => tx.put(box("a", 0)));
    return { store, advance: (ms: number) => (t += ms) };
  }

  it("merges same-key commits within the window into one undo step", () => {
    const { store, advance } = clocked();
    for (let x = 1; x <= 3; x++) {
      advance(200);
      store.transact("Nudge", (tx) => tx.update("a", { x }), { mergeKey: "nudge:a" });
    }
    expect(store.get("a")).toEqual(box("a", 3));
    store.undo();
    expect(store.get("a")).toEqual(box("a", 0));
    expect(store.undoLabel).toBe("Add");
  });

  it("does not merge after the window passes, or across different keys", () => {
    const { store, advance } = clocked();
    store.transact("Nudge", (tx) => tx.update("a", { x: 1 }), { mergeKey: "nudge:a" });
    advance(1500);
    store.transact("Nudge", (tx) => tx.update("a", { x: 2 }), { mergeKey: "nudge:a" });
    store.transact("Colour", (tx) => tx.update("a", { x: 3 }), { mergeKey: "color:a" });
    store.undo();
    expect(store.get("a")).toEqual(box("a", 2));
    store.undo();
    expect(store.get("a")).toEqual(box("a", 1));
  });

  it("drops the step entirely when merged edits cancel out", () => {
    const { store } = clocked();
    store.transact("Nudge", (tx) => tx.update("a", { x: 5 }), { mergeKey: "k" });
    store.transact("Nudge", (tx) => tx.update("a", { x: 0 }), { mergeKey: "k" });
    expect(store.undoLabel).toBe("Add");
  });

  it("never merges into a command that was undone and replaced", () => {
    const { store } = clocked();
    store.transact("Nudge", (tx) => tx.update("a", { x: 1 }), { mergeKey: "k" });
    store.undo();
    store.transact("Nudge", (tx) => tx.update("a", { x: 2 }), { mergeKey: "k" });
    store.undo();
    expect(store.get("a")).toEqual(box("a", 0));
  });
});

describe("DocStore load", () => {
  it("replaces the document, clears history and reports removed and added entities", () => {
    const { store, events } = setup();
    store.transact("Add", (tx) => tx.put(box("old")));
    const listener = vi.fn();
    store.subscribe(listener);
    store.load([box("new", 7)]);

    expect(store.all()).toEqual([box("new", 7)]);
    expect(store.canUndo).toBe(false);
    const last = events.at(-1)!;
    expect(last.source).toBe("load");
    expect(last.changes.map((c) => [c.id, c.before !== undefined, c.after !== undefined]).sort()).toEqual([
      ["new", false, true],
      ["old", true, false],
    ]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("bumps the version on every change", () => {
    const { store } = setup();
    const v0 = store.version;
    store.transact("Add", (tx) => tx.put(box("a")));
    expect(store.version).toBeGreaterThan(v0);
  });
});
