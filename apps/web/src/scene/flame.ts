/**
 * The fire in the Goblet, built from cheap layers that add up in HDR:
 *
 * - crossed, camera-facing flame sheets with a white-hot heart (the body of the fire);
 * - a pool of light and swirling vortex discs in the mouth, for looking down into the bowl;
 * - a fountain of sparks spiralling up out of the cup;
 * - thin wisps of light that wind round the flame like thread off a spindle;
 * - a faint pillar of light standing in the dusty air above it;
 * - and, while an application burns, curling flakes of charred paper.
 *
 * Everything takes its colour from the shared fire palette, so one `burn` value turns the lot
 * from cobalt to crimson-gold.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import { FIRE_PALETTE, FLOOR_VERTEX, NOISE, UV_VERTEX } from './glsl';
import { seeded } from './random';
import { WORLD_RIM_Y } from './resolveThrow';
import type { BuildContext, Frame } from './sceneParts';

const RIM_Y = WORLD_RIM_Y;

const SHEET_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uBurn;
uniform float uIgnite;
uniform float uSeed;
uniform float uCore;
uniform float uGain;
/** Half-widths of the flame at its root and at its belly, as fractions of the sheet. */
uniform vec2 uGirth;
${NOISE}
${FIRE_PALETTE}
void main() {
  float h = vUv.y;
  float x = (vUv.x - 0.5) * 2.0;
  float t = uTime * (1.0 + uBurn * 0.7 + uIgnite * 0.7);

  // Two scales of turbulence streaming upward; the fine one is dragged along by the coarse one.
  // The slow sideways drift keeps the scrolling noise from ever lining up with itself again.
  vec2 flow = vec2(x * 1.5 + t * 0.045, h * 2.1 - t * 1.25);
  float billow = fbm(flow + uSeed);
  float detail = fbm(flow * 2.2 + vec2(billow * 1.4 + uSeed * 1.9, -t * 0.85));

  // The body leans and whips harder the higher it climbs.
  float sway = (billow - 0.5) * 0.95 * h * h + sin(t * 1.4 + uSeed + h * 3.0) * 0.06 * h;

  // A teardrop rooted inside the bowl: it swells to a belly just above the rim, then tapers.
  float girth = mix(uGirth.x, uGirth.y, smoothstep(0.0, 0.17, h)) * pow(max(1.0 - h, 0.0), 0.72);
  // The turbulence eats into the edge, harder with height, so the crown breaks into tongues.
  float edge = abs(x - sway) / max(girth, 1e-3) + (detail - 0.5) * (0.45 + 1.25 * h);
  float body = 1.0 - smoothstep(0.5, 1.0, edge);
  float crown = 1.0 - smoothstep(0.62 + 0.3 * billow, 1.0, h);
  float density = body * crown * smoothstep(0.0, 0.04, h);

  // Hottest low in the middle; it cools towards the edge and the tip.
  float heat = clamp((1.0 - edge) * (1.12 - h * 0.95) * (0.62 + uCore), 0.0, 1.0);
  vec3 colour = mix(fireEdge(uBurn) * 0.5, fireBody(uBurn) * 1.45, smoothstep(0.08, 0.5, heat));
  colour = mix(colour, fireCore(uBurn) * 2.7, smoothstep(0.5, 0.95, heat));
  gl_FragColor = vec4(colour * density * uGain, 1.0);
}
`;

/** A soft billboard of scattered light: the air around the fire glows. */
const HALO_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uBurn;
uniform float uIntensity;
${FIRE_PALETTE}
void main() {
  vec2 p = (vUv - vec2(0.5, 0.3)) * vec2(1.0, 0.82);
  float d2 = dot(p, p);
  // Windowed so the glow reaches exactly zero before the edge of its billboard.
  float window = 1.0 - smoothstep(0.26, 0.5, length(vUv - 0.5));
  float a = (exp(-d2 * 9.0) * 0.6 + exp(-d2 * 42.0) * 0.5) * window * uIntensity;
  gl_FragColor = vec4(fireBody(uBurn) * a, 1.0);
}
`;

