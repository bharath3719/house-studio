import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

type TestHook = {
  houseStudioTest: {
    toScreen: (x: number, y: number, z: number) => { x: number; y: number };
    toPlan: (x: number, y: number) => { x: number; y: number };
    selectedMeshMaterials: () => string[];
  };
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
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

/** Draws an 8 × 6 m box of 200 mm walls on their centrelines from the origin: inside faces at x = 100 and
 * 7900, y = 100 and 5900. */
async function drawBox(page: Page) {
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of ["8000<0", "6000<90", "8000<180", "6000<270"]) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Escape");
}

/** Opens a finish field in the inspector and picks a material from its grid. */
async function pickFinish(page: Page, field: string, material: string) {
  const finish = page.getByTestId(field);
  const toggle = page.getByTestId(`${field}-toggle`);
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await finish.getByTestId(`material-option-${material}`).click();
}

const meshMaterials = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.selectedMeshMaterials());

test("M2 furniture: the catalog, placing against walls and into corners, drag and drop, editing, saving", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");
  const count = page.getByTestId("entity-count");
  const symbols = page.getByTestId("plan-furniture");
  await drawBox(page);
  await page.keyboard.press("f");
  await expect(count).toHaveText("4 objects");

  // I opens the catalog with the three-seat sofa chosen. Search narrows it; categories filter it.
  await page.keyboard.press("i");
  const catalog = page.getByTestId("furniture-catalog");
  await expect(catalog).toBeVisible();
  await expect(page.getByTestId("furniture-item-sofa-3")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("furniture-search").fill("king");
  await expect(catalog.locator(".furniture-card")).toHaveCount(1);
  await expect(page.getByTestId("furniture-item-bed-king")).toBeVisible();
  await page.getByTestId("furniture-search").fill("zzz");
  await expect(page.getByTestId("furniture-empty")).toBeVisible();
  await page.getByTestId("furniture-search").fill("");
  await page.getByTestId("furniture-category-kitchen").click();
  await expect(page.getByTestId("furniture-category-kitchen")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("furniture-item-fridge")).toBeVisible();
  await expect(page.getByTestId("furniture-item-sofa-3")).toHaveCount(0);
  await page.getByTestId("furniture-category-all").click();

  // Clicked near the south wall's inside face, the sofa stands with its back to it, facing the room.
  await clickPlan(page, 3000, 500);
  await expect(count).toHaveText("5 objects");
  await expect(symbols).toHaveCount(1);
  await page.keyboard.press("Escape");
  await clickPlan(page, 3000, 560);
  await expect(page.getByTestId("furniture-name")).toHaveValue("Three-seat sofa 1");
  await expect(page.getByTestId("furniture-y")).toHaveValue("560 mm");
  await expect(page.getByTestId("furniture-rotation")).toHaveValue("180°");
  await expect(page.getByTestId("furniture-width")).toHaveValue("2100 mm");
  await expect(page.getByTestId("finish-main-name")).toHaveText(/Grey wool/);
  await expect(page.getByTestId("finish-trim-toggle")).toContainText("Legs");

  // Near two walls a bed goes into the corner: head to the north wall, side to the east.
  await page.keyboard.press("i");
  await page.getByTestId("furniture-search").fill("king");
  await page.getByTestId("furniture-item-bed-king").click();
  await clickPlan(page, 6900, 4800);
  await expect(count).toHaveText("6 objects");
  await page.keyboard.press("Escape");
  await clickPlan(page, 6950, 4825);
  await expect(page.getByTestId("furniture-name")).toHaveValue("King bed 1");
  await expect(page.getByTestId("furniture-x")).toHaveValue("6950 mm");
  await expect(page.getByTestId("furniture-y")).toHaveValue("4825 mm");
  await expect(page.getByTestId("furniture-rotation")).toHaveValue("0°");

  // A card dragged onto the plan lands where it's dropped: away from walls, on whole drawing steps.
  await page.keyboard.press("i");
  await page.getByTestId("furniture-search").fill("armchair");
  const drop = await toPlan(page, 4012, 3011);
  await page.getByTestId("furniture-item-armchair").dragTo(page.getByTestId("plan-canvas"), {
    targetPosition: await page
      .getByTestId("plan-canvas")
      .boundingBox()
      .then((box) => ({ x: drop.x - box!.x, y: drop.y - box!.y })),
  });
  await expect(count).toHaveText("7 objects");
  await expect(symbols).toHaveCount(1);
  await page.keyboard.press("Escape");
  await clickPlan(page, 4000, 3000);
  await expect(page.getByTestId("furniture-name")).toHaveValue("Armchair 1");
  await expect(page.getByTestId("furniture-x")).toHaveValue("4000 mm");
  await expect(page.getByTestId("furniture-y")).toHaveValue("3000 mm");

  // Editing the sofa: a new width, a finish, a quarter turn, another type; each one undo step.
  await clickPlan(page, 3000, 560);
  await page.getByTestId("furniture-width").fill("2400");
  await page.getByTestId("furniture-width").press("Enter");
  await expect(page.getByTestId("furniture-width")).toHaveValue("2400 mm");
  await page.getByRole("button", { name: "Undo Change furniture width" }).click();
  await expect(page.getByTestId("furniture-width")).toHaveValue("2100 mm");
  await pickFinish(page, "finish-main", "fabric-terracotta");
  await expect(page.getByTestId("finish-main-name")).toHaveText(/Rust linen/);
  await page.getByTestId("furniture-turn").click();
  await expect(page.getByTestId("furniture-rotation")).toHaveValue("270°");
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("furniture-rotation")).toHaveValue("180°");
  await page.getByTestId("furniture-type").selectOption("sofa-2");
  await expect(page.getByTestId("furniture-name")).toHaveValue("Two-seat sofa 1");
  await expect(page.getByTestId("furniture-width")).toHaveValue("1600 mm");
  // It keeps its finish: both have upholstery.
  await expect(page.getByTestId("finish-main-name")).toHaveText(/Rust linen/);

  // Delete and undo; then it's all still there after a reload.
  await page.keyboard.press("Delete");
  await expect(count).toHaveText("6 objects");
  await page.keyboard.press("Control+z");
  await expect(count).toHaveText("7 objects");
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("7 objects");
  await expect(symbols).toHaveCount(1);

  // Selected in the plan, the armchair's 3D meshes show its catalog finishes.
  await clickPlan(page, 4000, 3000);
  await expect(page.getByTestId("furniture-name")).toHaveValue("Armchair 1");
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "3d");
  await expect
    .poll(() => meshMaterials(page))
    .toEqual(expect.arrayContaining(["fabric-green", "timber-walnut"]));
});

test("M2 furniture: the tool rail lists the catalog's categories", async ({ page }) => {
  await openEditor(page);
  await page.getByTestId("tool-rail-toggle").click();
  await expect(page.getByTestId("tool-library")).toBeVisible();
  await page.getByTestId("tool-type-furniture-bedroom").click();
  await expect(page.getByTestId("tool-furniture")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("furniture-category-bedroom")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("furniture-item-bed-double")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("furniture-item-sofa-3")).toHaveCount(0);
});

test("M2 furniture: a room's label lets placing clicks through, and the project counts furniture", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await drawBox(page);
  await page.keyboard.press("f");
  await page.keyboard.press("i");
  await page.getByTestId("furniture-search").fill("rug");
  await page.getByTestId("furniture-item-rug").click();
  // The label sits at the room's most open point, where a rug goes: the click places it, and the room
  // isn't selected (the catalog stays).
  const label = (await page.getByTestId("room-label").boundingBox())!;
  await page.mouse.click(label.x + label.width / 2, label.y + label.height / 2);
  await expect(page.getByTestId("entity-count")).toHaveText("5 objects");
  await expect(page.getByTestId("furniture-catalog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("furniture-count")).toHaveText("1");
});
