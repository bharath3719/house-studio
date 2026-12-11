import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  type Material,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  PointLight,
  SpotLight,
  Sprite,
  Texture,
  Vector3,
} from "three";
import { describe, expect, it } from "vitest";
import {
  asGltfRoot,
  buildExportTree,
  copyForExport,
  type ExportTreeOptions,
  flattenForObj,
  isDrawingAid,
  objFrame,
} from "./sceneExport";

const options = (o: Partial<ExportTreeOptions> = {}): ExportTreeOptions => ({
  materialName: (m) => `Named ${m.name}`,
  lights: true,
  ...o,
});

const material = (name: string, extra: Partial<MeshStandardMaterial> = {}) => {
  const m = new MeshStandardMaterial();
  m.name = name;
  Object.assign(m, extra);
  return m;
};

/** Every object under a copy, by name. */
const names = (object: Object3D) => {
  const out: string[] = [];
  object.traverse((n) => out.push(n.name));
  return out;
};

describe("copyForExport", () => {
  it("leaves out drawing aids, hidden children and groups left empty", () => {
    const wall = new Group();
    wall.name = "wall";
    const body = new Mesh(new BoxGeometry(), material("paint"));
    body.name = "body";
    const edges = new Line(new BufferGeometry(), new LineBasicMaterial());
    edges.name = "edges";
    const label = new Sprite();
    label.name = "label";
    const stand = material("red");
    stand.userData.aid = true;
    const conflict = new Mesh(new BoxGeometry(), stand);
    conflict.name = "conflict";
    const hidden = new Mesh(new BoxGeometry(), material("paint"));
    hidden.name = "hidden";
    hidden.visible = false;
    const empty = new Group();
    empty.name = "empty";
    empty.add(new Line());
    wall.add(body, edges, label, conflict, hidden, empty);

    expect(isDrawingAid(edges)).toBe(true);
    expect(isDrawingAid(conflict)).toBe(true);
    expect(isDrawingAid(body)).toBe(false);

    const copy = copyForExport(wall, new Map(), options())!;
    expect(names(copy)).toEqual(["wall", "body"]);
  });

  it("copies the top object even when its level is hidden", () => {
    const level = new Group();
    level.visible = false;
    level.add(new Mesh(new BoxGeometry(), material("paint")));
    expect(copyForExport(level, new Map(), options())?.children).toHaveLength(1);
  });

  it("shares geometry, copies each material once and names it for people", () => {
    const paint = material("paint-white");
    const a = new Mesh(new BoxGeometry(), paint);
    const b = new Mesh(new BoxGeometry(), [paint, material("oak")]);
    const group = new Group();
    group.add(a, b);
    group.position.set(100, 200, 0);
    const shared = new Map<Material, Material>();
    const copy = copyForExport(group, shared, options())!;
    const [ca, cb] = copy.children as Mesh[];
    expect(copy.position.toArray()).toEqual([100, 200, 0]);
    expect(ca!.geometry).toBe(a.geometry);
    expect(ca!.material).not.toBe(paint);
    expect((ca!.material as Material).name).toBe("Named paint-white");
    expect((cb!.material as Material[])[0]).toBe(ca!.material);
    expect((cb!.material as Material[])[1]!.name).toBe("Named oak");
    expect(shared.size).toBe(2);
    // The scene's own material is untouched.
    expect(paint.name).toBe("paint-white");
  });

  it("lights glowing diffusers at full strength when the lamp is on, and not when it's off", () => {
    const on = material("glow", { emissiveIntensity: 7 });
    on.userData.glow = 4;
    const off = material("glow-off", { emissiveIntensity: 3 });
    off.userData.glow = 0;
    const lamp = new Group();
    lamp.add(new Mesh(new BoxGeometry(), on), new Mesh(new BoxGeometry(), off));
    const copy = copyForExport(lamp, new Map(), options())!;
    const [a, b] = copy.children.map((c) => (c as Mesh).material as MeshStandardMaterial);
    expect(a!.emissiveIntensity).toBe(1);
    expect(b!.emissiveIntensity).toBe(0);
  });

  it("turns lamps that are on into lights in candela, aimed down their own -z", () => {
    const fitting = new Group();
    const bulb = new PointLight(0xffeedd, 3, 0, 2);
    bulb.userData.candela = 64;
    bulb.position.set(0, 0, 2400);
    const dark = new PointLight(0xffffff, 0);
    dark.userData.candela = 0;
    const spot = new SpotLight(0xffffff, 1, 0, 0.6, 0.3, 2);
    spot.userData.candela = 250;
    spot.position.set(1000, 0, 2400);
    spot.target.position.set(0, 0, -1000);
    spot.add(spot.target);
    fitting.add(bulb, dark, spot);

    expect(copyForExport(fitting, new Map(), options({ lights: false }))).toBeNull();

    const copy = copyForExport(fitting, new Map(), options())!;
    expect(copy.children).toHaveLength(2);
    const [point, cone] = copy.children as [PointLight, SpotLight];
    expect(point.isPointLight).toBe(true);
    expect(point.intensity).toBe(64);
    expect(point.position.z).toBe(2400);
    expect(point.color.getHex()).toBe(0xffeedd);
    expect(cone.isSpotLight).toBe(true);
    expect(cone.intensity).toBe(250);
    expect(cone.angle).toBe(0.6);
    expect(cone.children).toEqual([cone.target]);
    expect(cone.target.position.toArray()).toEqual([0, 0, -1]);
  });
});

