/**
 * GLSL for the Goblet's flame sheets, sparks, and the Age Line etched into the hall floor.
 * Colours are written straight to the display (no tone mapping) so the blue stays electric.
 */

/** Ashima 2D simplex noise + a five-octave fbm. */
const NOISE = /* glsl */ `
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
vec3 ramp3(vec3 a, vec3 b, vec3 c, float t) {
  return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0);
}
float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 5; i++) {
    value += amplitude * (snoise(p) * 0.5 + 0.5);
    p = p * 2.03 + vec2(17.1, 9.2);
    amplitude *= 0.5;
  }
  return value;
}
`;

export const FLAME_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const FLAME_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uBurn;
uniform float uSeed;
uniform float uCore;
uniform float uAlpha;
uniform float uIgnite;
${NOISE}
void main() {
  float h = vUv.y;
  float x = (vUv.x - 0.5) * 2.0;
  float t = uTime * (1.0 + uBurn * 0.7 + uIgnite * 0.6);

  float n1 = fbm(vec2(x * 1.4 + uSeed, h * 2.1 - t * 1.25));
  float n2 = fbm(vec2(x * 3.2 + n1 * 1.6 + uSeed * 2.3, h * 3.8 - t * 2.3));
  float sway = (n1 - 0.5) * 0.7 * h + sin(t * 1.3 + uSeed) * 0.05 * h;
  float xs = x + sway;

  float widthAt = mix(0.92, 0.06, pow(h, 1.05)) * (0.72 + 0.5 * n2);
  float body = 1.0 - smoothstep(widthAt * 0.35, widthAt, abs(xs));
  float tongues = smoothstep(0.28, 0.8, n2 + (1.0 - h) * 0.7 - h * 0.25);
  float base = smoothstep(0.0, 0.12, h);
  float top = 1.0 - smoothstep(0.42 + 0.38 * n1, 1.0, h);
  float a = clamp(body * tongues * base * top, 0.0, 1.0);

  float heat = clamp(a * (1.05 - h * 0.9) * (0.6 + uCore) + uCore * 0.3 * (1.0 - h), 0.0, 1.0);
  // Blue cools through white-gold to gold-crimson (never through purple).
  vec3 outer = ramp3(vec3(0.07, 0.24, 1.0), vec3(0.85, 0.88, 0.95), vec3(0.85, 0.16, 0.05), uBurn);
  vec3 mid = ramp3(vec3(0.36, 0.78, 1.0), vec3(1.0, 0.95, 0.86), vec3(1.0, 0.66, 0.2), uBurn);
  vec3 core = mix(vec3(0.93, 0.98, 1.0), vec3(1.0, 0.95, 0.78), uBurn);
  vec3 colour = mix(outer, mid, smoothstep(0.22, 0.62, heat));
  colour = mix(colour, core, smoothstep(0.62, 0.96, heat));
  float alpha = a * uAlpha;
  gl_FragColor = vec4(colour * alpha, alpha);
}
`;

export const SPARK_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uBurn;
uniform float uIgnite;
uniform float uPixelRatio;
uniform float uRimY;
uniform float uSize;
varying float vAlpha;
varying float vHue;
void main() {
  float life = 2.4 + aSeed.x * 2.2;
  float speed = 1.0 + uBurn * 0.9 + uIgnite * 1.5;
  float age = mod(uTime * speed + aSeed.y * life, life);
  float p = age / life;
  float rise = p * (3.2 + uBurn * 2.2) * (0.55 + aSeed.w * 0.7);
  vec3 pos = vec3(
    (aSeed.z - 0.5) * 1.3 * (0.35 + p) + sin(age * 2.1 + aSeed.z * 6.283) * 0.22 * p,
    uRimY + 0.25 + rise,
    (aSeed.w - 0.5) * 1.1 * (0.35 + p) + cos(age * 1.7 + aSeed.x * 6.283) * 0.18 * p
  );
  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = (1.4 + aSeed.x * 2.6) * uPixelRatio * uSize * (1.0 - p * 0.6) / max(-mvPosition.z, 0.1);
  vAlpha = (1.0 - p) * smoothstep(0.0, 0.06, p);
  vHue = aSeed.z;
}
`;

