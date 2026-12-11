import { expect, test, type Page } from "@playwright/test";
import { setUnits } from "./units";

type Vec3 = [number, number, number];
type Model = {
  id: string;
  name: string;
  format: string;
  unit: number;
  up: string;
  use: string;
  bounds: { min: Vec3; max: Vec3 };
  materials: string[];
  triangles: number;
  loaded: string;
};
type Piece = {
  name: string;
  item: string;
  position: [number, number];
  elevation: number;
  rotation: number;
  size: Vec3;
  finishes: Record<string, string>;
};
type Lighting = {
  sunlit: boolean;
  altitude: number;
  azimuth: number;
  sky: { name: string; turn: number; status: string; sun: boolean; shown: boolean } | null;
};
type TestHook = {
  houseStudioTest: {
    models: () => Model[];
    furniture: () => Piece[];
    lighting: () => Lighting;
    selectedMeshMaterials: () => string[];
  };
};

const models = (page: Page) => page.evaluate(() => (window as unknown as TestHook).houseStudioTest.models());
const furniture = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.furniture());
const lighting = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.lighting());
const meshMaterials = (page: Page) =>
  page.evaluate(() => (window as unknown as TestHook).houseStudioTest.selectedMeshMaterials());
/** Takes the keyboard focus off any field or button, so keys go to the editor. */
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

async function openEditor(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  // The default follows the browser locale; pin it so readouts are stable.
  await setUnits(page, "metric");
}

async function importFiles(page: Page, files: { name: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("import-underlay").click();
  await (await chooser).setFiles(files.map((f) => ({ ...f, mimeType: "application/octet-stream" })));
}

/** Opens a finish field in the inspector and picks a material from its grid. */
async function pickFinish(page: Page, field: string, material: string) {
  const toggle = page.getByTestId(`${field}-toggle`);
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.getByTestId(field).getByTestId(`material-option-${material}`).click();
}

const near = (actual: number, expected: number, tolerance = 0.5) =>
  expect(Math.abs(actual - expected), `${actual} near ${expected}`).toBeLessThanOrEqual(tolerance);

/** The 8 corners of a box and its 6 faces (corner indices, outward), for writing model files. */
function boxFaces(min: Vec3, max: Vec3) {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const corners: Vec3[] = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const faces = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [1, 2, 6, 5],
    [0, 4, 7, 3],
  ];
  return { corners, faces };
}

/**
 * A stool as an OBJ in metres, y up as OBJ files usually are: 0.48 wide, 0.92 tall and 0.37 deep, its top and
 * bottom in Oak and its sides in Linen from an MTL file beside it.
 */
function stool(): { obj: Buffer; mtl: Buffer } {
  const { corners, faces } = boxFaces([0, 0, 0], [0.48, 0.92, 0.37]);
  const lines = ["# a stool, written by hand for House Studio's tests", "mtllib stool.mtl", "o Stool"];
  for (const [x, y, z] of corners) lines.push(`v ${x} ${y} ${z}`);
  const face = (f: number[]) => `f ${f.map((i) => i + 1).join(" ")}`;
  // Faces 2 and 3 are y = 0 and y = 0.92: in a y-up file, the bottom and the top.
  lines.push("usemtl Oak", face(faces[3]!), face(faces[2]!));
  lines.push("usemtl Linen", ...[0, 1, 4, 5].map((i) => face(faces[i]!)));
  const mtl = ["newmtl Oak", "Kd 0.6 0.42 0.25", "", "newmtl Linen", "Kd 0.82 0.8 0.74", ""];
  return { obj: Buffer.from(lines.join("\n") + "\n"), mtl: Buffer.from(mtl.join("\n")) };
}

/** A binary STL of a box, in the file's units, z up as STL files usually are. */
function stlBox(min: Vec3, max: Vec3): Buffer {
  const { corners, faces } = boxFaces(min, max);
  const triangles = faces.flatMap(([a, b, c, d]) => [
    [a!, b!, c!],
    [a!, c!, d!],
  ]);
  const out = Buffer.alloc(84 + 50 * triangles.length);
  out.write("written by hand for House Studio's tests", 0, "latin1");
  out.writeUInt32LE(triangles.length, 80);
  triangles.forEach((t, i) => {
    let o = 84 + i * 50 + 12;
    for (const corner of t)
      for (const v of corners[corner]!) {
        out.writeFloatLE(v, o);
        o += 4;
      }
  });
  return out;
}

/**
 * A Radiance HDR panorama, 64 × 32, flat (not run-length) pixels: an even sky over a darker ground, and a
 * small, very bright sun at `sunColumn`, `sunRow` (two pixels square) if given.
 */