describe("buildExportTree", () => {
  it("groups elements by level under their names, with slabs and ceilings, and drops empty levels", () => {
    const element = (n: string) => {
      const mesh = new Mesh(new BoxGeometry(), material("paint"));
      mesh.name = n;
      return mesh;
    };
    const slabs = new Group();
    slabs.add(element("slab"));
    const tree = buildExportTree(
      [
        { name: "Ground floor", slabs, elements: [{ name: "Wall 1", object: element("w") }] },
        { name: "Loft", elements: [{ name: "Edges", object: new Line() }] },
        { name: "First floor", elements: [{ name: "Roof 1", object: element("r") }] },
      ],
      options(),
    );
    expect(tree.children.map((c) => c.name)).toEqual(["Ground floor", "First floor"]);
    expect(tree.children[0]!.children.map((c) => c.name)).toEqual(["Slabs and ceilings", "Wall 1"]);
  });

  it("makes a glTF root in metres, y up, named after the project", () => {
    const tree = buildExportTree([], options());
    asGltfRoot(tree, "Lake House");
    expect(tree.name).toBe("Lake House");
    const p = new Vector3(1000, 2000, 3000).applyMatrix4(tree.matrix);
    expect(p.x).toBeCloseTo(1);
    expect(p.y).toBeCloseTo(3);
    expect(p.z).toBeCloseTo(-2);
  });
});

/** A unit square in the xy plane facing +z, two triangles, UVs over the square. */
function square(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([0, 0, 0, 1000, 0, 0, 1000, 1000, 0, 0, 1000, 0]), 3),
  );
  g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

const textured = (name: string, repeat: number, flipY = true) => {
  const map = new Texture({ width: 4, height: 4 });
  map.repeat.set(repeat, repeat);
  map.flipY = flipY;
  return material(name, { map });
};

function treeOf(mesh: Mesh): Group {
  const tree = new Group();
  const level = new Group();
  level.name = "Ground floor";
  const element = new Group();
  element.name = "Wall 1";
  element.add(mesh);
  level.add(element);
  tree.add(level);
  return tree;
}

