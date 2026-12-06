import { expect, test, type Page } from "@playwright/test";

/**
 * The M1 demo, end to end: a 2-storey, 3-bedroom house from scratch, drawn the way a person would
 * in the plan (typed outline, partitions snapped onto walls, doors and windows by clicking, rooms
 * named, two overall dimensions), then looked at in 3D. It counts the person's actions (clicks,
 * shortcuts and typed values) so changes that make the demo longer show up.
 */

type TestHook = {
  houseStudioTest: { toPlan: (x: number, y: number) => { x: number; y: number } };
};

/** One rectangle per room, in plan mm: [x0, y0, x1, y1] on the walls' reference lines. */
type Rect = [number, number, number, number];

let actions = 0;

async function onPlan(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
}

async function click(page: Page, x: number, y: number) {
  const p = await onPlan(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  actions++;
}

async function key(page: Page, name: string) {
  await page.keyboard.press(name);
  actions++;
}

/** Types a value and Enter: one action. */
async function enter(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  actions++;
}

/** A straight partition from one wall to another: click on the first, click on the second. */
async function partition(page: Page, from: [number, number], to: [number, number]) {
  await click(page, ...from);
  await click(page, ...to);
  await key(page, "Escape");
}

async function wallType(page: Page, id: string) {
  await page.getByTestId("tool-wall-type").selectOption(id);
  actions++;
}

/** Double-clicks the label inside a room and types its name. */
async function nameRoom(page: Page, [x0, y0, x1, y1]: Rect, name: string) {
  const a = await onPlan(page, x0, y0);
  const b = await onPlan(page, x1, y1);
  const labels = page.getByTestId("room-label");
  let target = -1;
  for (let i = 0; i < (await labels.count()); i++) {
    const box = (await labels.nth(i).boundingBox())!;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    if (
      cx > Math.min(a.x, b.x) &&
      cx < Math.max(a.x, b.x) &&
      cy > Math.min(a.y, b.y) &&
      cy < Math.max(a.y, b.y)
    )
      target = i;
  }
  expect(target, `a room label inside ${name}'s walls`).toBeGreaterThanOrEqual(0);
  await labels.nth(target).dblclick();
  actions++;
  await expect(page.getByTestId("room-name")).toBeFocused();
  await enter(page, name);
  await page.keyboard.press("Escape"); // leave the name field so shortcuts work again
  await expect(page.getByTestId("room-label").filter({ hasText: name })).toBeVisible();
}

async function openingType(page: Page, name: RegExp) {
  await page.getByTestId("tool-opening-type").getByRole("radio", { name }).click();
  actions++;
}

async function projectFacts(page: Page) {
  await page.keyboard.press("v");
  await page.keyboard.press("Escape");
}

test("M1 demo: a 2-storey, 3-bedroom house from scratch", async ({ page }) => {
  test.slow();
  const started = Date.now();
  actions = 0;
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await page.getByRole("radio", { name: "m", exact: true }).click();
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  actions += 2;
  const count = page.getByTestId("entity-count");

  // Ground floor: brick cavity outline, block partitions snapped onto it at round distances.
  await key(page, "w");
  await wallType(page, "walltype-brick-cavity");
  await click(page, 0, 0);
  for (const segment of ["10m<0", "8m<90", "10m<180", "8m<270"]) await enter(page, segment);
  await key(page, "f");
  await expect(count).toHaveText("4 objects");
  await wallType(page, "walltype-block-partition");
  await click(page, 0, 4500); // on the west wall, a round 4500 from the corner
  await enter(page, "10m<0");
  await key(page, "Escape");
  await partition(page, [5500, 0], [5500, 4500]);
  await partition(page, [3000, 4500], [3000, 8000]);
  await partition(page, [5000, 4500], [5000, 8000]);
  await expect(page.getByTestId("room-label")).toHaveCount(5);

  await key(page, "v");
  await nameRoom(page, [0, 0, 5500, 4500], "Living");
  await nameRoom(page, [5500, 0, 10000, 4500], "Kitchen");
  await nameRoom(page, [0, 4500, 3000, 8000], "Hall");
  await nameRoom(page, [3000, 4500, 5000, 8000], "WC");
  await nameRoom(page, [5000, 4500, 10000, 8000], "Study");

  // Doors open towards the side clicked: a little off each wall's centreline.
  await key(page, "d");
  await click(page, 60, 6250); // front door into the hall
  await click(page, 1500, 4470); // hall to living
  await click(page, 3030, 6250); // hall to WC
  await click(page, 5530, 2250); // living to kitchen
  await click(page, 7750, 4530); // kitchen to study
  await key(page, "n");
  await openingType(page, /^Sliding window/);
  await click(page, 2750, 0);
  await click(page, 7750, 0);
  await openingType(page, /^Casement window/);
  for (const [x, y] of [
    [0, 2250],
    [10000, 2250],
    [7500, 8000],
    [10000, 6250],
    [4000, 8000],
    [1500, 8000],
  ] as const)
    await click(page, x, y);
  await key(page, "Escape");

  await projectFacts(page);
  await expect(page.getByTestId("wall-count")).toHaveText("8 · 57500 mm");
  await expect(page.getByTestId("level-rooms")).toHaveText("5 · 71.8 m²");
  await expect(page.getByTestId("door-count")).toHaveText("5");
  await expect(page.getByTestId("window-count")).toHaveText("8");

  // Upper floor: the same outline stacked on the corners below, three bedrooms, a bathroom, and a
  // corridor off the landing so every room has a door.
  await page.getByTestId("add-level").click();
  actions++;
  await key(page, "w");
  await wallType(page, "walltype-brick-cavity");
  await click(page, 0, 0);
  for (const segment of ["10m<0", "8m<90", "10m<180", "8m<270"]) await enter(page, segment);
  await wallType(page, "walltype-block-partition");
  await click(page, 0, 4500); // the corner of the wall below
  await enter(page, "10m<0");
  await key(page, "Escape");
  await partition(page, [5500, 0], [5500, 4500]);
  await partition(page, [3000, 4500], [3000, 8000]);
  await partition(page, [3000, 5700], [10000, 5700]); // the corridor
  await partition(page, [6000, 5700], [6000, 8000]);
  await expect(page.getByTestId("room-label")).toHaveCount(6);

  await key(page, "v");
  await nameRoom(page, [0, 0, 5500, 4500], "Bedroom 1");
  await nameRoom(page, [5500, 0, 10000, 4500], "Bedroom 2");
  await nameRoom(page, [6000, 5700, 10000, 8000], "Bedroom 3");
  await nameRoom(page, [3000, 5700, 6000, 8000], "Bathroom");
  await nameRoom(page, [0, 4500, 3000, 8000], "Landing");
  await nameRoom(page, [3000, 4500, 10000, 5700], "Corridor");

  await key(page, "d");
  await click(page, 3030, 5100); // landing to corridor
  await click(page, 1500, 4470); // landing to bedroom 1
  await click(page, 7750, 4470); // corridor to bedroom 2
  await click(page, 4500, 5730); // corridor to bathroom
  await click(page, 8000, 5730); // corridor to bedroom 3
  await key(page, "n");
  for (const [x, y] of [
    [2750, 0],
    [0, 2250],
    [7750, 0],
    [10000, 2250],
    [8000, 8000],
    [10000, 6850],
    [4500, 8000],
    [1500, 8000],
  ] as const)
    await click(page, x, y);
  await key(page, "Escape");

  // Overall dimensions on the ground floor, outer corner to outer corner. Zoom out a notch first
  // to make room for them around the house.
  await page.getByTestId("level-button").filter({ hasText: "Ground floor" }).click();
  actions++;
  const centre = await onPlan(page, 5000, 4000);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.wheel(0, 200);
  actions++;
  await key(page, "m");
  await click(page, -157.5, -157.5);
  await click(page, 10157.5, -157.5);
  await click(page, 5000, -1200);
  await click(page, 10157.5, -157.5);
  await click(page, 10157.5, 8157.5);
  await click(page, 11200, 4000);
  await key(page, "Escape");
  await expect(page.getByTestId("dimension-label")).toHaveText(["10315 mm", "8315 mm"]);

  await projectFacts(page);
  await expect(count).toHaveText("43 objects");
  await expect(page.getByTestId("level-count")).toHaveText("2");
  await expect(page.getByTestId("wall-count")).toHaveText("17 · 120800 mm");
  await expect(page.getByTestId("room-count")).toHaveText("11 · 142.8 m²");
  await expect(page.getByTestId("door-count")).toHaveText("10");
  await expect(page.getByTestId("window-count")).toHaveText("16");

  // The house in 3D, every level shown.
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  await page.getByTestId("show-all-levels").click();
  await key(page, "f");
  actions += 2;
  await page.screenshot({ path: test.info().outputPath("house-3d.png") });

  const seconds = Math.round((Date.now() - started) / 1000);
  test.info().annotations.push({ type: "demo", description: `${actions} actions in ${seconds} s` });
  console.log(`M1 demo: ${actions} actions in ${seconds} s`);

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("43 objects");
  await expect(page.getByTestId("room-count")).toHaveText("11 · 142.8 m²");
});
