/**
 * The Goblet: a hand-hewn wooden cup with a gilt rune band and beaded gold rings, standing on a
 * fluted stone drum. Its bowl is charred black inside, firelight spills over its lip, the Age
 * Line lights its pedestal from below, and its runes hold a slow light of their own.
 *
 * Also builds what makes it interactive: the cup-only silhouette outline shown on hover, and the
 * generous invisible raycast proxy.
 */
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  CircleGeometry,
  Color,
  CylinderGeometry,
  FrontSide,
  Group,
  InstancedMesh,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoBlending,
  Object3D,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import goldUrl from '../assets/gold.webp';
import { CANDLE_CLUSTERS } from './candleField';
import { firelightColour } from './firelight';
import { FIRE_PALETTE, UV_VERTEX } from './glsl';
import { DENSE, RUNE_BAND, radiusAt } from './gobletProfile';
import { WORLD_RIM_Y } from './resolveThrow';
import type { BuildContext, Frame } from './sceneParts';

/** World units are sketch units / 100. The floor is `y = 0`. */
const RIM_Y = WORLD_RIM_Y;
const UNIT = 0.01;
const CUP_SEGMENTS = 156;
const FACETS = 13;

/** Smooth, seam-safe pseudo-noise around the cup (integer angular frequencies). */
const carveNoise = (theta: number, y: number): number =>
  0.5 * Math.sin(3 * theta + 1.7 * y) * Math.cos(5 * theta - 2.3 * y) +
  0.3 * Math.sin(7 * theta + 4.1 * y + 1.3) +
  0.2 * Math.cos(11 * theta - 3.3 * y + 0.4);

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

/** How much light each part of the outside of the cup keeps, by sketch depth below the rim. */
const outerShade = (depth: number): number => {
  if (depth < 150) {
    return 1;
  }
  // The underside of the bowl, the knops and the stem sit in the bowl's own shade.
  if (depth < 316) {
    return 0.66;
  }
  return 0.82;
};