/** A faint column of light standing in the dusty air, streaked by rising motes. */
const PILLAR_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uBurn;
uniform float uIntensity;
${NOISE}
${FIRE_PALETTE}
void main() {
  float x = (vUv.x - 0.5) * 2.0;
  float h = vUv.y;
  float streaks = fbm(vec2(x * 3.2, h * 1.6 - uTime * 0.32));
  float beam = exp(-x * x * (5.0 + h * 9.0)) * (0.55 + 0.9 * streaks) * (1.0 - x * x);
  float fade = smoothstep(0.0, 0.07, h) * pow(clamp(1.0 - h, 0.0, 1.0), 1.6);
  gl_FragColor = vec4(fireBody(uBurn) * beam * fade * uIntensity, 1.0);
}
`;

/** The white-hot pool lying in the mouth of the cup. */
const MOUTH_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
uniform float uBurn;
uniform float uFlicker;
${FIRE_PALETTE}
void main() {
  float d = length(vPos) / 0.92;
  float a = (1.0 - smoothstep(0.0, 1.0, d)) * uFlicker;
  vec3 colour = mix(fireCore(uBurn) * 2.2, fireBody(uBurn) * 0.9, smoothstep(0.1, 0.9, d));
  gl_FragColor = vec4(colour * a, 1.0);
}
`;

/** Swirling radial flame vortex disc so high-angle orbits peering into the bowl see lush depth. */
const VORTEX_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
uniform float uTime;
uniform float uBurn;
uniform float uIgnite;
uniform float uRadius;
uniform float uGain;
uniform float uSeed;
${NOISE}
${FIRE_PALETTE}
void main() {
  vec2 p = vPos / uRadius;
  float d = length(p);
  if (d > 1.0) {
    discard;
  }
  float angle = atan(p.y, p.x);
  float t = uTime * (1.1 + uBurn * 0.7 + uIgnite * 0.6);
  vec2 swirl = vec2(
    cos(angle + d * 1.4 - t * 0.55),
    sin(angle + d * 1.4 - t * 0.55)
  ) * d * 2.2 + vec2(uSeed, -t * 0.9);
  float n = fbm(swirl);
  float radial = 1.0 - smoothstep(0.12, 1.0, d + (n - 0.5) * 0.34);
  float wisps = smoothstep(0.22, 0.78, n + (1.0 - d) * 0.48);
  float density = clamp(radial * wisps, 0.0, 1.0);
  float heat = clamp((1.0 - d * 0.85) * (0.55 + 0.55 * n), 0.0, 1.0);
  vec3 colour = mix(fireEdge(uBurn) * 0.6, fireBody(uBurn) * 1.6, smoothstep(0.18, 0.58, heat));
  colour = mix(colour, fireCore(uBurn) * 2.6, smoothstep(0.58, 0.92, heat));
  gl_FragColor = vec4(colour * density * uGain, 1.0);
}
`;

const SPARK_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uBurn;
uniform float uIgnite;
uniform float uPointScale;
varying float vAlpha;
varying float vHue;
void main() {
  float life = 2.2 + aSeed.x * 2.6;
  float speed = 1.0 + uBurn * 0.9 + uIgnite * 1.6;
  float age = mod(uTime * speed + aSeed.y * life, life);
  float p = age / life;
  float rise = p * (3.0 + uBurn * 2.6 + aSeed.w * 2.6) * (0.5 + aSeed.w * 0.8);
  // Each spark rides the updraught in a widening spiral, some clockwise, some not.
  float turn = aSeed.y > 0.5 ? 1.0 : -1.0;
  float swirl = aSeed.z * 6.2831853 + age * (1.2 + aSeed.x * 1.6) * turn;
  float radius = (0.12 + aSeed.w * 0.5) * (0.4 + p * 1.5) + sin(age * 3.1 + aSeed.x * 40.0) * 0.06;
  vec3 pos = vec3(cos(swirl) * radius, ${RIM_Y.toFixed(3)} + 0.2 + rise, sin(swirl) * radius);
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = (0.03 + aSeed.x * 0.055) * (1.0 - p * 0.55);
  gl_PointSize = max(1.5, size * uPointScale / max(-mv.z, 0.5));
  float twinkle = 0.6 + 0.4 * sin(uTime * (7.0 + aSeed.w * 9.0) + aSeed.z * 60.0);
  vAlpha = (1.0 - p) * (1.0 - p) * smoothstep(0.0, 0.05, p) * twinkle;
  vHue = aSeed.z;
}
`;

