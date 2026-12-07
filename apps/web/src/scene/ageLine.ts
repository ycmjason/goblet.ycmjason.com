/**
 * The Age Line: a thin ring of light drawn on the floor around the Goblet, with a band of runes
 * turning slowly outside it and a veil of pale light rising from it like mist. It draws itself
 * round the circle as the hall wakes, and every time the Goblet flares a ring of light rolls
 * outward from it across the flagstones.
 */
import {
  AdditiveBlending,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  type Texture,
} from 'three';
import { FIRE_PALETTE, FLOOR_VERTEX, NOISE, UV_VERTEX } from './glsl';
import type { BuildContext, Frame } from './sceneParts';

const AGE_LINE_RADIUS = 2.55;
/** Where the medallion's ring of runes lies (see `textures.ts`). */
const INSCRIPTION_RADIUS = 3.835;
const VEIL_HEIGHT = 1.25;
/** How far the floor overlay reaches, so a rolling ring of light has room to fade out. */
const OVERLAY_HALF_SIZE = 12;
const PULSE_SPEED = 6.4;
const PULSE_DECAY = 1.5;

const LINE_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
uniform sampler2D tRunes;
uniform float uTime;
uniform float uBurn;
uniform float uRadius;
uniform float uGlow;
uniform float uAwake;
uniform float uPulseRadius;
uniform float uPulsePower;
${FIRE_PALETTE}
void main() {
  float d = length(vPos);
  float turn = atan(vPos.y, vPos.x) / 6.2831853 + 0.5;
  float breathe = 0.8 + 0.2 * sin(uTime * 1.1) + 0.05 * sin(uTime * 3.7);

  // The line draws itself once round the circle as the hall wakes.
  float drawn = smoothstep(0.0, 0.04, uAwake * 1.05 - turn);

  float line = exp(-pow((d - uRadius) / 0.022, 2.0));
  float halo = exp(-pow((d - uRadius) / 0.3, 2.0)) * 0.11;
  float inner = exp(-pow((d - (uRadius - 0.16)) / 0.009, 2.0)) * 0.3;
  float tickBand = 1.0 - smoothstep(0.0, 0.05, abs(d - (uRadius - 0.08)));
  float ticks = step(0.86, fract(turn * 72.0)) * tickBand * 0.28;

  // A band of runes just outside the line, turning against the clock.
  float across = (d - (uRadius + 0.1)) / 0.3;
  float inBand = step(0.0, across) * step(across, 1.0);
  float runes = texture2D(tRunes, vec2(turn * 2.0 + uTime * 0.011, across)).r * inBand * 0.42;

  float ring = (line * 2.4 + halo + inner + ticks + runes) * breathe * drawn * uGlow;
  // Light pooled on the stone inside the circle, and a ring rolling outward when the fire flares.
  float pool = exp(-pow(d / 2.7, 2.0)) * 0.035 * uGlow * uAwake;
  float width = 0.14 + uPulseRadius * 0.06;
  float pulse = exp(-pow((d - uPulseRadius) / width, 2.0)) * uPulsePower;

  vec3 colour = mix(fireBody(uBurn), fireCore(uBurn), 0.3);
  gl_FragColor = vec4(colour * (ring + pool + pulse), 1.0);
}
`;

/** Contact shadow pooled under the pedestal. */
const SHADOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
void main() {
  float a = (1.0 - smoothstep(1.5, 2.6, length(vPos))) * 0.7;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

const VEIL_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uBurn;
uniform float uIntensity;
uniform float uAwake;
${NOISE}
${FIRE_PALETTE}
void main() {
  float h = vUv.y;
  // Whole periods of the tiling noise round the circle, so the veil has no seam.
  float fine = fbm(vec2(vUv.x * 32.0, h * 2.4 - uTime * 0.34));
  float broad = fbm(vec2(vUv.x * 8.0 + 4.0, h * 1.3 - uTime * 0.17));
  float wisps = smoothstep(0.4, 0.86, fine * 0.72 + broad * 0.52);
  float fade = pow(clamp(1.0 - h, 0.0, 1.0), 2.4) * smoothstep(0.0, 0.05, h);
  float drawn = smoothstep(0.0, 0.05, uAwake * 1.05 - vUv.x);
  gl_FragColor = vec4(fireBody(uBurn) * wisps * fade * drawn * uIntensity, 1.0);
}
`;

