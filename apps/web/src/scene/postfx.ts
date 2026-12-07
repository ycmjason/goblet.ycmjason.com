/**
 * The hall's lens: the scene renders into a multisampled linear HDR buffer, bright things bleed
 * through a mip-chain bloom, and one composite pass exposes, tone-maps, grades and dithers the
 * frame onto the canvas.
 *
 * The bloom is the dual-filter chain from "Next Generation Post Processing in Call of Duty:
 * Advanced Warfare": a 13-tap downsample (Karis-weighted on the first pass, so one hot spark
 * cannot flicker the whole glow) and a 9-tap tent upsample.
 */
import {
  BufferGeometry,
  type Camera,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  type Texture,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { HASH } from './glsl';
import type { Track } from './sceneParts';

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const DOWNSAMPLE_TAPS = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 tap(float x, float y) {
  return clamp(texture2D(tSource, vUv + vec2(x, y) * uTexel).rgb, 0.0, 64.0);
}
`;

/** Scene → half resolution: keep only what is brighter than the threshold (soft knee). */
const PREFILTER_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uThreshold;
uniform float uKnee;
${DOWNSAMPLE_TAPS}
float karis(vec3 c) {
  return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)));
}
void main() {
  vec3 a = tap(-2.0, 2.0);
  vec3 b = tap(0.0, 2.0);
  vec3 c = tap(2.0, 2.0);
  vec3 d = tap(-2.0, 0.0);
  vec3 e = tap(0.0, 0.0);
  vec3 f = tap(2.0, 0.0);
  vec3 g = tap(-2.0, -2.0);
  vec3 h = tap(0.0, -2.0);
  vec3 i = tap(2.0, -2.0);
  vec3 j = tap(-1.0, 1.0);
  vec3 k = tap(1.0, 1.0);
  vec3 l = tap(-1.0, -1.0);
  vec3 m = tap(1.0, -1.0);
  vec3 box0 = (a + b + d + e) * 0.25;
  vec3 box1 = (b + c + e + f) * 0.25;
  vec3 box2 = (d + e + g + h) * 0.25;
  vec3 box3 = (e + f + h + i) * 0.25;
  vec3 box4 = (j + k + l + m) * 0.25;
  float w0 = karis(box0) * 0.125;
  float w1 = karis(box1) * 0.125;
  float w2 = karis(box2) * 0.125;
  float w3 = karis(box3) * 0.125;
  float w4 = karis(box4) * 0.5;
  vec3 colour = (box0 * w0 + box1 * w1 + box2 * w2 + box3 * w3 + box4 * w4) / (w0 + w1 + w2 + w3 + w4);
  float brightness = max(colour.r, max(colour.g, colour.b));
  float soft = clamp(brightness - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float keep = max(soft, brightness - uThreshold) / max(brightness, 1e-4);
  gl_FragColor = vec4(colour * keep, 1.0);
}
`;

const DOWNSAMPLE_FRAGMENT = /* glsl */ `
precision highp float;
${DOWNSAMPLE_TAPS}
void main() {
  vec3 colour = tap(0.0, 0.0) * 0.125;
  colour += (tap(-2.0, 2.0) + tap(2.0, 2.0) + tap(-2.0, -2.0) + tap(2.0, -2.0)) * 0.03125;
  colour += (tap(0.0, 2.0) + tap(-2.0, 0.0) + tap(2.0, 0.0) + tap(0.0, -2.0)) * 0.0625;
  colour += (tap(-1.0, 1.0) + tap(1.0, 1.0) + tap(-1.0, -1.0) + tap(1.0, -1.0)) * 0.125;
  gl_FragColor = vec4(colour, 1.0);
}
`;

/** Tent-upsamples the smaller mip and scatters it into the sharper one above it. */
const UPSAMPLE_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tLow;
uniform sampler2D tHigh;
uniform vec2 uTexel;
uniform float uScatter;
varying vec2 vUv;
vec3 tap(float x, float y) {
  return texture2D(tLow, vUv + vec2(x, y) * uTexel).rgb;
}
void main() {
  vec3 low = tap(0.0, 0.0) * 0.25;
  low += (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 0.125;
  low += (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0)) * 0.0625;
  vec3 high = texture2D(tHigh, vUv).rgb;
  gl_FragColor = vec4(mix(high, low, uScatter), 1.0);
}
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uExposure;
uniform float uFlash;
uniform float uWarmth;
uniform float uTime;
varying vec2 vUv;
${HASH}
vec3 encodeSrgb(vec3 c) {
  vec3 low = c * 12.92;
  vec3 high = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(low, high, step(vec3(0.0031308), c));
}
void main() {
  vec3 colour = max(texture2D(tScene, vUv).rgb, 0.0);
  colour += texture2D(tBloom, vUv).rgb * uBloom;
  colour *= uExposure * (1.0 + uFlash * 0.55);

  // An exponential shoulder with no toe: the dark hall keeps its shadow detail, and each channel
  // saturates on its own, so bright cobalt drifts through cyan to white like a real flame core.
  colour = 1.0 - exp(-colour);

  // A little filmic contrast, then lean the shadows cool (or ember-warm while burning).
  colour = mix(colour, colour * colour * (3.0 - 2.0 * colour), 0.38);
  float luma = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour = mix(vec3(luma), colour, 1.12);
  vec3 shadowTint = mix(vec3(0.94, 0.98, 1.1), vec3(1.1, 0.97, 0.9), uWarmth);
  colour *= mix(shadowTint, vec3(1.0), smoothstep(0.0, 0.45, luma));

  // Animated grain doubles as dither, so the long dark gradients never band.
  float grain = hash21(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5;
  gl_FragColor = vec4(encodeSrgb(clamp(colour, 0.0, 1.0)) + grain * (1.6 / 255.0), 1.0);
}
`;

/** Bloom starts at half resolution and halves down to this many mips (fewer on small buffers). */
const MAX_BLOOM_MIPS = 6;
const MIN_BLOOM_MIP_PX = 6;

export type PostFxFrame = {
  readonly time: number;
  readonly exposure: number;
  /** Bloom strength added over the scene. */
  readonly bloom: number;
  /** A brief exposure kick when the Goblet flares. */
  readonly flash: number;
  /** `0` cool grade, `1` ember-warm grade. */
  readonly warmth: number;
};

export type PostFx = {
  readonly render: (scene: Scene, camera: Camera, frame: PostFxFrame) => void;
  /** Sizes every buffer to the drawing buffer, in device pixels, with `samples` edge samples. */
  readonly setSize: (width: number, height: number, samples: number) => void;
  /** Without bloom the chain is skipped entirely; exposure and grading stay identical. */
  readonly setBloomEnabled: (enabled: boolean) => void;
  /**
   * Starts compiling every shader a frame needs and resolves once they are linked, so the first
   * `render` never stalls on them. With `KHR_parallel_shader_compile` the driver compiles them off
   * the main thread. Call it after `setSize`.
   */
  readonly compileAsync: (scene: Scene, camera: Camera) => Promise<void>;
};

/** Whether this GPU can render into the half-float buffers the hall's lighting is authored for. */
export const supportsHdrTargets = (renderer: WebGLRenderer): boolean =>
  renderer.extensions.has('EXT_color_buffer_half_float') ||
  renderer.extensions.has('EXT_color_buffer_float');

export const createPostFx = (renderer: WebGLRenderer, track: Track): PostFx => {
  // `setSize` gives it its edge samples before the first frame.
  const sceneTarget = track(
    new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
      resolveDepthBuffer: false,
    }),
  );

  const triangle = track(new BufferGeometry());
  triangle.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  triangle.setAttribute('uv', new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));

  const pass = (fragmentShader: string, uniforms: ShaderMaterial['uniforms']): ShaderMaterial =>
    track(
      new ShaderMaterial({
        vertexShader: FULLSCREEN_VERTEX,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
        blending: NoBlending,
      }),
    );

  const prefilterUniforms = {
    tSource: { value: null as Texture | null },
    uTexel: { value: new Vector2() },
    uThreshold: { value: 0.92 },
    uKnee: { value: 0.6 },
  };
  const downsampleUniforms = {
    tSource: { value: null as Texture | null },
    uTexel: { value: new Vector2() },
  };
  const upsampleUniforms = {
    tLow: { value: null as Texture | null },
    tHigh: { value: null as Texture | null },
    uTexel: { value: new Vector2() },
    uScatter: { value: 0.72 },
  };
  const compositeUniforms = {
    tScene: { value: sceneTarget.texture },
    tBloom: { value: null as Texture | null },
    uBloom: { value: 0 },
    uExposure: { value: 1 },
    uFlash: { value: 0 },
    uWarmth: { value: 0 },
    uTime: { value: 0 },
  };
  const prefilter = pass(PREFILTER_FRAGMENT, prefilterUniforms);
  const downsample = pass(DOWNSAMPLE_FRAGMENT, downsampleUniforms);
  const upsample = pass(UPSAMPLE_FRAGMENT, upsampleUniforms);
  const composite = pass(COMPOSITE_FRAGMENT, compositeUniforms);

  const quad = new Mesh(triangle, composite);
  quad.frustumCulled = false;
  const quadScene = new Scene();
  quadScene.add(quad);
  const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const mipTarget = (): WebGLRenderTarget => {
    const target = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
    });
    target.texture.minFilter = LinearFilter;
    target.texture.magFilter = LinearFilter;
    return target;
  };
  /** `down[i]` and `up[i]` are both 1 / 2^(i + 1) of the drawing buffer. */
  const down: WebGLRenderTarget[] = [];
  const up: WebGLRenderTarget[] = [];
  let mipCount = 0;
  let bloomEnabled = true;

  const draw = (material: ShaderMaterial, target: WebGLRenderTarget | null) => {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCamera);
  };

  const setTexel = (uniform: { value: Vector2 }, source: WebGLRenderTarget) => {
    uniform.value.set(1 / source.width, 1 / source.height);
  };

  const renderBloom = (): Texture | null => {
    let low = down[0];
    if (!bloomEnabled || low === undefined || mipCount < 2) {
      return null;
    }
    prefilterUniforms.tSource.value = sceneTarget.texture;
    setTexel(prefilterUniforms.uTexel, sceneTarget);
    draw(prefilter, low);
    for (let i = 1; i < mipCount; i += 1) {
      const target = down[i];
      if (target === undefined) {
        return null;
      }
      downsampleUniforms.tSource.value = low.texture;
      setTexel(downsampleUniforms.uTexel, low);
      draw(downsample, target);
      low = target;
    }
    for (let i = mipCount - 2; i >= 0; i -= 1) {
      const high = down[i];
      const target = up[i];
      if (high === undefined || target === undefined) {
        return null;
      }
      upsampleUniforms.tLow.value = low.texture;
      upsampleUniforms.tHigh.value = high.texture;
      setTexel(upsampleUniforms.uTexel, low);
      draw(upsample, target);
      low = target;
    }
    return low.texture;
  };

  track({
    dispose: () => {
      for (const target of [...down, ...up]) {
        target.dispose();
      }
    },
  });

  /**
   * three keys a program by the colour space and tone mapping of the target bound when it is
   * compiled, so each pass compiles against the target it will draw into. `compileAsync` runs the
   * underlying `compile` synchronously (capturing `quad.material` and the active target at call
   * time) and returns a promise polling link completion.
   */
  const compilePassAsync = (
    material: ShaderMaterial,
    target: WebGLRenderTarget | null,
  ): Promise<unknown> => {
    quad.material = material;
    renderer.setRenderTarget(target);
    return renderer.compileAsync(quadScene, quadCamera);
  };

  return {
    compileAsync: async (scene, camera) => {
      const pending: Promise<unknown>[] = [];
      try {
        for (const material of [prefilter, downsample, upsample]) {
          pending.push(compilePassAsync(material, sceneTarget));
        }
        pending.push(compilePassAsync(composite, null));
        renderer.setRenderTarget(sceneTarget);
        pending.push(renderer.compileAsync(scene, camera));
      } finally {
        renderer.setRenderTarget(null);
      }
      await Promise.all(pending);
    },
    render: (scene, camera, frame) => {
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      const bloom = renderBloom();
      compositeUniforms.tBloom.value = bloom;
      compositeUniforms.uBloom.value = bloom === null ? 0 : frame.bloom;
      compositeUniforms.uExposure.value = frame.exposure;
      compositeUniforms.uFlash.value = frame.flash;
      compositeUniforms.uWarmth.value = frame.warmth;
      compositeUniforms.uTime.value = frame.time;
      draw(composite, null);
    },
    setSize: (width, height, samples) => {
      const edgeSamples = Math.min(samples, renderer.capabilities.maxSamples);
      if (sceneTarget.samples !== edgeSamples) {
        // A render target only picks up a new sample count when its buffers are rebuilt.
        sceneTarget.samples = edgeSamples;
        sceneTarget.dispose();
      }
      sceneTarget.setSize(width, height);
      let w = Math.max(1, Math.floor(width / 2));
      let h = Math.max(1, Math.floor(height / 2));
      mipCount = 0;
      while (mipCount < MAX_BLOOM_MIPS && Math.min(w, h) >= MIN_BLOOM_MIP_PX) {
        const existing = down[mipCount];
        const downTarget = existing ?? mipTarget();
        const upTarget = up[mipCount] ?? mipTarget();
        down[mipCount] = downTarget;
        up[mipCount] = upTarget;
        downTarget.setSize(w, h);
        upTarget.setSize(w, h);
        mipCount += 1;
        w = Math.max(1, Math.floor(w / 2));
        h = Math.max(1, Math.floor(h / 2));
      }
    },
    setBloomEnabled: enabled => {
      bloomEnabled = enabled;
    },
  };
};
