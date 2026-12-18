import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./demoHouse";

/**
 * Find walls (M4, ADR 0015, 0016) on the M3 demo's scan: the picture is imported and its width set, walls are
 * found in a worker and reviewed, one is left out and put back, and Make walls builds them as one undo step.
 * Escape drops a review without making anything. With no scale set, Find walls reads it from the drawing's
 * dimensions, and the room names lettered in it name the rooms the walls enclose.
 */

type Vec2 = [number, number];
type Opening = { offset: number; width: number };
type Found = { start: Vec2; end: Vec2; thickness: number; confidence: number; openings: Opening[] };
type Review = {
  status: string;
  walls: Found[];
  droppedWalls: number[];
  turn: number;
  rooms: { name: string; at: Vec2 }[];
  droppedRooms: number[];
  scaleFrom: number | null;
};
type TestHook = {
  houseStudioTest: {
    review: () => Review | null;
    walls: () => unknown[];
    openings: () => unknown[];
    underlays: () => { rotation: number; scale: number }[];
    toPlan: (x: number, y: number) => { x: number; y: number };
  };
};

const SCAN = fileURLToPath(new URL("./fixtures/usda-plan-7048.jpg", import.meta.url));
/** The scan's width at the scale its 28' front gives it: 2746 px at 8.214 mm a pixel. */
const SCAN_WIDTH = "22556";
const SCAN_MM_PER_PX = 8.214;

const review = (page: Page) => page.evaluate(() => (window as unknown as TestHook).houseStudioTest.review());
const counts = (page: Page) =>
  page.evaluate(() => {
    const t = (window as unknown as TestHook).houseStudioTest;
    return { walls: t.walls().length, openings: t.openings().length };
  });

test("Find walls: a scanned plan's walls found, reviewed and made in one undo step", async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();

  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("import-underlay").click();
  await (await chooser).setFiles(SCAN);
  await expect(page.getByTestId("plan-underlay")).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });

  // Ready before the picture has a scale (it would read one from the dimensions); here the width sets it.
  const find = page.getByTestId("underlay-find-walls");
  await expect(find).toBeEnabled();
  await page.keyboard.press("Escape");
  const width = page.getByTestId("underlay-width");
  await width.fill(SCAN_WIDTH);
  await width.press("Enter");
  await expect(find).toBeEnabled();

  await find.click();
  await expect(page.getByTestId("review-walls")).toHaveText(/^\d+ of \d+$/, { timeout: 30_000 });
  const found = (await review(page))!;
  expect(found.status).toBe("ready");
  expect(found.walls.length).toBeGreaterThanOrEqual(30);
  expect(Number(await page.getByTestId("review-doors").textContent())).toBeGreaterThanOrEqual(9);
  expect(Number(await page.getByTestId("review-windows").textContent())).toBeGreaterThanOrEqual(14);
  // The scan is turned a tenth of a degree: the walls are squared and the picture turns with them.
  expect(Math.abs(found.turn)).toBeGreaterThan(0);
  expect(Math.abs(found.turn)).toBeLessThan((1 * Math.PI) / 180);

  // Leave the longest wall out with a click on it, beside none of its openings, then put it back.
  const longest = found.walls.reduce(
    (best, w, i) => {
      const length = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]);
      return length > best.length ? { i, length } : best;
    },
    { i: -1, length: 0 },
  );
  const wall = found.walls[longest.i]!;
  const offset = [0.2, 0.35, 0.5, 0.65, 0.8]
    .map((t) => t * longest.length)
    .find((u) => wall.openings.every((o) => Math.abs(u - o.offset) > o.width / 2 + 200))!;
  const at: Vec2 = [
    wall.start[0] + ((wall.end[0] - wall.start[0]) * offset) / longest.length,
    wall.start[1] + ((wall.end[1] - wall.start[1]) * offset) / longest.length,
  ];
  const screen = await page.evaluate(
    ([x, y]) => (window as unknown as TestHook).houseStudioTest.toPlan(x, y),
    at,
  );
  const total = found.walls.length;
  await page.mouse.click(screen.x, screen.y);
  await expect(page.getByTestId("review-walls")).toHaveText(`${total - 1} of ${total}`);
  expect((await review(page))!.droppedWalls).toEqual([longest.i]);
  await page.mouse.click(screen.x, screen.y);
  await expect(page.getByTestId("review-walls")).toHaveText(`${total} of ${total}`);

  // Enter makes them: walls split where they cross, with their doors and windows, as one undo step.
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("notice")).toContainText("Made");
  expect(await review(page)).toBeNull();
  const made = await counts(page);
  expect(made.walls).toBeGreaterThanOrEqual(total);
  expect(made.openings).toBeGreaterThanOrEqual(25);
  const rotation = await page.evaluate(
    () => (window as unknown as TestHook).houseStudioTest.underlays()[0]!.rotation,
  );
  expect(rotation).toBeCloseTo(found.turn, 9);
  await page.getByRole("button", { name: "Undo Make walls from usda-plan-7048" }).click();
  expect(await counts(page)).toEqual({ walls: 0, openings: 0 });
  expect(
    await page.evaluate(() => (window as unknown as TestHook).houseStudioTest.underlays()[0]!.rotation),
  ).toBe(0);

  // Escape drops a review and makes nothing.
  await page.getByTestId("underlay-find-walls").click();
  await expect(page.getByTestId("review-walls")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("review-walls")).toHaveCount(0);
  expect(await review(page)).toBeNull();
  expect(await counts(page)).toEqual({ walls: 0, openings: 0 });
  await expect(page.getByTestId("underlay-find-walls")).toBeVisible();
});

