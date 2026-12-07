/**
 * GLSL chunks shared by the hall's shader materials. Every material renders into a linear HDR
 * buffer (see `postfx.ts`), so colours here are scene-referred: values above 1 are what blooms.
 */

/**
 * Ashima 2D simplex noise and a 4-octave fbm. Only `noise.ts` runs this, once, to bake the
 * texture every other shader reads: it is far too dear to evaluate per pixel, per layer.
 */
export const SIMPLEX_FBM = /* glsl */ `
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
float simplexFbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * (snoise(p) * 0.5 + 0.5);
    p = p * 2.03 + vec2(17.1, 9.2);
    amplitude *= 0.5;
  }
  return value;
}
`;

/** How many noise units the baked noise texture spans before it repeats. */
export const NOISE_PERIOD = 8;

/** The same fbm, read from the tiling texture baked by `noise.ts` (see `BuildContext.noise`). */
export const NOISE = /* glsl */ `
uniform sampler2D tNoise;
float fbm(vec2 p) {
  return texture2D(tNoise, p * ${(1 / NOISE_PERIOD).toFixed(4)}).r;
}
`;

/** Cheap per-cell hashes for sparkle, lattice glass, and grain. */
export const HASH = /* glsl */ `
float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453123); }
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
`;

/**
 * The firelight palette, shared so the flame, its sparks, the runes, and the Age Line all turn
 * together: cobalt at rest, through white-gold, to crimson-gold while an application burns
 * (never through purple).
 */
export const FIRE_PALETTE = /* glsl */ `
vec3 ramp3(vec3 a, vec3 b, vec3 c, float t) {
  return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0);
}
vec3 fireEdge(float burn) {
  return ramp3(vec3(0.015, 0.09, 0.95), vec3(0.75, 0.78, 0.9), vec3(0.95, 0.07, 0.012), burn);
}
vec3 fireBody(float burn) {
  return ramp3(vec3(0.045, 0.27, 1.0), vec3(1.0, 0.92, 0.78), vec3(1.0, 0.36, 0.05), burn);
}
vec3 fireCore(float burn) {
  return mix(vec3(0.5, 0.8, 1.0), vec3(1.0, 0.86, 0.5), burn);
}
`;

/** A plane or disc that only needs its own coordinates. */
export const UV_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Floor overlays: `vPos` is the plane's own XY, which is world XZ once laid flat. */
export const FLOOR_VERTEX = /* glsl */ `
varying vec2 vPos;
void main() {
  vPos = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
