/**
 * The Three.js side of the 3D view: turns the pure scene description (sceneModel.ts) into instanced
 * meshes, runs the orbit controls and the shake animation. Loaded lazily, the first time 3D is shown.
 *
 * z is up, as in the building contract, so the camera's up vector is +z and no axis swapping happens.
 * Repeated members (trusses, studs, posts) are InstancedMesh: one draw call per member shape.
 */
import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  BufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  MeshStandardMaterial,
  PMREMGenerator,
  RepeatWrapping,
  Texture,
  Material,
  MathUtils,
  Matrix4,
  MeshLambertMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Shape,
  SRGBColorSpace,
  TOUCH,
  MOUSE,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildTubes } from './tubes';
import { buildSceneModel, type RoofMaterialKey, type BuildingExtras, type ColorKey, type LayerKey, type SceneInput, type SceneItem, type SceneModel } from './sceneModel';
import { DEFAULT_ROOF_COVERING, ROOF_COVERING_TYPES, ROOF_DEAD_LOAD_HINT, SHINGLE, defaultColorOf, isBareMetal, panelPeriod, roofColors, type RoofCoveringInput, type RoofCoveringType } from './roofCovering';
import { DEFAULT_EXAGGERATION, MAX_EXAGGERATION, MIN_EXAGGERATION, shakeAmplitude, shakeOffset, type SeismicResponse, type ShakeDirection } from './shake';

export class WebGLUnavailableError extends Error {
  constructor() {
    super('WebGL is not available');
    this.name = 'WebGLUnavailableError';
  }
}

export type ViewPreset = 'iso' | 'front' | 'side' | 'top';

/** Direction from the target to the camera for each preset (z up; the gable end is at y = 0, looking along +y). */
const PRESET_DIR: Record<ViewPreset, [number, number, number]> = {
  iso: [-0.75, -1, 0.7],
  front: [0, -1, 0.12],
  side: [1, 0, 0.12],
  top: [0, -0.0005, 1],
};

const COLORS: Record<ColorKey, number> = {
  chord: 0xc38a4f,
  web: 0xdcb27a,
  wall: 0xe3cfa6,
  post: 0xb9824c,
  beam: 0x9a6a3a,
  steel: 0x6f8398,
  sheathing: 0xdcc08a,
  roof: 0x8b6b4f,
  concrete: 0xb2b2ab,
  connector: 0x2b2a26,
  galvanized: 0xb9bec4,
  brace: 0xa86a3a,
  plate: 0x2f4256,
  ground: 0x86a06a,
  solarGlass: 0x16213a,
  solarFrame: 0xb9bec6,
  rebar: 0x6a4b3c,
};
/** Opacity of the translucent materials; the concrete only turns translucent while the Rebar layer is on, so the bars show. */
const OPACITY: Partial<Record<ColorKey, number>> = { sheathing: 0.32, roof: 0.5, ground: 0.22, concrete: 0.26 };
const PAPER = 0xf6f1e4;
const HIGHLIGHT = 0xff7a1a;

const LAYER_LABELS: [LayerKey, string, boolean][] = [
  ['wallSheathing', 'Wall sheathing', true],
  ['roofCovering', 'Roof covering', true],
  ['roofSheathing', 'Roof sheathing', false],
  ['foundation', 'Foundation', true],
  ['rebar', 'Rebar', false],
  ['bracing', 'Bracing', true],
  ['connectors', 'Connectors', true],
  ['solar', 'Solar panels', true],
  ['ground', 'Grade', true],
];

interface ShakeUniforms {
  uShake: { value: Vector2 };
  uEave: { value: number };
}

/** Make a material sway: world-space x/y offset that ramps linearly from 0 at z = 0 to the full value at the eave. */
function patchSway(mat: Material, u: ShakeUniforms): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShake = u.uShake;
    shader.uniforms.uEave = u.uEave;
    shader.vertexShader =
      'uniform vec2 uShake;\nuniform float uEave;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
vec4 swayWorld = modelMatrix * mvPosition;
swayWorld.xy += uShake * clamp( swayWorld.z / uEave, 0.0, 1.0 );
mvPosition = viewMatrix * swayWorld;
gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  mat.customProgramCacheKey = () => 'sway';
}

