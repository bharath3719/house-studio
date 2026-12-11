import { readFileSync } from "node:fs";
import { setUnits } from "./units";
import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync, unzlibSync } from "fflate";

type TestHook = {
  houseStudioTest: { toPlan: (x: number, y: number) => { x: number; y: number } };
};

type GltfNode = { name?: string; children?: number[]; extensions?: Record<string, unknown> };
type Gltf = {
  scenes: { nodes: number[] }[];
  nodes: GltfNode[];
  materials: { name?: string }[];
  images?: unknown[];
  extensionsUsed?: string[];
  extensions?: { KHR_lights_punctual?: { lights: { type: string; intensity: number }[] } };
};

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so paper and readouts are stable.
  await setUnits(page, "metric");
}

async function clickPlan(page: Page, x: number, y: number) {
  const p = await page.evaluate(
    ([px, py]) => (window as unknown as TestHook).houseStudioTest.toPlan(px!, py!),
    [x, y],
  );
  await page.mouse.click(p.x, p.y);
}

/** Opens the export dialog, picks a format, exports and returns the downloaded file. */
async function exportAs(page: Page, format: "pdf" | "png" | "glb" | "obj", choose?: () => Promise<void>) {
  await page.getByTestId("export-open").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  await page.getByTestId(`export-format-${format}`).click();
  if (choose) await choose();
  const download = page.waitForEvent("download");
  await page.getByTestId("export-run").click();
  const file = await download;
  // The dialog closes once the file is made.
  await expect(dialog).toBeHidden();
  return { name: file.suggestedFilename(), bytes: new Uint8Array(readFileSync((await file.path())!)) };
}

/** A GLB's JSON chunk. */
function glbJson(bytes: Uint8Array): Gltf {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(strFromU8(bytes.subarray(0, 4))).toBe("glTF");
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);
  const length = view.getUint32(12, true);
  expect(strFromU8(bytes.subarray(16, 20))).toBe("JSON");
  return JSON.parse(strFromU8(bytes.subarray(20, 20 + length))) as Gltf;
}

/** The text a PDF's deflated content streams draw. */
function pdfWords(bytes: Uint8Array): string[] {
  const text = new TextDecoder("latin1").decode(bytes);
  const words: string[] = [];
  for (const m of text.matchAll(/<<([^>]*\/Filter \/FlateDecode[^>]*)>>\s*stream\r?\n/g)) {
    const length = Number(/\/Length (\d+)/.exec(m[1]!)![1]);
    const start = m.index + m[0].length;
    const content = new TextDecoder("latin1").decode(unzlibSync(bytes.subarray(start, start + length)));
    for (const t of content.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)) words.push(t[1]!.replace(/\\(.)/g, "$1"));
  }
  return words;
}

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