const SPARK_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uBurn;
uniform float uWarmEmbers;
varying float vAlpha;
varying float vHue;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = (1.0 - smoothstep(0.0, 0.5, d)) * vAlpha;
  vec3 cold = mix(vec3(0.7, 0.86, 1.0), vec3(0.3, 0.55, 1.0), vHue);
  vec3 warm = mix(vec3(1.0, 0.72, 0.3), vec3(1.0, 0.36, 0.08), vHue);
  float warmth = clamp(uBurn + uWarmEmbers * step(0.62, vHue), 0.0, 1.0);
  gl_FragColor = vec4(mix(cold, warm, warmth) * a * 4.5, 1.0);
}
`;

const WISP_HEIGHT = 3.3;

/**
 * Wisps: each ribbon is a helix round the flame, widened towards the camera in the vertex shader.
 * Light travels up it as a bright head with a fading tail, so the helix itself is never seen —
 * only something winding its way up out of the cup.
 */
const WISP_VERTEX = /* glsl */ `
attribute float aAlong;
attribute float aSide;
attribute float aRibbon;
uniform float uTime;
uniform float uSurge;
varying float vGlow;
// Every ribbon winds the same way round the flame, but each has its own pitch, reach and pace,
// so together they read as threads drawn up the updraught rather than as one tidy helix.
vec3 thread(float s) {
  float pitch = 5.2 + 1.7 * aRibbon;
  float angle = aRibbon * 2.4 + s * pitch + uTime * (0.42 + 0.11 * aRibbon);
  float reach = 0.34 + 0.2 * aRibbon;
  float radius = reach + 0.42 * sin(s * 3.14159) + 0.07 * sin(s * 11.0 + uTime * 1.3 + aRibbon * 2.0);
  return vec3(
    cos(angle) * radius,
    ${RIM_Y.toFixed(3)} + 0.08 + s * ${WISP_HEIGHT.toFixed(2)} * (0.82 + 0.12 * aRibbon) * (1.0 + uSurge * 0.35),
    sin(angle) * radius
  );
}
void main() {
  vec3 centre = thread(aAlong);
  vec3 tangent = normalize(thread(aAlong + 0.01) - centre);
  vec3 side = normalize(cross(tangent, cameraPosition - centre));
  // A head of light climbs each ribbon with a fading tail behind it.
  float head = fract(uTime * (0.15 + 0.035 * aRibbon) + aRibbon * 0.37);
  float behind = fract(head - aAlong);
  float comet = exp(-behind * 9.0);
  float ends = smoothstep(0.0, 0.1, aAlong) * (1.0 - smoothstep(0.5, 0.96, aAlong));
  vGlow = comet * ends;
  float width = 0.008 + 0.016 * comet;
  vec4 mv = viewMatrix * vec4(centre + side * aSide * width, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const WISP_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uBurn;
uniform float uIntensity;
varying float vGlow;
${FIRE_PALETTE}
void main() {
  vec3 colour = mix(fireBody(uBurn), fireCore(uBurn), 0.5);
  gl_FragColor = vec4(colour * vGlow * uIntensity, 1.0);
}
`;

const WISP_COUNT = 3;
const WISP_SEGMENTS = 56;

const buildWisps = (): BufferGeometry => {
  const perRibbon = (WISP_SEGMENTS + 1) * 2;
  const along = new Float32Array(WISP_COUNT * perRibbon);
  const side = new Float32Array(WISP_COUNT * perRibbon);
  const ribbon = new Float32Array(WISP_COUNT * perRibbon);
  const index: number[] = [];
  for (let r = 0; r < WISP_COUNT; r += 1) {
    for (let s = 0; s <= WISP_SEGMENTS; s += 1) {
      for (let e = 0; e < 2; e += 1) {
        const vertex = r * perRibbon + s * 2 + e;
        along[vertex] = s / WISP_SEGMENTS;
        side[vertex] = e === 0 ? -1 : 1;
        ribbon[vertex] = r;
      }
      if (s < WISP_SEGMENTS) {
        const a = r * perRibbon + s * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(along.length * 3), 3));
  geometry.setAttribute('aAlong', new BufferAttribute(along, 1));
  geometry.setAttribute('aSide', new BufferAttribute(side, 1));
  geometry.setAttribute('aRibbon', new BufferAttribute(ribbon, 1));
  geometry.setIndex(index);
  return geometry;
};

type Flake = {
  readonly seed: number;
  readonly spin: Vector3;
  readonly drift: number;
  readonly life: number;
  readonly offset: number;
};

const FLAKE_COUNT = 28;

export type Flame = {
  readonly group: Group;
  /** `flakes` is how much charred paper is in the air, `0..1`. */
  readonly update: (frame: Frame, flakes: number) => void;
};

export const createFlame = ({ track, compact, pointScale, noise }: BuildContext): Flame => {
  const group = new Group();
  const shared = {
    uTime: { value: 0 },
    uBurn: { value: 0 },
    uIgnite: { value: 0 },
    tNoise: noise,
  };
  const additive = {
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    premultipliedAlpha: true,
  } as const;

  // --- Sheets, halo and pillar: one group turned to face the camera about the vertical axis -----
  const billboard = new Group();
  billboard.position.set(0, RIM_Y - 0.18, 0);
  const sheetGeometry = track(new PlaneGeometry(1, 1));
  sheetGeometry.translate(0, 0.5, 0);
  const sheets: { readonly mesh: Mesh; readonly height: number }[] = [];
  // Each sheet: width, height, seed, core heat, gain, yaw, depth, then the flame's girth at its
  // root and at its belly as fractions of the sheet.
  for (const [width, height, seed, core, gain, yaw, z, root, belly] of [
    [3.0, 3.3, 1.3, 0, 0.56, 0, -0.04, 0.58, 0.95],
    [2.7, 3.0, 7.1, 0, 0.38, 0.62, 0, 0.58, 0.95],
    [2.7, 3.0, 3.7, 0, 0.38, -0.62, 0, 0.58, 0.95],
    [2.4, 2.7, 5.9, 0.1, 0.32, 1.24, 0, 0.58, 0.95],
    [2.4, 2.7, 8.4, 0.1, 0.32, -1.24, 0, 0.58, 0.95],
    [2.1, 2.5, 4.2, 0.22, 0.6, 0, 0.05, 0.55, 0.8],
    [1.5, 1.5, 9.9, 0.7, 0.62, 0, 0.1, 0.6, 0.66],
  ] as const) {
    const mesh = new Mesh(
      sheetGeometry,
      track(
        new ShaderMaterial({
          vertexShader: UV_VERTEX,
          fragmentShader: SHEET_FRAGMENT,
          uniforms: {
            ...shared,
            uSeed: { value: seed },
            uCore: { value: core },
            uGain: { value: gain },
            uGirth: { value: new Vector2(root, belly) },
          },
          side: DoubleSide,
          ...additive,
        }),
      ),
    );
    mesh.scale.set(width, height, 1);
    mesh.rotation.y = yaw;
    mesh.position.z = z;
    mesh.renderOrder = 5;
    billboard.add(mesh);
    sheets.push({ mesh, height });
  }

  const haloUniforms = { uBurn: shared.uBurn, uIntensity: { value: 0 } };
  const halo = new Mesh(
    track(new PlaneGeometry(8.4, 9.4)),
    track(
      new ShaderMaterial({
        vertexShader: UV_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        uniforms: haloUniforms,
        ...additive,
      }),
    ),
  );
  halo.position.set(0, 1.9, -0.45);
  halo.renderOrder = 4;

  const pillarUniforms = {
    uTime: shared.uTime,
    uBurn: shared.uBurn,
    tNoise: noise,
    uIntensity: { value: 0 },
  };
  const pillarGeometry = track(new PlaneGeometry(1, 1));
  pillarGeometry.translate(0, 0.5, 0);
  const pillar = new Mesh(
    pillarGeometry,
    track(
      new ShaderMaterial({
        vertexShader: UV_VERTEX,
        fragmentShader: PILLAR_FRAGMENT,
        uniforms: pillarUniforms,
        ...additive,
      }),
    ),
  );
  pillar.scale.set(3.4, 12.5, 1);
  pillar.position.set(0, 0.6, -0.3);
  pillar.renderOrder = 4;
  billboard.add(halo, pillar);
  group.add(billboard);

  // --- The mouth: a pool of light, and vortex discs stacked just above it -----------------------
  const mouthUniforms = { uBurn: shared.uBurn, uFlicker: { value: 1 } };
  const mouthGlow = new Mesh(
    track(new CircleGeometry(0.92, 64)),
    track(
      new ShaderMaterial({
        vertexShader: FLOOR_VERTEX,
        fragmentShader: MOUTH_FRAGMENT,
        uniforms: mouthUniforms,
        ...additive,
      }),
    ),
  );
  mouthGlow.rotation.x = -Math.PI / 2;
  mouthGlow.position.y = RIM_Y - 0.14;
  mouthGlow.renderOrder = 3;
  group.add(mouthGlow);

  for (const spec of [
    { r: 0.9, y: RIM_Y - 0.04, gain: 0.55, seed: 2.1, tiltX: 0.05, tiltZ: -0.04 },
    { r: 0.78, y: RIM_Y + 0.18, gain: 0.36, seed: 6.3, tiltX: -0.08, tiltZ: 0.06 },
    { r: 0.58, y: RIM_Y + 0.44, gain: 0.24, seed: 11.7, tiltX: 0.07, tiltZ: 0.09 },
  ]) {
    const vortex = new Mesh(
      track(new CircleGeometry(spec.r, 40)),
      track(
        new ShaderMaterial({
          vertexShader: FLOOR_VERTEX,
          fragmentShader: VORTEX_FRAGMENT,
          uniforms: {
            ...shared,
            uRadius: { value: spec.r },
            uGain: { value: spec.gain },
            uSeed: { value: spec.seed },
          },
          side: DoubleSide,
          ...additive,
        }),
      ),
    );
    vortex.rotation.set(-Math.PI / 2 + spec.tiltX, 0, spec.tiltZ);
    vortex.position.y = spec.y;
    vortex.renderOrder = 4;
    group.add(vortex);
  }

  // --- Sparks -----------------------------------------------------------------------------------
  const random = seeded(5);
  const sparkCount = compact ? 130 : 220;
  const sparkGeometry = track(new BufferGeometry());
  const sparkSeeds = new Float32Array(sparkCount * 4);
  for (let i = 0; i < sparkSeeds.length; i += 1) {
    sparkSeeds[i] = random();
  }
  sparkGeometry.setAttribute('aSeed', new BufferAttribute(sparkSeeds, 4));
  sparkGeometry.setAttribute('position', new BufferAttribute(new Float32Array(sparkCount * 3), 3));
  const sparkUniforms = { ...shared, uPointScale: pointScale, uWarmEmbers: { value: 0 } };
  const sparks = new Points(
    sparkGeometry,
    track(
      new ShaderMaterial({
        vertexShader: SPARK_VERTEX,
        fragmentShader: SPARK_FRAGMENT,
        uniforms: sparkUniforms,
        ...additive,
      }),
    ),
  );
  sparks.frustumCulled = false;
  sparks.renderOrder = 6;
  group.add(sparks);

  // --- Wisps ------------------------------------------------------------------------------------
  const wispUniforms = {
    uTime: shared.uTime,
    uBurn: shared.uBurn,
    uSurge: { value: 0 },
    uIntensity: { value: 0 },
  };
  const wisps = new Mesh(
    track(buildWisps()),
    track(
      new ShaderMaterial({
        vertexShader: WISP_VERTEX,
        fragmentShader: WISP_FRAGMENT,
        uniforms: wispUniforms,
        side: DoubleSide,
        ...additive,
      }),
    ),
  );
  wisps.frustumCulled = false;
  wisps.renderOrder = 6;
  group.add(wisps);

  // --- Burning paper flakes ---------------------------------------------------------------------
  const flakes = new InstancedMesh(
    track(new PlaneGeometry(0.11, 0.08)),
    track(
      new MeshBasicMaterial({
        color: 0xffffff,
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
      }),
    ),
    FLAKE_COUNT,
  );
  flakes.instanceMatrix.setUsage(DynamicDrawUsage);
  flakes.frustumCulled = false;
  flakes.renderOrder = 7;
  flakes.visible = false;
  track(flakes);
  const flakeData: Flake[] = Array.from({ length: FLAKE_COUNT }, () => ({
    seed: random(),
    spin: new Vector3(random() * 4 - 2, random() * 4 - 2, random() * 4 - 2),
    drift: random() * Math.PI * 2,
    life: 2.2 + random() * 1.6,
    offset: random() * 4,
  }));
  const charred = new Color(0.02, 0.011, 0.005);
  const glowing = new Color(2.4, 0.95, 0.2);
  const flakeColour = new Color();
  const dummy = new Object3D();
  for (let i = 0; i < FLAKE_COUNT; i += 1) {
    flakes.setColorAt(i, charred);
  }
  group.add(flakes);

  const updateFlakes = (frame: Frame, level: number) => {
    flakes.visible = level > 0.01;
    if (!flakes.visible) {
      return;
    }
    flakeData.forEach((flake, index) => {
      const active = index / FLAKE_COUNT < level;
      const age = (frame.time * (0.6 + frame.burn * 0.5) + flake.offset) % flake.life;
      const p = age / flake.life;
      dummy.position.set(
        Math.sin(flake.drift + age * 1.4) * (0.25 + p * 0.9),
        RIM_Y + 0.3 + p * (2.6 + frame.burn * 1.6),
        Math.cos(flake.drift + age * 1.1) * (0.2 + p * 0.6),
      );
      dummy.rotation.set(age * flake.spin.x, age * flake.spin.y, age * flake.spin.z);
      dummy.scale.setScalar(active ? (1 - p) * (0.6 + flake.seed * 0.8) : 0);
      dummy.updateMatrix();
      flakes.setMatrixAt(index, dummy.matrix);
      flakeColour.copy(glowing).lerp(charred, Math.min(1, p * 1.6 + (1 - frame.burn) * 0.5));
      flakes.setColorAt(index, flakeColour);
    });
    flakes.instanceMatrix.needsUpdate = true;
    if (flakes.instanceColor !== null) {
      flakes.instanceColor.needsUpdate = true;
    }
  };

  return {
    group,
    update: (frame, flakeLevel) => {
      const { time, burn, ignite, awake, flicker, attention } = frame;
      shared.uTime.value = time;
      shared.uBurn.value = burn;
      shared.uIgnite.value = ignite;

      // On waking the fire swells up out of the cup, overshoots, and settles.
      const swell = 0.62 + 0.38 * awake + Math.sin(Math.PI * awake) * 0.2;
      const surge = burn * 0.42 + ignite * 0.32 + attention * 0.07;
      billboard.rotation.y = Math.atan2(frame.camera.position.x, frame.camera.position.z);
      for (const sheet of sheets) {
        sheet.mesh.scale.y = sheet.height * swell * (1 + surge);
      }

      haloUniforms.uIntensity.value = (0.2 + burn * 0.16 + ignite * 0.22) * flicker * swell;
      pillarUniforms.uIntensity.value = (0.07 + burn * 0.2 + ignite * 0.26) * awake;
      pillar.scale.y = 12.5 * (1 + burn * 0.3 + ignite * 0.2);
      mouthUniforms.uFlicker.value = flicker;
      sparkUniforms.uWarmEmbers.value = frame.embers;
      wispUniforms.uSurge.value = surge;
      wispUniforms.uIntensity.value = (1.1 + burn * 0.5 + ignite * 1.8) * awake;

      updateFlakes(frame, flakeLevel);
    },
  };
};
