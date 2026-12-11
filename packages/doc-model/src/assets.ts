/**
 * Binary files a document refers to (imported images, models), kept beside the document rather than
 * in it, and named by the SHA-256 of their bytes. Assets never change, so a reference is just the id,
 * undo never touches them, and importing one file twice keeps one copy. See ADR 0010.
 */
export interface AssetStore {
  /** "opfs" when assets survive a reload, "memory" when they don't. */
  readonly name: string;
  /** Stores bytes (if not already there) and returns their id. */
  put(bytes: Uint8Array): Promise<string>;
  /** The bytes of an asset, or null if this store doesn't have it. */
  get(id: string): Promise<Uint8Array | null>;
  has(id: string): Promise<boolean>;
  /** Every stored asset. */
  ids(): Promise<string[]>;
  /** When an asset was written, ms since the epoch, or null if unknown or missing. */
  writtenAt(id: string): Promise<number | null>;
  delete(id: string): Promise<void>;
}

/** An asset id: 64 lowercase hex characters. */
export const isAssetId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{64}$/.test(id);

/** The id an asset gets: the SHA-256 of its bytes in lowercase hex. */
export async function assetId(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Where a store keeps its bytes. */
interface AssetBackend {
  readonly name: string;
  read(id: string): Promise<Uint8Array | null>;
  write(id: string, bytes: Uint8Array): Promise<void>;
  list(): Promise<string[]>;
  writtenAt(id: string): Promise<number | null>;
  remove(id: string): Promise<void>;
}

/**
 * An asset store over a backend, with every asset read or written kept in memory, so the same picture
 * isn't read twice in a session.
 */
function cachedStore(backend: AssetBackend): AssetStore {
  const cache = new Map<string, Uint8Array>();
  const written = new Map<string, number>();
  return {
    name: backend.name,
    async put(bytes) {
      const id = await assetId(bytes);
      if (!cache.has(id)) {
        const copy = new Uint8Array(bytes);
        if ((await backend.read(id)) === null) {
          await backend.write(id, copy);
          written.set(id, Date.now());
        }
        cache.set(id, copy);
      }
      return id;
    },
    async get(id) {
      const cached = cache.get(id);
      if (cached) return cached;
      if (!isAssetId(id)) return null;
      const bytes = await backend.read(id);
      if (bytes) cache.set(id, bytes);
      return bytes;
    },
    async has(id) {
      return cache.has(id) || (isAssetId(id) && (await backend.read(id)) !== null);
    },
    async ids() {
      return [...new Set([...cache.keys(), ...(await backend.list())])].filter(isAssetId);
    },
    async writtenAt(id) {
      return written.get(id) ?? (await backend.writtenAt(id));
    },
    async delete(id) {
      cache.delete(id);
      written.delete(id);
      await backend.remove(id);
    },
  };
}

/** Assets in memory only: lost on reload. */
export function memoryAssetStore(): AssetStore {
  const files = new Map<string, { bytes: Uint8Array; at: number }>();
  return cachedStore({
    name: "memory",
    read: async (id) => files.get(id)?.bytes ?? null,
    write: async (id, bytes) => void files.set(id, { bytes, at: Date.now() }),
    list: async () => [...files.keys()],
    writtenAt: async (id) => files.get(id)?.at ?? null,
    remove: async (id) => void files.delete(id),
  });
}

const notFound = (error: unknown) =>
  error instanceof DOMException && (error.name === "NotFoundError" || error.name === "TypeMismatchError");

/**
 * Assets as files in a directory of the Origin Private File System (`assets/` by default).
 * Returns null where OPFS writing isn't supported.
 */
export function opfsAssetStore(directory = "assets"): AssetStore | null {
  const supported =
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function" &&
    typeof FileSystemFileHandle !== "undefined" &&
    "createWritable" in FileSystemFileHandle.prototype;
  if (!supported) return null;

  const dir = async () =>
    (await navigator.storage.getDirectory()).getDirectoryHandle(directory, { create: true });
  const file = async (id: string): Promise<File | null> => {
    try {
      return await (await (await dir()).getFileHandle(id)).getFile();
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  };
  return cachedStore({
    name: "opfs",
    async read(id) {
      const found = await file(id);
      return found ? new Uint8Array(await found.arrayBuffer()) : null;
    },
    async write(id, bytes) {
      const handle = await (await dir()).getFileHandle(id, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(bytes));
      await writable.close();
    },
    async list() {
      const names: string[] = [];
      // `keys()` on directory handles isn't in TypeScript's DOM lib yet.
      const handle = (await dir()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
      for await (const name of handle.keys()) names.push(name);
      return names;
    },
    async writtenAt(id) {
      return (await file(id))?.lastModified ?? null;
    },
    async remove(id) {
      try {
        await (await dir()).removeEntry(id);
      } catch (error) {
        if (!notFound(error)) throw error;
      }
    },
  });
}

/** OPFS if the browser can write it, otherwise memory (assets last until reload). */
export function bestAssetStore(directory = "assets"): AssetStore {
  return opfsAssetStore(directory) ?? memoryAssetStore();
}

/**
 * Deletes stored assets that aren't in `keep` and were written more than `minAgeMs` ago, so a file
 * another tab has just imported survives. Returns the ids deleted.
 */
export async function collectAssets(
  store: AssetStore,
  keep: ReadonlySet<string>,
  minAgeMs: number,
  now = Date.now(),
): Promise<string[]> {
  const deleted: string[] = [];
  for (const id of await store.ids()) {
    if (keep.has(id)) continue;
    const at = await store.writtenAt(id);
    if (at !== null && now - at < minAgeMs) continue;
    await store.delete(id);
    deleted.push(id);
  }
  return deleted;
}
