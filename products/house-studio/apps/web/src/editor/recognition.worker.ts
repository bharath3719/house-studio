import { readPicture, type PictureInput, type PictureReading } from "./pictureReading";

/** The worker's side of its global scope. */
const scope = globalThis as unknown as {
  onmessage: ((e: MessageEvent<PictureInput>) => void) | null;
  postMessage(message: PictureReading): void;
};

/**
 * Floor-plan recognition off the main thread (ADR 0015, 0016): a picture in; its room names, its scale if it
 * wasn't set, and its walls, doors and windows out.
 */
scope.onmessage = (e) => scope.postMessage(readPicture(e.data));
