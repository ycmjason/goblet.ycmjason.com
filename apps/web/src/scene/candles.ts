/**
 * The floating candles: small warm points of light hanging high in the hall, bobbing on the air.
 * They are the warm counterweight to the Goblet's cold fire, and they answer it: they wake in a
 * ripple outwards as the hall comes alive, and gutter low whenever the Goblet blazes.
 *
 * Two draw calls for the lot: instanced wax, and one instanced billboard per flame-and-halo. All
 * motion lives in the vertex shaders, so nothing is uploaded per frame.
 */
import {
  AdditiveBlending,
  type BufferGeometry,
  CylinderGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { layoutCandles } from './candleField';
import type { BuildContext, Frame } from './sceneParts';

const WAX_HEIGHT = 0.36;
const WAX_RADIUS = 0.03;
/** Edge of the billboard that carries one candle's flame and its halo, in world units. */
const HALO_SIZE = 1.6;

const CANDLE_COMMON = /* glsl */ `
attribute vec3 aOffset;
/** phase, scale, wake rank, spare */
attribute vec4 aSeed;
uniform float uTime;
uniform float uAwake;
uniform float uCandlelight;
uniform float uFogDensity;
vec3 candleCentre() {
  float phase = aSeed.x * 6.2831853;
  return aOffset + vec3(
    sin(uTime * 0.23 + phase) * 0.16,
    sin(uTime * 0.41 + phase * 1.7) * 0.2,
    cos(uTime * 0.19 + phase * 2.3) * 0.16
  );
}
/** Rises from 0 to 1 as the ripple of waking light reaches this candle. */
float candleWoken() {
  return smoothstep(0.0, 0.12, uAwake * 1.14 - aSeed.z);
}
float candleLit() {
  float phase = aSeed.x * 40.0;
  float flicker = 0.84 + 0.16 * sin(uTime * 9.0 + phase) * sin(uTime * 5.3 + phase * 1.7);
  return candleWoken() * flicker * uCandlelight;
}
/**
 * Candles sink into the same haze as the walls, fade out before they can crowd the lens, and
 * politely dim wherever they would hang in front of (or shine through) the Goblet and its flame.
 */
float candleFade(vec3 centre, float depth) {
  float fog = exp(-pow(uFogDensity * depth, 2.0));
  vec3 toGoblet = vec3(0.0, 5.0, 0.0) - cameraPosition;
  float reach = length(toGoblet);
  vec3 axis = toGoblet / reach;
  vec3 right = normalize(cross(axis, vec3(0.0, 1.0, 0.0)));
  vec3 rel = centre - cameraPosition;
  // How much of the Goblet's silhouette a candle at this depth would cover, by similar triangles.
  // In front of it that is the whole Goblet; behind it, only the flame a candle would show through.
  float k = max(dot(rel, axis) / reach, 0.05);
  float behind = step(1.0, k);
  float across = abs(dot(rel, right)) / (mix(2.5, 1.5, behind) * k + 0.4);
  float rise = dot(rel, cross(right, axis)) - mix(0.0, 2.6, behind) * k;
  float upDown = abs(rise) / (mix(5.4, 2.4, behind) * k + 0.4);
  float blocking = (1.0 - smoothstep(1.0, 1.5, across)) * (1.0 - smoothstep(1.0, 1.35, upDown));
  return fog * smoothstep(8.0, 15.0, depth) * (1.0 - blocking);
}
`;

const WAX_VERTEX = /* glsl */ `
${CANDLE_COMMON}
varying float vHeight;
varying float vLit;
varying float vFacing;
varying float vFade;
void main() {
  vec3 centre = candleCentre();
  // An unlit candle is not there at all: each one appears out of the dark as it catches.
  vFade = candleFade(centre, -(viewMatrix * vec4(centre, 1.0)).z) * candleWoken();
  vec4 mv = viewMatrix * vec4(centre + position * aSeed.y, 1.0);
  gl_Position = projectionMatrix * mv;
  vHeight = position.y / ${WAX_HEIGHT.toFixed(3)} + 0.5;
  vLit = candleLit();
  vFacing = max(normalize(mat3(viewMatrix) * normal).z, 0.0);
}
`;

const WAX_FRAGMENT = /* glsl */ `
precision highp float;
varying float vHeight;
varying float vLit;
varying float vFacing;
varying float vFade;
void main() {
  if (vFade < 0.6) {
    discard;
  }
  // Wax glows from within near the flame and falls to a dull silhouette at its foot.
  float glow = pow(clamp(vHeight, 0.0, 1.0), 3.0);
  vec3 wax = vec3(0.96, 0.76, 0.52);
  vec3 colour = wax * (0.012 + (0.035 + 0.46 * glow) * vLit) * (0.5 + 0.5 * vFacing);
  // Only a fully present candle shows its wax; a fading one is just its light.
  float alpha = smoothstep(0.6, 1.0, vFade);
  gl_FragColor = vec4(colour * alpha, alpha);
}
`;

const FLAME_VERTEX = /* glsl */ `
${CANDLE_COMMON}
varying vec2 vPos;
varying float vLit;
varying float vPhase;
void main() {
  vec3 candle = candleCentre();
  vec4 mv = viewMatrix * vec4(candle + vec3(0.0, ${(WAX_HEIGHT / 2 + 0.075).toFixed(3)} * aSeed.y, 0.0), 1.0);
  float fade = candleFade(candle, -mv.z);
  mv.xy += position.xy * ${HALO_SIZE.toFixed(2)} * aSeed.y;
  gl_Position = projectionMatrix * mv;
  vPos = position.xy * ${HALO_SIZE.toFixed(2)};
  vLit = candleLit() * fade;
  vPhase = aSeed.x * 31.0;
}
`;

const FLAME_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uTime;
varying vec2 vPos;
varying float vLit;
varying float vPhase;
void main() {
  // A teardrop on the wick, 0.15 tall, leaning a little in the draught.
  float t = clamp(vPos.y / 0.15 + 0.5, 0.0, 1.0);
  float sway = sin(uTime * 6.0 + vPhase) * 0.008 * t;
  float width = 0.055 * pow(t, 0.4) * (1.0 - t) + 0.002;
  float tear = 1.0 - smoothstep(width * 0.4, width, abs(vPos.x - sway));
  tear *= smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.9, 1.0, t));
  vec3 body = mix(vec3(1.0, 0.4, 0.07), vec3(1.0, 0.88, 0.6), tear * (1.0 - t * 0.45));
  float d2 = dot(vPos, vPos);
  vec3 colour = body * tear * 5.5;
  // A tight hot core that survives at any distance, inside a wide soft halo.
  colour += vec3(1.0, 0.56, 0.2) * exp(-d2 / 0.0036) * 1.5;
  colour += vec3(1.0, 0.47, 0.15) * exp(-d2 / 0.07) * 0.09;
  gl_FragColor = vec4(colour * vLit, 1.0);
}
`;

const instanced = (base: BufferGeometry, count: number): InstancedBufferGeometry => {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(base.getIndex());
  for (const name of ['position', 'normal', 'uv']) {
    geometry.setAttribute(name, base.getAttribute(name));
  }
  geometry.instanceCount = count;
  return geometry;
};

export type Candles = {
  readonly group: Group;
  readonly update: (frame: Frame, fogDensity: number) => void;
};

export const createCandles = ({ track, compact }: BuildContext): Candles => {
  const candles = layoutCandles(compact ? 42 : 68);
  const offsets = new Float32Array(candles.length * 3);
  const seeds = new Float32Array(candles.length * 4);
  candles.forEach((candle, i) => {
    offsets.set([candle.x, candle.y, candle.z], i * 3);
    seeds.set([candle.phase, candle.scale, candle.rank, 0], i * 4);
  });

  const uniforms = {
    uTime: { value: 0 },
    uAwake: { value: 0 },
    uCandlelight: { value: 1 },
    uFogDensity: { value: 0 },
  };
  const group = new Group();
  const build = (base: BufferGeometry, material: ShaderMaterial, renderOrder: number) => {
    const geometry = track(instanced(base, candles.length));
    geometry.setAttribute('aOffset', new InstancedBufferAttribute(offsets, 3));
    geometry.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
    const mesh = new Mesh(geometry, track(material));
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    group.add(mesh);
  };

  build(
    new CylinderGeometry(WAX_RADIUS * 0.9, WAX_RADIUS, WAX_HEIGHT, 7, 1),
    new ShaderMaterial({
      vertexShader: WAX_VERTEX,
      fragmentShader: WAX_FRAGMENT,
      uniforms,
      transparent: true,
      premultipliedAlpha: true,
    }),
    1,
  );
  build(
    new PlaneGeometry(1, 1),
    new ShaderMaterial({
      vertexShader: FLAME_VERTEX,
      fragmentShader: FLAME_FRAGMENT,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      premultipliedAlpha: true,
    }),
    3,
  );

  return {
    group,
    update: (frame, fogDensity) => {
      uniforms.uTime.value = frame.time;
      uniforms.uAwake.value = frame.awake;
      uniforms.uCandlelight.value = frame.candlelight;
      uniforms.uFogDensity.value = fogDensity;
    },
  };
};