describe("flattenForObj", () => {
  it("turns the model's millimetres, z up, into metres with y or z up", () => {
    const y = new Vector3(1000, 2000, 3000).applyMatrix4(objFrame("y"));
    expect(y.toArray().map((n) => Math.round(n * 1000) / 1000)).toEqual([1, 3, -2]);
    const z = new Vector3(1000, 2000, 3000).applyMatrix4(objFrame("z"));
    expect(z.toArray().map((n) => Math.round(n * 1000) / 1000)).toEqual([1, 2, 3]);
  });

  it("places every mesh in the frame, names it by level and element, and turns its normals", () => {
    const paint = material("paint");
    paint.color.setRGB(0.5, 0.5, 0.5);
    const mesh = new Mesh(square(), paint);
    mesh.position.set(2000, 0, 0);
    const flat = flattenForObj(treeOf(mesh), objFrame("y"));
    expect(flat.meshes).toHaveLength(1);
    const out = flat.meshes[0]!;
    expect(out.name).toBe("Ground floor / Wall 1");
    // (1000, 1000, 0) mm moved 2 m along x, then y up: (3, 0, -1) m.
    expect(
      Array.from(out.positions)
        .slice(6, 9)
        .map((n) => Math.round(n * 1000) / 1000),
    ).toEqual([3, 0, -1]);
    // The face pointed up (+z); with y up it points along +y.
    expect(
      Array.from(out.normals!)
        .slice(0, 3)
        .map((n) => Math.round(n * 1000) / 1000),
    ).toEqual([0, 1, 0]);
    expect(Array.from(out.indices!)).toEqual([0, 1, 2, 0, 2, 3]);
    // Linear 0.5 written as its sRGB value.
    expect(flat.materials[0]!.color[0]).toBeCloseTo(0.735, 2);
  });

  it("bakes a texture's repeat into the UVs and turns pictures the OBJ way up", () => {
    const flat = flattenForObj(treeOf(new Mesh(square(), textured("Oak floorboards", 2))), objFrame("z"));
    expect(Array.from(flat.meshes[0]!.uvs!)).toEqual([0, 0, 2, 0, 2, 2, 0, 2]);
    expect(flat.materials[0]!.texture).toBe("textures/Oak_floorboards.png");
    expect(flat.textures).toHaveLength(1);

    const gltfWay = flattenForObj(treeOf(new Mesh(square(), textured("Model", 1, false))), objFrame("z"));
    expect(Array.from(gltfWay.meshes[0]!.uvs!)).toEqual([0, 1, 1, 1, 1, 0, 0, 0]);
  });

  it("splits a mesh whose materials repeat their textures differently, and keeps it whole when they don't", () => {
    const two = (a: Material, b: Material) => {
      const g = square();
      g.addGroup(0, 3, 0);
      g.addGroup(3, 3, 1);
      return new Mesh(g, [a, b]);
    };
    const split = flattenForObj(treeOf(two(textured("Brick", 2), textured("Render", 4))), objFrame("z"));
    expect(split.meshes).toHaveLength(2);
    expect(split.meshes.map((m) => Array.from(m.indices!))).toEqual([
      [0, 1, 2],
      [0, 2, 3],
    ]);
    expect(Array.from(split.meshes[0]!.uvs!).slice(4, 6)).toEqual([2, 2]);
    expect(Array.from(split.meshes[1]!.uvs!).slice(4, 6)).toEqual([4, 4]);
    expect(split.meshes.every((m) => m.name === "Ground floor / Wall 1")).toBe(true);

    const whole = flattenForObj(treeOf(two(material("Paint"), material("Tile"))), objFrame("z"));
    expect(whole.meshes).toHaveLength(1);
    expect(whole.meshes[0]!.groups.map((g) => [g.start, g.count])).toEqual([
      [0, 3],
      [3, 3],
    ]);
  });

  it("gives textures with the same material name files of their own", () => {
    const a = new Mesh(square(), textured("Oak", 1));
    const b = new Mesh(square(), textured("Oak", 1));
    const tree = treeOf(a);
    tree.children[0]!.children[0]!.add(b);
    const flat = flattenForObj(tree, objFrame("z"));
    expect(flat.textures.map((t) => t.file)).toEqual(["textures/Oak.png", "textures/Oak_2.png"]);
  });
});