function panorama(width: number, height: number, sun?: { column: number; row: number }): Buffer {
  const header = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, "latin1");
  const pixels = Buffer.alloc(width * height * 4);
  const rgbe = (v: number, o: number) => {
    const e = Math.ceil(Math.log2(v + 1e-30) + 1e-9);
    const m = Math.min(255, Math.floor((v / 2 ** e) * 256));
    pixels.set([m, m, m, e + 128], o);
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const isSun = sun && x >= sun.column && x < sun.column + 2 && y >= sun.row && y < sun.row + 2;
      rgbe(isSun ? 20000 : y < height / 2 ? 0.8 : 0.25, (y * width + x) * 4);
    }
  return Buffer.concat([header, pixels]);
}

test("M3 models: an OBJ with its MTL becomes a piece, takes units and finishes, and is one undo step", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  const { obj, mtl } = stool();
  await importFiles(page, [
    { name: "stool.obj", buffer: obj },
    { name: "stool.mtl", buffer: mtl },
  ]);

  // Its units were guessed from its size (metres), so the notice says to check them.
  await expect(page.locator(".toast").last()).toContainText("in metres (a guess: check its size)");
  await expect.poll(async () => (await models(page)).length).toBe(1);
  const [model] = await models(page);
  expect(model).toMatchObject({ name: "stool", format: "obj", unit: 1000, up: "+y", use: "furniture" });
  expect(model!.materials).toEqual(["Oak", "Linen"]);
  expect(model!.triangles).toBe(12);
  await expect.poll(async () => (await models(page))[0]!.loaded).toBe("ready");
  const [piece] = await furniture(page);
  expect(piece!.item).toBe(`model:${model!.id}`);
  expect(piece!.name).toBe("stool 1");
  // Measured to the millimetre, not rounded in the file's units.
  piece!.size.forEach((v, i) => near(v, [480, 370, 920][i]!, 0.05));
  await expect(page.getByTestId("entity-count")).toHaveText("1 object");

  // The inspector has the model's settings and a finish per material, showing the file's own.
  await expect(page.getByTestId("model-unit")).toHaveValue("m");
  await expect(page.getByTestId("model-up")).toHaveValue("+y");
  await expect(page.getByTestId("finish-m0")).toContainText("Oak");
  await expect(page.getByTestId("finish-m1")).toContainText("Linen");
  await expect(page.getByTestId("finish-m1-name")).toHaveText("As imported");
  expect((await meshMaterials(page)).sort()).toEqual(["Linen", "Oak"]);

  // In feet it's bigger, about its middle; undo puts it back.
  await page.getByTestId("model-unit").selectOption("ft");
  await expect.poll(async () => Math.round((await furniture(page))[0]!.size[2])).toBe(280);
  await blur(page);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.round((await furniture(page))[0]!.size[2])).toBe(920);

  // Keeping proportions, a new height scales the whole piece.
  const height = page.getByTestId("furniture-height");
  await height.fill("460");
  await height.press("Enter");
  await height.blur();
  await expect.poll(async () => (await furniture(page))[0]!.size.map(Math.round)).toEqual([240, 185, 460]);

  // Finishing a material shows it in 3D on that material's faces only.
  await pickFinish(page, "finish-m1", "fabric-terracotta");
  await blur(page);
  expect((await furniture(page))[0]!.finishes).toEqual({ m1: "fabric-terracotta" });
  await expect.poll(async () => (await meshMaterials(page)).sort()).toEqual(["Oak", "fabric-terracotta"]);

  // The catalog lists it under Imported, ready to place again.
  await blur(page);
  await page.keyboard.press("i");
  await page.getByTestId("furniture-category-imported").click();
  await expect(page.getByTestId(`furniture-item-model:${model!.id}`)).toContainText("stool");
  await blur(page);
  await page.keyboard.press("Escape");

  // The whole import is one undo step: model and piece go together, and come back together.
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await furniture(page))[0]?.size.map(Math.round)).toEqual([480, 370, 920]);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await models(page)).length).toBe(0);
  expect(await furniture(page)).toHaveLength(0);
  await page.keyboard.press("Control+y");
  await expect.poll(async () => (await furniture(page)).length).toBe(1);
  expect(await models(page)).toHaveLength(1);

  // Kept through a reload, file and all.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect.poll(async () => (await models(page))[0]?.loaded).toBe("ready");
  expect((await furniture(page))[0]!.item).toBe(`model:${model!.id}`);
});

