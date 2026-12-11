import { expect, test, type Page } from "@playwright/test";
import { Demo } from "./demoHouse";

/**
 * Onboarding, samples, crash reports and sharing (ADR 0014): the Start dialog on a first visit, a sample
 * opened as one undo step, the first steps ticked as a house goes up, every shortcut under ?, sharing off
 * until it's turned on (and then only what the Privacy tab shows), and a crash kept here, scrubbed.
 */

const ready = async (page: Page) =>
  expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });

/** Opens the editor as a browser that has used it before (the config's storage: the Start dialog seen). */
async function openSeen(page: Page) {
  await page.goto("/");
  await ready(page);
  await page.getByRole("radio", { name: "m", exact: true }).click();
}

test.describe("a first visit", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("opens the Start dialog; a sample opens as one undo step, and the dialog isn't shown again", async ({
    page,
  }) => {
    await page.goto("/");
    await ready(page);
    const dialog = page.getByTestId("help-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("help-tab-start")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".sample-card")).toHaveCount(2);
    // The thumbnails load.
    await expect
      .poll(() =>
        page
          .locator(".sample-card__picture")
          .evaluateAll((pictures) => pictures.map((p) => (p as HTMLImageElement).naturalWidth)),
      )
      .toEqual([640, 640]);

    const count = page.getByTestId("entity-count");
    await expect(count).toHaveText("0 objects");
    await page.getByTestId("sample-city-flat").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("notice")).toContainText("Opened the City flat sample");
    await expect(count).toHaveText("59 objects");
    await expect(page.getByTestId("project-name")).toHaveValue("City flat");
    await expect(page.getByRole("radio", { name: "3D", exact: true })).toBeChecked();

    // One step back to the empty project, and forward again.
    await page.keyboard.press("Control+z");
    await expect(count).toHaveText("0 objects");
    await page.keyboard.press("Control+Shift+z");
    await expect(count).toHaveText("59 objects");

    // Kept in this browser; the Start dialog has been seen.
    await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
    await page.reload();
    await ready(page);
    await expect(count).toHaveText("59 objects");
    await expect(page.getByTestId("project-name")).toHaveValue("City flat");
    await expect(dialog).toBeHidden();
  });

  test("Draw a house shows the first steps, ticked as the house goes up", async ({ page }) => {
    const demo = new Demo(page);
    await page.goto("/");
    await ready(page);
    await page.getByTestId("start-draw").click();
    await expect(page.getByTestId("help-dialog")).toBeHidden();
    const steps = page.getByTestId("first-steps");
    await expect(steps).toBeVisible();
    await expect(page.getByTestId("first-steps-count")).toHaveText("0 of 6");
    await expect(page.getByTestId("tool-wall")).toHaveAttribute("aria-pressed", "true");

    // Four walls make a room: two steps at once.
    await page.getByRole("radio", { name: "m", exact: true }).click();
    await page.getByRole("radio", { name: "Plan", exact: true }).click();
    await demo.click(0, 0);
    for (const segment of ["6m<0", "4m<90", "6m<180", "4m<270"]) await demo.enter(segment);
    await demo.key("f");
    await expect(page.getByTestId("entity-count")).toHaveText("4 objects");
    await expect(page.getByTestId("first-step-walls")).toHaveAttribute("data-done", "true");
    await expect(page.getByTestId("first-step-room")).toHaveAttribute("data-done", "true");
    await expect(page.getByTestId("first-steps-count")).toHaveText("2 of 6");

    // The next step's button starts its tool: a door first, then a window.
    await page.getByTestId("first-step-openings").getByRole("button").click();
    await expect(page.getByTestId("tool-door")).toHaveAttribute("aria-pressed", "true");
    await demo.click(3000, 0);
    await expect(page.getByTestId("entity-count")).toHaveText("5 objects");
    await expect(page.getByTestId("first-step-openings")).toHaveAttribute("data-done", "false");
    await page.keyboard.press("Escape");
    await page.getByTestId("first-step-openings").getByRole("button").click();
    await expect(page.getByTestId("tool-window")).toHaveAttribute("aria-pressed", "true");
    await demo.click(6000, 2000);
    await expect(page.getByTestId("entity-count")).toHaveText("6 objects");
    await expect(page.getByTestId("first-step-openings")).toHaveAttribute("data-done", "true");
    await expect(page.getByTestId("first-steps-count")).toHaveText("3 of 6");

    // Closed, it stays closed.
    await page.getByTestId("first-steps-close").click();
    await expect(steps).toBeHidden();
    await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
    await page.reload();
    await ready(page);
    await expect(page.getByTestId("entity-count")).toHaveText("6 objects");
    await expect(steps).toBeHidden();
    await expect(page.getByTestId("help-dialog")).toBeHidden();
  });
});