export const SPARK_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uBurn;
uniform float uWarmEmbers;
varying float vAlpha;
varying float vHue;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = (1.0 - smoothstep(0.0, 0.5, d)) * vAlpha;
  vec3 cold = mix(vec3(0.86, 0.92, 1.0), vec3(0.61, 0.75, 1.0), vHue);
  vec3 warm = mix(vec3(1.0, 0.85, 0.54), vec3(1.0, 0.6, 0.24), vHue);
  float warmth = clamp(uBurn + uWarmEmbers * step(0.62, vHue), 0.0, 1.0);
  vec3 colour = mix(cold, warm, warmth);
  gl_FragColor = vec4(colour * a, a);
}
`;

export const FLOOR_VERTEX = /* glsl */ `
varying vec2 vPos;
void main() {
  vPos = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** The Age Line: a faint etched ring with arcane hatch marks, breathing with the firelight. */
export const FLOOR_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
uniform float uTime;
uniform float uBurn;
uniform float uRadius;
void main() {
  float d = length(vPos);
  float angle = atan(vPos.y, vPos.x);
  float breathe = 0.72 + 0.28 * sin(uTime * 1.1) + 0.06 * sin(uTime * 3.7);

  float line = exp(-pow((d - uRadius) / 0.018, 2.0));
  float halo = exp(-pow((d - uRadius) / 0.22, 2.0)) * 0.22;
  float inner = exp(-pow((d - (uRadius - 0.14)) / 0.008, 2.0)) * 0.45;

  float ticks = step(0.86, fract(angle * 72.0 / 6.2831853));
  float tickBand = 1.0 - smoothstep(0.0, 0.05, abs(d - (uRadius - 0.07)));
  float glyph = step(0.55, fract(angle * 18.0 / 6.2831853 + 0.25)) * step(fract(angle * 18.0 / 6.2831853 + 0.25), 0.62);
  float glyphBand = 1.0 - smoothstep(0.0, 0.035, abs(d - (uRadius + 0.1)));
  float hatch = ticks * tickBand * 0.55 + glyph * glyphBand * 0.5;

  float pool = exp(-pow(d / 2.6, 2.0)) * 0.16;
  float grid = 0.0;
  vec2 tile = vPos / 1.15;
  vec2 g = abs(fract(tile - 0.5) - 0.5) / fwidth(tile);
  grid = (1.0 - min(min(g.x, g.y), 1.0)) * exp(-pow(d / 4.8, 2.0)) * 0.035;

  vec3 cool = vec3(0.36, 0.78, 1.0);
  vec3 amber = vec3(1.0, 0.71, 0.27);
  vec3 colour = mix(cool, amber, uBurn);
  float ring = (line * 0.55 + halo + inner * 0.5 + hatch * 0.6) * breathe * (1.0 + uBurn * 0.6);
  float a = ring + pool * (0.8 + uBurn * 0.6) + grid;
  gl_FragColor = vec4(colour * a, a);
}
`;

/** Contact shadow pooled under the pedestal. */
export const SHADOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
void main() {
  float d = length(vPos);
  float a = (1.0 - smoothstep(1.55, 2.45, d)) * 0.72;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

/** Soft billboard halo behind the flame, and the white-hot pool inside the mouth. */
export const GLOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uBurn;
uniform float uIntensity;
uniform float uFlicker;
void main() {
  vec2 p = (vUv - vec2(0.5, 0.32)) * vec2(1.0, 0.8);
  float d = length(p);
  float a = exp(-d * d * 9.0) * uIntensity * uFlicker;
  vec3 colour = mix(vec3(0.22, 0.45, 1.0), vec3(1.0, 0.5, 0.16), uBurn);
  gl_FragColor = vec4(colour * a, a);
}
`;

export const MOUTH_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
uniform float uBurn;
uniform float uFlicker;
void main() {
  float d = length(vPos) / 0.92;
  float a = (1.0 - smoothstep(0.0, 1.0, d)) * uFlicker;
  vec3 core = mix(vec3(0.93, 0.98, 1.0), vec3(1.0, 0.95, 0.8), uBurn);
  vec3 edge = mix(vec3(0.2, 0.5, 1.0), vec3(1.0, 0.45, 0.12), uBurn);
  vec3 colour = mix(core, edge, smoothstep(0.15, 0.9, d));
  gl_FragColor = vec4(colour * a, a);
}
`;

/** Swirling radial flame vortex disc so high-angle orbits peering into the bowl see lush depth. */
export const MOUTH_VORTEX_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vPos;
uniform float uTime;
uniform float uBurn;
uniform float uIgnite;
uniform float uRadius;
uniform float uAlpha;
uniform float uSeed;
${NOISE}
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
  float radial = (1.0 - smoothstep(0.12, 1.0, d + (n - 0.5) * 0.34));
  float wisps = smoothstep(0.22, 0.78, n + (1.0 - d) * 0.48);
  float a = clamp(radial * wisps, 0.0, 1.0) * uAlpha;
  vec3 outer = ramp3(vec3(0.10, 0.34, 1.0), vec3(0.86, 0.90, 0.96), vec3(0.88, 0.22, 0.06), uBurn);
  vec3 mid = ramp3(vec3(0.42, 0.82, 1.0), vec3(1.0, 0.95, 0.86), vec3(1.0, 0.68, 0.22), uBurn);
  vec3 core = mix(vec3(0.95, 0.99, 1.0), vec3(1.0, 0.96, 0.82), uBurn);
  float heat = clamp((1.0 - d * 0.85) * (0.55 + 0.55 * n), 0.0, 1.0);
  vec3 colour = mix(outer, mid, smoothstep(0.18, 0.58, heat));
  colour = mix(colour, core, smoothstep(0.58, 0.92, heat));
  gl_FragColor = vec4(colour * a, a);
}
`;

/** Inverted-hull extruded vertex shader for the game-style cup silhouette outline glow. */
export const CUP_OUTLINE_VERTEX = /* glsl */ `
attribute float aTipFade;
uniform float uThickness;
uniform float uOutline;
varying float vHeight;
varying float vFade;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  float dist = length(cameraPosition - worldPos.xyz);
  float distScale = clamp(dist / 16.5, 0.52, 1.55);
  float grow = uThickness * distScale * (0.55 + 0.45 * uOutline) * aTipFade;
  vec3 extruded = position + normalize(normal) * grow;
  vHeight = clamp((position.y - 2.24) / 3.58, 0.0, 1.0);
  vFade = aTipFade;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
}
`;

export const CUP_OUTLINE_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uOutline;
uniform float uOpacity;
varying float vHeight;
varying float vFade;
void main() {
  vec3 gilt = vec3(0.93, 0.81, 0.52);
  vec3 flameTint = vec3(0.66, 0.85, 1.0);
  vec3 colour = mix(gilt, flameTint, smoothstep(0.58, 1.0, vHeight) * 0.55);
  float alpha = clamp(uOutline * uOpacity * vFade, 0.0, 1.0);
  if (alpha <= 0.002) {
    discard;
  }
  gl_FragColor = vec4(colour * alpha, alpha);
}
`;

/** Subtle additive Fresnel rim sheen hugging the carved cup edges whenever the outline glows. */
export const CUP_FRESNEL_VERTEX = /* glsl */ `
varying vec3 vNormalWorld;
varying vec3 vViewDir;
varying float vHeight;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  vHeight = clamp((position.y - 2.24) / 3.58, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const CUP_FRESNEL_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uOutline;
varying vec3 vNormalWorld;
varying vec3 vViewDir;
varying float vHeight;
void main() {
  float ndotv = clamp(abs(dot(normalize(vNormalWorld), normalize(vViewDir))), 0.0, 1.0);
  float rim = pow(1.0 - ndotv, 2.8);
  vec3 gilt = vec3(0.94, 0.82, 0.54);
  vec3 flameTint = vec3(0.62, 0.84, 1.0);
  vec3 colour = mix(gilt, flameTint, smoothstep(0.55, 1.0, vHeight) * 0.55);
  float alpha = rim * uOutline * 0.42;
  gl_FragColor = vec4(colour * alpha, alpha);
}
`;

/** Recessed Gothic lancet window backing: deep nocturnal indigo fading gently into fire bounce. */
export const WINDOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uBurn;
void main() {
  float y = vUv.y;
  float edge = 1.0 - smoothstep(0.28, 0.5, abs(vUv.x - 0.5));
  vec3 bottom = mix(vec3(0.03, 0.05, 0.11), vec3(0.11, 0.05, 0.03), uBurn);
  vec3 sky = mix(vec3(0.055, 0.085, 0.165), vec3(0.075, 0.065, 0.105), uBurn * 0.45);
  vec3 top = vec3(0.035, 0.055, 0.115);
  vec3 colour = mix(bottom, sky, smoothstep(0.12, 0.72, y));
  colour = mix(colour, top, smoothstep(0.72, 1.0, y));
  colour *= 0.62 + 0.38 * edge;
  gl_FragColor = vec4(colour, 1.0);
}
`;

/** Faint drifting hall dust motes for quiet parallax depth while orbiting or entering toss mode. */
export const DUST_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uPixelRatio;
varying float vAlpha;
void main() {
  float angle = aSeed.x * 6.2831853 + uTime * (0.015 + aSeed.w * 0.012) * (aSeed.y > 0.5 ? 1.0 : -1.0);
  float radius = 3.8 + aSeed.y * 9.8;
  float y = 0.8 + mod(aSeed.z * 11.5 + uTime * (0.07 + aSeed.w * 0.06), 11.5);
  vec3 pos = vec3(
    cos(angle) * radius + sin(uTime * 0.4 + aSeed.z * 9.0) * 0.25,
    y,
    sin(angle) * radius + cos(uTime * 0.35 + aSeed.x * 7.0) * 0.25
  );
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (1.1 + aSeed.w * 1.8) * uPixelRatio * 42.0 / max(-mv.z, 1.0);
  float fadeY = smoothstep(0.8, 2.2, y) * (1.0 - smoothstep(9.8, 12.3, y));
  float twinkle = 0.55 + 0.45 * sin(uTime * (0.9 + aSeed.w * 1.1) + aSeed.x * 20.0);
  vAlpha = fadeY * twinkle * (0.14 + 0.16 * (1.0 - (radius - 3.8) / 9.8));
}
`;

export const DUST_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uBurn;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = (1.0 - smoothstep(0.05, 0.5, d)) * vAlpha;
  vec3 colour = mix(vec3(0.62, 0.78, 1.0), vec3(1.0, 0.78, 0.48), uBurn);
  gl_FragColor = vec4(colour * a, a);
}
`;
