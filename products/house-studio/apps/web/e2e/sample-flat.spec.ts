import { expect, test } from "@playwright/test";
import { Demo, openEditor, type Rect } from "./demoHouse";
import { writeSample } from "./samples";

/**
 * Builds the City flat sample (ADR 0014) the way a person would, in the plan: a 12 × 7.2 m flat in New York
 * with concrete outside walls and stud partitions, an open living room and kitchen, two bedrooms, a bathroom
 * and a hall, finished, furnished and lit. Runs only with WRITE_SAMPLES set, which writes the sample.
 */

const ROOMS = {
  hall: [0, 0, 2200, 4200],
  living: [2200, 0, 12000, 4200],
  bedroom1: [0, 4200, 4200, 7200],
  bathroom: [4200, 4200, 6600, 7200],
  bedroom2: [6600, 4200, 12000, 7200],
} satisfies Record<string, Rect>;

test("the City flat sample", async ({ page }) => {
  test.skip(!process.env.WRITE_SAMPLES, "builds the City flat sample when WRITE_SAMPLES is set");
  test.setTimeout(240_000);
  const demo = new Demo(page);
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  const count = page.getByTestId("entity-count");

  // Walls: a concrete outline, a stud partition across it, and three more off that.
  await demo.key("l");
  await demo.wallType("walltype-concrete");
  await demo.click(0, 0);
  for (const segment of ["12m<0", "7.2m<90", "12m<180", "7.2m<270"]) await demo.enter(segment);
  await demo.key("f");
  await expect(count).toHaveText("4 objects");
  await demo.wallType("walltype-stud-partition");
  await demo.click(0, 4200);
  await demo.enter("12m<0");
  await demo.key("Escape");
  await demo.partition([2200, 0], [2200, 4200]);
  await demo.partition([4200, 4200], [4200, 7200]);
  await demo.partition([6600, 4200], [6600, 7200]);
  await expect(page.getByTestId("room-label")).toHaveCount(5);
  // Zoom out a notch, so the flat's corners clear the level bar.
  const centre = await demo.onPlan(6000, 3600);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.wheel(0, 200);
  demo.actions++;
  await demo.key("v");
  await demo.nameRoom(ROOMS.hall, "Hall");
  await demo.nameRoom(ROOMS.living, "Living and kitchen");
  await demo.nameRoom(ROOMS.bedroom1, "Bedroom 1");
  await demo.nameRoom(ROOMS.bathroom, "Bathroom");
  await demo.nameRoom(ROOMS.bedroom2, "Bedroom 2");

  // Doors open towards the side clicked; sliding windows to the street, casements elsewhere.
  await demo.key("o");
  await demo.click(60, 2100); // the front door
  await demo.click(2230, 900); // hall to living
  await demo.click(1100, 4230); // hall to bedroom 1
  await demo.click(5000, 4230); // living to bathroom
  await demo.click(7200, 4230); // living to bedroom 2
  await demo.key("n");
  await demo.openingType(/^Sliding window/);
  await demo.click(6000, 0);
  await demo.click(8800, 0);
  await demo.openingType(/^Casement window/);
  for (const [x, y] of [
    [10900, 0],
    [2100, 7200],
    [5400, 7200],
    [8000, 7200],
    [10600, 7200],
  ] as const)
    await demo.click(x, y);
  await demo.key("Escape");
  await expect(count).toHaveText("20 objects");

  // Finishes: oak floors, a limestone hall, a tiled bathroom, painted rooms.
  const paint = async (material: string) => {
    await page.getByTestId("paint-grid").getByTestId(`material-option-${material}`).click();
    demo.actions++;
  };
  await demo.key("k");
  await paint("wood-oak");
  await demo.click(5300, 1500);
  await demo.click(2100, 5700);
  await demo.click(9300, 5700);
  await paint("stone-limestone");
  await demo.click(1100, 2100);
  await paint("tile-porcelain-grey");
  await demo.click(5400, 5700);
  await paint("tile-metro-white");
  await demo.click(5400, 7150, "Shift"); // every bathroom wall
  await paint("paint-warm-white");
  await demo.click(11950, 3000, "Shift"); // the living room and kitchen
  await demo.click(50, 2100, "Shift"); // the hall
  await paint("paint-sage");
  await demo.click(50, 5700, "Shift"); // bedroom 1
  await paint("paint-blue");
  await demo.click(11950, 5700, "Shift"); // bedroom 2

  // Furniture.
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

  // The living room: a sofa against the bedrooms' wall facing a TV unit under the street wall, a coffee table
  // and a rug between them, a lamp in the corner; a plant in the hall.
  await card("sofa-3", "living");
  await demo.click(3500, 3700);
  await card("tv-unit", "living");
  await demo.click(3500, 400);
  await card("coffee-table", "living");
  await demo.click(3500, 2500);
  await card("rug", "decor");
  await demo.click(3500, 2400);
  await card("floor-lamp", "lighting");
  await demo.click(2500, 3900);
  await card("plant", "decor");
  await demo.click(1900, 3900);

  // A table for four between the sofa and the kitchen (chairs facing it, then turned round for the far side);
  // with them turned, the desk chair in bedroom 2 faces its desk.
  await card("dining-table", "dining");
  await demo.click(7300, 2000);
  await card("dining-chair", "dining");
  await demo.click(6850, 2700);
  await demo.click(7750, 2700);
  await demo.key("Space");
  await demo.key("Space");
  await demo.click(6850, 1300);
  await demo.click(7750, 1300);
  await card("desk", "office");
  await demo.click(8000, 6800); // under the window
  await card("office-chair", "office");
  await demo.click(8000, 6150);

  // The kitchen: an island, and a run along the east wall from the fridge in the corner (turned a quarter, it
  // faces the room), each unit against the last, wall units over two of them.
  await card("kitchen-island", "kitchen");
  await demo.click(9700, 2000);
  await card("fridge", "kitchen");
  await demo.key("Space");
  await demo.click(11580, 3815);
  await card("kitchen-base", "kitchen");
  await demo.click(11660, 3215);
  await card("kitchen-cooker", "kitchen");
  await demo.click(11660, 2615);
  await card("kitchen-sink", "kitchen");
  await demo.click(11660, 2015);
  await card("kitchen-base", "kitchen");
  await demo.click(11660, 1415);
  await demo.click(11660, 815);
  await card("kitchen-wall", "kitchen");
  await demo.click(11760, 3215);
  await demo.click(11760, 2615);

  // The bedrooms and the bathroom.
  await card("bed-double", "bedroom");
  await demo.click(3115, 5700); // head to the bathroom wall
  await card("bedside-table", "bedroom");
  await demo.click(3915, 6900);
  await demo.click(3915, 4500);
  await card("wardrobe", "bedroom");
  await demo.click(400, 6400);
  await card("bed-king", "bedroom");
  await demo.click(10865, 5700);
  await card("bedside-table", "bedroom");
  await demo.click(11665, 6900);
  await demo.click(11665, 4500);
  await card("chest-of-drawers", "bedroom");
  await demo.click(9300, 4600);
  await card("wardrobe", "bedroom");
  await demo.click(7000, 6300);
  await card("bathtub", "bathroom");
  await demo.click(5400, 6800);
  await card("toilet", "bathroom");
  await demo.click(6200, 5100);
  await card("basin", "bathroom");
  await demo.click(4600, 5800);

  // A ceiling light in every room, each in the middle of the room it's clicked in.
  await card("ceiling-light", "lighting");
  for (const [x, y] of [
    [1100, 2100],
    [7100, 2100],
    [2100, 5700],
    [5400, 5700],
    [9300, 5700],
  ] as const)
    await demo.click(x, y);
  await demo.key("Escape");
  await demo.projectFacts();
  await expect(page.getByTestId("room-count")).toHaveText(/^5 · /);
  await expect(page.getByTestId("furniture-count")).toHaveText("39");

  // New York on a spring morning, in 3D.
  await page.getByTestId("site-place").selectOption("New York");
  await page.getByTestId("lighting-date").fill("2026-04-21");
  const time = page.getByTestId("lighting-time");
  await time.fill("10:30");
  await time.press("Enter");
  await time.press("Escape");
  await page.getByTestId("sunlight-toggle").click();
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  await demo.key("f");

  await writeSample(page, { id: "city-flat", name: "City flat" });
});