test("Help opens on Start from the top bar, and ? shows every shortcut", async ({ page }) => {
  await openSeen(page);
  const dialog = page.getByTestId("help-dialog");
  await expect(dialog).toBeHidden();
  await page.getByTestId("help-open").click();
  await expect(page.getByTestId("help-tab-start")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.keyboard.press("?");
  await expect(page.getByTestId("help-tab-shortcuts")).toHaveAttribute("aria-selected", "true");
  const shortcuts = page.getByTestId("shortcuts");
  for (const text of [
    "Wall",
    "Furniture",
    "Move the view (hold)",
    "Type a length",
    "Undo",
    "These shortcuts",
  ])
    await expect(shortcuts).toContainText(text);
  // Tools come from the tool rail, each with its key.
  await expect(shortcuts.locator("dt").filter({ hasText: /^L$/ })).toHaveCount(1);
  await page.getByTestId("help-close").click();
  await expect(dialog).toBeHidden();
});

test("sharing is off until it's turned on, then the Privacy tab shows all that would be sent", async ({
  page,
}) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://localhost:4173/") && !request.url().startsWith("data:"))
      elsewhere.push(request.url());
  });
  await openSeen(page);
  const name = page.getByTestId("project-name");
  await name.fill("Ana's secret plan");
  await name.press("Enter");
  await name.press("Escape");

  await page.getByTestId("help-open").click();
  await expect(page.getByTestId("start-share")).not.toBeChecked();
  await page.getByRole("button", { name: "What's shared" }).click();
  await expect(page.getByTestId("help-tab-privacy")).toHaveAttribute("aria-selected", "true");
  const share = page.getByTestId("privacy-share");
  await expect(share).not.toBeChecked();
  await expect(page.getByTestId("privacy-endpoint")).toContainText("This build sends nothing");
  await expect(page.getByTestId("privacy-pending")).toHaveCount(0);
  await expect(page.getByTestId("app-version")).toHaveText(/^House Studio \d+\.\d+\.\d+\+\w+$/);
  const install = () => page.evaluate(() => localStorage.getItem("house-studio:telemetry:install"));
  expect(await install()).toBeNull();

  // On: the session so far starts with its session.start, and an install id is made.
  await share.check();
  const pending = page.getByTestId("privacy-pending");
  await expect(pending).toContainText('"name": "session.start"');
  await expect(pending).toContainText('"app": "house-studio"');
  const id = await install();
  expect(id).toMatch(/^[\w-]{16,}$/);
  await expect(pending).toContainText(id!);

  // A tool used is an event; the project's name never goes anywhere.
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await page.getByTestId("help-open").click();
  await page.getByTestId("help-tab-privacy").click();
  await expect(pending).toContainText('"tool": "wall"');
  await expect(pending).not.toContainText("secret");

  // Off: the queue and the install id go.
  await share.uncheck();
  await expect(pending).toHaveCount(0);
  expect(await install()).toBeNull();
  expect(elsewhere).toEqual([]);
});

test("a crash is kept in this browser, scrubbed, and the editor carries on", async ({ page }) => {
  await openSeen(page);
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error("Can't read C:\\Users\\Ana Lopez\\Plans\\house plan.hsproj, try again");
    }, 0);
  });
  const notice = page.getByTestId("notice");
  await expect(notice).toContainText("Something went wrong. Your work is saved.");
  await page.getByTestId("notice-action").click();
  await expect(page.getByTestId("help-tab-privacy")).toHaveAttribute("aria-selected", "true");
  const report = page.getByTestId("crash-report");
  await expect(report).toHaveCount(1);
  await expect(report).toContainText("Can't read <path>, try again");
  const kept = await page.evaluate(() => localStorage.getItem("house-studio:telemetry:crashes") ?? "");
  expect(kept).not.toContain("Ana");
  expect(kept).not.toContain("house plan");
  await page.keyboard.press("Escape");

  // The editor still works, and the report is still here after a reload.
  await page.keyboard.press("l");
  await expect(page.getByTestId("tool-wall")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await ready(page);
  await page.getByTestId("help-open").click();
  await page.getByTestId("help-tab-privacy").click();
  await expect(page.getByTestId("crash-report")).toHaveCount(1);
});