const buildCup = (): LatheGeometry => {
  const outer: Vector2[] = [new Vector2(0.001, RIM_Y - 358 * UNIT)];
  const shades: number[] = [0.82];
  for (let i = DENSE.length - 1; i >= 0; i -= 1) {
    const point = DENSE[i];
    if (point !== undefined) {
      outer.push(new Vector2(point[1] * UNIT, RIM_Y - point[0] * UNIT));
      shades.push(outerShade(point[0]));
    }
  }
  // Rounded lip, then down the inside of the bowl: soot-black from centuries of fire.
  const lip = [
    new Vector2(0.995, RIM_Y + 0.012),
    new Vector2(0.975, RIM_Y + 0.02),
    new Vector2(0.95, RIM_Y + 0.008),
  ];
  shades.push(0.62, 0.4, 0.26);
  const inner: Vector2[] = [];
  for (let depth = 6; depth <= 150; depth += 8) {
    const wall = 0.055 + depth * 0.00012;
    inner.push(new Vector2(Math.max(radiusAt(depth) * UNIT - wall, 0.05), RIM_Y - depth * UNIT));
    shades.push(0.16);
  }
  inner.push(new Vector2(0.001, RIM_Y - 1.62));
  shades.push(0.1);
  const profile = [...outer, ...lip, ...inner];
  const geometry = new LatheGeometry(profile, CUP_SEGMENTS);
  applyCarving(geometry);
  geometry.computeVertexNormals();
  weldLatheSeamNormals(geometry, profile.length, CUP_SEGMENTS);

  const colours = new Float32Array((CUP_SEGMENTS + 1) * profile.length * 3);
  for (let s = 0; s <= CUP_SEGMENTS; s += 1) {
    for (let r = 0; r < profile.length; r += 1) {
      colours.fill(shades[r] ?? 1, (s * profile.length + r) * 3, (s * profile.length + r) * 3 + 3);
    }
  }
  geometry.setAttribute('color', new BufferAttribute(colours, 3));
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

  for (let i = DENSE.length - 1; i >= 0; i -= 1) {
    const point = DENSE[i];
    if (point !== undefined) {
      const depth = point[0];
      profile.push(new Vector2(point[1] * UNIT, RIM_Y - depth * UNIT));
      // Taper cleanly to zero where the foot meets the stone pedestal so extrusion never flares downward.
      fades.push(depth <= 340 ? 1 : Math.max(0, (358 - depth) / 18));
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

/** Slightly generous invisible hit proxy wrapping the carved cup, its mouth and the flame body. */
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
    // Tapers up the dense body of the idle flame, so tapping the blue fire counts too.
    new Vector2(1.06, RIM_Y + 0.35),
    new Vector2(0.62, RIM_Y + 1.15),
    new Vector2(0.28, RIM_Y + 1.65),
    new Vector2(0.01, RIM_Y + 1.8),
  ];
  return new LatheGeometry(points, 28);
};

/** The band the runes are carved into; `scale` lifts a shell just clear of the wood. */
const buildRuneBand = (scale: number): LatheGeometry => {
  const points: Vector2[] = [];
  for (let depth = RUNE_BAND[1]; depth >= RUNE_BAND[0]; depth -= 2) {
    points.push(new Vector2(radiusAt(depth) * UNIT * scale, RIM_Y - depth * UNIT));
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

type HearthUniforms = {
  readonly uHearthColour: { value: Color };
  readonly uLipGlow: { value: number };
  readonly uAgeGlow: { value: number };
  readonly uCandleGlow: { value: number };
};

/** Unit vectors from the middle of the Goblet towards each candle cluster, as GLSL literals. */
const CANDLE_DIRECTIONS = CANDLE_CLUSTERS.map(cluster => {
  const direction = new Vector3(
    Math.sin(cluster.azimuth) * cluster.radius,
    cluster.height - 4.5,
    Math.cos(cluster.azimuth) * cluster.radius,
  ).normalize();
  return `vec3(${direction.x.toFixed(4)}, ${direction.y.toFixed(4)}, ${direction.z.toFixed(4)})`;
});

/**
 * Teaches a standard material the lights no lamp in the scene can give it: firelight spilling
 * over the lip of the cup, the Age Line's ring of light climbing the pedestal from the floor, and
 * the candle clusters as a warm key on the Goblet alone (the hall's own candle lights are far too
 * faint to model it). All three are tinted by the surface's own albedo, so they read as light on
 * wood, stone and gilt rather than paint.
 */
const litByHearth = <T extends MeshStandardMaterial>(material: T, uniforms: HearthUniforms): T => {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vHearthPos;\nvarying vec3 vHearthNormal;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHearthPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vHearthNormal = mat3(modelMatrix) * objectNormal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uHearthColour;
        uniform float uLipGlow;
        uniform float uAgeGlow;
        uniform float uCandleGlow;
        varying vec3 vHearthPos;
        varying vec3 vHearthNormal;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          vec3 hearthNormal = normalize(vHearthNormal);
          float lip = exp(-max(${RIM_Y.toFixed(3)} + 0.02 - vHearthPos.y, 0.0) / 0.3);
          lip *= step(vHearthPos.y, ${RIM_Y.toFixed(3)} + 0.06);
          float rise = 1.0 / (1.0 + pow(max(vHearthPos.y, 0.0) / 0.85, 2.0));
          float fromBelow = clamp(0.62 - 0.38 * hearthNormal.y, 0.0, 1.0);
          totalEmissiveRadiance += diffuseColor.rgb * uHearthColour *
            (uLipGlow * lip + uAgeGlow * rise * fromBelow);
          float candles = 0.0;
          ${CANDLE_DIRECTIONS.map(
            direction =>
              `candles += pow(max(dot(hearthNormal, ${direction}) * 0.62 + 0.38, 0.0), 2.0);`,
          ).join('\n          ')}
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.6, 0.27) * uCandleGlow * candles;
        }`,
      );
  };
  return material;
};

const RUNE_GLOW_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tGlow;
uniform float uTime;
uniform float uBurn;
uniform float uLevel;
uniform float uAwake;
varying vec2 vUv;
${FIRE_PALETTE}
void main() {
  float mask = texture2D(tGlow, vUv).r;
  // A slow breath of light travels round the band; on waking, the runes catch one after another.
  float wave = 0.5 + 0.5 * sin(vUv.x * 12.5663706 - uTime * 0.85);
  float pulse = 0.3 + 0.7 * wave * wave;
  float woken = smoothstep(0.0, 0.14, uAwake * 1.16 - vUv.x);
  vec3 colour = mix(fireBody(uBurn), fireCore(uBurn), mask * 0.65);
  gl_FragColor = vec4(colour * mask * pulse * woken * uLevel, 1.0);
}
`;

/** Inverted-hull extruded vertex shader for the game-style cup silhouette outline glow. */
const CUP_OUTLINE_VERTEX = /* glsl */ `
attribute float aTipFade;
uniform float uThickness;
uniform float uOutline;
uniform float uGrowBase;
uniform float uGrowSlope;
varying float vHeight;
varying float vFade;
varying vec3 vNormalWorld;
varying vec3 vViewDir;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  float dist = length(cameraPosition - worldPos.xyz);
  float distScale = clamp(dist / 16.5, 0.52, 1.55);
  float level = clamp(uOutline, 0.0, 1.66);
  float grow = uThickness * distScale * (uGrowBase + uGrowSlope * level) * aTipFade;
  vec3 extruded = position + normalize(normal) * grow;
  vec4 extrudedWorld = modelMatrix * vec4(extruded, 1.0);
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - extrudedWorld.xyz);
  vHeight = clamp((position.y - 2.24) / 3.58, 0.0, 1.0);
  vFade = aTipFade;
  gl_Position = projectionMatrix * viewMatrix * extrudedWorld;
}
`;

const CUP_OUTLINE_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uOutline;
uniform float uOpacity;
uniform float uPower;
uniform float uFeather;
uniform float uTime;
varying float vHeight;
varying float vFade;
varying vec3 vNormalWorld;
varying vec3 vViewDir;
void main() {
  // Keep strong chromatic separation so HDR bloom stays rich gilt-to-sapphire instead of clipping white.
  vec3 gilt = vec3(1.48, 0.86, 0.18);
  vec3 flameTint = vec3(0.24, 0.84, 1.88);
  float shimmer = 0.9 + 0.14 * sin(vHeight * 9.0 - uTime * 3.0);
  vec3 colour = mix(gilt, flameTint, smoothstep(0.55, 1.0, vHeight) * 0.62) * shimmer;
  float level = clamp(uOutline, 0.0, 1.66);
  float energy = pow(level, uPower);
  float ndotv = clamp(abs(dot(normalize(vNormalWorld), normalize(vViewDir))), 0.0, 1.0);
  float edge = mix(1.0, smoothstep(0.03, 0.46, ndotv), uFeather);
  float boost = 0.48 + 0.54 * energy;
  float alpha = clamp(energy * uOpacity * vFade * edge, 0.0, 1.0);
  if (alpha <= 0.002) {
    discard;
  }
  gl_FragColor = vec4(colour * boost * alpha, alpha);
}
`;

/** Subtle additive Fresnel rim sheen hugging the carved cup edges whenever the outline glows. */
const CUP_FRESNEL_VERTEX = /* glsl */ `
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

const CUP_FRESNEL_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uOutline;
uniform float uTime;
varying vec3 vNormalWorld;
varying vec3 vViewDir;
varying float vHeight;
void main() {
  float ndotv = clamp(abs(dot(normalize(vNormalWorld), normalize(vViewDir))), 0.0, 1.0);
  float rim = pow(1.0 - ndotv, 2.5);
  float shimmer = 0.92 + 0.14 * sin(vHeight * 8.5 - uTime * 2.6);
  vec3 gilt = vec3(1.36, 0.78, 0.16);
  vec3 flameTint = vec3(0.22, 0.78, 1.72);
  vec3 colour = mix(gilt, flameTint, smoothstep(0.55, 1.0, vHeight) * 0.62) * shimmer;
  float level = clamp(uOutline, 0.0, 1.66);
  float energy = pow(level, 1.25);
  float boost = 0.5 + 0.45 * level;
  float alpha = clamp(rim * energy * 0.42, 0.0, 1.0);
  gl_FragColor = vec4(colour * boost * alpha, alpha);
}
`;

export type Goblet = {
  readonly group: Group;
  /** Invisible, generous raycast target wrapping the cup and its mouth. */
  readonly hitProxy: Mesh;
  /** `outline` is the eased hover / idle silhouette glow, `0..1.66` (above `1` blooms). */
  readonly update: (frame: Frame, outline: number) => void;
};

export const createGoblet = ({ track, textures }: BuildContext): Goblet => {
  const { wood, runes, stone: stoneMap } = textures;
  const goldTexture = track(new TextureLoader().load(goldUrl));
  goldTexture.colorSpace = SRGBColorSpace;

  const hearth: HearthUniforms = {
    uHearthColour: { value: new Color() },
    uLipGlow: { value: 0 },
    uAgeGlow: { value: 0 },
    uCandleGlow: { value: 0 },
  };

  const woodMaterial = track(
    litByHearth(
      new MeshStandardMaterial({
        color: new Color(1.0, 0.94, 0.86),
        map: wood?.map ?? null,
        bumpMap: wood?.bump ?? null,
        bumpScale: 2.6,
        roughness: 0.62,
        metalness: 0.0,
        vertexColors: true,
      }),
      hearth,
    ),
  );
  const runeMaterial = track(
    new MeshStandardMaterial({
      map: runes?.map ?? null,
      emissiveMap: runes?.map ?? null,
      emissive: new Color(0.5, 0.34, 0.1),
      emissiveIntensity: 0.3,
      roughness: 0.42,
      metalness: 0.55,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const goldMaterial = track(
    litByHearth(
      new MeshStandardMaterial({
        color: 0xd9b25f,
        map: goldTexture,
        metalness: 0.9,
        roughness: 0.32,
      }),
      hearth,
    ),
  );
  const stoneMaterial = track(
    litByHearth(
      new MeshStandardMaterial({
        color: new Color(0.25, 0.28, 0.36),
        map: stoneMap ?? null,
        roughness: 0.86,
        metalness: 0.0,
      }),
      hearth,
    ),
  );

  const group = new Group();

  // --- The cup ----------------------------------------------------------------------------------
  const cup = new Mesh(track(buildCup()), woodMaterial);
  const band = new Mesh(track(buildRuneBand(1.008)), runeMaterial);
  group.add(cup, band);

  const runeUniforms = {
    tGlow: { value: runes?.glow ?? null },
    uTime: { value: 0 },
    uBurn: { value: 0 },
    uLevel: { value: 0 },
    uAwake: { value: 0 },
  };
  if (runes !== undefined) {
    const runeGlow = new Mesh(
      track(buildRuneBand(1.016)),
      track(
        new ShaderMaterial({
          vertexShader: UV_VERTEX,
          fragmentShader: RUNE_GLOW_FRAGMENT,
          uniforms: runeUniforms,
          transparent: true,
          depthWrite: false,
          blending: AdditiveBlending,
          premultipliedAlpha: true,
        }),
      ),
    );
    runeGlow.renderOrder = 3;
    group.add(runeGlow);
  }

  // Game-style cup-only silhouette outline glow (crisp inner hull + soft halo + subtle Fresnel rim).
  const outlineUniform = { value: 0 };
  const outlineTimeUniform = { value: 0 };
  const outlineGeo = track(buildCupOutlineGeometry());
  const outlineInner = new Mesh(
    outlineGeo,
    track(
      new ShaderMaterial({
        vertexShader: CUP_OUTLINE_VERTEX,
        fragmentShader: CUP_OUTLINE_FRAGMENT,
        uniforms: {
          uOutline: outlineUniform,
          uThickness: { value: 0.028 },
          uOpacity: { value: 0.86 },
          uPower: { value: 1.0 },
          uFeather: { value: 0.0 },
          uGrowBase: { value: 0.56 },
          uGrowSlope: { value: 0.36 },
          uTime: outlineTimeUniform,
        },
        side: BackSide,
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
      }),
    ),
  );
  const outlineHalo = new Mesh(
    outlineGeo,
    track(
      new ShaderMaterial({
        vertexShader: CUP_OUTLINE_VERTEX,
        fragmentShader: CUP_OUTLINE_FRAGMENT,
        uniforms: {
          uOutline: outlineUniform,
          uThickness: { value: 0.105 },
          uOpacity: { value: 0.46 },
          uPower: { value: 1.6 },
          uFeather: { value: 1.0 },
          uGrowBase: { value: 0.46 },
          uGrowSlope: { value: 0.44 },
          uTime: outlineTimeUniform,
        },
        side: BackSide,
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    ),
  );
  const outlineFresnel = new Mesh(
    outlineGeo,
    track(
      new ShaderMaterial({
        vertexShader: CUP_FRESNEL_VERTEX,
        fragmentShader: CUP_FRESNEL_FRAGMENT,
        uniforms: { uOutline: outlineUniform, uTime: outlineTimeUniform },
        side: FrontSide,
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        blending: AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    ),
  );
  outlineInner.renderOrder = 2;
  outlineHalo.renderOrder = 2;
  outlineFresnel.renderOrder = 3;
  const outlineMeshes = [outlineInner, outlineHalo, outlineFresnel];
  for (const mesh of outlineMeshes) {
    mesh.visible = false;
  }
  group.add(...outlineMeshes);

  const hitProxy = new Mesh(
    track(buildCupHitGeometry()),
    track(new MeshBasicMaterial({ visible: false })),
  );
  group.add(hitProxy);

  // Recessed dark bowl floor inside the cup so landed paper visibly plunges behind the front rim.
  const mouth = new Mesh(
    track(new CircleGeometry(0.89, 64)),
    track(new MeshBasicMaterial({ color: 0x010203, blending: NoBlending })),
  );
  mouth.rotation.x = -Math.PI / 2;
  mouth.position.y = RIM_Y - 0.52;
  group.add(mouth);

  // --- Gilt: the lip, two beaded rings on the knops, and a hairline round the foot ---------------
  const ring = (radius: number, tube: number, y: number, segments: number): Mesh => {
    const mesh = new Mesh(track(new TorusGeometry(radius, tube, 10, segments)), goldMaterial);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = y;
    return mesh;
  };
  group.add(ring(0.985, 0.016, RIM_Y + 0.012, CUP_SEGMENTS));
  group.add(ring(0.93, 0.012, RIM_Y - 346 * UNIT, 128));

  const BEADS_PER_ROW = 16;
  const knopDepths = [210, 270];
  const beads = new InstancedMesh(
    track(new SphereGeometry(0.024, 10, 8)),
    goldMaterial,
    knopDepths.length * BEADS_PER_ROW * 2,
  );
  const dummy = new Object3D();
  knopDepths.forEach((depth, knop) => {
    const radius = radiusAt(depth) * UNIT;
    const y = RIM_Y - depth * UNIT;
    group.add(ring(radius + 0.035, 0.022, y, 64));
    for (let i = 0; i < BEADS_PER_ROW; i += 1) {
      const angle = (i / BEADS_PER_ROW) * Math.PI * 2;
      [-0.05, 0.05].forEach((offset, row) => {
        dummy.position.set(
          Math.cos(angle) * (radius + 0.03),
          y + offset,
          Math.sin(angle) * (radius + 0.03),
        );
        dummy.updateMatrix();
        beads.setMatrixAt((knop * BEADS_PER_ROW + i) * 2 + row, dummy.matrix);
      });
    }
  });
  beads.instanceMatrix.needsUpdate = true;
  track(beads);
  group.add(beads);

  // --- Pedestal: a fluted stone drum between a stepped base and a capital -----------------------
  const stone = (geometry: CylinderGeometry, y: number): Mesh => {
    const mesh = new Mesh(track(geometry), stoneMaterial);
    mesh.position.y = y;
    return mesh;
  };
  group.add(
    stone(new CylinderGeometry(1.96, 1.98, 0.34, 128), 0.17),
    stone(new CylinderGeometry(1.6, 1.62, 0.28, 128), 0.48),
    stone(buildFlutedDrum(1.14, 1.34, 16), 0.62 + 0.67),
    stone(new CylinderGeometry(1.5, 1.46, 0.24, 128), 2.08),
  );
  for (const [radius, y, tube] of [
    [1.97, 0.34, 0.012],
    [1.61, 0.61, 0.014],
    [1.16, 0.78, 0.016],
    [1.16, 1.84, 0.018],
    [1.5, 2.2, 0.016],
  ] as const) {
    group.add(ring(radius, tube, y, 160));
  }

  return {
    group,
    hitProxy,
    update: (frame, outline) => {
      outlineUniform.value = outline;
      outlineTimeUniform.value = frame.time;
      const showOutline = outline > 0.004;
      for (const mesh of outlineMeshes) {
        mesh.visible = showOutline;
      }

      firelightColour(hearth.uHearthColour.value, frame.burn);
      hearth.uLipGlow.value = (2.6 + frame.burn * 2.2 + frame.ignite * 3.2) * frame.flicker;
      hearth.uAgeGlow.value =
        (0.75 + frame.burn * 0.7 + frame.ignite * 0.9) * (0.35 + 0.65 * frame.awake);
      const candlesWoken = Math.min(1, Math.max(0, frame.awake * 1.6 - 0.45));
      hearth.uCandleGlow.value = 0.5 * candlesWoken * frame.candlelight;

      runeUniforms.uTime.value = frame.time;
      runeUniforms.uBurn.value = frame.burn;
      runeUniforms.uAwake.value = frame.awake;
      runeUniforms.uLevel.value =
        (2.6 + frame.burn * 1.6 + frame.ignite * 2.4 + outline * 1.6) *
        (0.55 + 0.45 * frame.flicker);
    },
  };
};
