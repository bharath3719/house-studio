import { expect, type Page } from "@playwright/test";

/**
 * The demo house, drawn the way a person would in the plan, with the person's actions counted (clicks,
 * shortcuts and typed values) so changes that make a demo longer show up. The M1 demo draws it from
 * scratch; the M2 demo starts from it.
 */

type TestHook = {
  houseStudioTest: { toPlan: (x: number, y: number) => { x: number; y: number } };
};

/** One rectangle per room, in plan mm: [x0, y0, x1, y1] on the walls' reference lines. */
export type Rect = [number, number, number, number];

export class Demo {
  actions = 0;

  constructor(readonly page: Page) {}

  /** Where a plan point (mm) is on screen in the plan view. */
  onPlan(x: number, y: number) {
    return this.page.evaluate(
      ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
      [x, y],
    );
  }

  async click(x: number, y: number, modifier?: "Shift" | "Alt") {
    const p = await this.onPlan(x, y);
    await this.page.mouse.move(p.x, p.y);
    if (modifier) await this.page.keyboard.down(modifier);
    await this.page.mouse.click(p.x, p.y);
    if (modifier) await this.page.keyboard.up(modifier);
    this.actions++;
  }

  async key(name: string) {
    await this.page.keyboard.press(name);
    this.actions++;
  }

  /** Types a value and Enter: one action. */
  async enter(text: string) {
    await this.page.keyboard.type(text);
    await this.page.keyboard.press("Enter");
    this.actions++;
  }

  /** A straight partition from one wall to another: click on the first, click on the second. */
  async partition(from: [number, number], to: [number, number]) {
    await this.click(...from);
    await this.click(...to);
    await this.key("Escape");
  }

  async wallType(id: string) {
    await this.page.getByTestId("tool-wall-type").selectOption(id);
    this.actions++;
  }

  async openingType(name: RegExp) {
    await this.page.getByTestId("tool-opening-type").getByRole("radio", { name }).click();
    this.actions++;
  }

  /** The screen box of the room label inside a rectangle of the plan. */
  async roomLabel([x0, y0, x1, y1]: Rect, name: string) {
    const a = await this.onPlan(x0, y0);
    const b = await this.onPlan(x1, y1);
    const labels = this.page.getByTestId("room-label");
    let target = -1;
    for (let i = 0; i < (await labels.count()); i++) {
      const box = (await labels.nth(i).boundingBox())!;
      const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
      if (
        cx > Math.min(a.x, b.x) &&
        cx < Math.max(a.x, b.x) &&
        cy > Math.min(a.y, b.y) &&
        cy < Math.max(a.y, b.y)
      )
        target = i;
    }
    expect(target, `a room label inside ${name}'s walls`).toBeGreaterThanOrEqual(0);
    return labels.nth(target);
  }

  /** Double-clicks the label inside a room and types its name. */
  async nameRoom(rect: Rect, name: string) {
    await (await this.roomLabel(rect, name)).dblclick();
    this.actions++;
    await expect(this.page.getByTestId("room-name")).toBeFocused();
    await this.enter(name);
    await this.page.keyboard.press("Escape"); // leave the name field so shortcuts work again
    await expect(this.page.getByTestId("room-label").filter({ hasText: name })).toBeVisible();
  }

  /** Shows the project's facts in the inspector (not counted: a person just looks). */
  async projectFacts() {
    await this.page.keyboard.press("v");
    await this.page.keyboard.press("Escape");
  }
}

/** Opens the editor on an empty project, in metres. Not counted. */
export async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await page.getByRole("radio", { name: "m", exact: true }).click();
}

/** The rooms of the demo house, by level, on the walls' reference lines. */
export const ROOMS = {
  living: [0, 0, 5500, 4500],
  kitchen: [5500, 0, 10000, 4500],
  hall: [0, 4500, 3000, 8000],
  wc: [3000, 4500, 5000, 8000],
  study: [5000, 4500, 10000, 8000],
  bedroom1: [0, 0, 5500, 4500],
  bedroom2: [5500, 0, 10000, 4500],
  bedroom3: [6000, 5700, 10000, 8000],
  bathroom: [3000, 5700, 6000, 8000],
  landing: [0, 4500, 3000, 8000],
  corridor: [3000, 4500, 10000, 5700],
} satisfies Record<string, Rect>;

/**
 * The M1 demo house from an empty project in the plan view: a 10 × 8 m, 2-storey, 3-bedroom house with
 * brick cavity outside walls, block partitions, 11 named rooms, 10 doors, 16 windows and two overall
 * dimensions on the ground floor. Leaves the ground floor active and the select tool on.
 */
