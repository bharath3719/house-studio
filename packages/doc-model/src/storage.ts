/** Minimal async key-value storage used for autosave. */
export interface KeyValueStorage {
  readonly name: string;
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    name: "memory",
    read: async (key) => data.get(key) ?? null,
    write: async (key, value) => void data.set(key, value),
    remove: async (key) => void data.delete(key),
  };
}

const toFileName = (key: string) => key.replace(/[^a-zA-Z0-9._-]/g, "_");

/** Origin Private File System storage. Returns null where OPFS writing is not supported. */
export function opfsStorage(): KeyValueStorage | null {
  const supported =
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function" &&
    typeof FileSystemFileHandle !== "undefined" &&
    "createWritable" in FileSystemFileHandle.prototype;
  if (!supported) return null;

  const dir = () => navigator.storage.getDirectory();
  return {
    name: "opfs",
    async read(key) {
      try {
        const handle = await (await dir()).getFileHandle(toFileName(key));
        return await (await handle.getFile()).text();
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError") return null;
        throw error;
      }
    },
    async write(key, value) {
      const handle = await (await dir()).getFileHandle(toFileName(key), { create: true });
      const writable = await handle.createWritable();
      await writable.write(value);
      await writable.close();
    },
    async remove(key) {
      try {
        await (await dir()).removeEntry(toFileName(key));
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
      }
    },
  };
}

export function localStorageStorage(prefix = ""): KeyValueStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const probe = `${prefix}__probe__`;
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
  } catch {
    return null;
  }
  return {
    name: "localStorage",
    read: async (key) => localStorage.getItem(prefix + key),
    write: async (key, value) => localStorage.setItem(prefix + key, value),
    remove: async (key) => localStorage.removeItem(prefix + key),
  };
}

/** OPFS if available, then localStorage, then in-memory (lost on reload). */
export function bestAvailableStorage(prefix = ""): KeyValueStorage {
  return opfsStorage() ?? localStorageStorage(prefix) ?? memoryStorage();
}
