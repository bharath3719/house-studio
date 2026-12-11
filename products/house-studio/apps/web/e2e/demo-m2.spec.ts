import { expect, test, type Page } from "@playwright/test";
import { Demo, drawM1House, openEditor } from "./demoHouse";
import { writeSample } from "./samples";

/**
 * The M2 demo, end to end: the M1 house made a home. A stair in the hall (its front door slid along to
 * make room), a hip roof, finishes on floors and walls, every room furnished, a light in every room, then
 * the house in 3D in London's evening sun and again at dusk with its lamps on. The M1 house is drawn first
 * through the same steps as the M1 demo; only the M2 part's actions are counted and timed here.
 */

type Lighting = { sunlit: boolean; lamps: number; altitude: number };
type TestHook = { houseStudioTest: { lighting: () => Lighting } };

const lighting = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.lighting());

test("M2 demo: the M1 house with a stair, a roof, finishes, furniture and lights", async ({ page }) => {
  test.setTimeout(240_000);
  const demo = new Demo(page);
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await drawM1House(demo);
  const m1Actions = demo.actions + 2;

  const started = Date.now();
  demo.actions = 0;
  const count = page.getByTestId("entity-count");
  const level = (name: string) => page.getByTestId("level-button").filter({ hasText: name });
  const toLevel = async (name: string) => {
    await level(name).click();
    demo.actions++;
    await expect(level(name)).toHaveAttribute("aria-pressed", "true");
  };
  /** Types a value into a field and presses Enter, then Escape to leave it: one action. */
  const commit = async (testId: string, text: string) => {
    const field = page.getByTestId(testId);
    await field.fill(text);
    await field.press("Enter");
    await field.press("Escape");
    demo.actions++;
  };
  const radio = async (group: string, name: string) => {
    await page.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true }).click();
    demo.actions++;
  };

  // ── A stair in the hall ─────────────────────────────────────
  // The hall is 2.8 × 3.3 m inside, with a door in three of its walls. A U stair fits against its west
  // wall once the front door slides south along that wall, out of the stair's way.
  const door = await demo.onPlan(0, 6250);
  const slid = await demo.onPlan(0, 5065);
  await page.mouse.move(door.x, door.y);
  await page.mouse.down();
  await page.mouse.move(slid.x, slid.y, { steps: 8 });
  await page.mouse.up();
  demo.actions++;
  await page.keyboard.press("Escape");

  // T, a U 850 wide with 235 mm goings; its foot on the west wall's face, turning at the north wall. It
  // climbs 2.9 m in 17 risers at first, turning half way; 14 risers fit the hall, with a landing after 7.
  await demo.key("t");
  await radio("New stair shape", "U");
  await commit("tool-stair-width", "850");
  await commit("tool-stair-going", "235");
  await demo.click(157.5, 5545);
  await demo.click(157.5, 7400);
  await expect(page.getByTestId("stair-name")).toHaveValue("Stair 1");
  await expect(page.getByTestId("stair-risers")).toHaveValue("17");
  await expect(page.getByTestId("stair-split")).toHaveValue("9");
  await commit("stair-risers", "14");
  await expect(page.getByTestId("stair-split")).toHaveValue("7");
  await expect(page.getByTestId("stair-riser")).toHaveText("207.1 mm");
  await expect(page.getByTestId("stair-pitch")).toHaveText("41.4°");
  await expect(page.getByTestId("stair-warnings")).toHaveCount(0);
  await demo.key("Escape");
  // It stands inside the hall, between the west wall and the WC, the front door south of it.
  const stair = (await page.getByTestId("plan-stair").boundingBox())!;
  const hallSW = await demo.onPlan(157.5, 4565);
  const hallNE = await demo.onPlan(2935, 7842.5);
  const front = await demo.onPlan(0, 5515);
  expect(stair.x).toBeGreaterThanOrEqual(hallSW.x - 2);
  expect(stair.x + stair.width).toBeLessThanOrEqual(hallNE.x + 2);
  expect(stair.y).toBeGreaterThanOrEqual(hallNE.y - 2);
  expect(stair.y + stair.height).toBeLessThanOrEqual(front.y + 2);

  // ── A hip roof ──────────────────────────────────────────────
  await toLevel("Level 1");
  await expect(page.getByTestId("plan-void")).toHaveCount(1);
  await demo.key("r");
  await radio("New roof shape", "Hip");
  await demo.click(7000, 2500);
  await expect(page.getByTestId("roof-name")).toHaveValue("Roof 1");
  await expect(page.getByTestId("roof-top")).toHaveText("5916.3 mm");

  // ── Finishes, with the paint tool ───────────────────────────
  const paint = async (material: string) => {
    await page.getByTestId("paint-grid").getByTestId(`material-option-${material}`).click();
    demo.actions++;
  };
  await demo.key("k");
  await paint("tile-porcelain-grey");
  await demo.click(3500, 6300); // the bathroom floor
  await paint("tile-metro-white");
  await demo.click(3040, 7500, "Shift"); // every bathroom wall
  await paint("paint-blue");
  await demo.click(100, 1000, "Shift"); // bedroom 1
  await paint("paint-sage");
  await demo.click(9900, 1000, "Shift"); // bedroom 2
  await paint("paint-terracotta");
  await demo.click(9900, 7700, "Shift"); // bedroom 3
  await toLevel("Ground floor");
  await paint("tile-porcelain-grey");
  await demo.click(7000, 1000); // the kitchen floor
  await demo.click(4000, 5000); // the WC floor
  await paint("tile-metro-white");
  await demo.click(3040, 7300, "Shift"); // the WC's walls
  await paint("tile-terracotta");
  await demo.click(2500, 5000); // the hall floor
  await paint("paint-warm-white");
  await demo.click(100, 1000, "Shift"); // the living room
  await paint("wood-walnut");
  await demo.click(6000, 5200); // the study floor
  await paint("paint-grey");
  await demo.click(6000, 7920, "Shift"); // the study's walls

  // ── Furniture ───────────────────────────────────────────────
  let category = "all";
  const card = async (item: string, inCategory: string) => {
    if (inCategory !== category) {
      await page.getByTestId(`furniture-category-${inCategory}`).click();
      demo.actions++;
      category = inCategory;
    }
    await page.getByTestId(`furniture-item-${item}`).click();
    demo.actions++;
  };
  await demo.key("i");
  await expect(page.getByTestId("furniture-catalog")).toBeVisible();

  // The kitchen: a table for four (chairs facing it, then turned round for the far side); a run along the
  // east wall from the fridge in the corner, each unit against the last, wall units over two of them. In
  // the corner Space picks the wall a piece backs onto: turned a quarter, the fridge faces the room.
  await card("dining-table", "dining");
  await demo.click(7200, 2300);
  await card("dining-chair", "dining");
  await demo.click(6750, 3000);
  await demo.click(7650, 3000);
  await demo.key("Space");
  await demo.key("Space");
  await demo.click(6750, 1600);
  await demo.click(7650, 1600);
  await card("fridge", "kitchen");
  await demo.key("Space");
  await demo.click(9520, 4100);
  await card("kitchen-base", "kitchen");
  await demo.click(9600, 3500);
  await card("kitchen-cooker", "kitchen");
  await demo.click(9600, 2900);
  await card("kitchen-sink", "kitchen");
  await demo.click(9600, 2250); // under the window
  await card("kitchen-base", "kitchen");
  await demo.click(9600, 1500);
  await demo.click(9600, 900);
  await card("kitchen-wall", "kitchen");
  await demo.click(9700, 3550);
  await demo.click(9700, 2950);

  // The living room: a sofa against the west wall facing a TV on the east wall, a coffee table (still
  // turned like the fridge) and a rug between them, an armchair in the corner, a lamp beside the sofa.
  await card("sofa-3", "living");
  await demo.click(650, 3300);
  await card("tv-unit", "living");
  await demo.click(5200, 3550);
  await card("coffee-table", "living");
  await demo.click(1700, 3300);
  await card("rug", "decor");
  await demo.key("Space");
  await demo.click(2300, 3300);
  await card("armchair", "living");
  await demo.key("Space");
  await demo.click(600, 650);
  await card("floor-lamp", "lighting");
  await demo.click(1300, 4200);

  // The study, the WC and the hall.
  await card("desk", "office");
  await demo.click(7500, 7550); // under the window
  await card("office-chair", "office");
  await demo.key("Space");
  await demo.click(7500, 6900);
  await card("bookcase", "living");
  await demo.click(5250, 6500);
  await card("toilet", "bathroom");
  await demo.click(4000, 7500);
  await card("basin", "bathroom");
  await demo.click(4700, 5300);
  await card("plant", "decor");
  await demo.click(2700, 4800);

  // Upstairs: three bedrooms and the bathroom.
  await toLevel("Level 1");
  await card("bed-king", "bedroom");
  await demo.click(4400, 2250); // head to the wall between the bedrooms
  await card("bedside-table", "bedroom");
  await demo.click(5200, 3450);
  await demo.click(5200, 1050);
  await card("wardrobe", "bedroom");
  await demo.click(3200, 4100);
  await card("bed-double", "bedroom");
  await demo.click(6600, 2250);
  await card("bedside-table", "bedroom");
  await demo.click(5800, 3300);
  await card("chest-of-drawers", "bedroom");
  await demo.click(6400, 4200);
  await card("bed-single", "bedroom");
  await demo.click(6550, 6800);
  await card("wardrobe", "bedroom");
  await demo.click(6700, 6050);
  await card("bathtub", "bathroom");
  await demo.click(5100, 7450);
  await card("toilet", "bathroom");
  await demo.click(3400, 6500);
  await card("basin", "bathroom");
  await demo.click(5700, 6400);

  // A ceiling light in every room: each goes to the middle of the room it's clicked in.
  await card("ceiling-light", "lighting");
  for (const [x, y] of [
    [2750, 2250],
    [7750, 2250],
    [8000, 6850],
    [4500, 6850],
    [1500, 5000],
    [6500, 5100],
  ] as const)
    await demo.click(x, y);
  await toLevel("Ground floor");
  for (const [x, y] of [
    [2750, 2250],
    [7750, 2250],
    [7500, 6250],
    [2400, 5000],
    [4000, 6250],
  ] as const)
    await demo.click(x, y);
  await demo.key("Escape");

  // The fridge backs onto the east wall in the corner, the kitchen run stands unit against unit, the lamp
  // beside the sofa (not in the wall behind it) and the rug where it was put, as turned.
  await page.keyboard.press("v");
  const facts = async (x: number, y: number) => {
    await demo.click(x, y);
    demo.actions--; // checking, not part of the demo
    return Promise.all(
      ["furniture-name", "furniture-x", "furniture-y", "furniture-rotation"].map((id) =>
        page.getByTestId(id).inputValue(),
      ),
    );
  };
  expect(await facts(9500, 4100)).toEqual(["Fridge freezer 1", "9517.5 mm", "4135 mm", "270°"]);
  expect(await facts(9500, 2935)).toEqual(["Cooker 1", "9542.5 mm", "2935 mm", "270°"]);
  expect(await facts(9500, 2235)).toEqual(["Sink unit 1", "9542.5 mm", "2235 mm", "270°"]);
  expect(await facts(1300, 4200)).toEqual(["Floor lamp 1", "1302.5 mm", "4210 mm", "0°"]);
  expect(await facts(3000, 3700)).toEqual(["Rug 1", "2300 mm", "3300 mm", "0°"]);
  await page.keyboard.press("Escape");
  await demo.projectFacts();
  await expect(page.getByTestId("furniture-count")).toHaveText("48");
  await expect(page.getByTestId("stair-count")).toHaveText("1");
  await expect(page.getByTestId("roof-count")).toHaveText("1");
  await expect(count).toHaveText("93 objects");

  // ── Light: London on a midsummer evening, in 3D ─────────────
  await page.getByTestId("site-place").selectOption("London");
  demo.actions++;
  await page.getByTestId("lighting-date").fill("2026-06-21");
  demo.actions++;
  await commit("lighting-time", "19:30");
  await page.getByTestId("sunlight-toggle").click();
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  await page.getByTestId("show-all-levels").click();
  demo.actions += 3;
  await demo.key("f");
  await expect(page.getByTestId("sun-clock")).toHaveText("19:30");
  const evening = await lighting(page);
  expect(evening.sunlit).toBe(true);
  expect(evening.altitude).toBeGreaterThan(5);
  expect(evening.lamps).toBe(0);
  // Out of sight inside the house, no room's label shows through the walls and roof.
  await expect(page.getByTestId("room-label")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("house-evening.png") });
  // The Family house sample is this house, this evening (WRITE_SAMPLES=1 to write it again).
  await writeSample(page, {
    id: "family-house",
    name: "Family house",
    prepare: async () => {
      await level("Level 1").click();
      const name = page.getByTestId("level-name");
      await name.fill("First floor");
      await name.press("Enter");
      await name.press("Escape");
      await level("Ground floor").click();
    },
  });

  // Dusk: the lamps come on by themselves. With the roof off and the upper floor hidden, the ground floor
  // shows its rooms lit.
  await commit("lighting-time", "22:00");
  await expect.poll(async () => (await lighting(page)).lamps).toBe(12);
  await page.screenshot({ path: test.info().outputPath("house-dusk.png") });
  await page.getByTestId("show-roofs").click();
  await page.getByTestId("show-all-levels").click();
  demo.actions += 2;
  await page.screenshot({ path: test.info().outputPath("ground-floor-dusk.png") });

  const seconds = Math.round((Date.now() - started) / 1000);
  test.info().annotations.push({
    type: "demo",
    description: `M2: ${demo.actions} actions in ${seconds} s (after the M1 house's ${m1Actions})`,
  });
  console.log(`M2 demo: ${demo.actions} actions in ${seconds} s, after the M1 house's ${m1Actions}`);

  // Everything is saved with the project.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("93 objects");
  await expect(page.getByTestId("furniture-count")).toHaveText("48");
});