test("M3 exports: a floor plan PDF, a PNG render and glTF and OBJ models of the house", async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-view", "plan");
  const name = page.getByTestId("project-name");
  await name.fill("Lake House");
  await name.press("Enter");

  // Nothing drawn: nothing to export, and the dialog says so.
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-summary")).toHaveText("There's no plan to export yet.");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("export-dialog")).toBeHidden();

  // An 8 × 6 m house with a door, a window, a gable roof and a ceiling light.
  await page.keyboard.press("l");
  await clickPlan(page, 0, 0);
  for (const segment of ["8000<0", "6000<90", "8000<180", "6000<270"]) {
    await page.keyboard.type(segment);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  await page.keyboard.press("o");
  await clickPlan(page, 60, 3000);
  await page.keyboard.press("n");
  await clickPlan(page, 4000, 0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("r");
  await clickPlan(page, 4000, 3000);
  await page.keyboard.press("Escape");
  await page.keyboard.press("i");
  await page.getByTestId("furniture-search").fill("ceiling light");
  await page.getByTestId("furniture-item-ceiling-light").click();
  await clickPlan(page, 4000, 3000);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("entity-count")).toHaveText("8 objects");

  // PDF: the plan to the largest scale that fits A3, the paper metric projects start on.
  const pdf = await exportAs(page, "pdf", async () => {
    await expect(page.getByTestId("export-paper")).toHaveValue("a3");
    await expect(page.getByTestId("export-summary")).toHaveText("1 page, A3 landscape at 1:50");
  });
  expect(pdf.name).toBe("Lake House plan.pdf");
  const pdfText = new TextDecoder("latin1").decode(pdf.bytes);
  expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
  expect(pdfText.match(/\/Type \/Page\b/g)).toHaveLength(1);
  expect(pdfText).toContain("/MediaBox [0 0 1190.551 841.89]");
  expect(pdfWords(pdf.bytes)).toEqual(
    expect.arrayContaining(["Lake House", "Ground floor", "Scale 1:50 on A3", "Sheet 1 of 1", "N"]),
  );
  await expect(page.getByTestId("notice")).toContainText("Downloaded Lake House plan.pdf");

  // A fixed scale and paper are remembered for next time.
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-paper").selectOption("a4");
  await page.getByTestId("export-scale").selectOption("100");
  await expect(page.getByTestId("export-summary")).toHaveText("1 page, A4 landscape at 1:100");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-paper")).toHaveValue("a4");
  await expect(page.getByTestId("export-scale")).toHaveValue("100");
  await page.getByTestId("export-scale").selectOption("auto");
  await page.keyboard.press("Escape");

  // PNG: the 3D view's camera at full HD, even with only the plan on screen.
  const png = await exportAs(page, "png", async () => {
    await page.getByTestId("export-size").selectOption("hd");
    await expect(page.getByTestId("export-summary")).toContainText("1920 × 1080 px");
  });
  expect(png.name).toBe("Lake House render.png");
  expect(Array.from(png.bytes.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new DataView(png.bytes.buffer, png.bytes.byteOffset + 16, 8);
  expect([ihdr.getUint32(0), ihdr.getUint32(4)]).toEqual([1920, 1080]);
  // A real picture, not a blank frame.
  expect(png.bytes.byteLength).toBeGreaterThan(20_000);

  // glTF: levels and elements by name, library materials by name, the lamp as a light.
  const glb = await exportAs(page, "glb");
  expect(glb.name).toBe("Lake House.glb");
  const gltf = glbJson(glb.bytes);
  const root = gltf.nodes[gltf.scenes[0]!.nodes[0]!]!;
  expect(root.name).toBe("Lake House");
  const children = (node: GltfNode) => (node.children ?? []).map((i) => gltf.nodes[i]!);
  const ground = children(root).find((n) => n.name === "Ground floor")!;
  expect(ground).toBeTruthy();
  expect(children(ground).map((n) => n.name)).toEqual(
    expect.arrayContaining(["Wall 1", "Wall 4", "Door 1", "Window 1", "Roof 1", "Ceiling light 1"]),
  );
  expect(gltf.materials.length).toBeGreaterThan(3);
  expect(gltf.materials.every((m) => m.name && !m.name.startsWith("material-"))).toBe(true);
  expect(gltf.extensionsUsed).toContain("KHR_lights_punctual");
  expect(gltf.extensions?.KHR_lights_punctual?.lights).toHaveLength(1);
  expect(gltf.extensions!.KHR_lights_punctual!.lights[0]!.intensity).toBeGreaterThan(10);

  // Without roofs or lights.
  const bare = glbJson(
    (
      await exportAs(page, "glb", async () => {
        await page.getByTestId("export-roofs").uncheck();
        await page.getByTestId("export-lights").uncheck();
      })
    ).bytes,
  );
  expect(bare.nodes.some((n) => n.name === "Roof 1")).toBe(false);
  expect(bare.extensions?.KHR_lights_punctual).toBeUndefined();

  // OBJ: a zip of the model, its materials and textures, here with z up for SketchUp.
  const obj = await exportAs(page, "obj", async () => {
    await page.getByTestId("export-roofs").check();
    await page.getByTestId("export-up").getByRole("radio", { name: "Z up" }).click();
  });
  expect(obj.name).toBe("Lake House (OBJ).zip");
  const files = unzipSync(obj.bytes);
  const names = Object.keys(files);
  expect(names).toEqual(expect.arrayContaining(["Lake_House.obj", "Lake_House.mtl"]));
  expect(names.some((n) => /^textures\/.+\.png$/.test(n))).toBe(true);
  const objText = strFromU8(files["Lake_House.obj"]!);
  expect(objText).toContain("mtllib Lake_House.mtl");
  expect(objText).toContain("metres, z up");
  expect(objText).toContain("o Ground floor / Roof 1");
  // Metres with z up: the house stands 0 to about 5 m high over its 8 × 6 m plan.
  const vertices = [...objText.matchAll(/^v (\S+) (\S+) (\S+)$/gm)].map((m) =>
    [m[1], m[2], m[3]].map(Number),
  );
  expect(vertices.length).toBeGreaterThan(100);
  const zs = vertices.map((v) => v[2]!);
  const ys = vertices.map((v) => v[1]!);
  expect(Math.min(...zs)).toBeGreaterThan(-0.5);
  expect(Math.max(...zs)).toBeGreaterThan(4);
  expect(Math.max(...zs)).toBeLessThan(7);
  expect(Math.min(...ys)).toBeGreaterThan(-1);
  expect(Math.max(...ys)).toBeLessThan(7);
  const mtl = strFromU8(files["Lake_House.mtl"]!);
  expect(mtl).toMatch(/^map_Kd textures\/.+\.png$/m);
});
