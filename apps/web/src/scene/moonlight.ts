/**
 * Moonlight: pale shafts slanting in through three of the windows behind the Goblet, and the
 * long window-shaped pools they leave on the flagstones. They give the dark hall depth and a
 * second, colder light to set the candles against — and every pool stops short of the medallion,
 * so the Goblet's own circle stays lit by nothing but its fire.
 *
 * One draw call: each pool is a quad on the floor, each shaft a few soft sheets cut through the
 * beam, all in one geometry. Nothing here is a real light.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  ShaderMaterial,
  Vector3,
} from 'three';
import { NOISE } from './glsl';
import { BAY_ANGLE, CHAMBER_RADIUS, LANCET } from './hall';
import type { BuildContext, Frame } from './sceneParts';

/** The way the moonlight travels: down at 50° from behind the Goblet and to its left. */
const TRAVEL = new Vector3(0.429, -0.766, 0.48).normalize();
/** Bays lit by the moon (index around the chamber), and how strongly each reads. */
const LIT_BAYS: readonly (readonly [number, number])[] = [
  [0, 0.5],
  [1, 1],
  [2, 0.85],
];
const SHEET_SEGMENTS = 10;
const FLOOR_LIFT = 0.016;

const VERTEX = /* glsl */ `
attribute vec3 aFacing;
attribute float aKind;
attribute float aStrength;
varying vec2 vUv;
varying float vKind;
varying float vStrength;
void main() {
  vUv = uv;
  vKind = aKind;
  vec4 world = modelMatrix * vec4(position, 1.0);
  // A sheet seen edge-on would betray itself as a card, so it fades as it turns away.
  float facing = abs(dot(normalize(cameraPosition - world.xyz), aFacing));
  vStrength = aStrength * mix(1.0, smoothstep(0.08, 0.5, facing), aKind);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uLevel;
varying vec2 vUv;
varying float vKind;
varying float vStrength;
${NOISE}
/** The lancet's outline and its stone bars, softening with distance from the glass. */
float windowLight(float across, float up, float blur) {
  float arch = clamp((up - ${((LANCET.spring - LANCET.sill) / (LANCET.apex - LANCET.sill)).toFixed(4)}) / ${((LANCET.apex - LANCET.spring) / (LANCET.apex - LANCET.sill)).toFixed(4)}, 0.0, 1.0);
  float halfWidth = 1.0 - pow(arch, 1.7);
  float inside = 1.0 - smoothstep(halfWidth - blur, halfWidth + blur * 0.5, abs(across));
  float bars = 0.0;
  bars += exp(-pow(across / (0.03 + blur * 0.35), 2.0));
  bars += exp(-pow((abs(across) - 0.345) / (0.03 + blur * 0.35), 2.0));
  float rails = exp(-pow((up - 0.299) / (0.012 + blur * 0.1), 2.0));
  rails += exp(-pow((up - 0.61) / (0.012 + blur * 0.1), 2.0));
  return inside * (1.0 - 0.5 * min(bars, 1.0)) * (1.0 - 0.45 * min(rails, 1.0));
}
void main() {
  vec3 moon = vec3(0.5, 0.67, 1.0);
  float light;
  if (vKind < 0.5) {
    // A pool on the floor: x runs across the window, y from its sill to its apex.
    float across = (vUv.x - 0.5) * 2.0;
    light = windowLight(across, vUv.y, 0.05 + 0.2 * vUv.y) * (0.7 + 0.3 * (1.0 - vUv.y)) * 0.11;
  } else {
    // A sheet through the beam: x runs from the glass to the floor, y across the beam.
    // Dust in the beam, drawn out along the rays so it reads as light rather than as a sheet.
    float motes = fbm(vec2(vUv.y * 9.0, vUv.x * 0.4 - uTime * 0.012));
    float edge = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));
    float reach = smoothstep(0.0, 0.05, vUv.x) * (0.4 + 0.6 * (1.0 - vUv.x));
    light = edge * reach * (0.35 + 1.1 * motes) * 0.026;
  }
  gl_FragColor = vec4(moon * light * vStrength * uLevel, 1.0);
}
`;

type Corners = readonly [Vector3, Vector3, Vector3, Vector3];

