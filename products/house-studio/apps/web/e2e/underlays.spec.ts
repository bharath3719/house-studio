import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

type Vec2 = [number, number];
type Underlay = {
  name: string;
  position: Vec2;
  scale: number;
  rotation: number;
  opacity: number;
  pixels: Vec2;
  paper: number | null;
};
type Wall = { start: Vec2; end: Vec2; thickness: number };
type TestHook = {
  houseStudioTest: {
    toPlan: (x: number, y: number) => { x: number; y: number };
    underlays: () => Underlay[];
    walls: () => Wall[];
  };
};

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so typed lengths and readouts are stable.
  await setUnits(page, "metric");
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
}

const underlays = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.underlays());
const walls = (page: Page) => page.evaluate(() => (window as unknown as TestHook).houseStudioTest.walls());

async function clickPlan(page: Page, [x, y]: Vec2) {
  const p = await page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
  await page.mouse.move(p.x - 6, p.y - 4);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  await page.mouse.click(p.x, p.y);
}

/** Where an image pixel (x right, y down) of an underlay is in the plan, mm. */
function pixelToPlan(u: Underlay, [x, y]: Vec2): Vec2 {
  const lx = (x - u.pixels[0] / 2) * u.scale;
  const ly = (u.pixels[1] / 2 - y) * u.scale;
  const [c, s] = [Math.cos(u.rotation), Math.sin(u.rotation)];
  return [u.position[0] + lx * c - ly * s, u.position[1] + lx * s + ly * c];
}

/**
 * A scanned plan, 1000 × 800 px at 10 mm a pixel: a 6 × 4 m room of 200 mm walls (centrelines at x 200
 * and 800, y 200 and 600 px), split by a 100 mm partition at x 500, with a title under it.
 */
async function planPicture(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(1000, 800);
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fbfaf6";
    g.fillRect(0, 0, 1000, 800);
    g.fillStyle = "#1a1a1a";
    g.fillRect(190, 190, 620, 20);
    g.fillRect(190, 590, 620, 20);
    g.fillRect(190, 190, 20, 420);
    g.fillRect(790, 190, 20, 420);
    g.fillRect(495, 210, 10, 380);
    g.font = "24px sans-serif";
    g.fillText("Ground floor", 430, 700);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    let text = "";
    for (const byte of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(byte);
    return btoa(text);
  });
  return Buffer.from(base64, "base64");
}

/** A PDF with one A4 page per content stream, written by hand. */
function pdf(pages: string[]): Buffer {
  const objects = ["", "<< /Type /Catalog /Pages 2 0 R >>"];
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  for (const [i, content] of pages.entries()) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

async function importFile(page: Page, name: string, mimeType: string, buffer: Buffer) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("import-underlay").click();
  await (await chooser).setFiles({ name, mimeType, buffer });
}

function expectNear(actual: Vec2, expected: Vec2, tolerance: number) {
  expect(Math.abs(actual[0] - expected[0]), `x of ${actual} near ${expected}`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual[1] - expected[1]), `y of ${actual} near ${expected}`).toBeLessThanOrEqual(tolerance);
}

