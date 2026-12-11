import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

type Lighting = {
  sunlit: boolean;
  exposure: number;
  sunIntensity: number;
  altitude: number;
  azimuth: number;
  lamps: number;
};

type TestHook = {
  houseStudioTest: {
    toPlan: (x: number, y: number) => { x: number; y: number };
    lighting: () => Lighting;
  };
};

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so typed lengths and readouts are stable.
  await setUnits(page, "metric");
}

async function clickPlan(page: Page, x: number, y: number) {
  const p = await page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

const lighting = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.lighting());

/** Draws an 8 × 6 m box of 200 mm walls on their centrelines from the origin. */
async function drawBox(page: Page) {
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of ["8000<0", "6000<90", "8000<180", "6000<270"]) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Escape");
}

/** Types into a commit field, presses Enter and leaves it, so keys go to the editor again. */
async function commit(page: Page, testId: string, text: string) {
  const field = page.getByTestId(testId);
  await field.fill(text);
  await field.press("Enter");
  await field.blur();
}

test("M2 lighting: the site and moment, the sun and sky in 3D, lamps in light fittings", async ({ page }) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await drawBox(page);
  await page.keyboard.press("f");
  await expect(page.getByTestId("entity-count")).toHaveText("4 objects");

  // The plan shows which way north is; turning north in the site turns the arrow.
  const arrow = page.getByTestId("north-arrow");
  await expect(arrow).toBeVisible();

  // With nothing selected the project inspector has the sun and sky: pick a place, a day and a time.
  await page.keyboard.press("Escape");
  await page.getByTestId("site-place").selectOption("London");
  await expect(page.getByTestId("site-latitude")).toHaveValue("51.51° N");
  await expect(page.getByTestId("site-longitude")).toHaveValue("0.13° W");
  await expect(page.getByTestId("site-timezone")).toHaveValue("Europe/London");
  await page.getByTestId("lighting-date").fill("2026-06-21");
  await commit(page, "lighting-time", "13:02");
  await expect(page.getByTestId("lighting-time")).toHaveValue("13:02");
  // Midsummer noon in London: the sun 62° up in the south; up before five, down after nine.
  await expect(page.getByTestId("sun-position")).toHaveText(/^6[12]\.\d° up · 1[78]\d\.\d° from north$/);
  await expect(page.getByTestId("sun-times")).toHaveText(/^Sunrise 04:4\d · Sunset 21:2\d$/);

  await commit(page, "site-north", "30");
  await expect(page.getByTestId("site-north")).toHaveValue("30°");
  await expect(arrow.locator("svg")).toHaveAttribute("style", /rotate\(30deg\)/);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("site-north")).toHaveValue("0°");

  // The studio light until the sun is turned on; then the 3D view shows the sun, with a bar for the time.
  await page.getByRole("radio", { name: "Split", exact: true }).click();
  await expect(page.getByTestId("sun-bar")).toHaveCount(0);
  expect((await lighting(page)).sunlit).toBe(false);
  const toggle = page.getByTestId("sunlight-toggle");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("light-mode").getByRole("radio", { name: "Sun" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  const bar = page.getByTestId("sun-bar");
  await expect(bar).toBeVisible();
  await expect(page.getByTestId("sun-clock")).toHaveText("13:02");
  await expect(page.getByTestId("sun-date")).toHaveValue("2026-06-21");
  const noon = await lighting(page);
  expect(noon.sunlit).toBe(true);
  expect(noon.sunIntensity).toBeGreaterThan(0);
  expect(noon.altitude).toBeGreaterThan(60);
  expect(noon.exposure).toBeGreaterThanOrEqual(1);
  expect(noon.exposure).toBeLessThan(4);
  expect(noon.lamps).toBe(0);

  // Dragging the time through the day is one undo step.
  const time = page.getByTestId("sun-time");
  await time.focus();
  for (let i = 0; i < 3; i++) await time.press("ArrowRight");
  await expect(page.getByTestId("sun-clock")).toHaveText("13:15");
  await time.blur();
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("sun-clock")).toHaveText("13:02");

  // At night the sun is down and the view's exposure opens up, as a camera's would.
  await commit(page, "lighting-time", "22:30");
  await expect(page.getByTestId("sun-clock")).toHaveText("22:30");
  await expect.poll(async () => (await lighting(page)).sunIntensity).toBe(0);
  expect((await lighting(page)).exposure).toBeGreaterThan(50);

  // A ceiling light from the catalog goes to the middle of the room and hangs from its 2.7 m ceiling.
  await page.keyboard.press("i");
  await page.getByTestId("furniture-search").fill("ceiling light");
  await page.getByTestId("furniture-item-ceiling-light").click();
  await clickPlan(page, 3700, 2700);
  await expect(page.getByTestId("entity-count")).toHaveText("5 objects");
  await page.keyboard.press("Escape");
  // Lamps come on with the sun down (the panel's Lamps: Auto).
  await expect.poll(async () => (await lighting(page)).lamps).toBe(1);
  await page.keyboard.press("v");
  await clickPlan(page, 4000, 3000);
  await expect(page.getByTestId("furniture-name")).toHaveValue("Ceiling light 1");
  await expect(page.getByTestId("furniture-elevation")).toHaveValue("2590 mm");
  await expect(page.getByTestId("furniture-x")).toHaveValue("4000 mm");
  await expect(page.getByTestId("furniture-y")).toHaveValue("3000 mm");

  // Its lamp: brightness, colour, on and off, each one undo step.
  await commit(page, "light-lumens", "800");
  await expect(page.getByTestId("light-lumens")).toHaveValue("800 lm");
  await page.getByTestId("light-colour").getByRole("radio", { name: "Warm" }).click();
  await expect(page.getByTestId("light-kelvin")).toHaveValue("2700 K");
  // Out of range is refused.
  await page.getByTestId("light-kelvin").fill("9000");
  await page.getByTestId("light-kelvin").press("Enter");
  await expect(page.getByTestId("light-kelvin")).toHaveAttribute("aria-invalid", "true");
  await page.getByTestId("light-kelvin").press("Escape");
  await expect(page.getByTestId("light-kelvin")).toHaveValue("2700 K");
  await page.getByTestId("light-on").getByRole("radio", { name: "Off" }).click();
  await expect.poll(async () => (await lighting(page)).lamps).toBe(0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await lighting(page)).lamps).toBe(1);

  // Lamps Off in the sun panel puts every lamp out, whatever the time.
  await page.keyboard.press("Escape");
  await page.getByTestId("lighting-interior").getByRole("radio", { name: "Off" }).click();
  await expect.poll(async () => (await lighting(page)).lamps).toBe(0);
  await page.getByTestId("lighting-interior").getByRole("radio", { name: "Auto" }).click();
  await expect.poll(async () => (await lighting(page)).lamps).toBe(1);

  // The site and moment are saved with the project; sun lighting is this browser's choice and stays on.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(page.getByTestId("sunlight-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("sun-clock")).toHaveText("22:30");
  await expect(page.getByTestId("site-latitude")).toHaveValue("51.51° N");
  await expect.poll(async () => (await lighting(page)).lamps).toBe(1);

  // Back to the studio light: no sky, no lamps, no bar.
  await page.getByTestId("sunlight-toggle").click();
  await expect(page.getByTestId("sun-bar")).toHaveCount(0);
  const studio = await lighting(page);
  expect(studio).toMatchObject({ sunlit: false, exposure: 1, lamps: 0 });
});