export type Moonlight = {
  readonly group: Group;
  readonly update: (frame: Frame) => void;
};

export const createMoonlight = ({ track, noise }: BuildContext): Moonlight => {
  const positions: number[] = [];
  const uvs: number[] = [];
  const facings: number[] = [];
  const kinds: number[] = [];
  const strengths: number[] = [];
  const indices: number[] = [];

  /** Adds a bilinear patch between four corners; `uv` runs `a → b` in x and `a → d` in y. */
  const addPatch = ([a, b, c, d]: Corners, kind: number, strength: number) => {
    const facing = new Vector3()
      .crossVectors(new Vector3().subVectors(b, a), new Vector3().subVectors(d, a))
      .normalize();
    const base = positions.length / 3;
    const row = SHEET_SEGMENTS + 1;
    const point = new Vector3();
    const far = new Vector3();
    for (let j = 0; j <= SHEET_SEGMENTS; j += 1) {
      for (let i = 0; i <= SHEET_SEGMENTS; i += 1) {
        const u = i / SHEET_SEGMENTS;
        const v = j / SHEET_SEGMENTS;
        point.lerpVectors(a, b, u);
        far.lerpVectors(d, c, u);
        point.lerp(far, v);
        positions.push(point.x, point.y, point.z);
        uvs.push(u, v);
        facings.push(facing.x, facing.y, facing.z);
        kinds.push(kind);
        strengths.push(strength);
        if (i < SHEET_SEGMENTS && j < SHEET_SEGMENTS) {
          const k = base + j * row + i;
          indices.push(k, k + 1, k + row, k + 1, k + row + 1, k + row);
        }
      }
    }
  };

  for (const [bay, strength] of LIT_BAYS) {
    const theta = bay * BAY_ANGLE;
    const tangent = new Vector3(Math.cos(theta), 0, -Math.sin(theta));
    const centre = new Vector3(-Math.sin(theta), 0, -Math.cos(theta)).multiplyScalar(
      CHAMBER_RADIUS,
    );
    /** A point in the window opening, and where its moonlight lands on the floor. */
    const glass = (across: number, height: number): Vector3 =>
      centre.clone().addScaledVector(tangent, across).setY(height);
    const floor = (across: number, height: number): Vector3 =>
      glass(across, height)
        .addScaledVector(TRAVEL, height / -TRAVEL.y)
        .setY(FLOOR_LIFT);

    const { halfWidth, sill, apex } = LANCET;
    addPatch(
      [
        floor(-halfWidth, sill),
        floor(halfWidth, sill),
        floor(halfWidth, apex),
        floor(-halfWidth, apex),
      ],
      0,
      strength,
    );
    // Upright sheets through the beam, a third of the way in from each jamb.
    for (const across of [-halfWidth * 0.5, halfWidth * 0.5]) {
      addPatch(
        [glass(across, sill), floor(across, sill), floor(across, apex), glass(across, apex)],
        1,
        strength,
      );
    }
    // Level sheets across the beam, low and high in the window.
    for (const height of [sill + 3.4, sill + 8.6]) {
      addPatch(
        [
          glass(-halfWidth, height),
          floor(-halfWidth, height),
          floor(halfWidth, height),
          glass(halfWidth, height),
        ],
        1,
        strength,
      );
    }
  }

  const geometry = track(new BufferGeometry());
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setAttribute('aFacing', new BufferAttribute(new Float32Array(facings), 3));
  geometry.setAttribute('aKind', new BufferAttribute(new Float32Array(kinds), 1));
  geometry.setAttribute('aStrength', new BufferAttribute(new Float32Array(strengths), 1));
  geometry.setIndex(indices);

  const uniforms = { uTime: { value: 0 }, uLevel: { value: 0 }, tNoise: noise };
  const mesh = new Mesh(
    geometry,
    track(
      new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms,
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
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  const group = new Group();
  group.add(mesh);

  return {
    group,
    update: frame => {
      uniforms.uTime.value = frame.time;
      // The moon is there before the hall wakes; the fire only makes its dust easier to see.
      uniforms.uLevel.value = 0.7 + 0.3 * frame.awake;
    },
  };
};
