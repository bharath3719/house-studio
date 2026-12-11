import { HSPROJ_EXTENSION, HSPROJ_MIME } from "./hsproj";

// File System Access API (Chromium). Not in TypeScript's DOM lib yet.
interface FilePickerType {
  description: string;
  accept: Record<string, string[]>;
}
interface PickerWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: FilePickerType[];
  }) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (options: {
    types: FilePickerType[];
    multiple: false;
  }) => Promise<FileSystemFileHandle[]>;
}

const TYPES: FilePickerType[] = [
  { description: "House Studio project", accept: { [HSPROJ_MIME]: [HSPROJ_EXTENSION] } },
];

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

export type SaveResult =
  { status: "saved"; handle: FileSystemFileHandle } | { status: "downloaded" } | { status: "cancelled" };

/**
 * Saves bytes to a file. Writes to `handle` if given; otherwise asks where to save
 * (File System Access API) or falls back to a download.
 */
export async function saveFile(
  bytes: Uint8Array,
  suggestedName: string,
  handle: FileSystemFileHandle | null,
): Promise<SaveResult> {
  const data = new Uint8Array(bytes);
  const picker = (window as PickerWindow).showSaveFilePicker;
  let target = handle;
  if (!target && picker) {
    try {
      target = await picker({ suggestedName, types: TYPES });
    } catch (error) {
      if (isAbort(error)) return { status: "cancelled" };
      throw error;
    }
  }
  if (target) {
    const writable = await target.createWritable();
    await writable.write(data);
    await writable.close();
    return { status: "saved", handle: target };
  }
  const url = URL.createObjectURL(new Blob([data], { type: HSPROJ_MIME }));
  const link = Object.assign(document.createElement("a"), { href: url, download: suggestedName });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { status: "downloaded" };
}

export interface OpenedFile {
  name: string;
  bytes: Uint8Array;
  handle: FileSystemFileHandle | null;
}

/** Asks the user for a project file. Resolves null if they cancel. */
export async function openFile(): Promise<OpenedFile | null> {
  const picker = (window as PickerWindow).showOpenFilePicker;
  if (picker) {
    try {
      const [handle] = await picker({ types: TYPES, multiple: false });
      if (!handle) return null;
      const file = await handle.getFile();
      return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), handle };
    } catch (error) {
      if (isAbort(error)) return null;
      throw error;
    }
  }
  const file = await new Promise<File | null>((resolve) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: HSPROJ_EXTENSION });
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
  return file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), handle: null } : null;
}

/** Asks the user for files of the `accept` kinds (an input's accept list). Resolves empty if they cancel. */
export function chooseFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept, multiple });
    input.addEventListener("change", () => resolve([...(input.files ?? [])]), { once: true });
    input.addEventListener("cancel", () => resolve([]), { once: true });
    input.click();
  });
}
