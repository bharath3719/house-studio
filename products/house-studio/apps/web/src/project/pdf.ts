import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

/**
 * PDF pages rendered to pictures with pdf.js, for underlays (ADR 0010). Loaded only when a PDF is
 * imported, so the editor never downloads pdf.js otherwise.
 */
GlobalWorkerOptions.workerSrc = workerUrl;

/** A page is rendered at up to this resolution… */
const PAGE_DPI = 300;
/** …and at most this many pixels on its longer side. */
const PAGE_MAX_PX = 6144;
/** mm per PDF point (1/72 inch). */
const MM_PER_POINT = 25.4 / 72;

export interface RenderedPage {
  /** PNG bytes. */
  bytes: Uint8Array;
  pixels: [number, number];
  /** mm of paper per pixel. */
  paper: number;
}

export interface PdfFile {
  readonly pageCount: number;
  /** A small picture of a page (1-based), as an object URL the caller revokes. */
  thumbnail(page: number, width: number): Promise<string>;
  render(page: number): Promise<RenderedPage>;
  close(): Promise<void>;
}

async function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the page"))),
      "image/png",
    ),
  );
}

async function draw(pdf: PDFDocumentProxy, number: number, scaleFor: (w: number, h: number) => number) {
  const page = await pdf.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: scaleFor(base.width, base.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  page.cleanup();
  return { canvas, base };
}

/** Opens a PDF's bytes. Throws for files pdf.js can't read (damaged or password-protected). */
export async function openPdf(bytes: Uint8Array): Promise<PdfFile> {
  // pdf.js takes ownership of the buffer it's given, so hand it a copy.
  const task = getDocument({ data: new Uint8Array(bytes) });
  const pdf = await task.promise;
  return {
    pageCount: pdf.numPages,
    async thumbnail(number, width) {
      const { canvas } = await draw(pdf, number, (w) => width / w);
      return URL.createObjectURL(await toPng(canvas));
    },
    async render(number) {
      const { canvas, base } = await draw(pdf, number, (w, h) =>
        Math.min(PAGE_DPI / 72, PAGE_MAX_PX / Math.max(w, h)),
      );
      const bytes = new Uint8Array(await (await toPng(canvas)).arrayBuffer());
      const pixels: [number, number] = [canvas.width, canvas.height];
      canvas.width = canvas.height = 0;
      return { bytes, pixels, paper: (base.width * MM_PER_POINT) / pixels[0] };
    },
    close: () => task.destroy(),
  };
}