export async function drawM1House(demo: Demo) {
  const { page } = demo;
  const count = page.getByTestId("entity-count");

  // Ground floor: brick cavity outline, block partitions snapped onto it at round distances.
  await demo.key("l");
  await demo.wallType("walltype-brick-cavity");
  await demo.click(0, 0);
  for (const segment of ["10m<0", "8m<90", "10m<180", "8m<270"]) await demo.enter(segment);
  await demo.key("f");
  await expect(count).toHaveText("4 objects");
  await demo.wallType("walltype-block-partition");
  await demo.click(0, 4500); // on the west wall, a round 4500 from the corner
  await demo.enter("10m<0");
  await demo.key("Escape");
  await demo.partition([5500, 0], [5500, 4500]);
  await demo.partition([3000, 4500], [3000, 8000]);
  await demo.partition([5000, 4500], [5000, 8000]);
  await expect(page.getByTestId("room-label")).toHaveCount(5);

  await demo.key("v");
  await demo.nameRoom(ROOMS.living, "Living");
  await demo.nameRoom(ROOMS.kitchen, "Kitchen");
  await demo.nameRoom(ROOMS.hall, "Hall");
  await demo.nameRoom(ROOMS.wc, "WC");
  await demo.nameRoom(ROOMS.study, "Study");

  // Doors open towards the side clicked: a little off each wall's centreline.
  await demo.key("o");
  await demo.click(60, 6250); // front door into the hall
  await demo.click(1500, 4470); // hall to living
  await demo.click(3030, 6250); // hall to WC
  await demo.click(5530, 2250); // living to kitchen
  await demo.click(7750, 4530); // kitchen to study
  await demo.key("n");
  await demo.openingType(/^Sliding window/);
  await demo.click(2750, 0);
  await demo.click(7750, 0);
  await demo.openingType(/^Casement window/);
  for (const [x, y] of [
    [0, 2250],
    [10000, 2250],
    [7500, 8000],
    [10000, 6250],
    [4000, 8000],
    [1500, 8000],
  ] as const)
    await demo.click(x, y);
  await demo.key("Escape");

  await demo.projectFacts();
  await expect(page.getByTestId("wall-count")).toHaveText("8 · 57500 mm");
  await expect(page.getByTestId("level-rooms")).toHaveText("5 · 71.8 m²");
  await expect(page.getByTestId("door-count")).toHaveText("5");
  await expect(page.getByTestId("window-count")).toHaveText("8");

  // Upper floor: the same outline stacked on the corners below, three bedrooms, a bathroom, and a
  // corridor off the landing so every room has a door.
  await page.getByTestId("add-level").click();
  demo.actions++;
  await demo.key("l");
  await demo.wallType("walltype-brick-cavity");
  await demo.click(0, 0);
  for (const segment of ["10m<0", "8m<90", "10m<180", "8m<270"]) await demo.enter(segment);
  await demo.wallType("walltype-block-partition");
  await demo.click(0, 4500); // the corner of the wall below
  await demo.enter("10m<0");
  await demo.key("Escape");
  await demo.partition([5500, 0], [5500, 4500]);
  await demo.partition([3000, 4500], [3000, 8000]);
  await demo.partition([3000, 5700], [10000, 5700]); // the corridor
  await demo.partition([6000, 5700], [6000, 8000]);
  await expect(page.getByTestId("room-label")).toHaveCount(6);

  await demo.key("v");
  await demo.nameRoom(ROOMS.bedroom1, "Bedroom 1");
  await demo.nameRoom(ROOMS.bedroom2, "Bedroom 2");
  await demo.nameRoom(ROOMS.bedroom3, "Bedroom 3");
  await demo.nameRoom(ROOMS.bathroom, "Bathroom");
  await demo.nameRoom(ROOMS.landing, "Landing");
  await demo.nameRoom(ROOMS.corridor, "Corridor");

  await demo.key("o");
  await demo.click(3030, 5100); // landing to corridor
  await demo.click(1500, 4470); // landing to bedroom 1
  await demo.click(7750, 4470); // corridor to bedroom 2
  await demo.click(4500, 5730); // corridor to bathroom
  await demo.click(8000, 5730); // corridor to bedroom 3
  await demo.key("n");
  for (const [x, y] of [
    [2750, 0],
    [0, 2250],
    [7750, 0],
    [10000, 2250],
    [8000, 8000],
    [10000, 6850],
    [4500, 8000],
    [1500, 8000],
  ] as const)
    await demo.click(x, y);
  await demo.key("Escape");

  // Overall dimensions on the ground floor, outer corner to outer corner. Zoom out a notch first
  // to make room for them around the house.
  await page.getByTestId("level-button").filter({ hasText: "Ground floor" }).click();
  demo.actions++;
  const centre = await demo.onPlan(5000, 4000);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.wheel(0, 200);
  demo.actions++;
  await demo.key("m");
  await demo.click(-157.5, -157.5);
  await demo.click(10157.5, -157.5);
  await demo.click(5000, -1200);
  await demo.click(10157.5, -157.5);
  await demo.click(10157.5, 8157.5);
  await demo.click(11200, 4000);
  await demo.key("Escape");
  await expect(page.getByTestId("dimension-label")).toHaveText(["10315 mm", "8315 mm"]);

  await demo.projectFacts();
  await expect(count).toHaveText("43 objects");
  await expect(page.getByTestId("level-count")).toHaveText("2");
  await expect(page.getByTestId("wall-count")).toHaveText("17 · 120800 mm");
  await expect(page.getByTestId("room-count")).toHaveText("11 · 142.8 m²");
  await expect(page.getByTestId("door-count")).toHaveText("10");
  await expect(page.getByTestId("window-count")).toHaveText("16");
}
