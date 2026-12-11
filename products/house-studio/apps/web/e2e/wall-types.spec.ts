import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

type TestHook = {
  houseStudioTest: { toPlan: (x: number, y: number) => { x: number; y: number } };
};

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so typed lengths and readouts are stable.
  await setUnits(page, "metric");
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");
}

async function clickPlan(page: Page, x: number, y: number) {
  const p = await page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
  await page.mouse.click(p.x, p.y);
}

/** Leaves any text field (Escape reverts it), then clears the selection. */
async function clearSelection(page: Page) {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wall-type")).toHaveCount(0);
}

/** Draws a 5 × 4 m room from the origin by typed segments, then switches to selecting. */
async function drawRoom(page: Page, segments: string[]) {
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of segments) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByTestId("entity-count")).toHaveText("4 objects");
  await page.keyboard.press("v");
}

const COUNTER_CLOCKWISE = ["5000<0", "4000<90", "5000<180", "4000<270"];
const CLOCKWISE = ["4000<90", "5000<0", "4000<270", "5000<180"];

/** The points of every polygon drawn in a plan style, in mm. */
async function planPoints(page: Page, style: string): Promise<[number, number][]> {
  const d = (await page.getByTestId(`plan-${style}`).getAttribute("d")) ?? "";
  const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const points: [number, number][] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) points.push([numbers[i]!, numbers[i + 1]!]);
  return points;
}

/**
 * Whether every point of the brick layers lies on or outside the 5 × 4 m room's centreline box,
 * where a wall's exterior half is. Polls, since the plan redraws after each edit.
 */
const brickOutside = (page: Page) =>
  expect.poll(async () => {
    const points = await planPoints(page, "layerBrick");
    return points.length > 0 && points.every(([x, y]) => x <= 0.5 || x >= 4999.5 || y <= 0.5 || y >= 3999.5);
  });

test("M1 wall types: pick a layered type, edit its layers for every wall, vary one wall, undo and reload", async ({
  page,
}) => {
  await openEditor(page);
  await drawRoom(page, COUNTER_CLOCKWISE);
  // Generic walls are plain poché.
  await expect(page.getByTestId("plan-layerSolid")).toHaveCount(1);

  // A library type for all four walls: thickness follows, and the plan shows its layers.
  await page.keyboard.press("Control+a");
  const type = page.getByTestId("wall-type");
  await expect(type).toHaveValue("walltype-generic");
  await type.selectOption("walltype-brick-cavity");
  await expect(page.getByTestId("wall-thickness")).toHaveValue("315 mm");
  await expect(page.getByTestId("wall-layers").locator("li")).toHaveCount(5);
  await expect(page.getByTestId("wall-type-usage")).toContainText("all 4 walls");
  await expect(page.getByTestId("plan-layerSolid")).toHaveCount(0);
  for (const style of ["layerBrick", "layerAir", "layerInsulation", "layerBlock", "layerFinish"])
    await expect(page.getByTestId(`plan-${style}`)).toHaveCount(1);
  // Brick is the exterior layer: outside a room drawn counter-clockwise.
  await brickOutside(page).toBe(true);

  // Editing a layer changes every wall of the type, as one undo step.
  const brick = page.getByTestId("wall-layer-thickness-0");
  await brick.fill("120");
  await brick.press("Enter");
  await expect(page.getByTestId("wall-thickness")).toHaveValue("335 mm");
  await expect(page.getByTestId("wall-type-total")).toHaveText("335 mm");
  await expect(page.getByRole("button", { name: "Undo Change layer thickness" })).toBeEnabled();

  // Changing one wall's thickness gives it a variant; the other three keep the type.
  await clearSelection(page);
  await clickPlan(page, 5000, 2000);
  await expect(page.getByTestId("wall-length")).toHaveValue("4000 mm");
  const thickness = page.getByTestId("wall-thickness");
  await thickness.fill("400");
  await thickness.press("Enter");
  await expect(thickness).toHaveValue("400 mm");
  await expect(page.getByTestId("wall-type-name")).toHaveValue("Brick cavity wall, 400 mm");
  await expect(page.getByTestId("wall-type-usage")).toContainText("only one");
  await clickPlan(page, 2500, 0);
  await expect(page.getByTestId("wall-thickness")).toHaveValue("335 mm");
  await expect(page.getByTestId("wall-type-usage")).toContainText("all 3 walls");

  // Flipping puts brick on the inside of that wall; undo puts it back.
  await page.getByTestId("wall-flip").click();
  await expect(page.getByRole("button", { name: "Undo Flip wall" })).toBeEnabled();
  await brickOutside(page).toBe(false);
  await page.keyboard.press("Control+z");
  await brickOutside(page).toBe(true);

  // Undo the variant, then the layer edit: back to 315 mm everywhere.
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+a");
  await expect(page.getByTestId("wall-thickness")).toHaveValue("315 mm");
  await page.keyboard.press("Control+Shift+z");
  await page.keyboard.press("Control+Shift+z");

  // Types and layers survive a reload.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await page.keyboard.press("Control+a");
  await expect(page.getByTestId("wall-type")).toHaveValue("");
  await clearSelection(page);
  await clickPlan(page, 5000, 2000);
  await expect(page.getByTestId("wall-thickness")).toHaveValue("400 mm");
  await clickPlan(page, 0, 2000);
  await expect(page.getByTestId("wall-type-name")).toHaveValue("Brick cavity wall");
  await expect(page.getByTestId("wall-layer-thickness-0")).toHaveValue("120 mm");
});

test("new walls take the tool's type, and a room drawn clockwise still has its exterior outside", async ({
  page,
}) => {
  await openEditor(page);
  await page.keyboard.press("l");
  await page.getByTestId("tool-wall-type").selectOption("walltype-brick-cavity");
  await expect(page.getByTestId("tool-wall-thickness")).toHaveValue("315 mm");
  await expect(page.getByTestId("wall-layers").locator("li")).toHaveCount(5);
  await page.keyboard.press("Escape");

  await drawRoom(page, CLOCKWISE);
  await page.keyboard.press("Control+a");
  await expect(page.getByTestId("wall-type")).toHaveValue("walltype-brick-cavity");
  await expect(page.getByTestId("wall-thickness")).toHaveValue("315 mm");
  await brickOutside(page).toBe(true);

  // A thickness set in the tool draws with a variant, made only once a wall uses it.
  await clearSelection(page);
  await page.keyboard.press("l");
  const thickness = page.getByTestId("tool-wall-thickness");
  await thickness.fill("250");
  await thickness.press("Enter");
  await clickPlan(page, 1000, 2000);
  await page.keyboard.type("3000<0");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await clickPlan(page, 1200, 2000); // near its end: the room's label is in the middle
  await expect(page.getByTestId("wall-thickness")).toHaveValue("250 mm");
  await expect(page.getByTestId("wall-type-name")).toHaveValue("Brick cavity wall, 250 mm");
});
