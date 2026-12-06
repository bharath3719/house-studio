import { expect, test, type Page } from "@playwright/test";

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
}

async function viewportCenter(page: Page) {
  const box = await page.getByTestId("viewport").locator("canvas").boundingBox();
  if (!box) throw new Error("Viewport canvas not visible");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function placeBlockAtCenter(page: Page) {
  await page.getByRole("button", { name: "Block", exact: true }).click();
  const center = await viewportCenter(page);
  await page.mouse.click(center.x, center.y);
  return center;
}

test("M0 demo: place a block, move it, undo/redo, and it survives a reload", async ({ page }) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  await expect(count).toHaveText("0 objects");

  const center = await placeBlockAtCenter(page);
  await expect(count).toHaveText("1 object");

  const x = page.getByTestId("block-x");
  const placedAt = await x.inputValue();

  // Drag the block sideways with the Select tool.
  await page.keyboard.press("v");
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 60, center.y, { steps: 8 });
  await page.mouse.move(center.x + 140, center.y, { steps: 8 });
  await page.mouse.up();
  await expect(x).not.toHaveValue(placedAt);
  const movedTo = await x.inputValue();

  await page.keyboard.press("Control+z");
  await expect(x).toHaveValue(placedAt);
  await page.keyboard.press("Control+Shift+z");
  await expect(x).toHaveValue(movedTo);

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("1 object");

  // The restored block is framed in view: clicking the centre selects it.
  const restoredCenter = await viewportCenter(page);
  await page.mouse.click(restoredCenter.x, restoredCenter.y);
  await expect(page.getByTestId("block-x")).toHaveValue(movedTo);
});

test("delete is undoable", async ({ page }) => {
  await openEditor(page);
  await placeBlockAtCenter(page);
  const count = page.getByTestId("entity-count");
  await expect(count).toHaveText("1 object");

  await page.keyboard.press("Delete");
  await expect(count).toHaveText("0 objects");
  await page.keyboard.press("Control+z");
  await expect(count).toHaveText("1 object");
});

test("inspector edits accept any unit, reject nonsense, and follow the unit switch", async ({ page }) => {
  await openEditor(page);
  // The default follows the browser locale; pin it so the assertions are stable.
  await page.getByRole("radio", { name: "m", exact: true }).click();
  await placeBlockAtCenter(page);

  const width = page.getByTestId("block-width");
  await width.fill("2.4m");
  await width.press("Enter");
  await expect(width).toHaveValue("2400 mm");

  await width.fill("banana");
  await width.press("Enter");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await width.press("Escape");
  await expect(width).toHaveValue("2400 mm");

  await page.getByRole("radio", { name: "ft", exact: true }).click();
  await expect(width).toHaveValue(`7' 10 1/2"`);
});
