/**
 * The lazily loaded Three.js Great Hall: a hand-carved wooden Goblet with a gilt rune band on a
 * fluted stone drum, burning with a GLSL flame, ringed by the Age Line on the floor.
 *
 * Plain TypeScript (no Effect): this is a render loop. Loaded with `import()` after first paint so
 * `three` stays in its own chunk.
 */
import {
  AdditiveBlending,
  AmbientLight,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  HemisphereLight,
  InstancedMesh,
  LatheGeometry,
  type Material,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoBlending,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Points,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import goldUrl from '../assets/gold.webp';
import type { CreateGobletEngine, EngineMode, GobletEngine } from './engineTypes';
import { DENSE, RUNE_BAND, radiusAt } from './gobletProfile';
import type { HallLayout } from './layout';
import {
  FLAME_FRAGMENT,
  FLAME_VERTEX,
  FLOOR_FRAGMENT,
  FLOOR_VERTEX,
  GLOW_FRAGMENT,
  MOUTH_FRAGMENT,
  SHADOW_FRAGMENT,
  SPARK_FRAGMENT,
  SPARK_VERTEX,
} from './shaders';
import { createRuneTexture, createStoneTexture, createWoodTextures, seeded } from './textures';

/** World units are sketch units / 100. The floor is y = 0. */
const RIM_Y = 5.82;
const UNIT = 0.01;
const FOV = 30;
/** Look down on the rim a little, so its ellipse reads like the sketch (ry / rx = 0.22). */
const ELEVATION = Math.asin(0.22);
const AGE_LINE_RADIUS = 2.55;

/** Smooth, seam-safe pseudo-noise around the cup (integer angular frequencies). */
const carveNoise = (theta: number, y: number): number =>
  0.5 * Math.sin(3 * theta + 1.7 * y) * Math.cos(5 * theta - 2.3 * y) +
  0.3 * Math.sin(7 * theta + 4.1 * y + 1.3) +
  0.2 * Math.cos(11 * theta - 3.3 * y + 0.4);

const FACETS = 13;

/** Hand-hewn faceting and wobble, fading out across the rune band and the lip. */
const carveRadius = (radius: number, theta: number, y: number): number => {
  const depth = (RIM_Y - y) / UNIT;
  if (radius < 0.02) {
    return radius;
  }
  const inBand = depth > RUNE_BAND[0] - 4 && depth < RUNE_BAND[1] + 4;
  const nearLip = depth < 10;
  const wobble = inBand || nearLip ? 0 : (depth < 206 ? 0.016 : 0.009) * carveNoise(theta, y);
  let facet = 1;
  if (depth > 62 && depth < 200) {
    const twisted = theta + Math.sin(y * 1.9) * 0.04;
    const sector = (Math.PI * 2) / FACETS;
    const local = (((twisted % sector) + sector) % sector) - sector / 2;
    const flat = Math.cos(sector / 2) / Math.cos(local);
    const blend = Math.min(1, (depth - 62) / 20) * Math.min(1, (200 - depth) / 20);
    facet = 1 + (flat - 1) * blend * 0.9;
  }
  return radius * facet * (1 + wobble);
};

const buildCup = (): LatheGeometry => {
  const outer: Vector2[] = [new Vector2(0.001, RIM_Y - 358 * UNIT)];
  for (let i = DENSE.length - 1; i >= 0; i -= 1) {
    const point = DENSE[i];
    if (point !== undefined) {
      outer.push(new Vector2(point[1] * UNIT, RIM_Y - point[0] * UNIT));
    }
  }
  // Rounded lip, then down the inside of the bowl.
  const lip = [
    new Vector2(0.995, RIM_Y + 0.012),
    new Vector2(0.975, RIM_Y + 0.02),
    new Vector2(0.95, RIM_Y + 0.008),
  ];
  const inner: Vector2[] = [];
  for (let depth = 6; depth <= 150; depth += 8) {
    const wall = 0.055 + depth * 0.00012;
    inner.push(new Vector2(Math.max(radiusAt(depth) * UNIT - wall, 0.05), RIM_Y - depth * UNIT));
  }
  inner.push(new Vector2(0.001, RIM_Y - 1.62));
  const geometry = new LatheGeometry([...outer, ...lip, ...inner], 156);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const radius = Math.hypot(x, z);
    const theta = Math.atan2(z, x);
    const carved = carveRadius(radius, theta, y);
    const k = radius > 0 ? carved / radius : 1;
    position.setXYZ(i, x * k, y, z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
};

const buildRuneBand = (): LatheGeometry => {
  const points: Vector2[] = [];
  for (let depth = RUNE_BAND[1]; depth >= RUNE_BAND[0]; depth -= 2) {
    points.push(new Vector2(radiusAt(depth) * UNIT * 1.008, RIM_Y - depth * UNIT));
  }
  return new LatheGeometry(points, 156);
};

const buildFlutedDrum = (radius: number, height: number, flutes: number): CylinderGeometry => {
  const geometry = new CylinderGeometry(radius, radius, height, flutes * 8, 1, false);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const r = Math.hypot(x, z);
    if (r < radius * 0.5) {
      continue;
    }
    const theta = Math.atan2(z, x);
    const groove = Math.max(0, Math.cos(theta * flutes));
    const k = 1 - 0.07 * groove ** 2;
    position.setXYZ(i, x * k, position.getY(i), z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
};

type Disposable = { dispose: () => void };

/** Builds a dim PMREM environment; the caller owns (and must dispose) the render target. */
const createEnvironment = (renderer: WebGLRenderer): WebGLRenderTarget => {
  const scene = new Scene();
  const dome = new Mesh(
    new SphereGeometry(10, 32, 16),
    new ShaderMaterial({
      side: BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          float up = vDir.y * 0.5 + 0.5;
          vec3 colour = mix(vec3(0.015, 0.018, 0.03), vec3(0.06, 0.09, 0.2), smoothstep(0.4, 1.0, up));
          gl_FragColor = vec4(colour, 1.0);
        }
      `,
    }),
  );
  const glow = new Mesh(
    new SphereGeometry(1.6, 16, 8),
    new MeshBasicMaterial({ color: new Color(0.35, 0.6, 2.4) }),
  );
  glow.position.set(0, 4.5, 1.5);
  const warm = new Mesh(
    new SphereGeometry(1.2, 16, 8),
    new MeshBasicMaterial({ color: new Color(0.9, 0.7, 0.45) }),
  );
  warm.position.set(-6, 1, 5);
  scene.add(dome, glow, warm);
  const generator = new PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.04);
  generator.dispose();
  for (const mesh of [dome, glow, warm]) {
    mesh.geometry.dispose();
    (mesh.material as Material).dispose();
  }
  return target;
};

const FLAKE_LEVEL: Readonly<Record<EngineMode, number>> = {
  idle: 0,
  aiming: 0,
  burning: 1,
  receipt: 0.3,
};

type Flake = {
  seed: number;
  spin: Vector3;
  drift: number;
  life: number;
  offset: number;
};

export const createGobletEngine: CreateGobletEngine = (canvas, options) => {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: true,
    });
  } catch {
    return undefined;
  }
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, options.width < 900 ? 1.75 : 2);
  renderer.setPixelRatio(pixelRatio);

  const disposables: Disposable[] = [];
  const track = <T extends Disposable>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const scene = new Scene();
  // Disposing the PMREM render target frees its texture, framebuffer, and renderbuffer.
  const environment = track(createEnvironment(renderer));
  scene.environment = environment.texture;

  const camera = new PerspectiveCamera(FOV, options.width / options.height, 0.1, 200);

  // --- Lights ---------------------------------------------------------------------------------
  const hemi = new HemisphereLight(0x26314f, 0x050608, 0.4);
  const ambient = new AmbientLight(0x14161c, 0.5);
  const fill = new DirectionalLight(0x9db4ff, 0.22);
  fill.position.set(-4, 7, 9);
  // A low, warm key from the front right: reads the carved wood as wood, as in the reference.
  const key = new DirectionalLight(0xffd6a8, 0.85);
  key.position.set(5, 6.5, 8);
  key.target.position.set(0, 4.4, 0);
  scene.add(key.target);
  const flameLight = new PointLight(0x4a8dff, 26, 14, 1.6);
  flameLight.position.set(0, RIM_Y + 0.75, 0.15);
  const innerLight = new PointLight(0x7fb8ff, 6, 3, 2);
  innerLight.position.set(0, RIM_Y - 0.25, 0);
  const floorLight = new PointLight(0x3c6cff, 6, 9, 1.6);
  floorLight.position.set(0, 3.2, 2.6);
  scene.add(hemi, ambient, fill, key, flameLight, innerLight, floorLight);

  // --- Materials ------------------------------------------------------------------------------
  const wood = createWoodTextures();
  const runes = createRuneTexture();
  const stoneMap = createStoneTexture();
  for (const texture of [wood?.map, wood?.bump, runes, stoneMap]) {
    if (texture !== undefined) {
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      track(texture);
    }
  }
  const goldTexture = track(new TextureLoader().load(goldUrl));
  goldTexture.colorSpace = SRGBColorSpace;

  const woodMaterial = track(
    new MeshStandardMaterial({
      color: 0xf0c8a0,
      map: wood?.map ?? null,
      bumpMap: wood?.bump ?? null,
      bumpScale: 2.6,
      roughness: 0.72,
      metalness: 0.02,
      envMapIntensity: 0.35,
    }),
  );
  const runeMaterial = track(
    new MeshStandardMaterial({
      map: runes ?? null,
      emissiveMap: runes ?? null,
      emissive: new Color(0x8a6a2a),
      emissiveIntensity: 0.35,
      roughness: 0.42,
      metalness: 0.55,
      envMapIntensity: 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const goldMaterial = track(
    new MeshStandardMaterial({
      color: 0xc8a55a,
      map: goldTexture,
      metalness: 0.88,
      roughness: 0.36,
      envMapIntensity: 1.25,
    }),
  );
  const stoneMaterial = track(
    new MeshStandardMaterial({
      color: 0x343843,
      map: stoneMap ?? null,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.4,
    }),
  );

  // --- Goblet ---------------------------------------------------------------------------------
  const goblet = new Group();
  const cup = new Mesh(track(buildCup()), woodMaterial);
  const band = new Mesh(track(buildRuneBand()), runeMaterial);
  goblet.add(cup, band);

  const lipRing = new Mesh(track(new TorusGeometry(0.985, 0.016, 8, 156)), goldMaterial);
  lipRing.rotation.x = Math.PI / 2;
  lipRing.position.y = RIM_Y + 0.012;
  goblet.add(lipRing);

  const beadGeometry = track(new SphereGeometry(0.024, 10, 8));
  for (const depth of [210, 270]) {
    const radius = radiusAt(depth) * UNIT;
    const ring = new Mesh(track(new TorusGeometry(radius + 0.035, 0.022, 10, 64)), goldMaterial);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = RIM_Y - depth * UNIT;
    goblet.add(ring);
    const beads = 16;
    for (let i = 0; i < beads; i += 1) {
      const angle = (i / beads) * Math.PI * 2;
      for (const offset of [-0.05, 0.05]) {
        const bead = new Mesh(beadGeometry, goldMaterial);
        bead.position.set(
          Math.cos(angle) * (radius + 0.03),
          RIM_Y - depth * UNIT + offset,
          Math.sin(angle) * (radius + 0.03),
        );
        goblet.add(bead);
      }
    }
  }
  const footRing = new Mesh(track(new TorusGeometry(0.93, 0.012, 8, 128)), goldMaterial);
  footRing.rotation.x = Math.PI / 2;
  footRing.position.y = RIM_Y - 346 * UNIT;
  goblet.add(footRing);
  scene.add(goblet);

  // --- Pedestal -------------------------------------------------------------------------------
  const pedestal = new Group();
  const base = new Mesh(track(new CylinderGeometry(1.96, 1.98, 0.34, 128)), stoneMaterial);
  base.position.y = 0.17;
  const step = new Mesh(track(new CylinderGeometry(1.6, 1.62, 0.28, 128)), stoneMaterial);
  step.position.y = 0.48;
  const drum = new Mesh(track(buildFlutedDrum(1.14, 1.34, 16)), stoneMaterial);
  drum.position.y = 0.62 + 0.67;
  const capital = new Mesh(track(new CylinderGeometry(1.5, 1.46, 0.24, 128)), stoneMaterial);
  capital.position.y = 2.08;
  pedestal.add(base, step, drum, capital);
  for (const [radius, y, tube] of [
    [1.97, 0.34, 0.012],
    [1.61, 0.61, 0.014],
    [1.16, 0.78, 0.016],
    [1.16, 1.84, 0.018],
    [1.5, 2.2, 0.016],
  ] as const) {
    const moulding = new Mesh(track(new TorusGeometry(radius, tube, 8, 160)), goldMaterial);
    moulding.rotation.x = Math.PI / 2;
    moulding.position.y = y;
    pedestal.add(moulding);
  }
  scene.add(pedestal);

  // --- Floor: contact shadow and the Age Line ---------------------------------------------------
  const floorGeometry = track(new PlaneGeometry(14, 14));
  const shadowMaterial = track(
    new ShaderMaterial({
      vertexShader: FLOOR_VERTEX,
      fragmentShader: SHADOW_FRAGMENT,
      transparent: true,
      depthWrite: false,
    }),
  );
  const shadow = new Mesh(floorGeometry, shadowMaterial);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.001;
  shadow.renderOrder = 1;
  const floorUniforms = {
    uTime: { value: 0 },
    uBurn: { value: 0 },
    uRadius: { value: AGE_LINE_RADIUS },
  };
  const ageLineMaterial = track(
    new ShaderMaterial({
      vertexShader: FLOOR_VERTEX,
      fragmentShader: FLOOR_FRAGMENT,
      uniforms: floorUniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  );
  const ageLine = new Mesh(floorGeometry, ageLineMaterial);
  ageLine.rotation.x = -Math.PI / 2;
  ageLine.position.y = 0.002;
  ageLine.renderOrder = 2;
  scene.add(shadow, ageLine);

  // Dark mouth inside the cup so the flame reads as burning *in* it.
  const mouth = new Mesh(
    track(new CircleGeometry(0.93, 64)),
    track(new MeshBasicMaterial({ color: 0x05070d, blending: NoBlending })),
  );
  mouth.rotation.x = -Math.PI / 2;
  mouth.position.y = RIM_Y - 0.08;
  scene.add(mouth);

  // --- Flame ----------------------------------------------------------------------------------
  const flame = new Group();
  flame.position.set(0, RIM_Y - 0.18, 0);
  const flameUniforms = { uTime: { value: 0 }, uBurn: { value: 0 }, uIgnite: { value: 0 } };
  const flameLayers: { mesh: Mesh; baseHeight: number }[] = [];
  const layerSpecs = [
    { width: 3.1, height: 3.8, seed: 1.3, core: 0, alpha: 0.9, yaw: 0, z: -0.05 },
    { width: 2.7, height: 3.2, seed: 7.1, core: 0, alpha: 0.5, yaw: 0.75, z: 0 },
    { width: 2.7, height: 3.2, seed: 3.7, core: 0, alpha: 0.5, yaw: -0.75, z: 0 },
    { width: 2.3, height: 2.6, seed: 4.2, core: 0.15, alpha: 0.75, yaw: 0, z: 0.05 },
    { width: 1.8, height: 1.3, seed: 9.9, core: 0.7, alpha: 0.95, yaw: 0, z: 0.12 },
  ];
  const planeGeometry = track(new PlaneGeometry(1, 1));
  planeGeometry.translate(0, 0.5, 0);
  for (const spec of layerSpecs) {
    const material = track(
      new ShaderMaterial({
        vertexShader: FLAME_VERTEX,
        fragmentShader: FLAME_FRAGMENT,
        uniforms: {
          uTime: flameUniforms.uTime,
          uBurn: flameUniforms.uBurn,
          uIgnite: flameUniforms.uIgnite,
          uSeed: { value: spec.seed },
          uCore: { value: spec.core },
          uAlpha: { value: spec.alpha },
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
      }),
    );
    const mesh = new Mesh(planeGeometry, material);
    mesh.scale.set(spec.width, spec.height, 1);
    mesh.rotation.y = spec.yaw;
    mesh.position.z = spec.z;
    mesh.renderOrder = 5;
    flame.add(mesh);
    flameLayers.push({ mesh, baseHeight: spec.height });
  }
  const glowUniforms = {
    uBurn: flameUniforms.uBurn,
    uIntensity: { value: 0.55 },
    uFlicker: { value: 1 },
  };
  const glow = new Mesh(
    track(new PlaneGeometry(6.4, 7.2)),
    track(
      new ShaderMaterial({
        vertexShader: FLAME_VERTEX,
        fragmentShader: GLOW_FRAGMENT,
        uniforms: glowUniforms,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    ),
  );
  glow.position.set(0, 1.6, -0.4);
  glow.renderOrder = 4;
  flame.add(glow);
  scene.add(flame);

  const mouthGlow = new Mesh(
    track(new CircleGeometry(0.92, 64)),
    track(
      new ShaderMaterial({
        vertexShader: FLOOR_VERTEX,
        fragmentShader: MOUTH_FRAGMENT,
        uniforms: { uBurn: flameUniforms.uBurn, uFlicker: glowUniforms.uFlicker },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    ),
  );
  mouthGlow.rotation.x = -Math.PI / 2;
  mouthGlow.position.y = RIM_Y - 0.06;
  mouthGlow.renderOrder = 3;
  scene.add(mouthGlow);

  // --- Sparks ---------------------------------------------------------------------------------
  const sparkCount = options.width < 900 ? 110 : 180;
  const sparkGeometry = track(new BufferGeometry());
  const sparkSeeds = new Float32Array(sparkCount * 4);
  const random = seeded(5);
  for (let i = 0; i < sparkSeeds.length; i += 1) {
    sparkSeeds[i] = random();
  }
  sparkGeometry.setAttribute('aSeed', new BufferAttribute(sparkSeeds, 4));
  sparkGeometry.setAttribute('position', new BufferAttribute(new Float32Array(sparkCount * 3), 3));
  const sparkUniforms = {
    uTime: { value: 0 },
    uBurn: { value: 0 },
    uIgnite: { value: 0 },
    uPixelRatio: { value: pixelRatio },
    uRimY: { value: RIM_Y },
    uSize: { value: 60 },
    uWarmEmbers: { value: 0 },
  };
  const sparks = new Points(
    sparkGeometry,
    track(
      new ShaderMaterial({
        vertexShader: SPARK_VERTEX,
        fragmentShader: SPARK_FRAGMENT,
        uniforms: sparkUniforms,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    ),
  );
  sparks.frustumCulled = false;
  sparks.renderOrder = 6;
  scene.add(sparks);

  // --- Burning paper flakes -------------------------------------------------------------------
  const flakeCount = 28;
  const flakeMaterial = track(
    new MeshBasicMaterial({
      color: 0xffffff,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
    }),
  );
  const flakes = new InstancedMesh(track(new PlaneGeometry(0.11, 0.08)), flakeMaterial, flakeCount);
  flakes.instanceMatrix.setUsage(DynamicDrawUsage);
  flakes.frustumCulled = false;
  flakes.renderOrder = 7;
  const flakeData: Flake[] = Array.from({ length: flakeCount }, () => ({
    seed: random(),
    spin: new Vector3(random() * 4 - 2, random() * 4 - 2, random() * 4 - 2),
    drift: random() * Math.PI * 2,
    life: 2.2 + random() * 1.6,
    offset: random() * 4,
  }));
  const charred = new Color(0x2a180c);
  const glowing = new Color(0xffb347);
  const flakeColour = new Color();
  for (let i = 0; i < flakeCount; i += 1) {
    flakes.setColorAt(i, charred);
  }
  scene.add(flakes);

  // --- State ----------------------------------------------------------------------------------
  let width = options.width;
  let height = options.height;
  let mode: EngineMode = options.mode;
  const target = { ...options.layout };
  const current = { ...options.layout };
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let burn = mode === 'burning' ? 1 : 0;
  let flakeLevel = 0;
  let embers = mode === 'receipt' ? 1 : 0;
  let ignite = 0;
  let frame = 0;
  let running = true;
  let lost = false;
  const start = performance.now();
  let last = start;

  const cameraTarget = new Vector3(0, RIM_Y, 0);
  const positionVector = new Vector3();
  const dummy = new Object3D();
  const coolLight = new Color(0x4a8dff);
  const warmLight = new Color(0xff9a3d);
  const coolSky = new Color(0x26314f);
  const warmSky = new Color(0x4a2a18);
  const coolFloor = new Color(0x3c6cff);
  const warmFloor = new Color(0xff7a2e);

  const applyCamera = (layout: HallLayout, time: number) => {
    const pxPerUnit = layout.scale * 100;
    const distance = height / (2 * Math.tan(MathUtils.degToRad(FOV / 2)) * pxPerUnit);
    const azimuth = Math.sin(time * 0.11) * 0.045 + pointer.x * 0.07;
    const elevation = ELEVATION + Math.sin(time * 0.07) * 0.008 - pointer.y * 0.025;
    camera.position.set(
      Math.sin(azimuth) * Math.cos(elevation) * distance,
      RIM_Y + Math.sin(elevation) * distance,
      Math.cos(azimuth) * Math.cos(elevation) * distance,
    );
    camera.aspect = width / height;
    camera.lookAt(cameraTarget);
    camera.setViewOffset(
      width,
      height,
      width / 2 - layout.rimX,
      height / 2 - layout.rimY,
      width,
      height,
    );
    camera.updateProjectionMatrix();
  };

  const resize = (nextWidth: number, nextHeight: number) => {
    width = Math.max(1, nextWidth);
    height = Math.max(1, nextHeight);
    renderer.setSize(width, height, false);
  };
  resize(width, height);

  const approach = (value: number, goal: number, rate: number, dt: number) =>
    value + (goal - value) * (1 - Math.exp(-rate * dt));

  const tick = () => {
    if (!running) {
      return;
    }
    frame = requestAnimationFrame(tick);
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const time = (now - start) / 1000;

    current.rimX = approach(current.rimX, target.rimX, 3.4, dt);
    current.rimY = approach(current.rimY, target.rimY, 3.4, dt);
    current.scale = approach(current.scale, target.scale, 3.4, dt);
    pointer.x = approach(pointer.x, pointer.tx, 1.6, dt);
    pointer.y = approach(pointer.y, pointer.ty, 1.6, dt);

    const burnGoal = mode === 'burning' ? 1 : 0;
    burn = approach(burn, burnGoal, burnGoal > burn ? 3.2 : 0.9, dt);
    flakeLevel = approach(flakeLevel, FLAKE_LEVEL[mode], 1.8, dt);
    embers = approach(embers, mode === 'receipt' ? 1 : 0, 0.6, dt);
    ignite = approach(ignite, 0, 1.4, dt);

    applyCamera(current, time);

    const flicker =
      0.86 +
      Math.sin(time * 13.1) * 0.05 +
      Math.sin(time * 7.3 + 1.2) * 0.06 +
      Math.sin(time * 23.7) * 0.03;
    flameLight.color.copy(coolLight).lerp(warmLight, burn);
    flameLight.intensity = (26 + burn * 34 + ignite * 30) * flicker;
    innerLight.color.copy(flameLight.color);
    innerLight.intensity = (6 + burn * 8) * flicker;
    floorLight.color.copy(coolFloor).lerp(warmFloor, burn);
    hemi.color.copy(coolSky).lerp(warmSky, burn);
    floorLight.intensity = (6 + burn * 10) * (0.9 + 0.1 * flicker);
    runeMaterial.emissiveIntensity = 0.3 + burn * 0.6 + ignite * 0.4;
    glowUniforms.uFlicker.value = flicker;
    glowUniforms.uIntensity.value = 0.55 + burn * 0.35 + ignite * 0.3;

    flameUniforms.uTime.value = time;
    flameUniforms.uBurn.value = burn;
    flameUniforms.uIgnite.value = ignite;
    sparkUniforms.uTime.value = time;
    sparkUniforms.uBurn.value = burn;
    sparkUniforms.uIgnite.value = ignite;
    sparkUniforms.uWarmEmbers.value = embers;
    floorUniforms.uTime.value = time;
    floorUniforms.uBurn.value = burn;

    // Flame sheets face the camera around the vertical axis and tower when it flares.
    flame.rotation.y = Math.atan2(camera.position.x, camera.position.z);
    const tower = 1 + burn * 0.42 + ignite * 0.3;
    for (const layer of flameLayers) {
      layer.mesh.scale.y = layer.baseHeight * tower;
    }

    // Curling charred-gold flakes rising from the rim.
    flakes.visible = flakeLevel > 0.01;
    if (flakes.visible) {
      flakeData.forEach((flake, index) => {
        const active = index / flakeCount < flakeLevel;
        const age = (time * (0.6 + burn * 0.5) + flake.offset) % flake.life;
        const p = age / flake.life;
        positionVector.set(
          Math.sin(flake.drift + age * 1.4) * (0.25 + p * 0.9),
          RIM_Y + 0.3 + p * (2.6 + burn * 1.6),
          Math.cos(flake.drift + age * 1.1) * (0.2 + p * 0.6),
        );
        dummy.position.copy(positionVector);
        dummy.rotation.set(age * flake.spin.x, age * flake.spin.y, age * flake.spin.z);
        const size = active ? (1 - p) * (0.6 + flake.seed * 0.8) : 0;
        dummy.scale.setScalar(size);
        dummy.updateMatrix();
        flakes.setMatrixAt(index, dummy.matrix);
        flakeColour.copy(glowing).lerp(charred, Math.min(1, p * 1.6 + (1 - burn) * 0.5));
        flakes.setColorAt(index, flakeColour);
      });
      flakes.instanceMatrix.needsUpdate = true;
      if (flakes.instanceColor !== null) {
        flakes.instanceColor.needsUpdate = true;
      }
    }

    renderer.render(scene, camera);
  };

  const onVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      running = false;
      return;
    }
    if (!running && !lost) {
      running = true;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    if (lost) {
      return;
    }
    lost = true;
    running = false;
    cancelAnimationFrame(frame);
    options.onContextLost();
  };

  canvas.addEventListener('webglcontextlost', onContextLost);
  document.addEventListener('visibilitychange', onVisibility);
  applyCamera(current, 0);
  frame = requestAnimationFrame(tick);

  const engine: GobletEngine = {
    setMode: next => {
      mode = next;
    },
    setLayout: (layout, immediate = false) => {
      Object.assign(target, layout);
      if (immediate) {
        Object.assign(current, layout);
      }
    },
    setPointer: (x, y) => {
      pointer.tx = MathUtils.clamp(x, -1, 1);
      pointer.ty = MathUtils.clamp(y, -1, 1);
    },
    ignite: () => {
      ignite = 1;
    },
    resize,
    dispose: () => {
      running = false;
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      document.removeEventListener('visibilitychange', onVisibility);
      for (const item of disposables) {
        item.dispose();
      }
      flakes.dispose();
      renderer.dispose();
    },
  };
  return engine;
};