test("Find walls: the scale and room names read from the drawing", async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();

  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("import-underlay").click();
  await (await chooser).setFiles(SCAN);
  await expect(page.getByTestId("plan-underlay")).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });

  // No scale set: it's read from the dimensions, as an undo step of its own, before walls are measured.
  await page.getByTestId("underlay-find-walls").click();
  await expect(page.getByTestId("review-walls")).toHaveText(/^\d+ of \d+$/, { timeout: 30_000 });
  await expect(page.getByTestId("notice")).toHaveText(/^Scale read from \d+ dimensions\.$/);
  await expect(page.getByTestId("review-scale")).toHaveText(/^From \d+ dimensions$/);
  const scale = await page.evaluate(
    () => (window as unknown as TestHook).houseStudioTest.underlays()[0]!.scale,
  );
  expect(Math.abs(scale / SCAN_MM_PER_PX - 1)).toBeLessThan(0.03);

  // The room names lettered in the plan, drawn over it for review.
  const found = (await review(page))!;
  expect(found.scaleFrom).toBeGreaterThanOrEqual(2);
  const names = found.rooms.map((r) => r.name);
  expect(names.length).toBeGreaterThanOrEqual(8);
  expect(names).toEqual(expect.arrayContaining(["Kitchen", "Bath", "Bedroom", "Hall", "Closet"]));
  await expect(page.getByTestId("review-rooms")).toHaveText(`${names.length} of ${names.length}`);
  await expect(page.getByTestId("review-room")).toHaveCount(names.length);

  // A click on a name leaves it out: the bath is made without its name.
  const bath = names.indexOf("Bath");
  const screen = await page.evaluate(
    ([x, y]) => (window as unknown as TestHook).houseStudioTest.toPlan(x, y),
    found.rooms[bath]!.at,
  );
  await page.mouse.click(screen.x, screen.y);
  await expect(page.getByTestId("review-rooms")).toHaveText(`${names.length - 1} of ${names.length}`);
  expect((await review(page))!.droppedRooms).toEqual([bath]);

  // Make walls names the rooms they enclose; bedrooms are numbered in reading order.
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("notice")).toContainText("Made");
  await page.getByRole("button", { name: "Zoom to fit" }).click();
  const labels = page.getByTestId("room-label");
  await expect(labels.filter({ hasText: "Bedroom 1" })).toHaveCount(1);
  await expect(labels.filter({ hasText: "Bedroom 2" })).toHaveCount(1);
  await expect(labels.filter({ hasText: "Bath" })).toHaveCount(0);

  // Undo takes the walls back, then the scale.
  await page.getByRole("button", { name: "Undo Make walls from usda-plan-7048" }).click();
  expect(await counts(page)).toEqual({ walls: 0, openings: 0 });
  await page.getByRole("button", { name: "Undo Set underlay scale from its dimensions" }).click();
  expect(
    await page.evaluate(() => (window as unknown as TestHook).houseStudioTest.underlays()[0]!.scale),
  ).not.toBeCloseTo(scale, 3);
});