function profileShape(profile: { x: number; y: number }[]): Shape {
  const pts = profile.filter((p, i) => {
    const q = profile[(i + 1) % profile.length]!;
    return Math.hypot(p.x - q.x, p.y - q.y) > 1e-6;
  });
  const s = new Shape();
  pts.forEach((p, i) => (i === 0 ? s.moveTo(p.x, p.y) : s.lineTo(p.x, p.y)));
  s.closePath();
  return s;
}

/** A roof covering sheet: x up the slope (0 to length), y across (0 to width), z up from the sheet. Corrugated and ribbed sheets are real cross sections, one strip per roof plane. */
function panelGeometry(panel: NonNullable<SceneItem['panel']>): BufferGeometry {
  const { shape, length, width } = panel;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const quad = (y0: number, z0: number, y1: number, z1: number, n0: [number, number], n1: [number, number]): void => {
    const b = pos.length / 3;
    pos.push(0, y0, z0, length, y0, z0, 0, y1, z1, length, y1, z1);
    nor.push(0, n0[0], n0[1], 0, n0[0], n0[1], 0, n1[0], n1[1], 0, n1[0], n1[1]);
    uv.push(y0 / SHINGLE.strip, 0, y0 / SHINGLE.strip, length / (SHINGLE.exposure * 4), y1 / SHINGLE.strip, 0, y1 / SHINGLE.strip, length / (SHINGLE.exposure * 4));
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  };
  if (shape === 'flat') {
    quad(0, 0, width, 0, [0, 1], [0, 1]);
  } else {
    const { pitch, points } = panelPeriod(shape);
    const smooth = shape === 'corrugated';
    const row: [number, number][] = [];
    for (let k = 0; k * pitch < width; k++) for (let i = k === 0 ? 0 : 1; i < points.length; i++) row.push([k * pitch + points[i]![0], points[i]![1]]);
    const clip = row.map(([y, z]) => [Math.min(y, width), z] as [number, number]);
    const slope = (i: number): [number, number] => {
      const a = clip[Math.max(0, i - 1)]!;
      const b = clip[Math.min(clip.length - 1, i + 1)]!;
      const dy = b[0] - a[0] || 1;
      const dz = b[1] - a[1];
      const l = Math.hypot(dy, dz);
      return [-dz / l, dy / l];
    };
    for (let i = 0; i + 1 < clip.length; i++) {
      const a = clip[i]!;
      const b = clip[i + 1]!;
      if (b[0] - a[0] < 1e-6 && Math.abs(b[1] - a[1]) < 1e-6) continue;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const flat: [number, number] = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
      quad(a[0], a[1], b[0], b[1], smooth ? slope(i) : flat, smooth ? slope(i + 1) : flat);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Asphalt shingle courses on a 36 x 20 in tile (three 12 in tabs, four courses at 5 in exposure) with tab slots, shadow lines and granules. */
function shingleTexture(hex: number, anisotropy: number): Texture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const base = new Color(hex);
  const shade = (f: number): string => `#${base.clone().multiplyScalar(f).getHexString()}`;
  const ppiX = c.width / SHINGLE.strip;
  const band = c.height / 4;
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  ctx.fillStyle = shade(1);
  ctx.fillRect(0, 0, c.width, c.height);
  for (let course = 0; course < 4; course++) {
    const top = c.height - (course + 1) * band;
    const off = (course % 2) * (SHINGLE.tabWidth / 2);
    for (let tab = -1; tab < 4; tab++) {
      const x0 = (tab * SHINGLE.tabWidth + off) * ppiX;
      ctx.fillStyle = shade(0.9 + rnd() * 0.2);
      ctx.fillRect(x0, top, SHINGLE.tabWidth * ppiX, band);
      ctx.fillStyle = shade(0.35);
      ctx.fillRect(x0 - 1.5, top + band * 0.2, 3, band * 0.8); // the slot between tabs
    }
    const g = ctx.createLinearGradient(0, top, 0, top + band);
    g.addColorStop(0, 'rgba(0,0,0,0.0)');
    g.addColorStop(0.75, 'rgba(0,0,0,0.0)');
    g.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = g;
    ctx.fillRect(0, top, c.width, band); // shadow line under each course
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(0, top, c.width, 1.5);
  }
  for (let i = 0; i < 4000; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.10)';
    ctx.fillRect(rnd() * c.width, rnd() * c.height, 1.5, 1.5);
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

function geometryOf(item: SceneItem): BufferGeometry {
  if (item.kind === 'panel') return panelGeometry(item.panel!);
  if (item.kind === 'rebar') {
    // All the bars of one diameter as one merged mesh (a few draw calls however many bars and ties).
    const t = buildTubes(item.rebar!.paths, item.radius!);
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(t.positions, 3));
    g.setAttribute('normal', new Float32BufferAttribute(t.normals, 3));
    g.setIndex(new BufferAttribute(t.indices, 1));
    return g;
  }
  if (item.kind === 'box') {
    const [sx, sy, sz] = item.size!;
    return new BoxGeometry(sx, sy, sz);
  }
  if (item.kind === 'cylinder') {
    // Three's cylinder axis is y; the building's is z (up): turn it so the top radius is at +z.
    const g = new CylinderGeometry(item.radius!, item.radiusBottom ?? item.radius!, item.height!, 32);
    g.rotateX(Math.PI / 2);
    return g;
  }
  const g = new ExtrudeGeometry(profileShape(item.profile!), { depth: item.depth!, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -item.depth! / 2);
  return g;
}

export class View3D {
  private readonly host: HTMLElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(40, 1, 1, 10000);
  private readonly controls: OrbitControls;
  private readonly root = new Group();
  private readonly layers = new Map<LayerKey, Group>();
  private readonly layerOn = new Map<LayerKey, boolean>(LAYER_LABELS.map(([k, , on]) => [k, on]));
  private readonly materials = new Map<string, Material>();
  private readonly textures = new Map<number, Texture>();
  private envMap: Texture | null = null;
  private envTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private roof: RoofCoveringInput = { ...DEFAULT_ROOF_COVERING };
  private readonly onRoofCovering: (c: RoofCoveringInput) => void;
  private readonly edgeMaterial: LineBasicMaterial;
  private readonly highlightMat: MeshLambertMaterial;
  private readonly sway: ShakeUniforms = { uShake: { value: new Vector2() }, uEave: { value: 1 } };
  private readonly byMember = new Map<string, InstancedMesh[]>();
  private disposables: { dispose(): void }[] = [];
  private input: SceneInput | null = null;
  private extras: BuildingExtras = {};
  private model: SceneModel | null = null;
  private response: SeismicResponse | null = null;
  private selected: string | null = null;
  private shaking = false;
  private shakeDir: ShakeDirection = 'transverse';
  private exaggeration = DEFAULT_EXAGGERATION;
  private speed = 1;
  private shakeTime = 0;
  private lastFrame = 0;
  private active = false;
  private raf = 0;
  private dirty = true;
  private readonly resizeObserver: ResizeObserver;
  private fitted = false;
  private readonly ui: ToolbarElements;
  private readonly canvas: HTMLCanvasElement;

  constructor(host: HTMLElement, onRoofCovering: (c: RoofCoveringInput) => void = () => undefined) {
    this.host = host;
    this.onRoofCovering = onRoofCovering;
    const canvas = document.createElement('canvas');
    canvas.className = 'v3-canvas';
    canvas.setAttribute('aria-label', '3D view of the building. Drag to orbit, scroll to zoom, right-drag or shift-drag to pan.');
    canvas.setAttribute('role', 'img');
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'default' });
    } catch {
      throw new WebGLUnavailableError();
    }
    this.renderer = renderer;
    this.canvas = canvas;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(PAPER, 1);
    host.append(canvas);

    this.scene.background = new Color(PAPER);
    this.scene.add(new AmbientLight(0xffffff, 0.35));
    this.scene.add(new HemisphereLight(0xfff8ec, 0x8a7f6a, 1.1));
    const sun = new DirectionalLight(0xfff1dc, 1.9);
    sun.position.set(-300, -400, 700);
    this.scene.add(sun);
    this.scene.add(this.root);

    this.edgeMaterial = new LineBasicMaterial({ color: 0x3b3226, transparent: true, opacity: 0.55 });
    patchSway(this.edgeMaterial, this.sway);
    this.highlightMat = new MeshLambertMaterial({ color: HIGHLIGHT, emissive: 0x7a3200 });
    patchSway(this.highlightMat, this.sway);

    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    const c = this.controls;
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.screenSpacePanning = true;
    c.zoomToCursor = true;
    c.maxPolarAngle = Math.PI / 2 - 0.01;
    c.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    c.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    c.addEventListener('change', () => (this.dirty = true));

    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.rebuild();
      this.dirty = true;
    });

    this.ui = buildToolbar(host, {
      preset: (p) => this.setPreset(p),
      layer: (k, on) => {
        this.layerOn.set(k, on);
        this.applyLayers();
      },
      roof: (c) => {
        this.roof = c;
        this.onRoofCovering(c);
        if (this.input) this.rebuild();
      },
      shake: (on) => this.setShaking(on),
      direction: (d) => {
        this.shakeDir = d;
        this.shakeTime = 0;
        this.updateHud();
      },
      exaggeration: (v) => {
        this.exaggeration = v;
        this.updateHud();
      },
      speed: (v) => (this.speed = v),
    });
    this.setSeismicResponse(null);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  /* ---- data in ---- */

  setInput(input: SceneInput): void {
    // The host throttles (a slider drag recomputes many times a second); this rebuilds at once.
    this.input = input;
    this.rebuild();
  }

  /** The roof covering from a loaded design (the toolbar shows it; the callback is not called). */
  setRoofCovering(c: RoofCoveringInput): void {
    this.roof = c;
    this.ui.setRoof(c);
    if (this.input) this.rebuild();
  }

  setBuildingExtras(extras: BuildingExtras | null): void {
    this.extras = extras ?? {};
    if (this.input) this.rebuild();
  }

  setSeismicResponse(resp: SeismicResponse | null): void {
    this.response = resp;
    const u = this.ui;
    u.shake.disabled = resp === null;
    u.shake.title = resp === null ? 'Turn on seismic loads (Loads tab) to shake the building' : 'Shake the building at its fundamental period';
    u.hint.hidden = resp !== null;
    if (resp === null && this.shaking) this.setShaking(false);
    this.shakeTime = 0;
    this.updateHud();
  }

  setSelected(id: string | null): void {
    if (this.selected) this.paintMembers(this.selected, false);
    this.selected = id;
    if (id) this.paintMembers(id, true);
    this.dirty = true;
  }

  /* ---- lifecycle ---- */

  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    if (on) {
      this.resize();
      this.dirty = true;
      this.lastFrame = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else {
      cancelAnimationFrame(this.raf);
    }
  }

  resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w < 2 || h < 2) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  dispose(): void {
    this.setActive(false);
    this.disposed = true;
    clearTimeout(this.envTimer);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.clearScene();
    for (const m of this.materials.values()) {
      (m as MeshLambertMaterial).map?.dispose();
      m.dispose();
    }
    for (const t of this.textures.values()) t.dispose();
    this.envMap?.dispose();
    this.edgeMaterial.dispose();
    this.highlightMat.dispose();
    this.renderer.dispose();
    this.canvas.remove();
    this.ui.root.remove();
  }

  /** Counts for tests and debugging. */
  stats(): { items: number; instances: number; shaking: boolean } {
    const items = this.model?.items ?? [];
    return { items: items.length, instances: items.reduce((n, i) => n + i.instances.length, 0), shaking: this.shaking };
  }

  /* ---- camera ---- */

  setPreset(p: ViewPreset): void {
    const b = this.model?.bounds;
    if (!b) return;
    const center = new Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    const r = Math.max(1, new Vector3(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]).length() / 2);
    const vFov = MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const dist = (r / Math.sin(Math.min(vFov, hFov) / 2)) * 0.88;
    const dir = new Vector3(...PRESET_DIR[p]).normalize();
    this.controls.minDistance = r * 0.05;
    this.controls.maxDistance = r * 8;
    this.camera.near = Math.max(0.5, r / 200);
    this.camera.far = r * 40;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.controls.update();
    this.dirty = true;
    this.fitted = true;
  }

  /* ---- rebuild ---- */

  private rebuild(): void {
    if (!this.input) return;
    this.model = buildSceneModel({ ...this.input, extras: this.extras, roofCovering: this.roof });
    this.sway.uEave.value = Math.max(1, this.model.eaveHeight);
    this.clearScene();
    this.populate(this.model);
    if (!this.fitted) this.setPreset('iso');
    if (this.selected) this.paintMembers(this.selected, true);
    this.applyLayers();
    this.dirty = true;
  }

  private clearScene(): void {
    for (const g of this.layers.values()) this.root.remove(g);
    this.layers.clear();
    this.byMember.clear();
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }

  /** Roof covering materials, cached by key and colour: a canvas texture for shingles, an environment reflection for the steel. */
  private roofMaterial(key: RoofMaterialKey, color: number): Material {
    const id = `roof:${key}:${color}`;
    let m = this.materials.get(id);
    if (m) return m;
    if (key === 'shingles') {
      let tex = this.textures.get(color);
      if (!tex) {
        tex = shingleTexture(color, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
        this.textures.set(color, tex);
      }
      m = new MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0, side: DoubleSide });
    } else if (key === 'deck') {
      m = new MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 });
    } else if (key === 'capShingles') {
      m = new MeshStandardMaterial({ color: new Color(color).multiplyScalar(0.85), roughness: 0.95, metalness: 0, side: DoubleSide });
    } else {
      const bare = isBareMetal(color);
      m = new MeshStandardMaterial({ color, metalness: bare ? 0.85 : 0.45, roughness: bare ? (key === 'corrugated' ? 0.38 : 0.32) : 0.42, ...(this.envMap ? { envMap: this.envMap } : {}), envMapIntensity: bare ? 1 : 0.8, side: DoubleSide });
    }
    patchSway(m, this.sway);
    this.materials.set(id, m);
    if (key === 'corrugated' || key === 'ribbed' || key === 'capSteel') this.scheduleEnvironment();
    return m;
  }

  /** The reflection the steel needs to read as metal is made after the first frame is on screen (building it is a one-off cost that would delay opening the view). */
  private scheduleEnvironment(): void {
    if (this.envTimer !== undefined || this.envMap) return;
    this.envTimer = setTimeout(() => {
      this.envTimer = undefined;
      if (this.envMap || this.disposed) return;
      const pm = new PMREMGenerator(this.renderer);
      const env = new RoomEnvironment();
      this.envMap = pm.fromScene(env, 0.04).texture;
      env.dispose();
      pm.dispose();
      for (const m of this.materials.values()) {
        if (m instanceof MeshStandardMaterial && m.metalness > 0) {
          m.envMap = this.envMap;
          m.needsUpdate = true;
        }
      }
      this.dirty = true;
    }, 400);
  }

  private material(color: ColorKey, translucent: boolean): Material {
    const key = `${color}:${translucent}`;
    let m = this.materials.get(key);
    if (!m) {
      const opacity = OPACITY[color] ?? 1;
      m = new MeshLambertMaterial({
        color: COLORS[color],
        ...(translucent ? { transparent: true, opacity, depthWrite: false, side: DoubleSide } : {}),
      });
      patchSway(m, this.sway);
      this.materials.set(key, m);
    }
    return m;
  }

  /** Solar glass: dark blue-black with a grid of cells (a canvas texture, one per cell count). */
  private glassMaterial(cells: { x: number; y: number }): Material {
    const key = `glass:${cells.x}x${cells.y}`;
    let m = this.materials.get(key);
    if (!m) {
      const cw = 24;
      const w = cells.x * cw;
      const h = cells.y * cw;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      if (g) {
        g.fillStyle = '#101a30';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#4a5f86';
        g.lineWidth = 1.5;
        for (let i = 0; i <= cells.x; i++) {
          g.beginPath();
          g.moveTo(i * cw, 0);
          g.lineTo(i * cw, h);
          g.stroke();
        }
        for (let j = 0; j <= cells.y; j++) {
          g.beginPath();
          g.moveTo(0, j * cw);
          g.lineTo(w, j * cw);
          g.stroke();
        }
      }
      const tex = new CanvasTexture(canvas);
      tex.colorSpace = SRGBColorSpace;
      m = new MeshLambertMaterial({ color: 0xffffff, map: tex, emissive: 0x05080f });
      patchSway(m, this.sway);
      this.materials.set(key, m);
    }
    return m;
  }

  private populate(model: SceneModel): void {
    const m4 = new Matrix4();
    const q = new Quaternion();
    const pos = new Vector3();
    const one = new Vector3(1, 1, 1);
    const edgeBuffers = new Map<LayerKey, number[]>();
    for (const item of model.items) {
      let group = this.layers.get(item.layer);
      if (!group) {
        group = new Group();
        this.layers.set(item.layer, group);
        this.root.add(group);
      }
      const geo = geometryOf(item);
      this.disposables.push(geo);
      const mat = item.cells ? this.glassMaterial(item.cells) : item.material ? this.roofMaterial(item.material.key, item.material.color) : this.material(item.color, item.translucent === true);
      const mesh = new InstancedMesh(geo, mat, item.instances.length);
      mesh.frustumCulled = false;
      this.disposables.push(mesh); // frees the instance matrix buffer
      mesh.userData.color = item.color;
      mesh.userData.translucent = item.translucent === true;
      if (item.translucent) mesh.renderOrder = 2;
      const edgeGeo = item.edges === false ? null : new EdgesGeometry(geo, 25);
      const edgePos = edgeGeo ? (edgeGeo.getAttribute('position').array as Float32Array) : null;
      const buf = edgeBuffers.get(item.layer) ?? [];
      const v = new Vector3();
      item.instances.forEach((inst, i) => {
        pos.set(...inst.position);
        q.set(...inst.quaternion);
        m4.compose(pos, q, one);
        mesh.setMatrixAt(i, m4);
        if (edgePos) {
          for (let k = 0; k < edgePos.length; k += 3) {
            v.set(edgePos[k]!, edgePos[k + 1]!, edgePos[k + 2]!).applyMatrix4(m4);
            buf.push(v.x, v.y, v.z);
          }
        }
      });
      edgeBuffers.set(item.layer, buf);
      edgeGeo?.dispose();
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
      for (const id of item.memberIds ?? []) this.byMember.set(id, [...(this.byMember.get(id) ?? []), mesh]);
    }
    // One merged line object per layer: outlines that make the members read clearly.
    for (const [layer, buf] of edgeBuffers) {
      if (!buf.length) continue;
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(buf, 3));
      this.disposables.push(g);
      const lines = new LineSegments(g, this.edgeMaterial);
      lines.frustumCulled = false;
      this.layers.get(layer)?.add(lines);
    }
  }

  private applyLayers(): void {
    for (const [k, g] of this.layers) g.visible = this.layerOn.get(k) ?? true;
    // With the Rebar layer on the concrete turns see-through so the bars inside show.
    const see = this.layerOn.get('rebar') === true && this.layers.has('rebar');
    for (const ch of this.layers.get('foundation')?.children ?? []) {
      if (ch instanceof InstancedMesh && ch.userData.color === 'concrete') {
        ch.material = this.material('concrete', see);
        ch.userData.translucent = see;
        ch.renderOrder = see ? 2 : 0;
      }
    }
    this.dirty = true;
  }

  /** What the last frame drew and which layers are on (a test and tuning hook): draw calls and triangles with the layers as they are now. */
  renderStats(): { layers: Record<string, boolean>; calls: number; triangles: number } {
    this.renderer.render(this.scene, this.camera);
    const { calls, triangles } = this.renderer.info.render;
    return { layers: Object.fromEntries([...this.layerOn.entries()]), calls, triangles };
  }

  private paintMembers(id: string, on: boolean): void {
    for (const mesh of this.byMember.get(id) ?? []) {
      mesh.material = on ? this.highlightMat : this.material(mesh.userData.color as ColorKey, mesh.userData.translucent === true);
    }
  }

  /* ---- shake ---- */

  private setShaking(on: boolean): void {
    this.shaking = on && this.response !== null;
    this.ui.shake.setAttribute('aria-pressed', String(this.shaking));
    this.ui.shakeBox.hidden = !this.shaking;
    this.shakeTime = 0;
    if (!this.shaking) this.sway.uShake.value.set(0, 0);
    this.updateHud();
    this.dirty = true;
  }

  private updateHud(): void {
    const r = this.response;
    const { exagOut, hud } = this.ui;
    exagOut.textContent = `${this.exaggeration}x`;
    if (!r) {
      hud.textContent = '';
      return;
    }
    const drift = r.driftIn[this.shakeDir];
    hud.textContent = `Period ${r.periodS.toFixed(2)} s, roof drift ${drift.toFixed(2)} in, shown ${this.exaggeration}x = ${shakeAmplitude(r, this.shakeDir, this.exaggeration).toFixed(1)} in`;
  }

  private tickShake(dt: number): void {
    const r = this.response;
    if (!this.shaking || !r) return;
    this.shakeTime += dt * this.speed;
    const d = shakeOffset(r, this.shakeDir, this.exaggeration, this.shakeTime);
    if (this.shakeDir === 'transverse') this.sway.uShake.value.set(d, 0);
    else this.sway.uShake.value.set(0, d);
    this.dirty = true;
  }

  /* ---- loop ---- */

  private readonly frame = (now: number): void => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.tickShake(dt);
    if (this.controls.update()) this.dirty = true;
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  };
}

