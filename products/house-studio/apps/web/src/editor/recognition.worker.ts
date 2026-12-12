import { recognizePicture, type Recognition, type RecognitionOptions } from "./recognition";

interface Input {
  readonly luminance: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly options: RecognitionOptions;
}

/** The worker's side of its global scope. */
const scope = globalThis as unknown as {
  onmessage: ((e: MessageEvent<Input>) => void) | null;
  postMessage(message: Recognition): void;
};

/** Floor-plan recognition off the main thread (ADR 0015): a picture in, what was found in it out. */
scope.onmessage = (e) => {
  const { luminance, width, height, options } = e.data;
  scope.postMessage(recognizePicture(luminance, width, height, options));
};
