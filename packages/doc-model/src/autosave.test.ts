import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startAutosave, type SaveState } from "./autosave";
import { memoryStorage, type KeyValueStorage } from "./storage";
import { DocStore } from "./store";
import type { Entity } from "./types";

interface Box extends Entity {
  kind: "Box";
  x: number;
}

function setup(storage: KeyValueStorage = memoryStorage()) {
  const store = new DocStore<Box>();
  const states: SaveState[] = [];
  const serializeSpy = vi.fn(() => JSON.stringify(store.all()));
  const autosave = startAutosave(store, {
    storage,
    key: "doc",
    serialize: serializeSpy,
    delayMs: 100,
    onStateChange: (s) => states.push(s),
  });
  return { store, storage, autosave, states, serializeSpy };
}

describe("startAutosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves after the debounce delay following a commit", async () => {
    const { store, storage, states } = setup();
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", x: 1 }));
    expect(states).toEqual(["pending"]);
    expect(await storage.read("doc")).toBeNull();

    await vi.advanceTimersByTimeAsync(100);
    expect(JSON.parse((await storage.read("doc"))!)).toEqual([{ id: "a", kind: "Box", x: 1 }]);
    expect(states).toEqual(["pending", "saving", "saved"]);
  });

  it("does not save live (uncommitted) edits", async () => {
    const { store, serializeSpy } = setup();
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", x: 0 }));
    await vi.advanceTimersByTimeAsync(100);
    serializeSpy.mockClear();

    const tx = store.begin("Drag");
    tx.update("a", { x: 5 });
    await vi.advanceTimersByTimeAsync(500);
    expect(serializeSpy).not.toHaveBeenCalled();
    tx.commit();
    await vi.advanceTimersByTimeAsync(100);
    expect(serializeSpy).toHaveBeenCalledTimes(1);
  });

  it("coalesces rapid commits into one write", async () => {
    const { store, serializeSpy } = setup();
    for (let i = 0; i < 5; i++)
      store.transact(`Add ${i}`, (tx) => tx.put({ id: `b${i}`, kind: "Box", x: i }));
    await vi.advanceTimersByTimeAsync(100);
    expect(serializeSpy).toHaveBeenCalledTimes(1);
  });

  it("saves after undo and redo", async () => {
    const { store, serializeSpy } = setup();
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", x: 0 }));
    await vi.advanceTimersByTimeAsync(100);
    store.undo();
    await vi.advanceTimersByTimeAsync(100);
    store.redo();
    await vi.advanceTimersByTimeAsync(100);
    expect(serializeSpy).toHaveBeenCalledTimes(3);
  });

  it("flush writes immediately", async () => {
    const { store, storage, autosave } = setup();
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", x: 0 }));
    await autosave.flush();
    expect(await storage.read("doc")).not.toBeNull();
    expect(autosave.state).toBe("saved");
  });

  it("reports errors and retries on the next change", async () => {
    const failing = memoryStorage();
    const write = vi.spyOn(failing, "write").mockRejectedValueOnce(new Error("disk full"));
    const { store, states } = setup(failing);
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", x: 0 }));
    await vi.advanceTimersByTimeAsync(100);
    expect(states.at(-1)).toBe("error");

    store.transact("Move", (tx) => tx.update("a", { x: 1 }));
    await vi.advanceTimersByTimeAsync(100);
    expect(states.at(-1)).toBe("saved");
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("stop() ends saving", async () => {
    const { store, autosave, serializeSpy } = setup();
    autosave.stop();
    store.transact("Add", (tx) => tx.put({ id: "a", kind: "Box", x: 0 }));
    await vi.advanceTimersByTimeAsync(500);
    expect(serializeSpy).not.toHaveBeenCalled();
  });
});