test("M3 models: a big STL is reference geometry where its file puts it; its up axis and use can change", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole("radio", { name: "Plan", exact: true }).click();
  // A 20 × 12 m site in millimetres, its top at the file's zero and 500 mm deep, away from the origin.
  await importFiles(page, [{ name: "site.stl", buffer: stlBox([1000, 2000, -500], [21000, 14000, 0]) }]);
  await expect.poll(async () => (await models(page)).length).toBe(1);
  const [model] = await models(page);
  expect(model).toMatchObject({ format: "stl", unit: 1, up: "+z", use: "reference" });
  const [piece] = await furniture(page);
  expect(piece!.position).toEqual([11000, 8000]);
  expect(piece!.elevation).toBe(-500);
  piece!.size.forEach((v, i) => near(v, [20000, 12000, 500][i]!));
  await expect(page.getByTestId("model-use").getByRole("radio", { name: "Reference" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  // Furniture never goes below the floor: making it furniture brings it up.
  await page.getByTestId("model-use").getByRole("radio", { name: "Furniture" }).click();
  await expect.poll(async () => (await furniture(page))[0]!.elevation).toBe(0);
  await blur(page);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await furniture(page))[0]!.elevation).toBe(-500);

  // Turned to y up, its depth becomes its height, and the file's origin stays where it was.
  await page.getByTestId("model-up").selectOption("+y");
  await expect
    .poll(async () => (await furniture(page))[0]!.size.map(Math.round))
    .toEqual([20000, 500, 12000]);
  const turned = (await furniture(page))[0]!;
  near(turned.position[0], 11000, 1);
  near(turned.position[1], 250, 1);
  near(turned.elevation, 2000, 1);
});

test("M3 models: files that aren't models or skies are refused with a reason", async ({ page }) => {
  await openEditor(page);
  // An MTL on its own is only materials.
  await importFiles(page, [{ name: "stool.mtl", buffer: stool().mtl }]);
  await expect(page.getByRole("alert")).toContainText("an OBJ's materials");
  // A square HDR isn't a panorama.
  await importFiles(page, [{ name: "square.hdr", buffer: panorama(32, 32) }]);
  await expect(page.getByRole("alert")).toContainText("isn't a panorama");
  expect(await models(page)).toHaveLength(0);
  expect((await lighting(page)).sky).toBeNull();
});

test("M3 HDRI: a sky picture lights the house from its own sun, turns with its sun, and goes", async ({
  page,
}) => {
  await openEditor(page);
  await page.keyboard.press("Escape");
  // The sun a third of the way down, three quarters across: south (the panorama's +z), about 28° up.
  await importFiles(page, [{ name: "sunny-sky.hdr", buffer: panorama(64, 32, { column: 47, row: 10 }) }]);
  await expect.poll(async () => (await lighting(page)).sky?.status).toBe("ready");
  let light = await lighting(page);
  expect(light.sunlit).toBe(true);
  expect(light.sky).toMatchObject({ name: "sunny-sky", turn: 0, sun: true, shown: true });
  near(light.altitude, 28.1, 3);
  near(light.azimuth, 180, 6);
  await expect(page.getByTestId("sky-picture-name")).toHaveText("sunny-sky");
  // The picture decides the weather, so the modelled sky's choices go.
  await expect(page.getByTestId("lighting-sky")).toHaveCount(0);
  await expect(page.getByTestId("sun-times")).toHaveText("From the sky picture");

  // A quarter turn anticlockwise takes its sun from the south to the east; undo turns it back.
  const turn = page.getByTestId("sky-turn");
  await turn.focus();
  for (let i = 0; i < 90; i++) await turn.press("ArrowRight");
  await expect.poll(async () => (await lighting(page)).sky?.turn).toBe(90);
  await expect.poll(async () => Math.round((await lighting(page)).azimuth / 10)).toBe(9);
  await turn.blur();
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.round((await lighting(page)).azimuth / 10)).toBe(18);

  // Kept through a reload.
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("viewport")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await expect.poll(async () => (await lighting(page)).sky?.status).toBe("ready");
  light = await lighting(page);
  expect(light.sky?.shown).toBe(true);

  // Removing it brings the modelled sky back, as one undo step.
  await page.getByTestId("sky-remove").click();
  await expect.poll(async () => (await lighting(page)).sky).toBeNull();
  await expect(page.getByTestId("lighting-sky")).toBeVisible();
  await blur(page);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await lighting(page)).sky?.name).toBe("sunny-sky");

  // A picture without a sun gives overcast light at the site's time.
  await importFiles(page, [{ name: "grey-sky.hdr", buffer: panorama(64, 32) }]);
  await expect.poll(async () => (await lighting(page)).sky?.name).toBe("grey-sky");
  await expect.poll(async () => (await lighting(page)).sky?.sun).toBe(false);
});
