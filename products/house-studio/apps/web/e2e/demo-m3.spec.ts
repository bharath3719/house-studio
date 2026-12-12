import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync, unzlibSync } from "fflate";
import { Demo, openEditor, type Rect } from "./demoHouse";

/**
 * The M3 demo, end to end: a real floor plan traced into a furnished 3D house and exported. USDA Plan
 * No. 7048 (1950, public domain: e2e/fixtures/README.md), a scanned page with the plan in one corner, is
 * imported and scaled from its 28' dimension. Its outline and partitions are traced, its four rooms named,
 * and doors and windows put where it has them. Then a gable roof goes on, each room is furnished and given
 * a ceiling light, and the house is exported as a PDF plan, a PNG render, a glTF model and an OBJ model.
 *
 * Every click is given in the scan's own pixels, so the steps follow the drawing whatever scale the
 * calibration gives it.
 */

type Vec2 = [number, number];
type Underlay = { position: Vec2; scale: number; rotation: number; pixels: Vec2 };
type Wall = { start: Vec2; end: Vec2 };
type GltfNode = { name?: string; children?: number[] };
type TestHook = { houseStudioTest: { underlays: () => Underlay[]; walls: () => Wall[] } };

const underlays = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.underlays());
const walls = (page: Page) => page.evaluate(() => (window as unknown as TestHook).houseStudioTest.walls());

const SCAN = fileURLToPath(new URL("./fixtures/usda-plan-7048.jpg", import.meta.url));

/** Where the drawing's features are, in the scan's pixels (x right, y down). */
const PX = {
  // Set scale: the outside corners of the front wall, which the plan dimensions as 28'.
  scale: [
    [175, 1826],
    [1214, 1826],
  ],
  // The outline's corners, clockwise from the front left; clicked a little off, as a person would.
  outline: [
    [188, 1838],
    [1202, 1833],
    [1208, 3381],
    [506, 3387],
    [513, 2508],
    [182, 2514],
  ],
  // Partitions, each from a wall to a wall: kitchen and passage, bath, bedroom 1's side, between the bedrooms.
  partitions: [
    [
      [1205, 2310],
      [612, 2311],
      [610, 2514],
    ],
    [
      [611, 2511],
      [1203, 2518],
    ],
    [
      [760, 2514],
      [760, 2960],
    ],
    [
      [510, 2958],
      [1203, 2960],
    ],
  ],
  // Doors, clicked on the side they open towards.
  outerDoors: [
    [514, 2632], // the front door, into the hall
    [1210, 2121], // the back door, out to the porch
  ],
  innerDoors: [
    [689, 2507], // the bath
    [765, 2785], // bedroom 1
    [678, 2961], // bedroom 2
  ],
  windows: [
    [923, 1835],
    [1205, 2000],
    [1205, 2244],
    [1205, 2678],
    [1205, 2799],
    [1205, 3040],
    [679, 3384],
    [509, 3040],
    [260, 2511],
    [384, 2511],
    [184, 1977],
    [184, 2111],
  ],
  bathWindow: [1205, 2464],
  roof: [918, 2665],
  rooms: {
    living: [188, 1838, 1202, 2310],
    bath: [612, 2311, 1203, 2512],
    bedroom1: [760, 2514, 1203, 2958],
    bedroom2: [510, 2958, 1208, 3381],
  },
};

test.beforeEach(async ({ page }) => {
  // Downloads rather than the browser's save dialog, which a test can't answer.
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      value: undefined,
      configurable: true,
      writable: true,
    });
  });
});

