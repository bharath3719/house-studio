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

/** Where a plan point (mm) is in the plan view. */
async function planPoint(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
}

/** Where a model point (mm) is in the 3D view. */
async function screenPoint(page: Page, x: number, y: number, z: number) {
  return page.evaluate(
    ([px, py, pz]) => (window as unknown as TestHook).houseStudioTest.toScreen(px!, py!, pz!),
    [x, y, z],
  );
}

async function clickPlan(page: Page, x: number, y: number) {
  const p = await planPoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Holds a key down for a moment, as someone moving the view would. */
async function hold(page: Page, key: string, ms = 400) {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
  // Let the last frame land.
  await page.waitForTimeout(50);
}

test("Tool library: the rail expands to list every type, and picking one starts its tool", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");
  await expect(page.getByTestId("tool-library")).toHaveCount(0);

  // Expanded, the rail lists each tool with what it can place.
  await page.getByTestId("tool-rail-toggle").click();
  const library = page.getByTestId("tool-library");
  await expect(library).toBeVisible();
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-pressed", "true");
  for (const id of [
    "tool-type-wall-walltype-brick-cavity",
    "tool-type-door-door-double",
    "tool-type-window-window-fixed",
    "tool-type-roof-gable",
    "tool-type-stair-U",
  ]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }

  // A window type: the window tool, with that type chosen.
  await page.getByTestId("tool-type-window-window-fixed").click();
  await expect(page.getByTestId("tool-window")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("tool-type-window-window-fixed")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("tool-opening-type").getByRole("radio", { checked: true })).toContainText(
    "Fixed window",
  );

  // Roof and stair shapes.
  await page.getByTestId("tool-type-roof-gable").click();
  await expect(page.getByTestId("tool-roof")).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("radiogroup", { name: "New roof shape" }).getByRole("radio", { checked: true }),
  ).toHaveText("Gable");
  await page.getByTestId("tool-type-stair-U").click();
  await expect(page.getByTestId("tool-stair")).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("radiogroup", { name: "New stair shape" }).getByRole("radio", { checked: true }),
  ).toHaveText("U");
  // The type the tool would use stays marked once the tool changes.
  await page.getByTestId("tool-select").click();
  await expect(page.getByTestId("tool-type-stair-U")).toHaveClass(/is-current/);
  await expect(page.getByTestId("tool-type-stair-U")).toHaveAttribute("aria-pressed", "false");

  // A wall type, then drawing with it: the new wall has that type, and the list keeps its order once the
  // type is copied into the project.
  const wallTypes = () =>
    page
      .locator('[data-testid^="tool-type-wall-"]')
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("data-testid")));
  const order = await wallTypes();
  expect(order.length).toBeGreaterThanOrEqual(7);
  await page.getByTestId("tool-type-wall-walltype-brick-cavity").click();
  await expect(page.getByTestId("tool-wall")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("tool-wall-type")).toHaveValue("walltype-brick-cavity");
  await clickPlan(page, 0, 0);
  await page.keyboard.type("3000<0");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await expect(page.getByTestId("entity-count")).toHaveText("1 object");
  await clickPlan(page, 1500, 0);
  await expect(page.getByTestId("wall-type")).toHaveValue("walltype-brick-cavity");
  expect(await wallTypes()).toEqual(order);

  // A group folds away.
  await page.getByRole("button", { name: "Hide wall types" }).click();
  await expect(page.getByTestId("tool-type-wall-walltype-brick-cavity")).toHaveCount(0);
  await page.getByRole("button", { name: "Show wall types" }).click();
  await expect(page.getByTestId("tool-type-wall-walltype-brick-cavity")).toBeVisible();

  // Expanded or not is remembered in this browser.
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(page.getByTestId("tool-library")).toBeVisible();
  await page.getByTestId("tool-rail-toggle").click();
  await expect(page.getByTestId("tool-library")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(page.getByTestId("tool-library")).toHaveCount(0);
  await expect(page.getByTestId("tool-rail-toggle")).toBeVisible();
});

test("WASD moves the view in plan and 3D; Q and E go down and up; tools moved to L, O and T", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");

  // In plan, D moves the view east (the drawing slides left) and W north (it slides down).
  const start = await planPoint(page, 0, 0);
  await hold(page, "d");
  const east = await planPoint(page, 0, 0);
  expect(east.x).toBeLessThan(start.x - 20);
  expect(Math.abs(east.y - start.y)).toBeLessThan(1);
  await hold(page, "w");
  const north = await planPoint(page, 0, 0);
  expect(north.y).toBeGreaterThan(east.y + 20);
  expect(Math.abs(north.x - east.x)).toBeLessThan(1);
  await hold(page, "a");
  await hold(page, "s");
  const back = await planPoint(page, 0, 0);
  expect(back.x).toBeGreaterThan(north.x + 20);
  expect(back.y).toBeLessThan(north.y - 20);

  // Q goes down onto the plan (a metre gets longer on screen), E rises away from it.
  const metre = async () => {
    const [a, b] = [await planPoint(page, 0, 0), await planPoint(page, 1000, 0)];
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const before = await metre();
  await hold(page, "q");
  const closer = await metre();
  expect(closer).toBeGreaterThan(before * 1.1);
  await hold(page, "e");
  await hold(page, "e");
  expect(await metre()).toBeLessThan(closer / 1.1);

  // Typing in a field doesn't move the view.
  await page.getByTestId("tool-rail-toggle").click();
  await page.getByTestId("tool-type-wall-walltype-concrete").click();
  const field = page.getByTestId("tool-wall-height");
  const still = await planPoint(page, 0, 0);
  await field.click();
  await page.keyboard.down("d");
  await page.waitForTimeout(300);
  await page.keyboard.up("d");
  await expect(field).toHaveValue(/d/);
  const after = await planPoint(page, 0, 0);
  expect(Math.abs(after.x - still.x)).toBeLessThan(1);
  await field.press("Escape");
  await page.getByTestId("tool-rail-toggle").click();

  // In 3D, W walks towards what the camera looks at (the origin grows apart from a point beside it),
  // D steps right (the scene slides left), and E rises (it slides down).
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "3d");
  const spread = async () => {
    const [a, b] = [await screenPoint(page, 0, 0, 0), await screenPoint(page, 1000, 0, 0)];
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const far = await spread();
  await hold(page, "w");
  expect(await spread()).toBeGreaterThan(far * 1.05);
  const left = await screenPoint(page, 0, 0, 0);
  await hold(page, "d");
  expect((await screenPoint(page, 0, 0, 0)).x).toBeLessThan(left.x - 20);
  const low = await screenPoint(page, 0, 0, 0);
  await hold(page, "e");
  expect((await screenPoint(page, 0, 0, 0)).y).toBeGreaterThan(low.y + 20);

  // The tool keys: L walls, O doors, T stairs.
  await page.keyboard.press("l");
  await expect(page.getByTestId("tool-wall-type")).toBeVisible();
  await page.keyboard.press("o");
  await expect(page.getByTestId("tool-opening-type").getByRole("radio", { checked: true })).toContainText(
    "door",
  );
  await page.keyboard.press("t");
  await expect(page.getByRole("radiogroup", { name: "New stair shape" })).toBeVisible();
});
