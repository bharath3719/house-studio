import {
  Box3,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type Light,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import { PMREMGenerator, type RenderTarget, type WebGPURenderer } from "three/webgpu";
import { luminance, mix, uniform, vec3, vec4 } from "three/tsl";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { modelToWorld, type ModelPoint } from "./coords";
import { preethamIrradiance } from "./preetham";
import {
  adaptedExposure,
  daylight,
  groundIlluminance,
  kelvinToRgb,
  RENDER_UNITS_PER_LUX,
  sunKelvin,
  type SkyKind,
} from "./light";

/**
 * The site's sun and sky for the viewport, in the terms a design tool has: where the sun is, what the sky
 * is like, and whether the lamps are on. The rig works out the light levels, colours and exposure.
 */
export interface SunLighting {
  /** Unit vector from the model towards the sun, model space (x east, y north, z up). */
  readonly direction: ModelPoint;
  /** The sun's altitude, radians (negative below the horizon). */
  readonly altitude: number;
  readonly sky: SkyKind;
  /** Exposure adjustment, stops: +1 is twice as bright. */
  readonly exposure: number;
  /** Lamps (lights tagged with `userData.candela`) shine; otherwise they're dark. */
  readonly interior: boolean;
  /** A photographed sky in place of the procedural one (ADR 0012). */
  readonly panorama?: SkyPanorama;
}

/**
 * An HDRI sky: the panorama as the background and, prefiltered, the environment, both turned about the
 * vertical. Its brightness is scaled so its sky lights the ground as the modelled sky would (`irradiance`
 * is its own light on a level surface, ∫ L cos θ dω), and the sun light stands in for its sun.
 */
export interface SkyPanorama {
  /** The panorama, equirectangular and linear. */
  readonly background: Texture;
  /** The same with its sun clipped, for image-based light. */
  readonly environment: Texture;
  /** Turn about the vertical, radians (Three's Euler y). */
  readonly turn: number;
  readonly irradiance: number;
}

const noRaycast = () => {};
/** The studio rig: soft sky light and a fixed sun from the south-east, as the viewport always had. */
const STUDIO_SUN = new Vector3(18, 30, 12).normalize();
const STUDIO_SUN_INTENSITY = 2.4;
const STUDIO_HEMI_INTENSITY = 1.2;
/** Sky dome size, m: inside the camera's far plane, around wherever the camera is. */
const SKY_SCALE = 1500;
/**
 * How much of the sky's colour its light keeps. Overhead it is deep blue, but haze, the bright horizon and
 * light off the surroundings make shade far less blue than the sky looks; the background keeps it all.
 */
const ENVIRONMENT_SATURATION = 0.4;
/** Night sky colour per unit of sky illuminance (renderer units): a deep blue, never pure black. */
const NIGHT_SKY = new Color(0.06, 0.09, 0.2);
/** The site's ground: a muted, light-absorbing grey-green, like a lawn edged with paving. */
const GROUND_ALBEDO = new Color("#7d8170");
/** Re-render the environment at most this often while the sun moves, ms. */
const ENVIRONMENT_INTERVAL = 120;
const SKY_PARAMS: Record<SkyKind, { turbidity: number; rayleigh: number; mie: number; clouds: number }> = {
  clear: { turbidity: 2.2, rayleigh: 1.2, mie: 0.004, clouds: 0.12 },
  hazy: { turbidity: 9, rayleigh: 2, mie: 0.012, clouds: 0.38 },
  overcast: { turbidity: 16, rayleigh: 0.6, mie: 0.02, clouds: 0.95 },
};

/** Lamps' renderer intensity: their candela in renderer units, through the exposure, when on. */
function lampIntensity(light: Light, on: boolean, exposure: number): number {
  return on ? (light.userData.candela as number) * RENDER_UNITS_PER_LUX * exposure : 0;
}

/** True for lights and glowing materials that scene content adds as lamps. */
const isLamp = (object: Object3D): object is Light =>
  (object as Light).isLight === true && typeof object.userData.candela === "number";

/**
 * The viewport's lighting: a studio rig for modelling, or the site's sun with a physical sky, an
 * environment rendered from that sky for image-based light and reflections, and the scene's lamps. One
 * directional light serves both, so switching never changes how many lights the materials see; its shadow
 * box is fitted to the model each time the model or the sun changes.
 */
export class LightRig {
  readonly hemisphere = new HemisphereLight("#ffffff", "#b9b3a8", STUDIO_HEMI_INTENSITY);
  readonly sun = new DirectionalLight("#ffffff", STUDIO_SUN_INTENSITY);
  private readonly ground: Mesh;
  private readonly shadowGround = new ShadowMaterial({ opacity: 0.14 });
  private readonly litGround = new MeshStandardMaterial({ color: GROUND_ALBEDO, roughness: 1, metalness: 0 });
  /** Under an HDRI sky the ground only catches shadows, darker than the studio's. */
  private readonly panoramaGround = new ShadowMaterial({ opacity: 0.4 });
  private sky: SkyMesh | null = null;
  private readonly skyScale = uniform(1);
  private readonly skySaturation = uniform(1);
  private readonly nightSky = uniform(new Vector3());
  private readonly envScene = new Scene();
  private readonly envGround = new MeshBasicMaterial({ color: "#000000" });
  private pmrem: PMREMGenerator | null = null;
  private environment: RenderTarget | null = null;
  private environmentAt = 0;
  private environmentTimer: ReturnType<typeof setTimeout> | undefined;
  private environmentStale = false;
  /** The panorama texture the environment was made from, while an HDRI sky shows. */
  private environmentSource: Texture | null = null;
  private lighting: SunLighting | null = null;
  private exposure = 1;
  private shadowKey = "";
  private disposed = false;

  constructor(
    private readonly scene: Scene,
    private readonly renderer: WebGPURenderer,
    private readonly requestRender: () => void,
  ) {
    this.sun.position.copy(STUDIO_SUN).multiplyScalar(30);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    scene.add(this.hemisphere, this.sun, this.sun.target);

    // A ground that only shows shadows in the studio, and is lit like the site's ground under the sun.
    this.ground = new Mesh(new PlaneGeometry(4000, 4000), this.shadowGround);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.ground.raycast = noRaycast;
    this.ground.userData.helper = true;
    scene.add(this.ground);

    // The environment's ground: the lit site seen from the house, so light bounces up under eaves.
    const envGround = new Mesh(new PlaneGeometry(6000, 6000), this.envGround);
    envGround.rotation.x = -Math.PI / 2;
    envGround.position.y = -2;
    this.envScene.add(envGround);
  }

  /** True while the site's sun lights the scene. */
  get sunlit(): boolean {
    return this.lighting !== null;
  }

  /**
   * The exposure the scene is shown at: 1 in the studio. It scales every light (sun, sky, environment,
   * lamps and glowing diffusers) rather than the renderer's output, so helper lines, the grid and overlays
   * keep their exact colours: WebGPU applies the renderer's exposure to the whole frame.
   */
  get appliedExposure(): number {
    return this.exposure;
  }

  /** Lights the scene with the studio rig (null) or the site's sun and sky. */
  set(lighting: SunLighting | null): void {
    const was = this.lighting;
    this.lighting = lighting;
    if (!lighting) {
      this.sun.color.set("#ffffff");
      this.sun.intensity = STUDIO_SUN_INTENSITY;
      this.hemisphere.intensity = STUDIO_HEMI_INTENSITY;
      this.ground.material = this.shadowGround;
      this.exposure = 1;
      if (this.sky) this.scene.remove(this.sky);
      this.clearPanorama();
      this.scene.environment = null;
      this.disposeEnvironment();
    } else if (lighting.panorama) {
      this.setPanorama(lighting, lighting.panorama);
    } else {
      const day = daylight(lighting.altitude, lighting.sky);
      const ground = groundIlluminance(lighting.altitude, day);
      this.exposure = adaptedExposure(ground) * Math.pow(2, lighting.exposure);
      // Lux to renderer units, through the exposure.
      const units = RENDER_UNITS_PER_LUX * this.exposure;
      const [r, g, b] = kelvinToRgb(sunKelvin(lighting.altitude));
      this.sun.color.setRGB(r, g, b, SRGBColorSpace);
      // Below the horizon the sun is dark but stays, so the materials keep the same lights.
      this.sun.intensity = lighting.altitude > 0 ? day.sun * units : 0;
      this.hemisphere.intensity = 0;
      this.ground.material = this.litGround;
      if (this.environmentSource) {
        // From an HDRI sky back to the procedural one.
        this.clearPanorama();
        this.disposeEnvironment();
      }

      const sky = this.ensureSky();
      const params = SKY_PARAMS[lighting.sky];
      sky.turbidity.value = params.turbidity;
      sky.rayleigh.value = params.rayleigh;
      sky.mieCoefficient.value = params.mie;
      sky.cloudCoverage.value = params.clouds;
      sky.cloudDensity.value = lighting.sky === "overcast" ? 0.9 : 0.45;
      const towards = modelToWorld(lighting.direction).normalize();
      sky.sunPosition.value.copy(towards);
      // The sky shader dims itself as the sun goes down; scale what it gives now to the sky's illuminance.
      const raw = preethamIrradiance([towards.x, towards.y, towards.z], params);
      this.skyScale.value = (day.sky * units) / Math.max(raw, 1e-6);
      const night = (day.sky * units) / Math.PI;
      this.nightSky.value.set(NIGHT_SKY.r * night, NIGHT_SKY.g * night, NIGHT_SKY.b * night);
      this.envGround.color.copy(GROUND_ALBEDO).multiplyScalar((ground * units) / Math.PI);
      if (!sky.parent) this.scene.add(sky);
      const moved =
        !was ||
        !!was.panorama ||
        was.sky !== lighting.sky ||
        was.exposure !== lighting.exposure ||
        Math.abs(was.altitude - lighting.altitude) > 1e-6 ||
        was.direction.some((v, i) => Math.abs(v - lighting.direction[i]!) > 1e-6);
      if (moved) this.refreshEnvironment();
    }
    this.applyLamps(this.scene);
    this.shadowKey = "";
    this.requestRender();
  }

  /**
   * Lights the scene from a photographed sky: the sun light from the given direction at the modelled
   * strength, the panorama as background and environment scaled to the modelled sky light, and a ground that
   * only catches shadows, so the photograph's own ground shows.
   */
  private setPanorama(lighting: SunLighting, panorama: SkyPanorama): void {
    const day = daylight(lighting.altitude, lighting.sky);
    const ground = groundIlluminance(lighting.altitude, day);
    this.exposure = adaptedExposure(ground) * Math.pow(2, lighting.exposure);
    const units = RENDER_UNITS_PER_LUX * this.exposure;
    const [r, g, b] = kelvinToRgb(sunKelvin(lighting.altitude));
    this.sun.color.setRGB(r, g, b, SRGBColorSpace);
    this.sun.intensity = lighting.altitude > 0 ? day.sun * units : 0;
    this.hemisphere.intensity = 0;
    this.ground.material = this.panoramaGround;
    if (this.sky?.parent) this.scene.remove(this.sky);
    const scale = (day.sky * units) / Math.max(panorama.irradiance, 1e-9);
    this.scene.background = panorama.background;
    this.scene.backgroundIntensity = scale;
    this.scene.backgroundRotation.set(0, panorama.turn, 0);
    this.scene.environmentIntensity = scale;
    this.scene.environmentRotation.set(0, panorama.turn, 0);
    if (this.environmentSource !== panorama.environment) {
      this.disposeEnvironment();
      this.environmentSource = panorama.environment;
      this.pmrem ??= new PMREMGenerator(this.renderer);
      this.environment = this.pmrem.fromEquirectangular(panorama.environment);
      this.scene.environment = this.environment.texture as Texture;
    }
  }

  /** Takes an HDRI sky's background and scaling off the scene (its environment goes with `disposeEnvironment`). */
  private clearPanorama(): void {
    if (!this.environmentSource && !(this.scene.background as Texture | null)?.isTexture) return;
    this.environmentSource = null;
    this.scene.background = null;
    this.scene.backgroundIntensity = 1;
    this.scene.backgroundRotation.set(0, 0, 0);
    this.scene.environmentIntensity = 1;
    this.scene.environmentRotation.set(0, 0, 0);
  }

  /** Sets the intensity of every lamp under `root` for whether lamps shine now. */
  applyLamps(root: Object3D): void {
    const on = this.lighting?.interior ?? false;
    const exposure = this.exposure;
    root.traverse((node) => {
      if (isLamp(node)) node.intensity = lampIntensity(node, on, exposure);
      const mesh = node as Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const glow = (m as Material).userData.glow as number | undefined;
        if (glow !== undefined)
          (m as MeshStandardMaterial).emissiveIntensity = on ? glow * RENDER_UNITS_PER_LUX * exposure : 0;
      }
    });
  }

  /** Before each frame: the sky stays around the camera, and the shadow box around the model. */
  beforeRender(camera: Camera, objects: Iterable<Object3D>, version: number): void {
    if (this.sky?.parent) this.sky.position.copy(camera.position);
    const direction = this.lighting ? modelToWorld(this.lighting.direction).normalize() : STUDIO_SUN;
    const key = `${version}|${direction.toArray().map((v) => v.toFixed(5))}`;
    if (key !== this.shadowKey) {
      this.shadowKey = key;
      this.fitShadow(direction, objects);
    }
  }

  /**
   * Fits the sun's shadow box to the visible model: the box's corners seen from the sun bound it across,
   * and in depth it reaches past them as far as their shadows can fall on the ground.
   */
  private fitShadow(direction: Vector3, objects: Iterable<Object3D>): void {
    const box = new Box3();
    for (const object of objects) if (object.visible) box.expandByObject(object);
    if (box.isEmpty()) box.set(new Vector3(-12, 0, -12), new Vector3(12, 6, 12));
    const centre = box.getCenter(new Vector3());
    const radius = Math.max(box.getSize(new Vector3()).length() / 2, 1);
    this.sun.position.copy(centre).addScaledVector(direction, radius + 5);
    this.sun.target.position.copy(centre);
    const camera = this.sun.shadow.camera;
    camera.up.set(0, 1, 0);
    if (Math.abs(direction.y) > 0.99) camera.up.set(0, 0, 1);
    camera.position.copy(this.sun.position);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minD = Infinity;
    let maxD = -Infinity;
    const corner = new Vector3();
    for (let i = 0; i < 8; i++) {
      corner
        .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
        .applyMatrix4(camera.matrixWorldInverse);
      minX = Math.min(minX, corner.x);
      maxX = Math.max(maxX, corner.x);
      minY = Math.min(minY, corner.y);
      maxY = Math.max(maxY, corner.y);
      minD = Math.min(minD, -corner.z);
      maxD = Math.max(maxD, -corner.z);
    }
    const margin = 0.5;
    const height = Math.max(box.max.y - Math.min(box.min.y, 0), 1);
    const reach = Math.min(400, height / Math.max(direction.y, 0.03));
    Object.assign(camera, {
      left: minX - margin,
      right: maxX + margin,
      bottom: minY - margin,
      top: maxY + margin,
      near: Math.max(0.1, minD - 1),
      far: maxD + reach + margin,
    });
    camera.updateProjectionMatrix();
    this.sun.shadow.needsUpdate = true;
  }

  private ensureSky(): SkyMesh {
    if (this.sky) return this.sky;
    const sky = new SkyMesh();
    sky.scale.setScalar(SKY_SCALE);
    sky.cloudSpeed.value = 0;
    sky.raycast = noRaycast;
    sky.userData.helper = true;
    sky.frustumCulled = false;
    // Preetham in renderer units, over a night blue that keeps the sky from going black after dusk.
    const base = (sky.material.colorNode as unknown as ReturnType<typeof vec4>).xyz;
    const tinted = mix(vec3(luminance(base)), base, this.skySaturation);
    sky.material.colorNode = vec4(tinted.mul(this.skyScale).add(this.nightSky), 1);
    this.sky = sky;
    return sky;
  }

  /** Re-renders the environment from the sky now, or soon if it was just rendered. */
  private refreshEnvironment(): void {
    this.environmentStale = true;
    const wait = this.environmentAt + ENVIRONMENT_INTERVAL - performance.now();
    if (wait > 0) {
      clearTimeout(this.environmentTimer);
      this.environmentTimer = setTimeout(() => this.renderEnvironment(), wait);
      return;
    }
    this.renderEnvironment();
  }

  /**
   * Renders the sky without its sun disc, over the lit ground, into a prefiltered environment map: the
   * scene's image-based light and reflections.
   */
  private renderEnvironment(): void {
    if (this.disposed || !this.environmentStale || !this.lighting || this.lighting.panorama || !this.sky)
      return;
    this.environmentStale = false;
    this.environmentAt = performance.now();
    const sky = this.sky;
    const parent = sky.parent;
    const position = sky.position.clone();
    sky.position.set(0, 0, 0);
    sky.showSunDisc.value = 0;
    this.skySaturation.value = ENVIRONMENT_SATURATION;
    this.envScene.add(sky);
    this.pmrem ??= new PMREMGenerator(this.renderer);
    const target = this.pmrem.fromScene(this.envScene, 0, 0.1, SKY_SCALE * 2);
    this.envScene.remove(sky);
    sky.showSunDisc.value = 1;
    this.skySaturation.value = 1;
    sky.position.copy(position);
    if (parent) parent.add(sky);
    const previous = this.environment;
    this.environment = target;
    this.scene.environment = target.texture as Texture;
    previous?.dispose();
    this.requestRender();
  }

  private disposeEnvironment(): void {
    clearTimeout(this.environmentTimer);
    this.environmentStale = false;
    this.environment?.dispose();
    this.environment = null;
    this.environmentSource = null;
  }

  dispose(): void {
    this.disposed = true;
    this.disposeEnvironment();
    this.pmrem?.dispose();
    this.sky?.geometry.dispose();
    this.sky?.material.dispose();
    this.ground.geometry.dispose();
    this.shadowGround.dispose();
    this.litGround.dispose();
    this.panoramaGround.dispose();
    for (const child of this.envScene.children) (child as Mesh).geometry.dispose();
    this.envGround.dispose();
  }
}
