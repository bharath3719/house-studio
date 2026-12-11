import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so typed lengths and readouts are stable.
  await setUnits(page, "metric");
}

async function viewportCenter(page: Page) {
  const box = await page.getByTestId("viewport").locator("canvas").boundingBox();
  if (!box) throw new Error("Viewport canvas not visible");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Starts the wall tool at the viewport centre, then types each segment (`length<angle`) + Enter. */
async function drawWalls(page: Page, segments: string[]) {
  await page.keyboard.press("l");
  const center = await viewportCenter(page);
  await page.mouse.click(center.x, center.y);
  for (const segment of segments) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
}

test("M1 walls: draw a closed room with typed lengths, undo/redo, and it survives a reload", async ({
  page,
}) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  await expect(count).toHaveText("0 objects");

  // Returning to the first corner closes the room and finishes the chain.
  await drawWalls(page, ["5000<0", "4000<90", "5000<180", "4000<270"]);
  await expect(count).toHaveText("4 objects");
  await expect(page.getByRole("button", { name: "Undo Draw 4 walls" })).toBeEnabled();

  // The whole chain is one undo step.
  await page.keyboard.press("Control+z");
  await expect(count).toHaveText("0 objects");
  await page.keyboard.press("Control+Shift+z");
  await expect(count).toHaveText("4 objects");

  await page.keyboard.press("v");
  await page.keyboard.press("Control+a");
  await expect(page.getByTestId("walls-total-length")).toHaveText("18000 mm");

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("4 objects");
});

test("typed entry shows while typing, rejects nonsense, and Backspace removes the last corner", async ({
  page,
}) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  await drawWalls(page, ["3000<0"]);

  await page.keyboard.type("2.5m");
  await expect(page.getByTestId("draw-entry")).toHaveText("2.5m");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("draw-entry")).toHaveCount(0);

  await page.keyboard.type("12<");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("draw-entry")).toHaveClass(/is-invalid/);
  await page.keyboard.press("Escape"); // clears the entry, keeps drawing
  await expect(page.getByTestId("draw-entry")).toHaveCount(0);

  await page.keyboard.type("2000<90");
  await page.keyboard.press("Enter");
  // Two placed walls plus the one following the pointer.
  await expect(count).toHaveText("3 objects");
  await page.keyboard.press("Backspace"); // removes the 2000 wall's corner
  await page.keyboard.press("Escape"); // finishes, keeping the first wall
  await expect(count).toHaveText("1 object");
  await expect(page.getByRole("button", { name: "Undo Draw wall" })).toBeEnabled();
});

test("wall inspector edits length, thickness and height as undoable steps", async ({ page }) => {
  await openEditor(page);
  await drawWalls(page, ["3000<0"]);
  await page.keyboard.press("Escape"); // finish the chain
  await page.keyboard.press("Escape"); // leave the wall tool
  await page.keyboard.press("Control+a");

  const length = page.getByTestId("wall-length");
  await expect(length).toHaveValue("3000 mm");
  await expect(page.getByTestId("wall-angle")).toHaveValue("0°");

  await length.fill("4.5m");
  await length.press("Enter");
  await expect(length).toHaveValue("4500 mm");

  const thickness = page.getByTestId("wall-thickness");
  await thickness.fill("10cm");
  await thickness.press("Enter");
  await expect(thickness).toHaveValue("100 mm");

  const height = page.getByTestId("wall-height");
  await height.fill("nonsense");
  await height.press("Enter");
  await expect(height).toHaveAttribute("aria-invalid", "true");
  await height.press("Escape");
  await expect(height).toHaveValue("2700 mm");

  await page.getByRole("radio", { name: "Left" }).click();
  await expect(page.getByRole("radio", { name: "Left" })).toHaveAttribute("aria-checked", "true");

  await page.keyboard.press("Control+z"); // justification
  await page.keyboard.press("Control+z"); // thickness
  await expect(thickness).toHaveValue("200 mm");
  await page.keyboard.press("Control+z"); // length
  await expect(length).toHaveValue("3000 mm");
});

test("new-wall settings apply to walls drawn next", async ({ page }) => {
  await openEditor(page);
  await page.keyboard.press("l");
  const thickness = page.getByTestId("tool-wall-thickness");
  await thickness.fill("300");
  await thickness.press("Enter");
  await expect(thickness).toHaveValue("300 mm");

  const center = await viewportCenter(page);
  await page.mouse.click(center.x, center.y);
  await page.keyboard.type("2000<0");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+a");
  await expect(page.getByTestId("wall-thickness")).toHaveValue("300 mm");
  await expect(page.getByTestId("wall-length")).toHaveValue("2000 mm");
});
