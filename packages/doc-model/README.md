# @keystone/doc-model

The document layer every product builds on: a flat map of immutable entities, transactions, undo/redo, change events, versioned serialization, and autosave.

```ts
import { DocStore, startAutosave, bestAvailableStorage, serialize, parseDocument } from "@keystone/doc-model";

const store = new DocStore<MyEntity>();

// One undo step, applied live while it runs (good for drags).
const tx = store.begin("Move");
tx.update(id, { position: [x, y, 0] });
tx.commit(); // or tx.cancel()

// Shorthand
store.transact("Add block", (tx) => tx.put(block));

store.undo();
store.redo();
store.subscribe((event) => {
  /* event.source: live | commit | cancel | undo | redo | load */
});
```

## Design notes

- **Flat and ID-keyed.** No array-index references, so the same layout maps cleanly onto a CRDT (Yjs) later.
- **Immutable entities.** Stored entities are deep-frozen; every edit replaces the object.
- **Net-change commands.** A transaction that touches an entity 100 times records one before/after pair. A transaction with no net change records nothing.
- **Autosave** writes only committed states (never mid-drag), debounced, with writes serialized. Storage: OPFS → localStorage → memory.
- **Migrations.** `parseDocument` validates the format and upgrades older schema versions step by step.
