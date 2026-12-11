import type { Page } from "@playwright/test";

/** Sets the project's units from the main menu, which works whatever the inspector is showing. */
export async function setUnits(page: Page, units: "metric" | "imperial"): Promise<void> {
  await page.getByTestId("main-menu").click();
  await page.getByTestId(`units-${units}`).click();
}