test("M3 underlays: import a plan picture, set its scale, straighten and move it, trace its walls", async ({
  page,
}) => {
  await openEditor(page);
  await importFile(page, "ground-floor.png", "image/png", await planPicture(page));

  // It lands in the middle of the view, 15 m across, selected, with Set scale started.
  const shown = page.getByTestId("plan-underlay");
  await expect(shown).toHaveAttribute("data-status", "ready");
  await expect(shown).toHaveAttribute("data-name", "ground-floor");
  await expect(page.getByTestId("underlay-name")).toHaveValue("ground-floor");
  await expect(page.getByTestId("underlay-task")).toContainText("Set scale");
  let [u] = await underlays(page);
  expect(u!.scale).toBeCloseTo(15, 5);
  // The picture hasn't added an object.
  await expect(page.getByTestId("entity-count")).toHaveText("0 objects");

  // Set scale: the two top corners snap to the drawing's corners; the wall between is 6 m.
  await clickPlan(page, pixelToPlan(u!, [204, 205]));
  // Its walls are 20 px thick: 300 mm at the starting scale.
  await expect(page.getByTestId("snap-tag")).toHaveText(
    /^Plan corner · 29\d(\.\d)? mm|^Plan corner · 30\d(\.\d)? mm/,
  );
  await clickPlan(page, pixelToPlan(u!, [796, 204]));
  await expect(page.getByTestId("underlay-task")).toContainText("type the real length");
  await page.keyboard.type("6m");
  await page.keyboard.press("Enter");
  [u] = await underlays(page);
  expect(u!.scale).toBeGreaterThan(9.95);
  expect(u!.scale).toBeLessThan(10.05);
  const width = parseFloat(await page.getByTestId("underlay-width").inputValue());
  expect(Math.abs(width - 10_000)).toBeLessThan(50);

  // Straighten: turned 3° by hand, two clicks along the top wall turn it back.
  await page.getByTestId("underlay-rotation").fill("3");
  await page.getByTestId("underlay-rotation").press("Enter");
  [u] = await underlays(page);
  expect(u!.rotation).toBeCloseTo((3 * Math.PI) / 180, 5);
  await page.getByTestId("underlay-straighten").click();
  await clickPlan(page, pixelToPlan(u!, [320, 203]));
  await expect(page.getByTestId("snap-tag")).toContainText("Plan wall");
  await clickPlan(page, pixelToPlan(u!, [680, 197]));
  [u] = await underlays(page);
  expect(Math.abs(u!.rotation)).toBeLessThan((0.15 * Math.PI) / 180);

  // Move: its top-left corner onto the plan's (0, 4 m).
  await page.getByTestId("underlay-move").click();
  await clickPlan(page, pixelToPlan(u!, [203, 204]));
  await clickPlan(page, [0, 4000]);
  [u] = await underlays(page);
  expectNear(pixelToPlan(u!, [200, 200]), [0, 4000], 3);

  // Trace: corners clicked roughly snap to the drawing's; the partition ends on the outer walls.
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  await page.keyboard.press("l");
  for (const p of [
    [40, 3950],
    [5960, 3955],
    [5950, 40],
    [45, 50],
    [40, 3950],
  ] as Vec2[])
    await clickPlan(page, p);
  // Clicking the first corner again closed the loop and finished it.
  await expect(page.getByTestId("entity-count")).toHaveText("4 objects");
  await clickPlan(page, [3010, 3870]);
  await clickPlan(page, [2990, 130]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("entity-count")).toHaveText(/^[5-7] objects$/);
  await page.keyboard.press("v");
  const corners: Vec2[] = [
    [0, 4000],
    [6000, 4000],
    [6000, 0],
    [0, 0],
    [3000, 4000],
    [3000, 0],
  ];
  for (const w of await walls(page))
    for (const end of [w.start, w.end]) {
      const nearest = corners.reduce((a, b) =>
        Math.hypot(a[0] - end[0], a[1] - end[1]) < Math.hypot(b[0] - end[0], b[1] - end[1]) ? a : b,
      );
      expectNear(end, nearest, 6);
    }
  await expect(page.getByTestId("room-count")).toHaveText(/^2 · /);

  // Hidden and shown from the level bar; kept through a reload, picture included.
  await page.getByTestId("show-underlays").click();
  await expect(shown).toHaveCount(0);
  await page.getByTestId("show-underlays").click();
  await expect(shown).toHaveCount(1);
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect(shown).toHaveAttribute("data-status", "ready");
  expectNear(pixelToPlan((await underlays(page))[0]!, [200, 200]), [0, 4000], 3);

  // Selected from the Underlays panel and deleted; undo brings it back.
  await page.getByTestId("underlay-item").click();
  await page.getByRole("button", { name: "Delete underlay" }).click();
  await expect(shown).toHaveCount(0);
  await expect(page.getByTestId("room-count")).toHaveText(/^2 · /);
  await page.keyboard.press("Control+z");
  await expect(shown).toHaveCount(1);
});

test("M3 underlays: import a page of a PDF at its drawing scale", async ({ page }) => {
  await openEditor(page);
  const file = pdf([
    "0 0 0 RG 2 w 100 700 m 495 700 l S",
    "0 g 100 300 400 10 re f 100 300 10 300 re f 490 300 10 300 re f 100 590 400 10 re f",
  ]);
  await importFile(page, "house plans.pdf", "application/pdf", file);

  // Two pages: pick the second.
  await expect(page.getByTestId("page-picker")).toBeVisible();
  await expect(page.getByTestId("page-choice")).toHaveCount(2);
  await page.getByTestId("page-choice").nth(1).click();
  await expect(page.getByTestId("page-picker")).toBeHidden();

  const shown = page.getByTestId("plan-underlay");
  await expect(shown).toHaveAttribute("data-status", "ready", { timeout: 20_000 });
  await expect(shown).toHaveAttribute("data-name", "house plans, page 2");
  // Rendered at 300 dpi and placed at 1:100: an A4 page is 21 × 29.7 m.
  const [u] = await underlays(page);
  expect(u!.paper).toBeCloseTo(25.4 / 300, 4);
  expect(u!.pixels[0]).toBeGreaterThan(2400);
  expect(u!.scale / u!.paper!).toBeCloseTo(100, 3);
  await expect(page.getByTestId("underlay-drawing-scale")).toHaveValue("1:100");

  // The drawing scale written on the sheet sets it directly.
  await page.keyboard.press("Escape");
  await page.getByTestId("underlay-drawing-scale").fill("1:50");
  await page.getByTestId("underlay-drawing-scale").press("Enter");
  await expect(page.getByTestId("underlay-drawing-scale")).toHaveValue("1:50");
  const [half] = await underlays(page);
  expect(half!.scale / half!.paper!).toBeCloseTo(50, 3);
  // The page is 595 pt wide: 209.9 mm of paper.
  await expect(page.getByTestId("underlay-size")).toContainText("10495.1 mm");
});

test("M3 underlays: files that can't be pictures are refused with a reason", async ({ page }) => {
  await openEditor(page);
  await importFile(page, "IMG_0042.HEIC", "image/heic", Buffer.from("....ftypheic........", "latin1"));
  await expect(page.getByRole("alert")).toContainText("HEIC");
  await expect(page.getByTestId("plan-underlay")).toHaveCount(0);
});
