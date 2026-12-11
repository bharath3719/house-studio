import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

type TestHook = {
  houseStudioTest: {
    toScreen: (x: number, y: number, z: number) => { x: number; y: number };
    toPlan: (x: number, y: number) => { x: number; y: number };
  };
};

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so typed lengths and readouts are stable.
  await setUnits(page, "metric");
}

async function showView(page: Page, name: "Plan" | "3D" | "Split") {
  await page.getByRole("radio", { name, exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute(
    "data-view",
    name === "3D" ? "3d" : name.toLowerCase(),
  );
}

/** Where a plan point (mm) is on screen in the plan view right now. */
async function onPlan(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
}

async function clickPlan(page: Page, x: number, y: number) {
  const p = await onPlan(page, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Clicks a model point (mm, Z-up) in the 3D view. */
async function clickScene(page: Page, x: number, y: number, z: number) {
  const p = await page.evaluate(
    ([px, py, pz]) => (window as unknown as TestHook).houseStudioTest.toScreen(px!, py!, pz!),
    [x, y, z],
  );
  await page.mouse.click(p.x, p.y);
}

async function dragPlan(page: Page, from: [number, number], to: [number, number]) {
  const a = await onPlan(page, ...from);
  const b = await onPlan(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
}

/** Draws a 5 × 4 m room from the origin in the plan, by typed lengths. */
async function drawRoom(page: Page) {
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of ["5000<0", "4000<90", "5000<180", "4000<270"]) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByTestId("entity-count")).toHaveText("4 objects");
  await page.keyboard.press("v");
}

test("M1 plan view: draw, place doors and windows, and select in the plan, in step with 3D", async ({
  page,
}) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  await showView(page, "Plan");
  await expect(page.getByTestId("scene-view")).toBeHidden();
  await expect(page.getByTestId("plan-canvas")).toBeVisible();

  await drawRoom(page);
  // Walls cut at 1.2 m are filled; the room they enclose is labelled.
  await expect(page.getByTestId("plan-wall")).toHaveCount(1);
  await expect(page.getByTestId("plan-room")).toHaveCount(1);
  await expect(page.getByTestId("plan-view").getByText("Room 1")).toBeVisible();

  // A door shows its swing; a window its glass, in the plan.
  await page.keyboard.press("o");
  await clickPlan(page, 1500, 0);
  await expect(count).toHaveText("5 objects");
  await expect(page.getByTestId("plan-swing")).toHaveCount(1);
  await page.keyboard.press("n");
  await clickPlan(page, 3800, 4000);
  await expect(count).toHaveText("6 objects");
  await expect(page.getByTestId("plan-glass")).toHaveCount(1);

  // Selecting in the plan: a wall by its body, then a door.
  await page.keyboard.press("v");
  await expect(page.getByTestId("door-count")).toHaveText("1");
  await expect(page.getByTestId("window-count")).toHaveText("1");
  await clickPlan(page, 5000, 2000);
  await expect(page.getByTestId("wall-length")).toHaveValue("4000 mm");
  await clickPlan(page, 1500, 0);
  await expect(page.getByTestId("opening-name")).toHaveValue("Door 1");

  // Editing in the inspector redraws the plan: the door gets wider, the gap in the wall too.
  const width = page.getByTestId("opening-width");
  await width.fill("1200");
  await width.press("Enter");
  await expect(width).toHaveValue("1200 mm");

  // Split view: both at once, the 3D view where the plan was.
  await showView(page, "Split");
  await expect(page.getByTestId("scene-view")).toBeVisible();
  await expect(page.getByTestId("plan-view")).toBeVisible();
  const scene = await page.getByTestId("scene-view").boundingBox();
  const plan = await page.getByTestId("plan-view").boundingBox();
  expect(scene && plan && scene.x + scene.width <= plan.x + 1).toBe(true);
  // Clicking a wall in 3D (low on its face, clear of the room's label) selects it in the plan too.
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  await clickScene(page, 4200, -100, 600);
  await expect(page.getByTestId("wall-length")).toHaveValue("5000 mm");
  await expect(page.locator(".plan__highlight.is-selected")).toHaveCount(1);

  // Wheel zoom about the pointer: the point under it stays put while others move.
  const before = await onPlan(page, 0, 0);
  const centre = await onPlan(page, 2500, 2000);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await onPlan(page, 0, 0)).x).toBeLessThan(before.x - 20);
  const after = await onPlan(page, 2500, 2000);
  expect(Math.abs(after.x - centre.x)).toBeLessThan(2);

  // The view choice is a preference: it survives a reload, and so does the drawing.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "split");
  await expect(count).toHaveText("6 objects");
  await page.keyboard.press("p");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");
});

test("M1 dimensions: measure corner to corner, follow the walls, undo, delete", async ({ page }) => {
  await openEditor(page);
  await showView(page, "Plan");
  await drawRoom(page);
  const labels = page.getByTestId("dimension-label");

  // Three clicks: two outer corners, then where the line goes.
  await page.keyboard.press("m");
  await clickPlan(page, -100, -100);
  await clickPlan(page, 5100, -100);
  await expect(page.getByTestId("dimension-preview")).toHaveText("5200 mm");
  await clickPlan(page, 2500, -800);
  await expect(labels).toHaveText(["5200 mm"]);
  await expect(page.getByTestId("entity-count")).toHaveText("4 objects");

  // It is attached to the corners: moving the right-hand wall out 1 m stretches it.
  await page.keyboard.press("v");
  await dragPlan(page, [5000, 2000], [6000, 2000]);
  await expect(labels).toHaveText(["6200 mm"]);
  await page.keyboard.press("Control+z");
  await expect(labels).toHaveText(["5200 mm"]);

  // Select it by its value (drawn over the view, picked by the editor), read it, and delete it.
  const box = await labels.first().boundingBox();
  if (!box) throw new Error("Dimension value not visible");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("dimension-length")).toHaveText("5200 mm");
  await expect(page.getByTestId("dimension-attached")).toContainText("Both ends");
  await page.keyboard.press("Delete");
  await expect(labels).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(labels).toHaveText(["5200 mm"]);

  // Saved with the document.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(labels).toHaveText(["5200 mm"]);

  // Dimensions show in 3D too, and deleting the wall they measure deletes them.
  await showView(page, "3D");
  await expect(labels).toHaveText(["5200 mm"]);
  await page.keyboard.press("f");
  await clickScene(page, 4200, -100, 600);
  await expect(page.getByTestId("wall-length")).toHaveValue("5000 mm");
  await page.keyboard.press("Delete");
  await expect(labels).toHaveCount(0);
});
