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

/** Where a plan point (mm) is in the plan view. */
async function planPoint(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
}

/** Clicks a plan point, holding a modifier if given. */
async function clickPlan(page: Page, x: number, y: number, modifier?: "Shift" | "Alt") {
  const p = await planPoint(page, x, y);
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.click(p.x, p.y);
  if (modifier) await page.keyboard.up(modifier);
}

async function clickAt(page: Page, x: number, y: number, z: number) {
  const p = await page.evaluate(
    ([px, py, pz]) => (window as unknown as TestHook).houseStudioTest.toScreen(px!, py!, pz!),
    [x, y, z],
  );
  await page.mouse.click(p.x, p.y);
}

/** The ids of the materials the selected objects' 3D meshes show. */
const meshMaterials = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.selectedMeshMaterials());

const label = (page: Page, name: string) => page.getByTestId("room-label").filter({ hasText: name });

/** Opens a finish field in the inspector and picks a material from its grid. */
async function pickFinish(page: Page, field: string, material: string) {
  const finish = page.getByTestId(field);
  const toggle = page.getByTestId(`${field}-toggle`);
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await finish.getByTestId(`material-option-${material}`).click();
}

test("M2 materials: finishes on floors, room walls and single faces, the paint tool, editing a material", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");

  // A 6 × 4 m outline with a wall across it at x = 2000, drawn northwards: Room 1 (east, 14.4 m²) on its
  // right, Room 2 (west, 6.8 m²) on its left.
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of ["2000<0", "4000<0", "4000<90", "6000<180", "4000<270"]) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await clickPlan(page, 2000, 0);
  await page.keyboard.type("4000<90");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await page.keyboard.press("f");
  await expect(page.getByTestId("entity-count")).toHaveText("6 objects");
  await expect(page.getByTestId("room-label")).toHaveCount(2);

  // Rooms start with defaults: oak floor, white ceiling, walls left to each wall.
  await label(page, "Room 1").click();
  await expect(page.getByTestId("finish-floor-name")).toHaveText("Oak floorboards · default");
  await expect(page.getByTestId("finish-ceiling-name")).toHaveText("White paint · default");
  await expect(page.getByTestId("finish-walls-name")).toHaveText("Each wall’s own");

  // A tiled floor and sage walls, each one undo step.
  await pickFinish(page, "finish-floor", "tile-porcelain-grey");
  await expect(page.getByTestId("finish-floor-name")).toHaveText("Grey porcelain tile");
  await pickFinish(page, "finish-walls", "paint-sage");
  await expect(page.getByTestId("finish-walls-name")).toHaveText("Sage green paint");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(page.getByTestId("finish-walls-name")).toHaveText("Each wall’s own");
  await page.getByRole("button", { name: /^Redo/ }).click();
  await expect(page.getByTestId("finish-walls-name")).toHaveText("Sage green paint");

  // The wall between the rooms: its east face shows Room 1's walls, its west face the wall type's.
  await clickPlan(page, 2000, 2000);
  await expect(page.getByTestId("wall-length")).toHaveValue("4000 mm");
  await expect(page.getByTestId("finish-left-toggle")).toContainText("Room 2 side");
  await expect(page.getByTestId("finish-right-toggle")).toContainText("Room 1 side");
  await expect(page.getByTestId("finish-right-name")).toHaveText("Sage green paint · from the room");
  await expect(page.getByTestId("finish-left-name")).toHaveText("Generic · from the wall type");

  // The paint tool: pick terracotta, paint the wall's west face, then Shift-click Room 2's south wall to
  // paint every wall in Room 2.
  await page.keyboard.press("k");
  await expect(page.getByTestId("paint-material")).toHaveText("Sage green paint");
  await page.getByTestId("paint-grid").getByTestId("material-option-paint-terracotta").click();
  await expect(page.getByTestId("paint-material")).toHaveText("Terracotta paint");
  const west = await planPoint(page, 1950, 2000);
  await page.mouse.move(west.x, west.y);
  await expect(page.getByTestId("paint-target")).toContainText("Room 2 side");
  await page.mouse.click(west.x, west.y);
  await clickPlan(page, 1000, 50, "Shift");

  // Alt-click picks up a material: Room 1's floor tile.
  await clickPlan(page, 5000, 600, "Alt");
  await expect(page.getByTestId("paint-material")).toHaveText("Grey porcelain tile");
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");

  await label(page, "Room 2").click();
  await expect(page.getByTestId("finish-walls-name")).toHaveText("Terracotta paint");
  await clickPlan(page, 2000, 2000);
  await expect(page.getByTestId("finish-left-name")).toHaveText("Terracotta paint");
  await expect(page.getByTestId("finish-right-name")).toHaveText("Sage green paint · from the room");

  // Resetting the face hands it back to its room, which is terracotta too now.
  await page.getByTestId("finish-left-toggle").click();
  await page.getByTestId("finish-left").getByTestId("finish-reset").click();
  await expect(page.getByTestId("finish-left-name")).toHaveText("Terracotta paint · from the room");

  // The 3D meshes show it: the wall carries both paints; Room 1's floor is tiled.
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "3d");
  await page.keyboard.press("f");
  await clickAt(page, 2000, 2000, 2700);
  await expect(page.getByTestId("wall-length")).toHaveValue("4000 mm");
  await expect
    .poll(() => meshMaterials(page))
    .toEqual(expect.arrayContaining(["paint-terracotta", "paint-sage"]));
  await label(page, "Room 1").click();
  await expect.poll(() => meshMaterials(page)).toContain("tile-porcelain-grey");

  // Editing the floor's material: colour (undoable), name, and usage.
  await page.getByTestId("finish-floor-toggle").click();
  const color = page.getByTestId("material-color");
  await expect(color).toHaveValue("#b7b5b0");
  await color.fill("#336699");
  await expect(color).toHaveValue("#336699");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(color).toHaveValue("#b7b5b0");
  await page.getByRole("button", { name: /^Redo/ }).click();
  await expect(color).toHaveValue("#336699");
  const name = page.getByTestId("material-name");
  await name.fill("Kitchen tile");
  await name.press("Enter");
  await expect(page.getByTestId("finish-floor-name")).toHaveText("Kitchen tile");
  await expect(page.getByTestId("material-usage")).toHaveText(
    "Used on 1 surface: changes apply to all of them.",
  );

  // The same tile on Room 2's floor is shared; duplicating it gives Room 2 its own copy.
  await label(page, "Room 2").click();
  await pickFinish(page, "finish-floor", "tile-porcelain-grey");
  await expect(page.getByTestId("finish-floor-name")).toHaveText("Kitchen tile");
  await expect(page.getByTestId("material-usage")).toHaveText(
    "Used on 2 surfaces: changes apply to all of them.",
  );
  await page.getByTestId("material-duplicate").click();
  await expect(page.getByTestId("finish-floor-name")).toHaveText("Kitchen tile copy");
  await expect(page.getByTestId("material-usage")).toHaveText(
    "Used on 1 surface: changes apply to all of them.",
  );

  // Everything survives a reload.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await label(page, "Room 2").click();
  await expect(page.getByTestId("finish-floor-name")).toHaveText("Kitchen tile copy");
  await expect(page.getByTestId("finish-walls-name")).toHaveText("Terracotta paint");
  await label(page, "Room 1").click();
  await expect(page.getByTestId("finish-floor-name")).toHaveText("Kitchen tile");
  await page.getByTestId("finish-floor-toggle").click();
  await expect(page.getByTestId("material-color")).toHaveValue("#336699");
});