/* ------------------------------------------------------------------ */
/* Toolbar                                                             */
/* ------------------------------------------------------------------ */

interface ToolbarElements {
  root: HTMLElement;
  /** Show a roof covering in the selectors (without calling the handler). */
  setRoof(c: RoofCoveringInput): void;
  shake: HTMLButtonElement;
  shakeBox: HTMLElement;
  hint: HTMLElement;
  hud: HTMLElement;
  exagOut: HTMLElement;
}

interface ToolbarHandlers {
  preset(p: ViewPreset): void;
  layer(k: LayerKey, on: boolean): void;
  roof(c: RoofCoveringInput): void;
  shake(on: boolean): void;
  direction(d: ShakeDirection): void;
  exaggeration(v: number): void;
  speed(v: number): void;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(label: string, onClick: () => void, aria?: string): HTMLButtonElement {
  const b = node('button', 'v3-btn', label);
  b.type = 'button';
  if (aria) b.setAttribute('aria-label', aria);
  b.addEventListener('click', onClick);
  return b;
}

let uid = 0;

function buildToolbar(host: HTMLElement, h: ToolbarHandlers): ToolbarElements {
  const root = node('div', 'v3-bar');
  const row = node('div', 'v3-row');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', '3D view controls');
  for (const [p, label] of [['iso', 'Iso'], ['front', 'Front'], ['side', 'Side'], ['top', 'Top']] as [ViewPreset, string][]) {
    row.append(button(label, () => h.preset(p), `${label} view`));
  }
  row.append(button('Reset view', () => h.preset('iso')));
  const layersBtn = button('Layers', () => {
    panel.hidden = !panel.hidden;
    layersBtn.setAttribute('aria-expanded', String(!panel.hidden));
  });
  layersBtn.setAttribute('aria-expanded', 'false');
  row.append(layersBtn);
  const roofBtn = button('Roof', () => {
    roofPanel.hidden = !roofPanel.hidden;
    roofBtn.setAttribute('aria-expanded', String(!roofPanel.hidden));
  });
  roofBtn.setAttribute('aria-expanded', 'false');
  row.append(roofBtn);
  const shake = button('Shake', () => h.shake(shake.getAttribute('aria-pressed') !== 'true'));
  shake.setAttribute('aria-pressed', 'false');
  shake.disabled = true;
  row.append(shake);
  const hint = node('span', 'v3-hint', 'turn on seismic loads');
  row.append(hint);

  const panel = node('div', 'v3-panel');
  panel.hidden = true;
  for (const [key, label, on] of LAYER_LABELS) {
    const l = node('label', 'v3-check');
    const cb = node('input', '');
    cb.type = 'checkbox';
    cb.checked = on;
    cb.addEventListener('change', () => h.layer(key, cb.checked));
    l.append(cb, ` ${label}`);
    panel.append(l);
  }

  const roofPanel = node('div', 'v3-panel v3-roofpanel');
  roofPanel.hidden = true;
  const covId = `v3-cov-${++uid}`;
  const covLabel = node('label', 'v3-field', 'Covering ');
  covLabel.htmlFor = covId;
  const cov = node('select', 'v3-select');
  cov.id = covId;
  for (const t of ROOF_COVERING_TYPES) cov.append(new Option(t.label, t.id));
  covLabel.append(cov);
  const colId = `v3-col-${uid}`;
  const colLabel = node('label', 'v3-field', 'Colour ');
  colLabel.htmlFor = colId;
  const col = node('select', 'v3-select');
  col.id = colId;
  colLabel.append(col);
  const fillColors = (t: RoofCoveringType, selected: string): void => {
    col.replaceChildren(...roofColors(t).map((c) => new Option(c.label, c.id)));
    col.value = selected;
  };
  const choose = (): RoofCoveringInput => ({ type: cov.value as RoofCoveringType, color: col.value });
  cov.addEventListener('change', () => {
    fillColors(cov.value as RoofCoveringType, defaultColorOf(cov.value as RoofCoveringType));
    h.roof(choose());
  });
  col.addEventListener('change', () => h.roof(choose()));
  const roofHint = node('p', 'v3-roofhint', ROOF_DEAD_LOAD_HINT);
  roofPanel.append(covLabel, colLabel, roofHint);
  const setRoof = (c: RoofCoveringInput): void => {
    cov.value = c.type;
    fillColors(c.type, c.color);
  };
  setRoof(DEFAULT_ROOF_COVERING);

  const shakeBox = node('div', 'v3-panel v3-shake');
  shakeBox.hidden = true;
  const dirId = `v3-dir-${++uid}`;
  const dirLabel = node('label', 'v3-field', 'Direction ');
  dirLabel.htmlFor = dirId;
  const dir = node('select', 'v3-select');
  dir.id = dirId;
  dir.append(new Option('Transverse (across the span)', 'transverse'), new Option('Longitudinal (along the length)', 'longitudinal'));
  dir.addEventListener('change', () => h.direction(dir.value as ShakeDirection));
  dirLabel.append(dir);
  const exagId = `v3-exag-${uid}`;
  const exagLabel = node('label', 'v3-field', 'Exaggeration ');
  exagLabel.htmlFor = exagId;
  const exag = node('input', 'v3-range');
  exag.type = 'range';
  exag.id = exagId;
  exag.min = String(MIN_EXAGGERATION);
  exag.max = String(MAX_EXAGGERATION);
  exag.step = '1';
  exag.value = String(DEFAULT_EXAGGERATION);
  const exagOut = node('output', 'v3-out', `${DEFAULT_EXAGGERATION}x`);
  exag.addEventListener('input', () => h.exaggeration(Number(exag.value)));
  exagLabel.append(exag, exagOut);
  const spdId = `v3-spd-${uid}`;
  const spdLabel = node('label', 'v3-field', 'Speed ');
  spdLabel.htmlFor = spdId;
  const spd = node('select', 'v3-select');
  spd.id = spdId;
  spd.append(new Option('Real time', '1'), new Option('1/4 speed', '0.25'), new Option('1/10 speed', '0.1'));
  spd.addEventListener('change', () => h.speed(Number(spd.value)));
  spdLabel.append(spd);
  const hud = node('p', 'v3-hud');
  shakeBox.append(dirLabel, exagLabel, spdLabel, hud);

  root.append(row, panel, roofPanel, shakeBox);
  host.append(root);
  return { root, setRoof, shake, shakeBox, hint, hud, exagOut };
}
