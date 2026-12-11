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

/** Starts the wall tool at the viewport centre (the model origin), then types each segment + Enter. */
async function drawWalls(page: Page, segments: string[]) {
  await page.keyboard.press("l");
  const center = await viewportCenter(page);
  await page.mouse.click(center.x, center.y);
  for (const segment of segments) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
}

/** Where a model point (mm, Z-up) is on screen right now. */
async function at(page: Page, x: number, y: number, z: number) {
  return page.evaluate(
    ([px, py, pz]) =>
      (
        window as unknown as {
          houseStudioTest: { toScreen: (x: number, y: number, z: number) => { x: number; y: number } };
        }
      ).houseStudioTest.toScreen(px!, py!, pz!),
    [x, y, z],
  );
}

async function clickAt(page: Page, x: number, y: number, z: number) {
  const p = await at(page, x, y, z);
  await page.mouse.click(p.x, p.y);
}

// The camera looks from -Y, so a wall drawn along +X from the origin shows its right face
// (y = -100 for the default 200 mm wall) to the viewer.

test("M1 openings: place a door and a window, edit them by their gaps, and they follow the wall", async ({
  page,
}) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  await drawWalls(page, ["5000<0", "4000<90", "5000<180", "4000<270"]);
  await expect(count).toHaveText("4 objects");
  await page.keyboard.press("v");
  await page.keyboard.press("f");

  // The outer face of the first wall runs corner to corner from x = -100 to 5100.
  // A door wanted at 1500: its gap from the nearer corner rounds to 1150, which it already is.
  await page.keyboard.press("o");
  await clickAt(page, 1500, -100, 1200);
  await expect(count).toHaveText("5 objects");

  // A window wanted at 3800: 700 from the far corner (nearer than the door), already round.
  await page.keyboard.press("n");
  await clickAt(page, 3800, -100, 1500);
  await expect(count).toHaveText("6 objects");

  await page.keyboard.press("v");
  await clickAt(page, 3800, -100, 1500);
  const left = page.getByTestId("opening-gap-left");
  const right = page.getByTestId("opening-gap-right");
  await expect(page.getByTestId("opening-name")).toHaveValue("Window 1");
  await expect(left).toHaveValue("1250 mm");
  await expect(right).toHaveValue("700 mm");

  await clickAt(page, 1500, -100, 1000);
  await expect(page.getByTestId("opening-name")).toHaveValue("Door 1");
  await expect(left).toHaveValue("1150 mm");
  await expect(right).toHaveValue("1250 mm");

  // Typing a gap moves the door; the other gap takes up the difference.
  await left.fill("600");
  await left.press("Enter");
  await expect(left).toHaveValue("600 mm");
  await expect(right).toHaveValue("1800 mm");

  // Resizing keeps the centre.
  const width = page.getByTestId("opening-width");
  await width.fill("1000");
  await width.press("Enter");
  await expect(width).toHaveValue("1000 mm");
  await expect(left).toHaveValue("550 mm");
  await expect(right).toHaveValue("1750 mm");

  // Too wide for the room between the corner and the window: rejected, nothing changes.
  await width.fill("4000");
  await width.press("Enter");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await width.press("Escape");
  await expect(width).toHaveValue("1000 mm");

  // Shortening the wall: the window keeps its place from the wall's start until it no longer
  // fits, then moves back the least it must. The far corner turns slanted (the side wall's other
  // end stays put), leaving 166.2 mm along the outer face once 10 mm clears the inner corner.
  await clickAt(page, 2600, -100, 1200);
  const length = page.getByTestId("wall-length");
  await length.fill("4000");
  await length.press("Enter");
  await expect(length).toHaveValue("4000 mm");
  await clickAt(page, 3300, -100, 1500);
  await expect(page.getByTestId("opening-name")).toHaveValue("Window 1");
  await expect(right).toHaveValue("166.2 mm");
  await expect(page.getByTestId("opening-conflict")).toHaveCount(0);

  // One undo step puts the wall and the window back.
  await page.getByRole("button", { name: "Undo Change wall length" }).click();
  await clickAt(page, 3800, -100, 1500);
  await expect(right).toHaveValue("700 mm");

  // Deleting a wall deletes what it hosts, as one step.
  await clickAt(page, 2600, -100, 1200);
  await expect(length).toHaveValue("5000 mm");
  await page.keyboard.press("Delete");
  await expect(count).toHaveText("3 objects");
  await page.keyboard.press("Control+z");
  await expect(count).toHaveText("6 objects");

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("6 objects");
  await expect(page.getByTestId("door-count")).toHaveText("1");
  await expect(page.getByTestId("window-count")).toHaveText("1");
});

test("door tool: type presets, a typed distance, and dragging a door along its wall", async ({ page }) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  await drawWalls(page, ["5000<0"]);
  await page.keyboard.press("Escape"); // finish the chain
  await expect(count).toHaveText("1 object");
  await page.keyboard.press("v");
  await page.keyboard.press("f");

  // Picking a type loads its standard size.
  await page.keyboard.press("o");
  await page
    .getByTestId("tool-opening-type")
    .getByRole("radio", { name: /^Double door/ })
    .click();
  const toolWidth = page.getByTestId("tool-opening-width");
  await expect(toolWidth).toHaveValue("1500 mm");
  await toolWidth.fill("wide");
  await toolWidth.press("Enter");
  await expect(toolWidth).toHaveAttribute("aria-invalid", "true");
  await toolWidth.press("Escape");
  await expect(toolWidth).toHaveValue("1500 mm");
  await toolWidth.blur();

  // Hover the wall, then type the distance from the nearer end.
  const hover = await at(page, 1000, -100, 1000);
  await page.mouse.move(hover.x, hover.y);
  await expect(page.getByTestId("gap-dimension").first()).toBeVisible();
  await page.keyboard.type("300");
  await expect(page.getByTestId("draw-entry")).toHaveText("300");
  await page.keyboard.press("Enter");
  await expect(count).toHaveText("2 objects");

  // The door's centre is 300 + 1500 / 2 = 1050 from the wall's start.
  await page.keyboard.press("v");
  await clickAt(page, 1050, -100, 1000);
  const left = page.getByTestId("opening-gap-left");
  const right = page.getByTestId("opening-gap-right");
  await expect(page.getByTestId("opening-name")).toHaveValue("Door 1");
  await expect(page.getByTestId("opening-width")).toHaveValue("1500 mm");
  await expect(left).toHaveValue("300 mm");
  await expect(right).toHaveValue("3200 mm");

  // Drag it to about 3300: it snaps to a whole 50 mm gap from the nearer (far) end, ~950.
  const from = await at(page, 1050, -100, 1000);
  const to = await at(page, 3300, -100, 1000);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect(right).not.toHaveValue("3200 mm");
  const gap = Number.parseFloat(await right.inputValue());
  expect(gap % 50).toBe(0);
  expect(gap).toBeGreaterThanOrEqual(850);
  expect(gap).toBeLessThanOrEqual(1050);
  await expect(page.getByRole("button", { name: "Undo Move door" })).toBeEnabled();
});
