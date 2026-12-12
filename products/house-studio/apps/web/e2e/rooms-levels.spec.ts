import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so typed lengths and readouts are stable.
  await setUnits(page, "metric");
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

/** Starts the wall tool at a model point, then types each segment + Enter. */
async function drawWalls(page: Page, from: [number, number, number], segments: string[]) {
  await page.keyboard.press("l");
  await clickAt(page, ...from);
  for (const segment of segments) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
}

const label = (page: Page, name: string) => page.getByTestId("room-label").filter({ hasText: name });

test("M1 rooms: closing walls makes a room that keeps its name as walls split, move and merge it", async ({
  page,
}) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  const labels = page.getByTestId("room-label");

  // A 6 × 4 m outline with a corner at x = 2000 on its south side, for the wall to come.
  await drawWalls(page, [0, 0, 0], ["2000<0", "4000<0", "4000<90", "6000<180", "4000<270"]);
  await expect(count).toHaveText("5 objects");
  await expect(labels).toHaveCount(1);
  await expect(labels).toHaveText("Room 122 m²");

  // A wall across it from that corner to the north wall splits it. The part holding the label
  // (the room's centre, x = 3000) keeps the room; the other part is a new one.
  await drawWalls(page, [2000, 0, 0], ["4000<90"]);
  await page.keyboard.press("Escape");
  await expect(count).toHaveText("6 objects");
  await expect(labels).toHaveCount(2);
  await expect(label(page, "Room 1")).toContainText("14.4 m²");
  await expect(label(page, "Room 2")).toContainText("6.8 m²");
  await page.keyboard.press("v");
  await expect(page.getByTestId("room-count")).toHaveText("2 · 21.3 m²");

  // Clicking a label selects its room.
  await label(page, "Room 1").click();
  const name = page.getByTestId("room-name");
  await expect(name).toHaveValue("Room 1");
  await expect(page.getByTestId("room-area")).toHaveText("14.4 m²");
  await expect(page.getByTestId("room-perimeter")).toHaveText("15200 mm");
  await name.fill("Living");
  await name.press("Enter");
  await expect(label(page, "Living")).toContainText("14.4 m²");
  const ceiling = page.getByTestId("room-ceiling");
  await expect(ceiling).toHaveValue("2700 mm");
  await ceiling.fill("2.4m");
  await ceiling.press("Enter");
  await expect(ceiling).toHaveValue("2400 mm");

  await label(page, "Room 2").click();
  await name.fill("Hall");
  await name.press("Enter");
  await expect(label(page, "Hall")).toBeVisible();

  // Moving the wall between them changes both areas; the names stay.
  await clickAt(page, 2000, 2500, 2700);
  await expect(page.getByTestId("wall-length")).toHaveValue("4000 mm");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await expect(label(page, "Living")).toContainText("16.3 m²");
  await expect(label(page, "Hall")).toContainText("4.9 m²");

  // Deleting it merges them: the larger room keeps its name. Undo brings both back as they were.
  await page.keyboard.press("Delete");
  await expect(count).toHaveText("5 objects");
  await expect(labels).toHaveCount(1);
  await expect(labels).toHaveText("Living22 m²");
  await page.keyboard.press("Control+z");
  await expect(labels).toHaveCount(2);
  await expect(label(page, "Hall")).toContainText("4.9 m²");

  // Rooms aren't deleted directly: they follow their walls.
  await label(page, "Hall").click();
  await page.keyboard.press("Delete");
  await expect(labels).toHaveCount(2);
  await expect(page.getByRole("status").filter({ hasText: "Rooms follow the walls" })).toBeVisible();

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(label(page, "Living")).toContainText("16.3 m²");
  await expect(label(page, "Hall")).toContainText("4.9 m²");
});

test("a wall drawn across another joins it, so rooms form on both sides", async ({ page }) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  const labels = page.getByTestId("room-label");
  const undo = page.getByRole("button", { name: /^Undo/ });

  // A 6 × 4 m room split down the middle.
  await drawWalls(page, [0, 0, 0], ["6000<0", "4000<90", "6000<180", "4000<270"]);
  await drawWalls(page, [3000, 0, 0], ["4000<90"]);
  await page.keyboard.press("Escape");
  await expect(labels).toHaveCount(2);

  // One wall from side to side crosses the middle one: it is split there and joins it.
  await drawWalls(page, [0, 2000, 0], ["6000<0"]);
  await page.keyboard.press("Escape");
  await expect(count).toHaveText("7 objects");
  await expect(undo).toHaveAttribute("aria-label", "Undo Draw 2 walls");
  await expect(labels).toHaveCount(4);
  await page.keyboard.press("v");
  await expect(page.getByTestId("room-count")).toHaveText("4 · 20.2 m²");

  // Backspace takes a split wall back whole, to the corner it started from.
  await drawWalls(page, [0, 1000, 0], ["6000<0"]);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(count).toHaveText("7 objects");
  await expect(undo).toHaveAttribute("aria-label", "Undo Draw 2 walls");
  await expect(labels).toHaveCount(4);
});