export type AgeLine = {
  readonly group: Group;
  /** Sends a ring of light rolling outward across the floor. */
  readonly pulse: (power: number) => void;
  /** How brightly the medallion's inscription should glow: it flares as each ring rolls over it. */
  readonly inscription: () => number;
  readonly update: (frame: Frame) => void;
};

export const createAgeLine = ({ track, textures, noise }: BuildContext): AgeLine => {
  const group = new Group();
  const overlay = track(new PlaneGeometry(OVERLAY_HALF_SIZE * 2, OVERLAY_HALF_SIZE * 2));

  const shadow = new Mesh(
    overlay,
    track(
      new ShaderMaterial({
        vertexShader: FLOOR_VERTEX,
        fragmentShader: SHADOW_FRAGMENT,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    ),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.006;
  shadow.renderOrder = 1;

  const lineUniforms = {
    tRunes: { value: (textures.runes?.glow ?? null) as Texture | null },
    uTime: { value: 0 },
    uBurn: { value: 0 },
    uRadius: { value: AGE_LINE_RADIUS },
    uGlow: { value: 1 },
    uAwake: { value: 0 },
    uPulseRadius: { value: 0 },
    uPulsePower: { value: 0 },
  };
  const line = new Mesh(
    overlay,
    track(
      new ShaderMaterial({
        vertexShader: FLOOR_VERTEX,
        fragmentShader: LINE_FRAGMENT,
        uniforms: lineUniforms,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        premultipliedAlpha: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    ),
  );
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.012;
  line.renderOrder = 2;

  const veilUniforms = {
    uTime: lineUniforms.uTime,
    uBurn: lineUniforms.uBurn,
    uAwake: lineUniforms.uAwake,
    tNoise: noise,
    uIntensity: { value: 0 },
  };
  const veilGeometry = track(
    new CylinderGeometry(AGE_LINE_RADIUS, AGE_LINE_RADIUS, 1, 96, 1, true),
  );
  veilGeometry.translate(0, 0.5, 0);
  const veil = new Mesh(
    veilGeometry,
    track(
      new ShaderMaterial({
        vertexShader: UV_VERTEX,
        fragmentShader: VEIL_FRAGMENT,
        uniforms: veilUniforms,
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        premultipliedAlpha: true,
      }),
    ),
  );
  veil.position.y = 0.01;
  veil.renderOrder = 3;
  group.add(shadow, line, veil);

  let pulseRadius = 0;
  let pulsePower = 0;
  let inscription = 0;

  return {
    group,
    inscription: () => inscription,
    pulse: power => {
      pulseRadius = 0.9;
      pulsePower = Math.max(pulsePower, power);
    },
    update: frame => {
      const { burn, ignite, awake, flicker } = frame;
      pulseRadius += frame.dt * PULSE_SPEED;
      pulsePower *= Math.exp(-frame.dt * PULSE_DECAY);
      if (pulsePower < 0.004 || pulseRadius > OVERLAY_HALF_SIZE) {
        pulsePower = 0;
      }
      lineUniforms.uTime.value = frame.time;
      lineUniforms.uBurn.value = burn;
      lineUniforms.uAwake.value = awake;
      lineUniforms.uGlow.value = (1 + burn * 0.7 + ignite * 0.9) * (0.88 + 0.12 * flicker);
      lineUniforms.uPulseRadius.value = pulseRadius;
      lineUniforms.uPulsePower.value = pulsePower;
      const overRunes = Math.exp(-(((pulseRadius - INSCRIPTION_RADIUS) / 1.3) ** 2));
      inscription = awake * (0.05 + burn * 0.5 + ignite * 0.3) + pulsePower * overRunes * 1.7;
      veilUniforms.uIntensity.value = 0.34 + burn * 0.16 + ignite * 0.4;
      veil.scale.y = VEIL_HEIGHT * (1 + burn * 0.3 + ignite * 0.4);
    },
  };
};
