import { expect, test } from "@playwright/test";
import { Demo, drawM1House, openEditor } from "./demoHouse";

/**
 * The M1 demo, end to end: a 2-storey, 3-bedroom house from scratch, drawn the way a person would
 * in the plan (typed outline, partitions snapped onto walls, doors and windows by clicking, rooms
 * named, two overall dimensions), then looked at in 3D. It counts the person's actions (clicks,
 * shortcuts and typed values) so changes that make the demo longer show up.
 */
test("M1 demo: a 2-storey, 3-bedroom house from scratch", async ({ page }) => {
  test.slow();
  const started = Date.now();
  const demo = new Demo(page);
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  demo.actions += 2; // metres and the plan view
  const count = page.getByTestId("entity-count");

  await drawM1House(demo);

  // The house in 3D, every level shown.
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  await page.getByTestId("show-all-levels").click();
  await demo.key("f");
  demo.actions += 2;
  await page.screenshot({ path: test.info().outputPath("house-3d.png") });

  const seconds = Math.round((Date.now() - started) / 1000);
  test.info().annotations.push({ type: "demo", description: `${demo.actions} actions in ${seconds} s` });
  console.log(`M1 demo: ${demo.actions} actions in ${seconds} s`);

  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("43 objects");
  await expect(page.getByTestId("room-count")).toHaveText("11 · 142.8 m²");
});
