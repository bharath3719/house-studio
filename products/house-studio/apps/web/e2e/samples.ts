import { expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The app's sample projects folder (ADR 0014). */
const SAMPLES = fileURLToPath(new URL("../src/samples/", import.meta.url));

export interface SampleOptions {
  /** The sample's id: its document is `<id>.json`. */
  readonly id: string;
  /** The project's name, as the sample's card shows it. */
  readonly name: string;
  /** Finishing touches that belong in the sample but not in the run that built it. */
  readonly prepare?: () => Promise<void>;
}

/**
 * With WRITE_SAMPLES set, names the project open in the editor and writes it as a sample's document: the
 * saved document, one entity a line so changes diff well. Without it, does nothing, so the runs that build
 * samples stay ordinary tests. Not a person's action. Thumbnails come after a build, from
 * `sample-thumbnails.spec.ts`.
 */
export async function writeSample(page: Page, { id, name, prepare }: SampleOptions): Promise<void> {
  if (!process.env.WRITE_SAMPLES) return;
  const field = page.getByTestId("project-name");
  await field.fill(name);
  await field.press("Enter");
  await field.press("Escape");
  await prepare?.();
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  const text = await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    return (await (await dir.getFileHandle("autosave.json")).getFile()).text();
  });
  const doc = JSON.parse(text) as { format: string; schemaVersion: number; entities: unknown[] };
  const entities = doc.entities.map((e) => JSON.stringify(e)).join(",\n");
  writeFileSync(
    `${SAMPLES}${id}.json`,
    `{"format":${JSON.stringify(doc.format)},"schemaVersion":${doc.schemaVersion},"entities":[\n${entities}\n]}\n`,
  );
}

/** Where a thumbnail's camera stands, from the 3D view's fit of the house (F) in a new browser. */
export interface ThumbnailCamera {
  /** Degrees the house turns under the camera, as a drag to the right turns it. */
  readonly turn: number;
  /** Degrees the camera rises, as a drag down raises it. */
  readonly raise: number;
  /** How near the camera comes, as a share of the fit's distance (below 1 is nearer). */
  readonly zoom: number;
}

/**
 * Writes `<id>.webp`, a 640 × 360 thumbnail of the sample open in the 3D view: turns the camera by drags on
 * empty space (OrbitControls turns 360° for a drag the view's height), fits the house, comes nearer with the
 * wheel (0.95 of the distance a 100 px notch), then shrinks a full HD render from the PNG export.
 */
export async function writeThumbnail(page: Page, id: string, camera: ThumbnailCamera): Promise<void> {
  const box = (await page.getByTestId("scene-view").boundingBox())!;
  const drag = async (dx: number, dy: number) => {
    const [x, y] = [box.x + box.width * 0.9, box.y + box.height * 0.1];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 10 });
    await page.mouse.up();
  };
  await drag((camera.turn / 360) * box.height, (camera.raise / 360) * box.height);
  await page.keyboard.press("f");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, (Math.log(camera.zoom) / Math.log(0.95)) * -100);

  // A download rather than the browser's save dialog.
  await page.evaluate(() =>
    Object.defineProperty(window, "showSaveFilePicker", {
      value: undefined,
      configurable: true,
      writable: true,
    }),
  );
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-format-png").click();
  await page.getByTestId("export-size").selectOption("hd");
  const download = page.waitForEvent("download");
  await page.getByTestId("export-run").click();
  const png = readFileSync((await (await download).path())!);
  await expect(page.getByTestId("export-dialog")).toBeHidden();
  const webp = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(640, 360);
    const context = canvas.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, 640, 360);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 });
    let out = "";
    for (const b of new Uint8Array(await blob.arrayBuffer())) out += String.fromCharCode(b);
    return btoa(out);
  }, png.toString("base64"));
  writeFileSync(`${SAMPLES}${id}.webp`, Buffer.from(webp, "base64"));
}