test("a wall drawn across free ends just short of it or just past it joins them", async ({ page }) => {
  await openEditor(page);
  const labels = page.getByTestId("room-label");

  // Partitions that run 30 mm past where the next wall goes, or stop 30 mm short, as traced walls often do.
  await drawWalls(page, [0, 0, 0], ["6000<0", "4000<90", "6000<180", "4000<270"]);
  await drawWalls(page, [2000, 0, 0], ["2030<90"]);
  await page.keyboard.press("Escape");
  await drawWalls(page, [4000, 0, 0], ["1970<90"]);
  await page.keyboard.press("Escape");
  await expect(labels).toHaveCount(1);

  // The wall across them ends both on itself: four rooms, and no stub or gap to split it at.
  await drawWalls(page, [0, 2000, 0], ["6000<0"]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("entity-count")).toHaveText("7 objects");
  await expect(labels).toHaveCount(4);
  const partitions = (
    await page.evaluate(() =>
      (
        window as unknown as {
          houseStudioTest: { walls(): { start: [number, number]; end: [number, number] }[] };
        }
      ).houseStudioTest.walls(),
    )
  ).filter((w) => Math.abs(w.start[0] - w.end[0]) < 1e-6 && w.start[0] > 1 && w.start[0] < 5999);
  expect(partitions.map((w) => w.end.map(Math.round))).toEqual(
    expect.arrayContaining([
      [2000, 2000],
      [4000, 2000],
    ]),
  );
});

test("levels: draw on a new level, switch between levels, restack, delete and undo", async ({ page }) => {
  await openEditor(page);
  const count = page.getByTestId("entity-count");
  const labels = page.getByTestId("room-label");
  const levels = page.getByTestId("level-button");
  const room = ["5000<0", "4000<90", "5000<180", "4000<270"];

  await drawWalls(page, [0, 0, 0], room);
  await expect(count).toHaveText("4 objects");
  await expect(labels).toHaveText("Room 118.2 m²");
  await expect(levels).toHaveText(["Ground floor"]);
  await page.keyboard.press("v");

  // A new level goes one floor-to-floor height up, and becomes the one being worked on.
  await page.getByTestId("add-level").click();
  await expect(levels).toHaveText(["Level 1", "Ground floor"]);
  await expect(levels.first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("level-elevation")).toHaveValue("2900 mm");
  await expect(labels).toHaveCount(0);

  // Walls drawn now stand on it, and don't join the ones below, even where corners line up.
  await drawWalls(page, [0, 0, 2900], room);
  await expect(count).toHaveText("8 objects");
  await expect(labels).toHaveText("Room 218.2 m²");
  await page.keyboard.press("v");
  await expect(page.getByTestId("level-rooms")).toHaveText("1 · 18.2 m²");
  await expect(page.getByTestId("room-count")).toHaveText("2 · 36.5 m²");
  // The new walls are up at the level: their tops are 2900 + 2700 above the ground. (Clicked off centre,
  // clear of the room's label.)
  await clickAt(page, 1000, 0, 5600);
  await expect(page.getByTestId("wall-name")).toHaveValue("Wall 5");
  await page.keyboard.press("Escape");

  // Down a level: only its rooms are labelled, and the level above is hidden.
  await page.keyboard.press("PageDown");
  await expect(levels.last()).toHaveAttribute("aria-pressed", "true");
  await expect(labels).toHaveText("Room 118.2 m²");
  // With every level shown, the walls above are visible but can't be picked from here.
  await page.getByTestId("show-all-levels").click();
  await expect(page.getByTestId("show-all-levels")).toHaveAttribute("aria-pressed", "true");
  await clickAt(page, 2500, 0, 5600);
  await expect(page.getByTestId("level-name")).toHaveValue("Ground floor");
  await clickAt(page, 1000, 0, 2700);
  await expect(page.getByTestId("wall-name")).toHaveValue("Wall 1");
  await page.keyboard.press("Escape");

  // A taller ground floor lifts the level above with it.
  const height = page.getByTestId("level-height");
  await height.fill("3m");
  await height.press("Enter");
  await expect(levels.first()).toHaveAttribute("title", "Level 1 · 3000 mm");

  // Deleting a level deletes what's on it, as one step.
  await levels.first().click();
  await expect(page.getByTestId("level-elevation")).toHaveValue("3000 mm");
  await page.getByTestId("delete-level").click();
  await expect(count).toHaveText("4 objects");
  await expect(levels).toHaveText(["Ground floor"]);
  await expect(page.getByTestId("delete-level")).toBeDisabled();
  await page.getByRole("button", { name: "Undo Delete Level 1" }).click();
  await expect(count).toHaveText("8 objects");
  await expect(levels).toHaveText(["Level 1", "Ground floor"]);

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("8 objects");
  await expect(page.getByTestId("level-count")).toHaveText("2");
  await expect(page.getByTestId("room-count")).toHaveText("2 · 36.5 m²");
});
