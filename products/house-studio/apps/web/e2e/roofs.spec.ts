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

/** Clicks a plan point (mm) in the plan view. */
async function clickPlan(page: Page, x: number, y: number) {
  const p = await page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
  await page.mouse.click(p.x, p.y);
}

test("M2 roofs: a roof goes over the house, changes shape and pitch, follows its walls and can be hidden", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");
  const count = page.getByTestId("entity-count");

  // A 10 × 6 m box on the walls' centrelines. Walls are 200 mm thick and 2.7 m high, so the outside
  // is 10.2 × 6.2 m.
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of ["10000<0", "6000<90", "10000<180", "6000<270"]) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await expect(count).toHaveText("4 objects");
  // Leave the wall tool and fit the house in view (the plan doesn't move on its own).
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");

  // R, then a click inside the house, adds a roof with the settings for new roofs: gable, 35°,
  // 400 mm overhang. The ridge is half the eaves' 7 m width in, so its top is
  // 2700 − 400·tan 35° + 3500·tan 35° + 250 / cos 35° above the floor.
  await page.keyboard.press("r");
  await expect(page.getByTestId("tool-roof-pitch")).toHaveValue("35°");
  await clickPlan(page, 5000, 3000);
  await expect(count).toHaveText("5 objects");
  await expect(page.getByTestId("roof-name")).toHaveValue("Roof 1");
  const shape = page.getByRole("radiogroup", { name: "Roof shape" });
  await expect(shape.getByRole("radio", { name: "Gable" })).toHaveAttribute("aria-checked", "true");
  const edge = (n: number, kind: "Slope" | "Gable") =>
    page.getByRole("radiogroup", { name: `Edge ${n}` }).getByRole("radio", { name: kind });
  await expect(edge(2, "Gable")).toHaveAttribute("aria-checked", "true");
  await expect(edge(1, "Slope")).toHaveAttribute("aria-checked", "true");
  const top = page.getByTestId("roof-top");
  await expect(top).toHaveText("5175.8 mm");
  await expect(page.getByTestId("roof-area")).toHaveText("94 m²");
  await expect(page.getByTestId("plan-roof")).toHaveCount(1);

  // Clicking inside again selects that roof rather than adding a second.
  await clickPlan(page, 5000, 3000);
  await expect(count).toHaveText("5 objects");
  await expect(page.getByRole("status").filter({ hasText: "already covers" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Turning the ridge puts the gables on the long sides: the ridge runs across, 5.5 m in.
  await page.getByTestId("roof-turn").click();
  await expect(edge(1, "Gable")).toHaveAttribute("aria-checked", "true");
  await expect(top).toHaveText("6576.3 mm");
  await page.keyboard.press("Control+z");
  await expect(top).toHaveText("5175.8 mm");
  await page.keyboard.press("Control+Shift+z");
  await expect(top).toHaveText("6576.3 mm");

  // A hip roof at 45°. Pitches past 75° are refused.
  await shape.getByRole("radio", { name: "Hip" }).click();
  await expect(edge(1, "Slope")).toHaveAttribute("aria-checked", "true");
  await expect(edge(2, "Slope")).toHaveAttribute("aria-checked", "true");
  const pitch = page.getByTestId("roof-pitch");
  await pitch.fill("45");
  await pitch.press("Enter");
  await expect(pitch).toHaveValue("45°");
  await expect(top).toHaveText("6153.6 mm");
  await pitch.fill("80");
  await pitch.press("Enter");
  await expect(pitch).toHaveAttribute("aria-invalid", "true");
  await pitch.press("Escape");
  await expect(pitch).toHaveValue("45°");
  await expect(top).toHaveText("6153.6 mm");

  // Moving the east wall 1 m out takes the roof with it, in the same undo step.
  await clickPlan(page, 10_000, 3000);
  await expect(page.getByTestId("wall-length")).toHaveValue("6000 mm");
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  // A click in the overhang, outside the walls, picks the roof.
  await clickPlan(page, 5000, -350);
  await expect(page.getByTestId("roof-name")).toHaveValue("Roof 1");
  const edges = page.getByTestId("roof-edges");
  await expect(edges).toContainText("11200 mm");
  await page.keyboard.press("Control+z");
  await expect(edges).not.toContainText("11200 mm");
  await expect(edges).toContainText("10200 mm");
  await page.keyboard.press("Control+Shift+z");
  await expect(edges).toContainText("11200 mm");

  // Roofs can be hidden, to see into the rooms, and shown again.
  const toggle = page.getByTestId("show-roofs");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("plan-roof")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("plan-roof")).toHaveCount(1);

  // Deleting it takes it away; undo brings it back.
  await clickPlan(page, 5000, -350);
  await expect(page.getByTestId("roof-name")).toHaveValue("Roof 1");
  await page.keyboard.press("Delete");
  await expect(count).toHaveText("4 objects");
  await page.keyboard.press("Control+z");
  await expect(count).toHaveText("5 objects");

  // It is saved with the project.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(page.getByTestId("roof-count")).toHaveText("1");
  await expect(page.getByTestId("plan-roof")).toHaveCount(1);
});
