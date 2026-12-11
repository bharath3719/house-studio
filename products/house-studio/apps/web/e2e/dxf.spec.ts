import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

type Vec2 = [number, number];
type Underlay = {
  name: string;
  position: Vec2;
  scale: number;
  rotation: number;
  pixels: Vec2;
  drawing: { origin: Vec2; hidden: string[]; roles: Record<string, string> } | null;
};
type Wall = { id: string; start: Vec2; end: Vec2; thickness: number; flipped: boolean };
type Opening = { host: string; typeId: string; offset: number; width: number; hinge: string; side: string };
type TestHook = {
  houseStudioTest: {
    toPlan: (x: number, y: number) => { x: number; y: number };
    underlays: () => Underlay[];
    walls: () => Wall[];
    openings: () => Opening[];
  };
};

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so readouts are stable.
  await setUnits(page, "metric");
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
}

const underlays = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.underlays());
const walls = (page: Page) => page.evaluate(() => (window as unknown as TestHook).houseStudioTest.walls());
const openings = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.openings());

async function pointPlan(page: Page, [x, y]: Vec2) {
  const p = await page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
  await page.mouse.move(p.x - 6, p.y - 4);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  return p;
}

async function clickPlan(page: Page, at: Vec2) {
  const p = await pointPlan(page, at);
  await page.mouse.click(p.x, p.y);
}

/**
 * A ground floor drawn in millimetres: a 6 × 4 m room of 200 mm walls (centrelines from (0, 0) to
 * (6000, 4000)), a 900 mm door in the bottom wall hung from x 2000 and swinging in, a 1200 mm window in the
 * top wall, a table, and a note on a layer that's switched off.
 */
function groundFloor(): Buffer {
  const out: (string | number)[] = [];
  const pair = (code: number, value: string | number) => out.push(String(code).padStart(3), value);
  const line = (layer: string, x0: number, y0: number, x1: number, y1: number) => {
    pair(0, "LINE");
    pair(8, layer);
    pair(10, x0);
    pair(20, y0);
    pair(30, 0);
    pair(11, x1);
    pair(21, y1);
    pair(31, 0);
  };
  const layers: [string, number][] = [
    ["0", 7],
    ["A-WALL", 7],
    ["A-DOOR", 3],
    ["A-GLAZ", 4],
    ["A-FURN", 8],
    ["A-ANNO-NOTE", -2],
  ];
  pair(999, "written by hand for House Studio's tests");
  pair(0, "SECTION");
  pair(2, "HEADER");
  pair(9, "$ACADVER");
  pair(1, "AC1027");
  pair(9, "$INSUNITS");
  pair(70, 4);
  pair(0, "ENDSEC");
  pair(0, "SECTION");
  pair(2, "TABLES");
  pair(0, "TABLE");
  pair(2, "LAYER");
  for (const [name, colour] of layers) {
    pair(0, "LAYER");
    pair(2, name);
    pair(70, 0);
    pair(62, colour);
    pair(6, "CONTINUOUS");
  }
  pair(0, "ENDTAB");
  pair(0, "ENDSEC");
  pair(0, "SECTION");
  pair(2, "ENTITIES");
  // Bottom wall, with the door's gap from x 2000 to 2900.
  line("A-WALL", -100, -100, 2000, -100);
  line("A-WALL", 2900, -100, 6100, -100);
  line("A-WALL", 100, 100, 2000, 100);
  line("A-WALL", 2900, 100, 5900, 100);
  line("A-WALL", 2000, -100, 2000, 100);
  line("A-WALL", 2900, -100, 2900, 100);
  // Top wall, with the window's gap from x 3000 to 4200.
  line("A-WALL", -100, 4100, 3000, 4100);
  line("A-WALL", 4200, 4100, 6100, 4100);
  line("A-WALL", 100, 3900, 3000, 3900);
  line("A-WALL", 4200, 3900, 5900, 3900);
  line("A-WALL", 3000, 3900, 3000, 4100);
  line("A-WALL", 4200, 3900, 4200, 4100);
  // Side walls.
  line("A-WALL", -100, -100, -100, 4100);
  line("A-WALL", 100, 100, 100, 3900);
  line("A-WALL", 6100, -100, 6100, 4100);
  line("A-WALL", 5900, 100, 5900, 3900);
  // The door: its leaf open at right angles and its swing.
  line("A-DOOR", 2000, 100, 2000, 1000);
  pair(0, "ARC");
  pair(8, "A-DOOR");
  pair(10, 2000);
  pair(20, 100);
  pair(30, 0);
  pair(40, 900);
  pair(50, 0);
  pair(51, 90);
  // The window's glazing.
  line("A-GLAZ", 3000, 3990, 4200, 3990);
  line("A-GLAZ", 3000, 4010, 4200, 4010);
  // A table, and a note.
  line("A-FURN", 4000, 1500, 5200, 1500);
  line("A-FURN", 5200, 1500, 5200, 2400);
  line("A-FURN", 5200, 2400, 4000, 2400);
  line("A-FURN", 4000, 2400, 4000, 1500);
  pair(0, "TEXT");
  pair(8, "A-ANNO-NOTE");
  pair(10, 2500);
  pair(20, 2000);
  pair(30, 0);
  pair(40, 250);
  pair(1, "Living");
  pair(0, "ENDSEC");
  pair(0, "EOF");
  return Buffer.from(out.join("\r\n") + "\r\n", "latin1");
}

