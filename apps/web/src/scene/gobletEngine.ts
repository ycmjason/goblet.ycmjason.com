/**
 * The lazily loaded Three.js Great Hall: a 12-bay Gothic stone chamber encircling a hand-carved
 * wooden Goblet with a gilt rune band on a fluted stone drum, burning with a volumetric GLSL flame
 * above the Age Line on dark flagstones.
 *
 * Includes damped 360° orbit + wheel/pinch zoom in `arrival`, raycast hover/click with a seamless
 * cup-only inverted-hull silhouette outline glow, animated camera perspective into the Paper-Toss
 * lane, and a depth-occluded 3D quarter-folded paper projectile.
 *
 * Plain TypeScript (no Effect): this is a render loop. Loaded with `import()` after first paint so
 * `three` stays in its own chunk.
 */
import {
  AdditiveBlending,
  AmbientLight,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  ExtrudeGeometry,
  FogExp2,
  FrontSide,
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
  Path,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Points,
  QuadraticBezierCurve3,
  Raycaster,
  Scene,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import goldUrl from '../assets/gold.webp';
import paperUrl from '../assets/paper.webp';
import type { CreateGobletEngine, EngineMode, GobletEngine } from './engineTypes';
import { DENSE, RUNE_BAND, radiusAt } from './gobletProfile';
import { FOLDED_PAPER_RATIO, type HallLayout } from './layout';
import {
  DEFAULT_LAUNCH_POS,
  sampleTrajectory,
  type ThrowTrajectory3D,
  type Vec3,
  WORLD_RIM_Y,
} from './resolveThrow';
import {
  CUP_FRESNEL_FRAGMENT,
  CUP_FRESNEL_VERTEX,
  CUP_OUTLINE_FRAGMENT,
  CUP_OUTLINE_VERTEX,
  DUST_FRAGMENT,
  DUST_VERTEX,
  FLAME_FRAGMENT,
  FLAME_VERTEX,
  FLOOR_FRAGMENT,
  FLOOR_VERTEX,
  GLOW_FRAGMENT,
  MOUTH_FRAGMENT,
  MOUTH_VORTEX_FRAGMENT,
  SHADOW_FRAGMENT,
  SPARK_FRAGMENT,
  SPARK_VERTEX,
  WINDOW_FRAGMENT,
} from './shaders';
import {
  createAshlarTextures,
  createFlagstoneTextures,
  createFoldedPaperTexture,
  createRuneTexture,
  createStoneTexture,
  createWoodTextures,
  seeded,
} from './textures';

/** World units are sketch units / 100. The floor is y = 0. */
const RIM_Y = WORLD_RIM_Y;
const UNIT = 0.01;
const BASE_FOV = 30;
const AIMING_FOV = 41;
const BURNING_FOV = 36;
/** Look down on the rim a little, so its ellipse reads cleanly (ry / rx = 0.22). */
const BASE_ELEVATION = Math.asin(0.22);
const AIMING_ELEVATION = 0.33;
const BURNING_ELEVATION = 0.26;
const MIN_ELEVATION = 0.06;
const MAX_ELEVATION = 0.95;
const MIN_DIST_SCALE = 0.55;
const MAX_DIST_SCALE = 1.65;
const AGE_LINE_RADIUS = 2.55;
const CHAMBER_BAYS = 12;
const CHAMBER_RADIUS = 23.0;
const PAPER_WORLD_WIDTH = 0.88;
const PAPER_WORLD_HEIGHT = PAPER_WORLD_WIDTH * FOLDED_PAPER_RATIO;
const CLICK_MAX_TRAVEL_PX = 8;
const INTERACT_MIN_TRAVEL_PX = 4;
const CUP_SEGMENTS = 156;
const HALL_BG = 0x06070b;

const wrapAngle = (radians: number): number => {
  const twoPi = Math.PI * 2;
  return ((((radians + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
};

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

const applyCarving = (geometry: LatheGeometry): void => {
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
};

/** Welds normal vectors along the `theta = 0 / 2π` seam of a `LatheGeometry` (no crack splits). */
const weldLatheSeamNormals = (
  geometry: LatheGeometry,
  ringSize: number,
  segments: number,
): void => {
  const normal = geometry.getAttribute('normal');
  const a = new Vector3();
  const b = new Vector3();
  for (let r = 0; r < ringSize; r += 1) {
    const i0 = r;
    const i1 = segments * ringSize + r;
    a.fromBufferAttribute(normal, i0);
    b.fromBufferAttribute(normal, i1);
    a.add(b).normalize();
    normal.setXYZ(i0, a.x, a.y, a.z);
    normal.setXYZ(i1, a.x, a.y, a.z);
  }
  normal.needsUpdate = true;
};

/** Smooths vertex normals gently across neighbouring rings and sectors for crack-free hull extrusion. */
const smoothLatheNormals = (
  geometry: LatheGeometry,
  ringSize: number,
  segments: number,
  passes: number,
): void => {
  const normal = geometry.getAttribute('normal');
  const temp = new Float32Array(normal.count * 3);
  for (let pass = 0; pass < passes; pass += 1) {
    for (let s = 0; s <= segments; s += 1) {
      const sPrev = s === 0 ? segments - 1 : s - 1;
      const sNext = s === segments ? 1 : s + 1;
      for (let r = 0; r < ringSize; r += 1) {
        const rPrev = Math.max(0, r - 1);
        const rNext = Math.min(ringSize - 1, r + 1);
        const idx = s * ringSize + r;
        let nx = normal.getX(idx) * 2;
        let ny = normal.getY(idx) * 2;
        let nz = normal.getZ(idx) * 2;
        for (const nIdx of [
          sPrev * ringSize + r,
          sNext * ringSize + r,
          s * ringSize + rPrev,
          s * ringSize + rNext,
        ]) {
          nx += normal.getX(nIdx);
          ny += normal.getY(nIdx);
          nz += normal.getZ(nIdx);
        }
        const len = Math.hypot(nx, ny, nz) || 1;
        temp[idx * 3] = nx / len;
        temp[idx * 3 + 1] = ny / len;
        temp[idx * 3 + 2] = nz / len;
      }
    }
    for (let i = 0; i < normal.count; i += 1) {
      normal.setXYZ(i, temp[i * 3] ?? 0, temp[i * 3 + 1] ?? 1, temp[i * 3 + 2] ?? 0);
    }
    weldLatheSeamNormals(geometry, ringSize, segments);
  }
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
  const profile = [...outer, ...lip, ...inner];
  const geometry = new LatheGeometry(profile, CUP_SEGMENTS);
  applyCarving(geometry);
  geometry.computeVertexNormals();
  weldLatheSeamNormals(geometry, profile.length, CUP_SEGMENTS);
  return geometry;
};

/**
 * Outer-silhouette geometry for the cup-only inverted-hull outline glow.
 * Welds seam normals, smooths across facets, and tapers `aTipFade` cleanly at the base & inner lip
 * so there are zero interior seam cracks or inner-bowl ring artefacts from any orbit elevation.
 */
const buildCupOutlineGeometry = (): LatheGeometry => {
  const profile: Vector2[] = [];
  const fades: number[] = [];

  // Tuck slightly under the foot, fading smoothly to zero at the flat pedestal contact.
  profile.push(new Vector2(0.76, RIM_Y - 358 * UNIT));
  fades.push(0);
  profile.push(new Vector2(0.91, RIM_Y - 358 * UNIT));
  fades.push(0.55);

  for (let i = DENSE.length - 1; i >= 0; i -= 1) {
    const point = DENSE[i];
    if (point !== undefined) {
      profile.push(new Vector2(point[1] * UNIT, RIM_Y - point[0] * UNIT));
      fades.push(1);
    }
  }
  // Roll smoothly over the outer rim lip and taper off right before the inner mouth cavity.
  profile.push(new Vector2(1.002, RIM_Y + 0.012));
  fades.push(0.92);
  profile.push(new Vector2(0.982, RIM_Y + 0.022));
  fades.push(0.55);
  profile.push(new Vector2(0.954, RIM_Y + 0.01));
  fades.push(0);

  const segments = 128;
  const geometry = new LatheGeometry(profile, segments);
  applyCarving(geometry);
  geometry.computeVertexNormals();
  weldLatheSeamNormals(geometry, profile.length, segments);
  smoothLatheNormals(geometry, profile.length, segments, 3);

  const ringSize = profile.length;
  const tipFade = new Float32Array((segments + 1) * ringSize);
  for (let s = 0; s <= segments; s += 1) {
    for (let r = 0; r < ringSize; r += 1) {
      tipFade[s * ringSize + r] = fades[r] ?? 1;
    }
  }
  geometry.setAttribute('aTipFade', new BufferAttribute(tipFade, 1));
  return geometry;
};

/** Slightly generous invisible hit proxy wrapping the carved cup + mouth opening. */
const buildCupHitGeometry = (): LatheGeometry => {
  const points: Vector2[] = [
    new Vector2(0.01, RIM_Y - 3.62),
    new Vector2(1.12, RIM_Y - 3.62),
    new Vector2(1.12, RIM_Y - 3.28),
    new Vector2(0.58, RIM_Y - 2.65),
    new Vector2(0.58, RIM_Y - 2.02),
    new Vector2(1.06, RIM_Y - 1.25),
    new Vector2(1.16, RIM_Y - 0.15),
    new Vector2(1.16, RIM_Y + 0.35),
    new Vector2(0.01, RIM_Y + 0.35),
  ];
  return new LatheGeometry(points, 28);
};

const buildRuneBand = (): LatheGeometry => {
  const points: Vector2[] = [];
  for (let depth = RUNE_BAND[1]; depth >= RUNE_BAND[0]; depth -= 2) {
    points.push(new Vector2(radiusAt(depth) * UNIT * 1.008, RIM_Y - depth * UNIT));
  }
  return new LatheGeometry(points, CUP_SEGMENTS);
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

/** One extruded pointed Gothic arch wall panel shared across all 12 chamber bays. */
const buildGothicBayWall = (bayWidth: number, wallHeight: number): ExtrudeGeometry => {
  const halfW = bayWidth * 0.5 + 0.14;
  const shape = new Shape();
  shape.moveTo(-halfW, 0);
  shape.lineTo(halfW, 0);
  shape.lineTo(halfW, wallHeight);
  shape.lineTo(-halfW, wallHeight);
  shape.closePath();

  // Tall pointed Gothic lancet opening with genuine 3D stone reveals.
  const winHalf = bayWidth * 0.275;
  const sillY = 3.2;
  const springY = 12.8;
  const apexY = 18.6;
  const hole = new Path();
  hole.moveTo(-winHalf, sillY);
  hole.lineTo(-winHalf, springY);
  hole.quadraticCurveTo(-winHalf * 0.92, springY + (apexY - springY) * 0.62, 0, apexY);
  hole.quadraticCurveTo(winHalf * 0.92, springY + (apexY - springY) * 0.62, winHalf, springY);
  hole.lineTo(winHalf, sillY);
  hole.closePath();
  shape.holes.push(hole);

  return new ExtrudeGeometry(shape, {
    depth: 1.15,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.1,
    bevelSegments: 2,
    curveSegments: 16,
  });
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
          vec3 colour = mix(vec3(0.02, 0.024, 0.04), vec3(0.08, 0.12, 0.26), smoothstep(0.35, 1.0, up));
          gl_FragColor = vec4(colour, 1.0);
        }
      `,
    }),
  );
  const glow = new Mesh(
    new SphereGeometry(1.6, 16, 8),
    new MeshBasicMaterial({ color: new Color(0.35, 0.62, 2.4) }),
  );
  glow.position.set(0, 4.5, 1.5);
  const warm = new Mesh(
    new SphereGeometry(1.2, 16, 8),
    new MeshBasicMaterial({ color: new Color(0.9, 0.7, 0.45) }),
  );
  warm.position.set(-6, 1, 5);
  const rim = new Mesh(
    new SphereGeometry(1.2, 16, 8),
    new MeshBasicMaterial({ color: new Color(0.75, 0.6, 0.42) }),
  );
  rim.position.set(6, 2, -6);
  scene.add(dome, glow, warm, rim);
  const generator = new PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.04);
  generator.dispose();
  for (const mesh of [dome, glow, warm, rim]) {
    mesh.geometry.dispose();
    (mesh.material as Material).dispose();
  }
  return target;
};

const FLAKE_LEVEL: Readonly<Record<EngineMode, number>> = {
  arrival: 0,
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

type ActiveFlight = {
  readonly trajectory: ThrowTrajectory3D;
  readonly startedAt: number;
  readonly onHitRim: (() => void) | undefined;
  readonly onComplete: () => void;
  hitRimFired: boolean;
};

export const createGobletEngine: CreateGobletEngine = (canvas, options) => {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: true,
    });
  } catch {
    return undefined;
  }
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(HALL_BG, 1);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, options.width < 900 ? 1.75 : 2);
  renderer.setPixelRatio(pixelRatio);

  const disposables: Disposable[] = [];
  const track = <T extends Disposable>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const scene = new Scene();
  scene.background = new Color(HALL_BG);
  scene.fog = new FogExp2(HALL_BG, 0.0155);
  // Disposing the PMREM render target frees its texture, framebuffer, and renderbuffer.
  const environment = track(createEnvironment(renderer));
  scene.environment = environment.texture;

  const camera = new PerspectiveCamera(BASE_FOV, options.width / options.height, 0.1, 140);

  // --- Lights ---------------------------------------------------------------------------------
  const hemi = new HemisphereLight(0x2d3c5e, 0x07090d, 0.54);
  const ambient = new AmbientLight(0x141822, 0.52);
  const fill = new DirectionalLight(0x90a8ea, 0.24);
  fill.position.set(-5, 8, 9);
  // Warm key from the front right so the carved wood reads clearly as hand-hewn timber.
  const key = new DirectionalLight(0xffd6a8, 0.92);
  key.position.set(5, 6.5, 8);
  key.target.position.set(0, 4.4, 0);
  // Opposite dim warm fill so orbiting 180° behind the Goblet still reveals carved grain & runes.
  const backKey = new DirectionalLight(0xe0bc92, 0.44);
  backKey.position.set(-6, 5.5, -8);
  backKey.target.position.set(0, 4.4, 0);
  scene.add(key.target, backKey.target);

  const flameLight = new PointLight(0x4a8dff, 26, 15, 1.65);
  flameLight.position.set(0, RIM_Y + 0.78, 0.08);
  const innerLight = new PointLight(0x7fb8ff, 6.5, 3.2, 2);
  innerLight.position.set(0, RIM_Y - 0.15, 0);
  const floorLight = new PointLight(0x3a6bd8, 16, 22, 1.55);
  floorLight.position.set(0, 3.3, 0);
  const hallLight = new PointLight(0x3e72de, 310, 64, 1.38);
  hallLight.position.set(0, RIM_Y + 2.8, 0);
  scene.add(hemi, ambient, fill, key, backKey, flameLight, innerLight, floorLight, hallLight);

  // --- Materials ------------------------------------------------------------------------------
  const wood = createWoodTextures();
  const runes = createRuneTexture();
  const stoneMap = createStoneTexture();
  const flagstones = createFlagstoneTextures();
  const ashlar = createAshlarTextures();
  const paperTex = createFoldedPaperTexture(paperUrl);
  for (const texture of [
    wood?.map,
    wood?.bump,
    runes,
    stoneMap,
    flagstones?.map,
    flagstones?.bump,
    ashlar?.map,
    ashlar?.bump,
    paperTex,
  ]) {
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
      color: 0x292d38,
      map: stoneMap ?? null,
      roughness: 0.93,
      metalness: 0.03,
      envMapIntensity: 0.34,
    }),
  );
  const floorStoneMaterial = track(
    new MeshStandardMaterial({
      color: 0x424a5e,
      map: flagstones?.map ?? null,
      bumpMap: flagstones?.bump ?? null,
      bumpScale: 0.16,
      roughness: 0.84,
      metalness: 0.06,
      envMapIntensity: 0.28,
    }),
  );
  const hallWallMaterial = track(
    new MeshStandardMaterial({
      color: 0x454e64,
      map: ashlar?.map ?? null,
      bumpMap: ashlar?.bump ?? null,
      bumpScale: 0.18,
      roughness: 0.91,
      metalness: 0.04,
      envMapIntensity: 0.24,
    }),
  );
  const pierMaterial = track(
    new MeshStandardMaterial({
      color: 0x363d4f,
      map: stoneMap ?? null,
      roughness: 0.88,
      metalness: 0.05,
      envMapIntensity: 0.3,
    }),
  );
  const dimGiltMaterial = track(
    new MeshStandardMaterial({
      color: 0x8f7542,
      metalness: 0.78,
      roughness: 0.48,
      envMapIntensity: 0.8,
    }),
  );

  // --- Real 3D Great Hall Chamber -------------------------------------------------------------
  const chamber = new Group();
  const hallFloor = new Mesh(track(new CircleGeometry(68, 72)), floorStoneMaterial);
  hallFloor.rotation.x = -Math.PI / 2;
  hallFloor.position.y = 0;
  chamber.add(hallFloor);

  // Outer carved stone ring edging the Age Line dais subtly on the floor.
  const floorRing = new Mesh(
    track(new TorusGeometry(AGE_LINE_RADIUS + 0.45, 0.035, 6, 96)),
    pierMaterial,
  );
  floorRing.rotation.x = Math.PI / 2;
  floorRing.position.y = 0.01;
  chamber.add(floorRing);

  const bayAngle = (Math.PI * 2) / CHAMBER_BAYS;
  const bayWidth = 2 * CHAMBER_RADIUS * Math.tan(bayAngle / 2);
  const wallHeight = 25.5;
  const bayWallGeo = track(buildGothicBayWall(bayWidth, wallHeight));
  const windowUniforms = { uBurn: { value: 0 } };
  const windowMat = track(
    new ShaderMaterial({
      vertexShader: FLAME_VERTEX,
      fragmentShader: WINDOW_FRAGMENT,
      uniforms: windowUniforms,
    }),
  );
  const windowPaneGeo = track(new PlaneGeometry(bayWidth * 0.58, 16.0));
  const mullionGeo = track(new BoxGeometry(0.18, 15.6, 0.28));
  const transomGeo = track(new BoxGeometry(bayWidth * 0.56, 0.2, 0.28));
  const sillGeo = track(new BoxGeometry(bayWidth * 0.64, 0.42, 1.65));
  const dadoGeo = track(new BoxGeometry(bayWidth + 0.24, 0.28, 1.45));
  const plinthGeo = track(new CylinderGeometry(1.18, 1.36, 1.35, 8));
  const shaftGeo = track(new CylinderGeometry(0.8, 0.86, 16.6, 12));
  const colonnetteGeo = track(new CylinderGeometry(0.21, 0.22, 16.6, 8));
  const capitalGeo = track(new CylinderGeometry(1.24, 0.84, 1.0, 8));
  const collarGeo = track(new TorusGeometry(0.86, 0.05, 6, 20));
  const ribCurve = new QuadraticBezierCurve3(
    new Vector3(0, 18.2, -CHAMBER_RADIUS + 0.8),
    new Vector3(0, 26.0, -CHAMBER_RADIUS * 0.56),
    new Vector3(0, 30.0, -5.2),
  );
  const ribGeo = track(new TubeGeometry(ribCurve, 18, 0.3, 6, false));

  // Track outward unit vector per ring section so zoomed-out / tall mobile cameras never clip a near wall.
  const ringSections: { readonly group: Group; readonly dx: number; readonly dz: number }[] = [];

  for (let i = 0; i < CHAMBER_BAYS; i += 1) {
    const theta = i * bayAngle;
    const bay = new Group();
    bay.rotation.y = theta;

    const wall = new Mesh(bayWallGeo, hallWallMaterial);
    wall.position.set(0, 0, -CHAMBER_RADIUS - 1.1);
    bay.add(wall);

    const sill = new Mesh(sillGeo, pierMaterial);
    sill.position.set(0, 3.15, -CHAMBER_RADIUS - 0.38);
    bay.add(sill);

    const dado = new Mesh(dadoGeo, pierMaterial);
    dado.position.set(0, 1.18, -CHAMBER_RADIUS - 0.36);
    bay.add(dado);

    const pane = new Mesh(windowPaneGeo, windowMat);
    pane.position.set(0, 11.1, -CHAMBER_RADIUS - 1.24);
    bay.add(pane);

    // Subtle Gothic window mullions & transoms creating crisp depth parallax inside every arch.
    for (const mx of [-bayWidth * 0.095, 0, bayWidth * 0.095]) {
      const mullion = new Mesh(mullionGeo, pierMaterial);
      mullion.position.set(mx, 10.9, -CHAMBER_RADIUS - 0.92);
      bay.add(mullion);
    }
    for (const ty of [7.8, 12.6]) {
      const transom = new Mesh(transomGeo, pierMaterial);
      transom.position.set(0, ty, -CHAMBER_RADIUS - 0.92);
      bay.add(transom);
    }
    chamber.add(bay);
    ringSections.push({ group: bay, dx: -Math.sin(theta), dz: -Math.cos(theta) });

    // Clustered stone pier + vault rib positioned on the corner between adjacent bays.
    const pierAngle = theta + bayAngle * 0.5;
    const pierGroup = new Group();
    pierGroup.rotation.y = pierAngle;
    const pierZ = -CHAMBER_RADIUS + 0.55;

    const plinth = new Mesh(plinthGeo, pierMaterial);
    plinth.position.set(0, 0.675, pierZ);
    const shaft = new Mesh(shaftGeo, pierMaterial);
    shaft.position.set(0, 9.6, pierZ);
    const cap = new Mesh(capitalGeo, pierMaterial);
    cap.position.set(0, 18.1, pierZ);
    const collar = new Mesh(collarGeo, dimGiltMaterial);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 17.5, pierZ);
    pierGroup.add(plinth, shaft, cap, collar);

    for (const [cx, cz] of [
      [0, 0.8],
      [-0.7, 0.44],
      [0.7, 0.44],
    ] as const) {
      const col = new Mesh(colonnetteGeo, pierMaterial);
      col.position.set(cx, 9.6, pierZ + cz);
      pierGroup.add(col);
    }

    const rib = new Mesh(ribGeo, pierMaterial);
    pierGroup.add(rib);
    chamber.add(pierGroup);
    ringSections.push({ group: pierGroup, dx: -Math.sin(pierAngle), dz: -Math.cos(pierAngle) });
  }

  // High vaulted ceiling boss ring overhead.
  const bossRing = new Mesh(track(new TorusGeometry(5.2, 0.42, 8, 36)), pierMaterial);
  bossRing.rotation.x = Math.PI / 2;
  bossRing.position.y = 30.0;
  chamber.add(bossRing);
  scene.add(chamber);

  // Subtle floating dust motes across the stone chamber for instant 3D parallax while orbiting.
  const dustCount = options.width < 900 ? 48 : 84;
  const dustGeo = track(new BufferGeometry());
  const dustSeeds = new Float32Array(dustCount * 4);
  const dustRng = seeded(701);
  for (let i = 0; i < dustSeeds.length; i += 1) {
    dustSeeds[i] = dustRng();
  }
  dustGeo.setAttribute('aSeed', new BufferAttribute(dustSeeds, 4));
  dustGeo.setAttribute('position', new BufferAttribute(new Float32Array(dustCount * 3), 3));
  const dustUniforms = {
    uTime: { value: 0 },
    uBurn: { value: 0 },
    uPixelRatio: { value: pixelRatio },
  };
  const dust = new Points(
    dustGeo,
    track(
      new ShaderMaterial({
        vertexShader: DUST_VERTEX,
        fragmentShader: DUST_FRAGMENT,
        uniforms: dustUniforms,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    ),
  );
  dust.frustumCulled = false;
  dust.renderOrder = 2;
  scene.add(dust);

  // --- Goblet ---------------------------------------------------------------------------------
  const goblet = new Group();
  const cupGeometry = track(buildCup());
  const cup = new Mesh(cupGeometry, woodMaterial);
  const band = new Mesh(track(buildRuneBand()), runeMaterial);
  goblet.add(cup, band);

  // Game-style cup-only silhouette outline glow (crisp inner hull + soft halo + subtle Fresnel rim).
  const outlineUniform = { value: 0 };
  const outlineGeo = track(buildCupOutlineGeometry());
  const outlineInnerMat = track(
    new ShaderMaterial({
      vertexShader: CUP_OUTLINE_VERTEX,
      fragmentShader: CUP_OUTLINE_FRAGMENT,
      uniforms: {
        uOutline: outlineUniform,
        uThickness: { value: 0.036 },
        uOpacity: { value: 0.94 },
      },
      side: BackSide,
      transparent: true,
      depthWrite: false,
    }),
  );
  const outlineHaloMat = track(
    new ShaderMaterial({
      vertexShader: CUP_OUTLINE_VERTEX,
      fragmentShader: CUP_OUTLINE_FRAGMENT,
      uniforms: {
        uOutline: outlineUniform,
        uThickness: { value: 0.094 },
        uOpacity: { value: 0.36 },
      },
      side: BackSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  );
  const fresnelMat = track(
    new ShaderMaterial({
      vertexShader: CUP_FRESNEL_VERTEX,
      fragmentShader: CUP_FRESNEL_FRAGMENT,
      uniforms: { uOutline: outlineUniform },
      side: FrontSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  );
  const outlineInner = new Mesh(outlineGeo, outlineInnerMat);
  outlineInner.renderOrder = 2;
  const outlineHalo = new Mesh(outlineGeo, outlineHaloMat);
  outlineHalo.renderOrder = 2;
  const outlineFresnel = new Mesh(outlineGeo, fresnelMat);
  outlineFresnel.renderOrder = 3;
  outlineInner.visible = false;
  outlineHalo.visible = false;
  outlineFresnel.visible = false;
  goblet.add(outlineInner, outlineHalo, outlineFresnel);

  // Invisible generous raycast target wrapping the cup and mouth.
  const cupHitProxy = new Mesh(
    track(buildCupHitGeometry()),
    track(new MeshBasicMaterial({ visible: false })),
  );
  goblet.add(cupHitProxy);

  const lipRing = new Mesh(track(new TorusGeometry(0.985, 0.016, 8, CUP_SEGMENTS)), goldMaterial);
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
  const floorOverlayGeo = track(new PlaneGeometry(14, 14));
  const shadowMaterial = track(
    new ShaderMaterial({
      vertexShader: FLOOR_VERTEX,
      fragmentShader: SHADOW_FRAGMENT,
      transparent: true,
      depthWrite: false,
    }),
  );
  const shadow = new Mesh(floorOverlayGeo, shadowMaterial);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.008;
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
  const ageLine = new Mesh(floorOverlayGeo, ageLineMaterial);
  ageLine.rotation.x = -Math.PI / 2;
  ageLine.position.y = 0.014;
  ageLine.renderOrder = 2;
  scene.add(shadow, ageLine);

  // Recessed dark bowl floor inside the cup so landed paper visibly plunges behind the front rim.
  const mouth = new Mesh(
    track(new CircleGeometry(0.89, 64)),
    track(new MeshBasicMaterial({ color: 0x04060b, blending: NoBlending })),
  );
  mouth.rotation.x = -Math.PI / 2;
  mouth.position.y = RIM_Y - 0.52;
  scene.add(mouth);

  // --- Flame (multi-angle crossed planes + swirling radial crucible discs for top-down depth) ---
  const flame = new Group();
  flame.position.set(0, RIM_Y - 0.18, 0);
  const flameUniforms = { uTime: { value: 0 }, uBurn: { value: 0 }, uIgnite: { value: 0 } };
  const flameLayers: { mesh: Mesh; baseHeight: number }[] = [];
  const layerSpecs = [
    { width: 3.1, height: 3.8, seed: 1.3, core: 0, alpha: 0.85, yaw: 0, z: -0.04 },
    { width: 2.75, height: 3.3, seed: 7.1, core: 0, alpha: 0.48, yaw: 0.62, z: 0 },
    { width: 2.75, height: 3.3, seed: 3.7, core: 0, alpha: 0.48, yaw: -0.62, z: 0 },
    { width: 2.45, height: 2.8, seed: 5.9, core: 0.08, alpha: 0.38, yaw: 1.24, z: 0 },
    { width: 2.45, height: 2.8, seed: 8.4, core: 0.08, alpha: 0.38, yaw: -1.24, z: 0 },
    { width: 2.3, height: 2.6, seed: 4.2, core: 0.16, alpha: 0.72, yaw: 0, z: 0.05 },
    { width: 1.8, height: 1.35, seed: 9.9, core: 0.7, alpha: 0.92, yaw: 0, z: 0.1 },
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
    uIntensity: { value: 0.52 },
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
  glow.position.set(0, 1.6, -0.45);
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
  mouthGlow.position.y = RIM_Y - 0.14;
  mouthGlow.renderOrder = 3;
  scene.add(mouthGlow);

  // Stacked swirling vortex discs inside & just above the mouth for rich high-elevation viewing.
  for (const spec of [
    { r: 0.9, y: RIM_Y - 0.04, alpha: 0.65, seed: 2.1, tiltX: 0.05, tiltZ: -0.04 },
    { r: 0.78, y: RIM_Y + 0.18, alpha: 0.44, seed: 6.3, tiltX: -0.08, tiltZ: 0.06 },
    { r: 0.58, y: RIM_Y + 0.44, alpha: 0.28, seed: 11.7, tiltX: 0.07, tiltZ: 0.09 },
  ] as const) {
    const vortex = new Mesh(
      track(new CircleGeometry(spec.r, 40)),
      track(
        new ShaderMaterial({
          vertexShader: FLOOR_VERTEX,
          fragmentShader: MOUTH_VORTEX_FRAGMENT,
          uniforms: {
            uTime: flameUniforms.uTime,
            uBurn: flameUniforms.uBurn,
            uIgnite: flameUniforms.uIgnite,
            uRadius: { value: spec.r },
            uAlpha: { value: spec.alpha },
            uSeed: { value: spec.seed },
          },
          transparent: true,
          depthWrite: false,
          blending: AdditiveBlending,
          side: DoubleSide,
        }),
      ),
    );
    vortex.rotation.set(-Math.PI / 2 + spec.tiltX, 0, spec.tiltZ);
    vortex.position.y = spec.y;
    vortex.renderOrder = 4;
    scene.add(vortex);
  }

  // --- Depth-occluded 3D Quarter-Folded Paper Projectile --------------------------------------
  const paperGroup = new Group();
  paperGroup.visible = false;
  const paperFrontMat = track(
    new MeshStandardMaterial({
      color: 0xf4ece0,
      map: paperTex ?? null,
      roughness: 0.94,
      metalness: 0.0,
      emissive: new Color(0x8e806a),
      emissiveIntensity: 0.36,
      transparent: true,
      opacity: 1,
    }),
  );
  const paperEdgeMat = track(
    new MeshStandardMaterial({
      color: 0xd0c3a8,
      roughness: 0.96,
      metalness: 0.0,
      emissive: new Color(0x635746),
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 1,
    }),
  );
  // Subtle multi-ply quarter-folded slab: 2 slightly staggered thick cotton-rag layers.
  const plyMain = new Mesh(track(new BoxGeometry(PAPER_WORLD_WIDTH, PAPER_WORLD_HEIGHT, 0.022)), [
    paperEdgeMat,
    paperEdgeMat,
    paperEdgeMat,
    paperEdgeMat,
    paperFrontMat,
    paperFrontMat,
  ]);
  const plyUnder = new Mesh(
    track(new BoxGeometry(PAPER_WORLD_WIDTH * 0.99, PAPER_WORLD_HEIGHT * 0.99, 0.018)),
    [paperEdgeMat, paperEdgeMat, paperEdgeMat, paperEdgeMat, paperFrontMat, paperFrontMat],
  );
  plyUnder.position.set(0.018, -0.016, -0.02);
  plyUnder.rotation.z = -0.014;
  paperGroup.add(plyMain, plyUnder);
  scene.add(paperGroup);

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

  // Orbit & zoom state (active in `arrival`, smoothly glides back to canonical angle elsewhere).
  let orbitAzimuth = 0;
  let orbitAzimuthGoal = 0;
  let orbitAzimuthVel = 0;
  let orbitElevation = BASE_ELEVATION;
  let orbitElevationGoal = BASE_ELEVATION;
  let orbitDistScale = 1;
  let orbitDistScaleGoal = 1;
  let currentFov = mode === 'aiming' ? AIMING_FOV : BASE_FOV;
  let idleOutline = false;
  let hovered = false;
  let outlineLevel = 0;
  let interacted = false;

  // Pointer tracking for orbit drag, 2-finger pinch zoom, and click-vs-drag.
  const activePointers = new Map<number, { x: number; y: number }>();
  let dragging = false;
  let dragPointerId: number | undefined;
  let dragLastX = 0;
  let dragLastY = 0;
  let dragTravelPx = 0;
  let dragDownHit = false;
  let hadPinch = false;
  let lastPinchDist = 0;
  let windowListenersAttached = false;

  let burn = mode === 'burning' ? 1 : 0;
  let burnPulse = 0;
  let burnPulseHold = 0;
  let flakeLevel = 0;
  let embers = mode === 'receipt' ? 1 : 0;
  let ignite = 0;
  let activeFlight: ActiveFlight | undefined;
  let frame = 0;
  let running = true;
  let lost = false;
  const start = performance.now();
  let last = start;

  const cameraTarget = new Vector3(0, RIM_Y, 0);
  const positionVector = new Vector3();
  const dummy = new Object3D();
  const raycaster = new Raycaster();
  const rayNdc = new Vector2();
  const coolLight = new Color(0x4a8dff);
  const midLight = new Color(0xffe9cc);
  const warmLight = new Color(0xff9433);
  const coolSky = new Color(0x2d3c5e);
  const midSky = new Color(0x4a4642);
  const warmSky = new Color(0x5c341a);
  const coolFloor = new Color(0x3a6bd8);
  const midFloor = new Color(0xc9b89c);
  const warmFloor = new Color(0xf5842c);
  const coolHall = new Color(0x3e72de);
  const midHall = new Color(0xb5a68e);
  const warmHall = new Color(0xeb7f28);
  const paperCoolEmissive = new Color(0x8e806a);
  const paperFlameEmissive = new Color(0x9abde8);
  const paperWarmEmissive = new Color(0xe8bd82);

  const rampColour = (out: Color, a: Color, b: Color, c: Color, t: number): void => {
    if (t < 0.5) {
      out.copy(a).lerp(b, t * 2);
    } else {
      out.copy(b).lerp(c, t * 2 - 1);
    }
  };

  const syncCursor = () => {
    if (mode !== 'arrival') {
      canvas.style.cursor = '';
      return;
    }
    if (dragging) {
      canvas.style.cursor = 'grabbing';
      return;
    }
    canvas.style.cursor = hovered ? 'pointer' : 'grab';
  };

  const notifyInteract = () => {
    if (interacted || mode !== 'arrival') {
      return;
    }
    interacted = true;
    options.onInteract();
  };

  const hitTestCup = (clientX: number, clientY: number): boolean => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    rayNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    camera.updateMatrixWorld();
    raycaster.setFromCamera(rayNdc, camera);
    return raycaster.intersectObject(cupHitProxy, false).length > 0;
  };

  const pinchDistance = (): number => {
    const iter = activePointers.values();
    const first = iter.next().value;
    const second = iter.next().value;
    if (first === undefined || second === undefined) {
      return 0;
    }
    return Math.hypot(second.x - first.x, second.y - first.y);
  };

  const detachWindowOrbit = () => {
    if (!windowListenersAttached) {
      return;
    }
    windowListenersAttached = false;
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);
    window.removeEventListener('blur', onWindowBlur);
  };

  const clearOrbitPointers = () => {
    activePointers.clear();
    dragging = false;
    dragPointerId = undefined;
    hadPinch = false;
    lastPinchDist = 0;
    detachWindowOrbit();
    syncCursor();
  };

  const onWindowPointerMove = (event: PointerEvent) => {
    if (!activePointers.has(event.pointerId)) {
      return;
    }
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      finishOrbitPointer(event, false);
      return;
    }
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (activePointers.size >= 2) {
      const dist = pinchDistance();
      if (lastPinchDist > 8 && dist > 8) {
        const factor = lastPinchDist / dist;
        orbitDistScaleGoal = MathUtils.clamp(
          orbitDistScaleGoal * factor,
          MIN_DIST_SCALE,
          MAX_DIST_SCALE,
        );
        if (Math.abs(dist - lastPinchDist) > 1.5) {
          notifyInteract();
        }
      }
      lastPinchDist = dist;
      hadPinch = true;
      return;
    }

    if (dragPointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - dragLastX;
    const dy = event.clientY - dragLastY;
    dragLastX = event.clientX;
    dragLastY = event.clientY;
    dragTravelPx += Math.hypot(dx, dy);

    if (dragTravelPx >= INTERACT_MIN_TRAVEL_PX) {
      notifyInteract();
    }
    const sensitivity = Math.min(0.0085, 4.6 / Math.max(width, 420));
    const dAz = -dx * sensitivity;
    const dEl = dy * sensitivity * 0.72;
    orbitAzimuthGoal += dAz;
    orbitAzimuthVel = dAz * 26;
    orbitElevationGoal = MathUtils.clamp(orbitElevationGoal + dEl, MIN_ELEVATION, MAX_ELEVATION);
  };

  const finishOrbitPointer = (event: PointerEvent, cancelled: boolean) => {
    if (!activePointers.has(event.pointerId)) {
      return;
    }
    const wasPrimary = dragPointerId === event.pointerId;
    const wasClickCandidate =
      !cancelled &&
      wasPrimary &&
      !hadPinch &&
      activePointers.size === 1 &&
      dragTravelPx < CLICK_MAX_TRAVEL_PX &&
      mode === 'arrival';

    activePointers.delete(event.pointerId);
    if (activePointers.size < 2) {
      lastPinchDist = 0;
    }

    if (activePointers.size === 1) {
      const remaining = activePointers.entries().next().value;
      if (remaining !== undefined) {
        dragPointerId = remaining[0];
        dragLastX = remaining[1].x;
        dragLastY = remaining[1].y;
      }
      return;
    }

    const downHit = dragDownHit;
    const travel = dragTravelPx;
    dragging = false;
    dragPointerId = undefined;
    dragDownHit = false;
    hadPinch = false;
    detachWindowOrbit();

    if (
      wasClickCandidate &&
      (hitTestCup(event.clientX, event.clientY) || (downHit && travel < 6))
    ) {
      hovered = false;
      syncCursor();
      options.onGobletClick();
      return;
    }

    if (event.pointerType === 'mouse' && mode === 'arrival') {
      hovered = hitTestCup(event.clientX, event.clientY);
    }
    syncCursor();
  };

  const onWindowPointerUp = (event: PointerEvent) => finishOrbitPointer(event, false);
  const onWindowPointerCancel = (event: PointerEvent) => finishOrbitPointer(event, true);
  const onWindowBlur = () => clearOrbitPointers();

  const onCanvasPointerDown = (event: PointerEvent) => {
    if (mode !== 'arrival') {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Window-level listeners still track the drag cleanly.
    }

    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!windowListenersAttached) {
      windowListenersAttached = true;
      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);
      window.addEventListener('blur', onWindowBlur);
    }

    if (activePointers.size === 1) {
      dragging = true;
      dragPointerId = event.pointerId;
      dragLastX = event.clientX;
      dragLastY = event.clientY;
      dragTravelPx = 0;
      hadPinch = false;
      orbitAzimuthVel = 0;
      dragDownHit = hitTestCup(event.clientX, event.clientY);
    } else if (activePointers.size === 2) {
      hadPinch = true;
      lastPinchDist = pinchDistance();
    }
    syncCursor();
  };

  const onCanvasPointerMove = (event: PointerEvent) => {
    if (mode !== 'arrival' || dragging || event.pointerType !== 'mouse') {
      return;
    }
    const hit = hitTestCup(event.clientX, event.clientY);
    if (hit !== hovered) {
      hovered = hit;
      syncCursor();
    }
  };

  const onCanvasPointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || dragging) {
      return;
    }
    if (hovered) {
      hovered = false;
      syncCursor();
    }
  };

  const onCanvasWheel = (event: WheelEvent) => {
    if (mode !== 'arrival') {
      return;
    }
    event.preventDefault();
    let delta = event.deltaY;
    if (event.deltaMode === 1) {
      delta = event.deltaY * 28;
    } else if (event.deltaMode === 2) {
      delta = event.deltaY * height;
    }
    orbitDistScaleGoal = MathUtils.clamp(
      orbitDistScaleGoal * Math.exp(delta * 0.0011),
      MIN_DIST_SCALE,
      MAX_DIST_SCALE,
    );
    notifyInteract();
  };

  const goalFovFor = (nextMode: EngineMode): number => {
    if (nextMode === 'aiming') {
      return AIMING_FOV;
    }
    if (nextMode === 'burning') {
      return BURNING_FOV;
    }
    return BASE_FOV;
  };

  const goalElevationFor = (nextMode: EngineMode): number => {
    if (nextMode === 'aiming') {
      return AIMING_ELEVATION;
    }
    if (nextMode === 'burning') {
      return BURNING_ELEVATION;
    }
    return BASE_ELEVATION;
  };

  const applyCamera = (layout: HallLayout, time: number) => {
    const pxPerUnit = layout.scale * 100;
    const baseDistance = height / (2 * Math.tan(MathUtils.degToRad(currentFov / 2)) * pxPerUnit);
    const distance = baseDistance * orbitDistScale;

    const isOrbitIdle = mode === 'arrival' && !dragging && Math.abs(orbitAzimuthVel) < 0.02;
    let ambientAz = 0;
    let ambientEl = 0;
    if (mode === 'arrival') {
      if (isOrbitIdle) {
        ambientAz = Math.sin(time * 0.14) * 0.022;
        ambientEl = Math.sin(time * 0.09) * 0.005;
      }
    } else {
      const swayAz = mode === 'aiming' ? 0.012 : 0.04;
      const ptrAz = mode === 'aiming' ? 0.018 : 0.06;
      const ptrEl = mode === 'aiming' ? 0.009 : 0.022;
      ambientAz = Math.sin(time * 0.11) * swayAz + pointer.x * ptrAz;
      ambientEl = Math.sin(time * 0.07) * 0.006 - pointer.y * ptrEl;
    }

    const azimuth = orbitAzimuth + ambientAz;
    const elevation = MathUtils.clamp(orbitElevation + ambientEl, 0.03, 1.05);

    camera.fov = currentFov;
    camera.position.set(
      Math.sin(azimuth) * Math.cos(elevation) * distance,
      Math.max(0.85, RIM_Y + Math.sin(elevation) * distance),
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
    camera.updateMatrixWorld();

    // Hide any chamber wall/pier behind the viewer when a tall viewport or max zoom-out places the
    // camera beyond the stone ring, so near-side mullions never pass in front of the Goblet.
    const camR = Math.hypot(camera.position.x, camera.position.z);
    const clipNear = camR > CHAMBER_RADIUS - 3.2;
    const invCamR = camR > 1e-4 ? 1 / camR : 0;
    const camUx = camera.position.x * invCamR;
    const camUz = camera.position.z * invCamR;
    for (const section of ringSections) {
      section.group.visible = !clipNear || section.dx * camUx + section.dz * camUz < 0.25;
    }
  };

  const getThrowStartWorld = (screenX: number, screenY: number, paperWidthPx: number): Vec3 => {
    if (width <= 0 || height <= 0 || paperWidthPx <= 0) {
      return DEFAULT_LAUNCH_POS;
    }
    camera.updateMatrixWorld();
    const ndcX = (screenX / width) * 2 - 1;
    const ndcY = -(screenY / height) * 2 + 1;
    rayNdc.set(ndcX, ndcY);
    raycaster.setFromCamera(rayNdc, camera);

    // Distance along camera view axis where `PAPER_WORLD_WIDTH` projects to `paperWidthPx` CSS px.
    const halfTan = Math.tan(MathUtils.degToRad(camera.fov / 2));
    const viewDepth = (PAPER_WORLD_WIDTH * height) / (2 * halfTan * paperWidthPx);
    const camForward = new Vector3();
    camera.getWorldDirection(camForward);
    const cosAngle = Math.max(0.45, raycaster.ray.direction.dot(camForward));
    const rayDist = MathUtils.clamp(viewDepth / cosAngle, 3.2, camera.position.length() - 3.5);
    const point = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, rayDist);
    return {
      x: point.x,
      y: Math.max(1.2, point.y),
      z: Math.max(4.5, point.z),
    };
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

    current.rimX = approach(current.rimX, target.rimX, 3.8, dt);
    current.rimY = approach(current.rimY, target.rimY, 3.8, dt);
    current.scale = approach(current.scale, target.scale, 3.8, dt);
    pointer.x = approach(pointer.x, pointer.tx, 1.8, dt);
    pointer.y = approach(pointer.y, pointer.ty, 1.8, dt);
    currentFov = approach(currentFov, goalFovFor(mode), 3.6, dt);

    if (mode === 'arrival') {
      if (!dragging) {
        orbitAzimuthGoal += orbitAzimuthVel * dt;
        orbitAzimuthVel *= Math.exp(-5.4 * dt);
        if (Math.abs(orbitAzimuthVel) < 0.001) {
          orbitAzimuthVel = 0;
        }
      }
      orbitAzimuth = approach(orbitAzimuth, orbitAzimuthGoal, 9.5, dt);
      orbitElevation = approach(orbitElevation, orbitElevationGoal, 9.5, dt);
      orbitDistScale = approach(orbitDistScale, orbitDistScaleGoal, 8.5, dt);
    } else {
      orbitAzimuthVel = 0;
      orbitAzimuth = approach(orbitAzimuth, 0, 4.2, dt);
      orbitAzimuthGoal = orbitAzimuth;
      orbitElevation = approach(orbitElevation, goalElevationFor(mode), 3.8, dt);
      orbitElevationGoal = orbitElevation;
      orbitDistScale = approach(orbitDistScale, mode === 'burning' ? 0.94 : 1, 3.8, dt);
      orbitDistScaleGoal = orbitDistScale;
    }

    // Practice-mode brief warm crimson-gold pulse that cools smoothly back to cobalt blue.
    if (burnPulseHold > 0) {
      burnPulseHold = Math.max(0, burnPulseHold - dt);
      burnPulse = approach(burnPulse, 1, 6.5, dt);
    } else if (burnPulse > 0.001) {
      burnPulse = approach(burnPulse, 0, 2.2, dt);
    } else {
      burnPulse = 0;
    }

    const burnGoal = Math.max(mode === 'burning' ? 1 : 0, burnPulse);
    burn = approach(burn, burnGoal, burnGoal > burn ? 3.8 : 1.35, dt);
    const flakeGoal = Math.max(FLAKE_LEVEL[mode], burnPulse * 0.85);
    flakeLevel = approach(flakeLevel, flakeGoal, 2.2, dt);
    embers = approach(embers, mode === 'receipt' ? 1 : 0, 0.6, dt);
    ignite = approach(ignite, 0, 1.5, dt);

    // Cup-only silhouette outline glow:
    // - Desktop / fine pointer: un-outlined at rest (`0`), fades crisply to `1` on hover.
    // - Mobile / coarse pointer: un-outlined initially (`0`); once `idleOutline` activates 3s after
    //   first 3D interaction, softly breathes the exact same cup outline glow (`0.78..1.0`).
    let outlineGoal = 0;
    if (mode === 'arrival') {
      if (hovered) {
        outlineGoal = 1;
      } else if (idleOutline) {
        outlineGoal = 0.84 + 0.16 * Math.sin(time * 2.4);
      }
    }
    outlineLevel = approach(outlineLevel, outlineGoal, outlineGoal > outlineLevel ? 9.5 : 7.5, dt);
    outlineUniform.value = outlineLevel;
    const showOutline = outlineLevel > 0.004;
    outlineInner.visible = showOutline;
    outlineHalo.visible = showOutline;
    outlineFresnel.visible = showOutline;

    applyCamera(current, time);

    const flicker =
      0.86 +
      Math.sin(time * 13.1) * 0.05 +
      Math.sin(time * 7.3 + 1.2) * 0.06 +
      Math.sin(time * 23.7) * 0.03;
    rampColour(flameLight.color, coolLight, midLight, warmLight, burn);
    flameLight.intensity = (26 + burn * 34 + ignite * 30) * flicker;
    innerLight.color.copy(flameLight.color);
    innerLight.intensity = (6.5 + burn * 8) * flicker;
    rampColour(floorLight.color, coolFloor, midFloor, warmFloor, burn);
    floorLight.intensity = (16 + burn * 20) * (0.92 + 0.08 * flicker);
    rampColour(hallLight.color, coolHall, midHall, warmHall, burn);
    hallLight.intensity = (310 + burn * 180 + ignite * 110) * (0.92 + 0.08 * flicker);
    rampColour(hemi.color, coolSky, midSky, warmSky, burn);
    runeMaterial.emissiveIntensity = 0.3 + burn * 0.6 + ignite * 0.4 + outlineLevel * 0.18;
    glowUniforms.uFlicker.value = flicker;
    glowUniforms.uIntensity.value = 0.52 + burn * 0.35 + ignite * 0.3;

    flameUniforms.uTime.value = time;
    flameUniforms.uBurn.value = burn;
    flameUniforms.uIgnite.value = ignite;
    sparkUniforms.uTime.value = time;
    sparkUniforms.uBurn.value = burn;
    sparkUniforms.uIgnite.value = ignite;
    sparkUniforms.uWarmEmbers.value = embers;
    floorUniforms.uTime.value = time;
    floorUniforms.uBurn.value = burn;
    windowUniforms.uBurn.value = burn;
    dustUniforms.uTime.value = time;
    dustUniforms.uBurn.value = burn;

    // Flame sheets face the camera around the vertical axis and tower when it flares.
    flame.rotation.y = Math.atan2(camera.position.x, camera.position.z);
    const tower = 1 + burn * 0.42 + ignite * 0.3;
    for (const layer of flameLayers) {
      layer.mesh.scale.y = layer.baseHeight * tower;
    }

    // Active 3D depth-occluded folded paper flight.
    if (activeFlight !== undefined) {
      const elapsedS = (now - activeFlight.startedAt) / 1000;
      const sample = sampleTrajectory(activeFlight.trajectory, elapsedS);
      paperGroup.visible = sample.opacity > 0.01;
      paperGroup.position.set(sample.pos.x, sample.pos.y, sample.pos.z);
      paperGroup.rotation.set(sample.rot.x, sample.rot.y, sample.rot.z);
      paperFrontMat.opacity = sample.opacity;
      paperEdgeMat.opacity = sample.opacity;

      // Catch gentle blue/amber firelight as the paper nears the burning mouth without blowing out.
      const distToFlame = Math.hypot(sample.pos.x, sample.pos.y - (RIM_Y + 0.6), sample.pos.z);
      const glowFactor = Math.max(0, 1 - distToFlame / 3.8);
      const targetEmissive = burn > 0.35 ? paperWarmEmissive : paperFlameEmissive;
      paperFrontMat.emissive.copy(paperCoolEmissive).lerp(targetEmissive, glowFactor * 0.45);
      paperFrontMat.emissiveIntensity = 0.34 + glowFactor * 0.24 + (sample.plunged ? 0.35 : 0);

      if (
        activeFlight.trajectory.kind === 'hit' &&
        !activeFlight.hitRimFired &&
        elapsedS >= activeFlight.trajectory.eventTime
      ) {
        activeFlight.hitRimFired = true;
        activeFlight.onHitRim?.();
      }

      if (elapsedS >= activeFlight.trajectory.totalDuration) {
        const done = activeFlight.onComplete;
        activeFlight = undefined;
        paperGroup.visible = false;
        done();
      }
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
      clearOrbitPointers();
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
    clearOrbitPointers();
    options.onContextLost();
  };

  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  canvas.addEventListener('pointermove', onCanvasPointerMove);
  canvas.addEventListener('pointerleave', onCanvasPointerLeave);
  canvas.addEventListener('wheel', onCanvasWheel, { passive: false });
  canvas.addEventListener('webglcontextlost', onContextLost);
  document.addEventListener('visibilitychange', onVisibility);
  syncCursor();
  applyCamera(current, 0);
  frame = requestAnimationFrame(tick);

  const engine: GobletEngine = {
    setMode: next => {
      if (next === mode) {
        return;
      }
      if (mode === 'arrival' && next !== 'arrival') {
        clearOrbitPointers();
        hovered = false;
        // Shortest angular path back to front-facing 0.
        orbitAzimuth = wrapAngle(orbitAzimuth);
        orbitAzimuthGoal = 0;
      }
      if (next === 'arrival') {
        interacted = false;
        orbitElevationGoal = BASE_ELEVATION;
        orbitDistScaleGoal = 1;
      }
      mode = next;
      syncCursor();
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
    setIdleOutline: active => {
      idleOutline = active;
    },
    getThrowStartWorld,
    launchPaper: (trajectory, callbacks) => {
      activeFlight = {
        trajectory,
        startedAt: performance.now(),
        onHitRim: callbacks.onHitRim,
        onComplete: callbacks.onComplete,
        hitRimFired: false,
      };
      const initial = sampleTrajectory(trajectory, 0);
      paperGroup.position.set(initial.pos.x, initial.pos.y, initial.pos.z);
      paperGroup.rotation.set(initial.rot.x, initial.rot.y, initial.rot.z);
      paperFrontMat.opacity = 1;
      paperEdgeMat.opacity = 1;
      paperGroup.visible = true;
    },
    cancelPaper: () => {
      activeFlight = undefined;
      paperGroup.visible = false;
    },
    ignite: (warmPulse = false) => {
      ignite = 1;
      if (warmPulse) {
        burnPulse = Math.max(burnPulse, 0.35);
        burnPulseHold = 0.62;
      }
    },
    resize,
    dispose: () => {
      running = false;
      cancelAnimationFrame(frame);
      clearOrbitPointers();
      canvas.removeEventListener('pointerdown', onCanvasPointerDown);
      canvas.removeEventListener('pointermove', onCanvasPointerMove);
      canvas.removeEventListener('pointerleave', onCanvasPointerLeave);
      canvas.removeEventListener('wheel', onCanvasWheel);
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
