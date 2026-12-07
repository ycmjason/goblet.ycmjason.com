/**
 * One tiling noise texture for everything in the hall that moves like fire or mist: the flame, the
 * pillar of light, the Age Line's veil and the moonlight.
 *
 * Four octaves of simplex noise per pixel, per layer, would be by far the dearest arithmetic in
 * the frame, and dearest of all on phone GPUs. The fbm is instead baked here once, in one small
 * GPU pass at start-up, and read back with a single texture fetch.
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  type Texture,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { NOISE_PERIOD, SIMPLEX_FBM } from './glsl';
import type { Track } from './sceneParts';

/** Texels per side: 64 per noise unit, enough to hold the finest octave. */
const SIZE = 512;
/** The mean of the 4-octave fbm in `glsl.ts`: half the sum of its amplitudes. */
const FBM_MEAN = 0.46875;

const BAKE_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
${SIMPLEX_FBM}
// Cross-fades the field with its three wrapped neighbours so that it tiles, then restores the
// contrast the averaging took away (the four samples are far enough apart to be independent).
float tiling(vec2 p, vec2 shift) {
  const float period = ${NOISE_PERIOD.toFixed(1)};
  vec2 w = p / period;
  vec4 weight = vec4((1.0 - w.x) * (1.0 - w.y), w.x * (1.0 - w.y), (1.0 - w.x) * w.y, w.x * w.y);
  vec4 field = vec4(
    simplexFbm(p + shift),
    simplexFbm(p + shift - vec2(period, 0.0)),
    simplexFbm(p + shift - vec2(0.0, period)),
    simplexFbm(p + shift - vec2(period))
  );
  float blended = dot(field - ${FBM_MEAN.toFixed(5)}, weight) / length(weight);
  return ${FBM_MEAN.toFixed(5)} + blended;
}
void main() {
  vec2 p = vUv * ${NOISE_PERIOD.toFixed(1)};
  gl_FragColor = vec4(tiling(p, vec2(0.0)), tiling(p, vec2(37.2, 11.7)), 0.0, 1.0);
}
`;

/** Bakes the noise texture. Red and green hold two independent fields. */
export const createNoiseTexture = (renderer: WebGLRenderer, track: Track): Texture => {
  const target = track(
    new WebGLRenderTarget(SIZE, SIZE, {
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping,
      // The moonlight stretches this texture hard along its rays; anisotropic filtering keeps the
      // streaks across them crisp instead of blurring both ways.
      anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    }),
  );
  const triangle = new BufferGeometry();
  triangle.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  triangle.setAttribute('uv', new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  const material = new ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: BAKE_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
  });
  const quad = new Mesh(triangle, material);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);

  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, new OrthographicCamera(-1, 1, 1, -1, 0, 1));
  renderer.setRenderTarget(previous);
  triangle.dispose();
  material.dispose();
  return target.texture;
};