async function importFile(page: Page, name: string, buffer: Buffer) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("import-underlay").click();
  await (await chooser).setFiles({ name, mimeType: "application/dxf", buffer });
}

function expectNear(actual: Vec2, expected: Vec2, tolerance: number) {
  expect(Math.abs(actual[0] - expected[0]), `x of ${actual} near ${expected}`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual[1] - expected[1]), `y of ${actual} near ${expected}`).toBeLessThanOrEqual(tolerance);
}

test("M3 DXF: import a drawing, snap to it exactly, and make its walls, doors and windows", async ({
  page,
}) => {
  await openEditor(page);
  await importFile(page, "ground-floor.dxf", groundFloor());

  // It lands where its own coordinates say, in millimetres, selected; the note's layer starts hidden.
  const shown = page.getByTestId("plan-underlay");
  await expect(shown).toHaveAttribute("data-kind", "drawing");
  await expect(shown).toHaveAttribute("data-status", "ready");
  await expect(shown).toHaveAttribute("data-name", "ground-floor");
  await expect(page.getByTestId("plan-linework")).toHaveAttribute("d", /M/);
  await expect(page.getByTestId("underlay-drawing")).toHaveText("DXF, millimetres");
  await expect(page.getByTestId("underlay-units")).toHaveValue("mm");
  await expect(page.getByTestId("entity-count")).toHaveText("0 objects");
  const [u] = await underlays(page);
  expect(u!.scale).toBe(1);
  expect(u!.drawing!.hidden).toEqual(["A-ANNO-NOTE"]);
  expect(u!.drawing!.roles).toEqual({ "A-WALL": "walls", "A-DOOR": "doors", "A-GLAZ": "windows" });

  // Its layers, with what each draws guessed from its name; empty layers aren't listed.
  const layers = page.getByTestId("drawing-layer");
  await expect(layers).toHaveCount(5);
  const layer = (name: string) => page.locator(`[data-testid="drawing-layer"][data-name="${name}"]`);
  await expect(layer("A-WALL").getByTestId("drawing-layer-role")).toHaveValue("walls");
  await expect(layer("A-FURN").getByTestId("drawing-layer-role")).toHaveValue("none");
  await expect(layer("A-ANNO-NOTE").getByTestId("drawing-layer-shown")).not.toBeChecked();

  // Hiding a layer is one undo step; showing it again too.
  await layer("A-FURN").getByTestId("drawing-layer-shown").uncheck();
  expect((await underlays(page))[0]!.drawing!.hidden).toEqual(["A-ANNO-NOTE", "A-FURN"]);
  await page.keyboard.press("Control+z");
  expect((await underlays(page))[0]!.drawing!.hidden).toEqual(["A-ANNO-NOTE"]);

  // The wall tool snaps to the walls' centreline corners, with their thickness, and to the drawing's points.
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await pointPlan(page, [4006, 1495]);
  await expect(page.getByTestId("snap-tag")).toHaveText("Drawing point");
  await clickPlan(page, [30, -40]);
  await expect(page.getByTestId("snap-tag")).toHaveText("Plan corner · 200 mm");
  await clickPlan(page, [5965, 45]);
  await page.keyboard.press("Escape");
  const [drawn] = await walls(page);
  expect(drawn!.start[0]).toBeCloseTo(0, 6);
  expect(drawn!.start[1]).toBeCloseTo(0, 6);
  expect(drawn!.end[0]).toBeCloseTo(6000, 6);
  expect(drawn!.end[1]).toBeCloseTo(0, 6);

  // Make walls: the other three walls, the window, and the door on the wall already drawn; one undo step.
  await page.keyboard.press("v");
  await page.keyboard.press("Escape");
  await page.getByTestId("underlay-item").click();
  await page.getByTestId("underlay-make-walls").click();
  await expect(page.getByTestId("entity-count")).toHaveText("6 objects");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("room-count")).toHaveText(/^1 · /);
  const made = await walls(page);
  expect(made).toHaveLength(4);
  const corners: Vec2[] = [
    [0, 0],
    [6000, 0],
    [6000, 4000],
    [0, 4000],
  ];
  for (const w of made) {
    for (const end of [w.start, w.end])
      expect(
        corners.some((c) => Math.hypot(c[0] - end[0], c[1] - end[1]) < 0.01),
        `${end} is a corner`,
      ).toBe(true);
    if (w.id === drawn!.id) continue;
    expect(w.thickness).toBeCloseTo(200, 6);
    // Exterior layers face out of the room.
    const mid: Vec2 = [(w.start[0] + w.end[0]) / 2, (w.start[1] + w.end[1]) / 2];
    const left: Vec2 = [-(w.end[1] - w.start[1]), w.end[0] - w.start[0]];
    const roomOnLeft = left[0] * (3000 - mid[0]) + left[1] * (2000 - mid[1]) > 0;
    expect(w.flipped, `wall from ${w.start} to ${w.end}`).toBe(!roomOnLeft);
  }
  const placed = await openings(page);
  expect(placed).toHaveLength(2);
  const centreOf = (o: Opening): Vec2 => {
    const host = made.find((w) => w.id === o.host)!;
    const length = Math.hypot(host.end[0] - host.start[0], host.end[1] - host.start[1]);
    const t = o.offset / length;
    return [
      host.start[0] + (host.end[0] - host.start[0]) * t,
      host.start[1] + (host.end[1] - host.start[1]) * t,
    ];
  };
  const door = placed.find((o) => o.typeId.startsWith("door"))!;
  const window = placed.find((o) => o.typeId.startsWith("window"))!;
  expect(door.host).toBe(drawn!.id);
  expect(door.width).toBeCloseTo(900, 1);
  expectNear(centreOf(door), [2450, 0], 0.1);
  // Hung from x 2000, the wall's start end, and opening into the room, on its left.
  expect(door.hinge).toBe("start");
  expect(door.side).toBe("left");
  expect(window.width).toBeCloseTo(1200, 1);
  expectNear(centreOf(window), [3600, 4000], 0.1);

  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("entity-count")).toHaveText("1 object");
  expect(await openings(page)).toHaveLength(0);
  await page.keyboard.press("Control+y");
  await expect(page.getByTestId("entity-count")).toHaveText("6 objects");

  // Kept through a reload, drawing and layer settings included.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(shown).toHaveAttribute("data-status", "ready");
  await expect(page.getByTestId("plan-linework")).toHaveAttribute("d", /M/);
  expect((await underlays(page))[0]!.drawing!.roles).toEqual({
    "A-WALL": "walls",
    "A-DOOR": "doors",
    "A-GLAZ": "windows",
  });
});

test("M3 DXF: binary DXF files are refused with a reason", async ({ page }) => {
  await openEditor(page);
  await importFile(page, "plan.dxf", Buffer.from("AutoCAD Binary DXF\r\n\x1a\0\0\0\0\0", "latin1"));
  await expect(page.getByRole("alert")).toContainText("binary DXF");
  await expect(page.getByTestId("plan-underlay")).toHaveCount(0);
});
