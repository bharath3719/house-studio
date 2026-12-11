import { expect, test } from "@playwright/test";
import { openEditor } from "./demoHouse";
import { writeThumbnail, type ThumbnailCamera } from "./samples";

/**
 * Writes each sample's thumbnail (ADR 0014) from its saved document, opened through the Start dialog as a
 * person would: the evening house from the south-west, its sunlit sides in view; the flat from high up, to
 * see into its rooms. Runs only with WRITE_SAMPLES set, after a build that has the documents in it.
 */

const CAMERAS = {
  "family-house": { turn: 90, raise: -10, zoom: 0.95 },
  "city-flat": { turn: 0, raise: 20, zoom: 0.88 },
} satisfies Record<string, ThumbnailCamera>;

type TestHook = { houseStudioTest: { lighting: () => { sunlit: boolean } } };

for (const [id, camera] of Object.entries(CAMERAS)) {
  test(`the ${id} thumbnail`, async ({ page }) => {
    test.skip(!process.env.WRITE_SAMPLES, "writes the sample thumbnails when WRITE_SAMPLES is set");
    await openEditor(page);
    await page.keyboard.press("?");
    await page.getByTestId("help-tab-start").click();
    await page.getByTestId(`sample-${id}`).click();
    await expect(page.getByTestId("help-dialog")).toBeHidden();
    await expect(page.getByTestId("notice")).toContainText("sample");
    expect(await page.evaluate(() => (window as unknown as TestHook).houseStudioTest.lighting().sunlit)).toBe(
      true,
    );
    await writeThumbnail(page, id, camera);
  });
}