test("M3 demo: a scanned plan traced into a furnished 3D house and exported", async ({ page }) => {
  test.setTimeout(240_000);
  const demo = new Demo(page);
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  const started = Date.now();
  const count = page.getByTestId("entity-count");

  const name = page.getByTestId("project-name");
  await name.fill("Plan 7048");
  await name.press("Enter");
  demo.actions++;

  // ── The scan ────────────────────────────────────────────────
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("import-underlay").click();
  await (await chooser).setFiles(SCAN);
  demo.actions += 2;
  await expect(page.getByTestId("plan-underlay")).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });
  await expect(page.getByTestId("underlay-task")).toContainText("Set scale");

  let underlay = (await underlays(page))[0]!;
  /** A scan pixel in the plan, mm. */
  const at = ([x, y]: readonly number[]): Vec2 => {
    const u = underlay;
    const lx = (x! - u.pixels[0] / 2) * u.scale;
    const ly = (u.pixels[1] / 2 - y!) * u.scale;
    const [c, s] = [Math.cos(u.rotation), Math.sin(u.rotation)];
    return [u.position[0] + lx * c - ly * s, u.position[1] + lx * s + ly * c];
  };
  const click = (px: readonly number[]) => demo.click(...at(px));
  const rect = ([x0, y0, x1, y1]: readonly number[]): Rect => [...at([x0!, y0!]), ...at([x1!, y1!])];

  // Set scale from the 28' across the front: the outside corners of its walls, where it's measured to.
  const [left, right] = PX.scale as [Vec2, Vec2];
  const leftAt = await demo.onPlan(...at(left));
  await page.mouse.move(leftAt.x - 8, leftAt.y - 6);
  await page.mouse.move(leftAt.x, leftAt.y, { steps: 3 });
  await expect(page.getByTestId("snap-tag")).toHaveText(/^Plan face corner · /);
  await click(left);
  await click(right);
  await demo.enter("28'");
  underlay = (await underlays(page))[0]!;
  // 28' over the 1039 pixels between those corners.
  expect(underlay.scale).toBeGreaterThan(8);
  expect(underlay.scale).toBeLessThan(8.4);

  // Bring the house into view: drag it to the middle of the plan, then zoom in until it fills it. The scan
  // is still selected, and dragging a selected scan moves it, so Escape first.
  await demo.key("Escape");
  const canvas = (await page.getByTestId("plan-canvas").boundingBox())!;
  const middle = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
  const house = await demo.onPlan(...at([695, 2610]));
  await page.mouse.move(house.x, house.y);
  await page.mouse.down();
  await page.mouse.move(middle.x, middle.y, { steps: 6 });
  await page.mouse.up();
  demo.actions++;
  for (let notch = 0; notch < 10; notch++) {
    const top = await demo.onPlan(...at(PX.outline[0]!));
    const bottom = await demo.onPlan(...at(PX.outline[2]!));
    if (bottom.y - top.y > canvas.height * 0.8) break;
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.wheel(0, -100);
    demo.actions++;
  }
  for (const corner of [PX.outline[0]!, PX.outline[2]!]) {
    const p = await demo.onPlan(...at(corner));
    expect(p.x, "the house is in view").toBeGreaterThan(canvas.x);
    expect(p.x, "the house is in view").toBeLessThan(canvas.x + canvas.width);
    expect(p.y, "the house is in view").toBeGreaterThan(canvas.y);
    expect(p.y, "the house is in view").toBeLessThan(canvas.y + canvas.height);
  }

  // ── Walls ───────────────────────────────────────────────────
  // Timber frame outside, traced corner to corner; clicking the first corner again closes the loop.
  await demo.key("l");
  await demo.wallType("walltype-timber-frame");
  for (const p of [...PX.outline, PX.outline[0]!]) await click(p);
  await expect(count).toHaveText("6 objects");
  // Stud partitions. The ink of some stops short of the wall they meet, or runs past it; they join anyway.
  await demo.wallType("walltype-stud-partition");
  for (const chain of PX.partitions) {
    for (const p of chain) await click(p);
    await demo.key("Escape");
  }
  await expect(page.getByTestId("room-label")).toHaveCount(4);
  // The scan is a little skewed, but every traced wall comes out square.
  for (const w of await walls(page)) {
    const square = Math.abs(w.start[0] - w.end[0]) < 1e-6 || Math.abs(w.start[1] - w.end[1]) < 1e-6;
    expect(square, `wall ${w.start} → ${w.end} is square`).toBe(true);
  }

  await demo.key("v");
  await demo.nameRoom(rect(PX.rooms.living), "Living");
  await demo.nameRoom(rect(PX.rooms.bath), "Bath");
  await demo.nameRoom(rect(PX.rooms.bedroom1), "Bedroom 1");
  await demo.nameRoom(rect(PX.rooms.bedroom2), "Bedroom 2");

  // ── Doors and windows ───────────────────────────────────────
  /** Types a value into a tool's field and presses Enter, then Escape to leave it: one action. */
  const commit = async (testId: string, text: string) => {
    const field = page.getByTestId(testId);
    await field.fill(text);
    await field.press("Enter");
    await field.press("Escape");
    demo.actions++;
  };
  await demo.key("o");
  for (const p of PX.outerDoors) await click(p);
  await commit("tool-opening-width", "750");
  for (const p of PX.innerDoors) await click(p);
  // Windows 900 wide, as drawn in pairs; a narrow one in the bath.
  await demo.key("n");
  await commit("tool-opening-width", "900");
  for (const p of PX.windows) await click(p);
  await commit("tool-opening-width", "600");
  await click(PX.bathWindow);
  await demo.key("Escape");

  // ── A gable roof ────────────────────────────────────────────
  await demo.key("r");
  await click(PX.roof);
  await expect(page.getByTestId("roof-name")).toHaveValue("Roof 1");
  await demo.key("Escape");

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

  // The kitchen: a run along the front wall from the fridge in the corner, the sink under the window, and
  // a table for four, the far chairs turned round.
  for (const [item, x] of [
    ["fridge", 1152],
    ["kitchen-base", 1078],
    ["kitchen-cooker", 1004],
    ["kitchen-sink", 923],
    ["kitchen-base", 849],
  ] as const) {
    await card(item, "kitchen");
    await click([x, 1866]);
  }
  await card("dining-table", "dining");
  await click([1041, 2100]);
  await card("dining-chair", "dining");
  await click([992, 2014]);
  await click([1090, 2014]);
  await demo.key("Space");
  await demo.key("Space");
  await click([992, 2186]);
  await click([1090, 2186]);

  // The living room: a sofa against the side wall, a rug and a coffee table before it, an armchair in the
  // front corner and a floor lamp.
  await card("rug", "decor");
  await click([365, 2174]);
  await card("sofa-3", "living");
  await click([230, 2174]);
  await card("coffee-table", "living");
  await click([365, 2174]);
  await card("armchair", "living");
  await click([242, 1891]);
  await card("floor-lamp", "lighting");
  await click([230, 2333]);

  // The bath, then the two bedrooms, each bed's head to a wall.
  await card("bathtub", "bathroom");
  await click([1127, 2370]);
  await card("toilet", "bathroom");
  await click([955, 2346]);
  await card("basin", "bathroom");
  await click([857, 2346]);
  await card("bed-double", "bedroom");
  await click([980, 2653]);
  await card("bedside-table", "bedroom");
  await click([857, 2567]);
  await click([1103, 2567]);
  await card("wardrobe", "bedroom");
  await click([1103, 2911]);
  await card("bed-double", "bedroom");
  await click([918, 3071]);
  await card("bedside-table", "bedroom");
  await click([795, 2997]);
  await click([1041, 2997]);
  await card("wardrobe", "bedroom");
  await click([586, 3329]);
  await card("chest-of-drawers", "bedroom");
  await click([1127, 3335]);

  // A ceiling light in every room: each goes to the middle of the room it's clicked in. The open-plan
  // living room, kitchen and hall take theirs where the room's label is.
  await card("ceiling-light", "lighting");
  for (const p of [
    [906, 2413],
    [980, 2733],
    [857, 3169],
  ])
    await click(p);
  const living = (await page.getByTestId("room-label").filter({ hasText: "Living" }).boundingBox())!;
  await page.mouse.click(living.x + living.width / 2, living.y + living.height / 2);
  demo.actions++;
  await demo.key("Escape");

  await demo.projectFacts();
  await expect(page.getByTestId("wall-count")).toHaveText(/^11 · /);
  await expect(page.getByTestId("room-count")).toHaveText(/^4 · /);
  await expect(page.getByTestId("door-count")).toHaveText("5");
  await expect(page.getByTestId("window-count")).toHaveText("13");
  await expect(page.getByTestId("roof-count")).toHaveText("1");
  await expect(page.getByTestId("furniture-count")).toHaveText("31");
  await expect(count).toHaveText("61 objects");

  // ── In 3D ───────────────────────────────────────────────────
  await page.getByRole("radio", { name: "3D", exact: true }).click();
  demo.actions++;
  await demo.key("f");
  await page.screenshot({ path: test.info().outputPath("house.png") });

  // ── Exports ─────────────────────────────────────────────────
  const exportAs = async (format: "pdf" | "png" | "glb" | "obj", choose?: () => Promise<void>) => {
    await page.getByTestId("export-open").click();
    await page.getByTestId(`export-format-${format}`).click();
    demo.actions += 2;
    if (choose) await choose();
    const download = page.waitForEvent("download");
    await page.getByTestId("export-run").click();
    demo.actions++;
    const file = await download;
    await expect(page.getByTestId("export-dialog")).toBeHidden();
    return { name: file.suggestedFilename(), bytes: new Uint8Array(readFileSync((await file.path())!)) };
  };

  // The plan to scale on A3, with its rooms named.
  const pdf = await exportAs("pdf");
  expect(pdf.name).toBe("Plan 7048 plan.pdf");
  const words: string[] = [];
  for (const m of new TextDecoder("latin1")
    .decode(pdf.bytes)
    .matchAll(/<<([^>]*\/Filter \/FlateDecode[^>]*)>>\s*stream\r?\n/g)) {
    const length = Number(/\/Length (\d+)/.exec(m[1]!)![1]);
    const start = m.index + m[0].length;
    const content = new TextDecoder("latin1").decode(unzlibSync(pdf.bytes.subarray(start, start + length)));
    for (const t of content.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)) words.push(t[1]!.replace(/\\(.)/g, "$1"));
  }
  expect(words).toEqual(expect.arrayContaining(["Plan 7048", "Living", "Bath", "Bedroom 1", "Bedroom 2"]));

  // A render of the 3D view.
  const png = await exportAs("png");
  expect(png.name).toBe("Plan 7048 render.png");
  expect(Array.from(png.bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

  // The house as glTF: walls, openings, the roof and the furniture, and no scan.
  const glb = await exportAs("glb");
  expect(glb.name).toBe("Plan 7048.glb");
  const view = new DataView(glb.bytes.buffer, glb.bytes.byteOffset, glb.bytes.byteLength);
  const gltf = JSON.parse(strFromU8(glb.bytes.subarray(20, 20 + view.getUint32(12, true)))) as {
    scenes: { nodes: number[] }[];
    nodes: GltfNode[];
  };
  const children = (node: GltfNode) => (node.children ?? []).map((i) => gltf.nodes[i]!);
  const root = gltf.nodes[gltf.scenes[0]!.nodes[0]!]!;
  const ground = children(root).find((n) => n.name === "Ground floor")!;
  const names = children(ground).map((n) => n.name ?? "");
  expect(names).toEqual(
    expect.arrayContaining(["Wall 1", "Door 1", "Window 13", "Roof 1", "Fridge freezer 1"]),
  );
  expect(names.some((n) => n.includes("usda"))).toBe(false);

  // And as OBJ, roof included.
  const obj = await exportAs("obj", async () => {
    await page.getByTestId("export-roofs").check();
    demo.actions++;
  });
  expect(obj.name).toBe("Plan 7048 (OBJ).zip");
  const files = unzipSync(obj.bytes);
  expect(Object.keys(files)).toEqual(expect.arrayContaining(["Plan_7048.obj", "Plan_7048.mtl"]));
  expect(strFromU8(files["Plan_7048.obj"]!)).toContain("o Ground floor / Roof 1");

  const seconds = Math.round((Date.now() - started) / 1000);
  test.info().annotations.push({ type: "demo", description: `M3: ${demo.actions} actions in ${seconds} s` });
  console.log(`M3 demo: ${demo.actions} actions in ${seconds} s`);

  // Everything, the scan included, is kept with the project.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(count).toHaveText("61 objects");
  expect(await underlays(page)).toHaveLength(1);
});
