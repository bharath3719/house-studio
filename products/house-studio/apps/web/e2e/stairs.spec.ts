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
}

/** Where a plan point (mm) is on screen in the plan view. */
async function toPlan(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
}

/** Clicks a plan point (mm) in the plan view. */
async function clickPlan(page: Page, x: number, y: number) {
  const p = await toPlan(page, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Draws an 8 × 6 m box of walls on their centrelines from the origin, on the active level. */
async function drawBox(page: Page) {
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of ["8000<0", "6000<90", "8000<180", "6000<270"]) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Escape");
}

test("M2 stairs: a stair climbs to the level above, opens its floor, changes shape and size, moves and saves", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");
  const count = page.getByTestId("entity-count");
  const levels = page.getByTestId("level-button");
  const outline = page.getByTestId("plan-stair");

  // A box on the ground floor and one on the level above, 2900 mm up. Walls are 200 mm thick, so
  // the inside faces are 100 mm in from the lines typed.
  await drawBox(page);
  await page.keyboard.press("f");
  await page.getByTestId("add-level").click();
  await expect(levels).toHaveText(["Level 1", "Ground floor"]);
  await drawBox(page);
  await expect(count).toHaveText("8 objects");
  await levels.last().click();
  await expect(levels.last()).toHaveAttribute("aria-pressed", "true");

  // T picks the stair tool, with the sizes for new stairs. Esc drops a foot without adding anything.
  await page.keyboard.press("t");
  await expect(page.getByTestId("tool-stair-width")).toHaveValue("900 mm");
  await expect(page.getByTestId("tool-stair-going")).toHaveValue("250 mm");
  await clickPlan(page, 7000, 600);
  await page.keyboard.press("Escape");
  await expect(count).toHaveText("8 objects");
  await expect(page.getByTestId("tool-stair-width")).toBeVisible();

  // Its foot 500 mm in from the south wall, going up westwards. On its left it would run into that
  // wall, so it lies on its right, to the north. 2900 mm in 17 risers of 170.6 mm, 16 treads of 250.
  await clickPlan(page, 7000, 600);
  await clickPlan(page, 3000, 600);
  await expect(count).toHaveText("9 objects");
  await expect(page.getByTestId("stair-name")).toHaveValue("Stair 1");
  await expect(page.getByTestId("stair-risers")).toHaveValue("17");
  await expect(page.getByTestId("stair-riser")).toHaveText("170.6 mm");
  await expect(page.getByTestId("stair-rise")).toHaveText("2900 mm");
  await expect(page.getByTestId("stair-pitch")).toHaveText("34.3°");
  await expect(page.getByTestId("stair-length")).toHaveText("4000 mm");
  await expect(page.getByTestId("stair-warnings")).toHaveCount(0);
  await expect(outline).toHaveCount(1);
  // Treads under the plan cut are drawn solid; the ones above it dashed.
  await expect(page.getByTestId("plan-stairLine")).toHaveCount(1);
  await expect(page.getByTestId("plan-stairHidden")).toHaveCount(1);
  const south = await toPlan(page, 0, 600);
  const north = await toPlan(page, 0, 1500);
  const box = (await outline.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(south.y + 3);
  expect(box.y).toBeGreaterThanOrEqual(north.y - 3);

  // An L turns at a landing after 9 risers: the walking line goes 2450 along and 2200 up.
  const shape = page.getByRole("radiogroup", { name: "Stair shape" });
  await shape.getByRole("radio", { name: "L", exact: true }).click();
  await expect(page.getByTestId("stair-split")).toHaveValue("9");
  await expect(page.getByTestId("stair-length")).toHaveText("4650 mm");
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("stair-length")).toHaveText("4000 mm");
  await expect(page.getByTestId("stair-split")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByTestId("stair-length")).toHaveText("4650 mm");
  // The landing must leave a riser in each flight.
  const split = page.getByTestId("stair-split");
  await split.fill("17");
  await split.press("Enter");
  await expect(split).toHaveAttribute("aria-invalid", "true");
  await split.press("Escape");
  await expect(split).toHaveValue("9");

  // A U comes back beside the first flight, 100 mm away across the landing.
  await shape.getByRole("radio", { name: "U", exact: true }).click();
  await expect(page.getByTestId("stair-gap")).toHaveValue("100 mm");
  await expect(page.getByTestId("stair-length")).toHaveText("5650 mm");

  // Turning it a quarter makes its footprint taller than wide; undo puts it back.
  const wide = (await outline.boundingBox())!;
  expect(wide.width).toBeGreaterThan(wide.height);
  await page.getByTestId("stair-turn").click();
  await expect.poll(async () => (await outline.boundingBox())!.height).toBeGreaterThan(wide.width - 3);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await outline.boundingBox())!.width).toBeCloseTo(wide.width, 0);

  // Too few risers make steep steps: it says what's wrong and offers the count that fits.
  const risers = page.getByTestId("stair-risers");
  await risers.fill("12");
  await risers.press("Enter");
  await expect(page.getByTestId("stair-riser")).toHaveText("241.7 mm");
  // A U keeps its landing at the same share of the climb: 9 of 17 risers, so 6 of 12.
  await expect(page.getByTestId("stair-split")).toHaveValue("6");
  const warnings = page.getByTestId("stair-warnings");
  await expect(warnings).toContainText("241.7 mm");
  await expect(warnings.getByRole("listitem")).toHaveCount(3);
  await page.getByTestId("stair-fit-risers").click();
  await expect(risers).toHaveValue("17");
  await expect(page.getByTestId("stair-split")).toHaveValue("9");
  await expect(warnings).toHaveCount(0);

  // Up on Level 1 its footprint is an opening in the floor, drawn with the stair seen from above.
  await levels.first().click();
  await expect(page.getByTestId("plan-void")).toHaveCount(1);
  await expect(outline).toHaveCount(0);
  await levels.last().click();
  await expect(page.getByTestId("plan-void")).toHaveCount(0);
  await expect(outline).toHaveCount(1);

  // Select it with a click on its first flight; the arrow keys nudge it, as one undo step.
  await page.keyboard.press("v");
  await clickPlan(page, 6000, 1050);
  await expect(page.getByTestId("stair-name")).toHaveValue("Stair 1");
  const before = (await outline.boundingBox())!.x;
  const step = (await toPlan(page, 1000, 0)).x - (await toPlan(page, 0, 0)).x;
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await outline.boundingBox())!.x - before).toBeCloseTo(step / 5, 0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await outline.boundingBox())!.x).toBeCloseTo(before, 0);
  await expect(risers).toHaveValue("17");

  // Deleting it takes it away; undo brings it back.
  await page.keyboard.press("Delete");
  await expect(count).toHaveText("8 objects");
  await expect(outline).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(count).toHaveText("9 objects");

  // It is saved with the project.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(page.getByTestId("stair-count")).toHaveText("1");
  await expect(outline).toHaveCount(1);
});
