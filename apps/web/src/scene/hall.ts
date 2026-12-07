/**
 * The Great Hall itself: a 12-bay Gothic stone chamber of lancet windows, clustered piers and
 * vault ribs around a flagstone floor, with a rune-inlaid medallion at its heart and slow motes
 * of dust hanging in the firelight. Everything here is backdrop: dark, quiet, and lit by the
 * Goblet rather than competing with it.
 */
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Path,
  PlaneGeometry,
  Points,
  QuadraticBezierCurve3,
  RingGeometry,
  ShaderMaterial,
  Shape,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { firelightColour } from './firelight';
import { FIRE_PALETTE, HASH, UV_VERTEX } from './glsl';
import { seeded } from './random';
import type { BuildContext, Frame } from './sceneParts';
import { MEDALLION_RADIUS } from './textures';

const CHAMBER_BAYS = 12;
export const CHAMBER_RADIUS = 23.0;
export const BAY_ANGLE = (Math.PI * 2) / CHAMBER_BAYS;
const BAY_WIDTH = 2 * CHAMBER_RADIUS * Math.tan(BAY_ANGLE / 2);
/** The lancet opening in every bay: half-width, and the heights of its sill, springing and apex. */
export const LANCET = {
  halfWidth: BAY_WIDTH * 0.275,
  sill: 3.2,
  spring: 12.8,
  apex: 18.6,
} as const;
const WALL_HEIGHT = 25.5;
const FLOOR_RADIUS = 68;

/** Leaded diamond quarries, moonlit from outside and catching a little firelight from within. */
const WINDOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uBurn;
uniform vec2 uSize;
${HASH}
${FIRE_PALETTE}
void main() {
  vec2 p = vUv * uSize;
  vec2 q = vec2(p.x + p.y * 0.6, p.x - p.y * 0.6) / 0.86;
  vec2 cell = floor(q);
  vec2 f = fract(q);
  float lead = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  float glass = 0.45 + 0.55 * smoothstep(0.02, 0.07, lead);
  float tint = hash21(cell);

  float y = vUv.y;
  float side = 1.0 - smoothstep(0.3, 0.5, abs(vUv.x - 0.5));
  vec3 night = mix(vec3(0.008, 0.012, 0.023), vec3(0.025, 0.036, 0.06), smoothstep(-0.25, 0.7, y));
  night *= (0.78 + 0.34 * tint) * (0.7 + 0.3 * side);
  // The odd quarry was blown from amber glass.
  night = mix(night, night * vec3(1.45, 1.05, 0.62), step(0.9, tint));
  vec3 colour = night * glass + vec3(0.0015, 0.002, 0.004) * (1.0 - glass);
  colour += fireBody(uBurn) * 0.007 * glass * (1.0 - y) * (0.6 + 0.4 * tint);
  gl_FragColor = vec4(colour, 1.0);
}
`;

const DUST_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uPointScale;
varying float vAlpha;
void main() {
  float turn = aSeed.y > 0.5 ? 1.0 : -1.0;
  float angle = aSeed.x * 6.2831853 + uTime * (0.015 + aSeed.w * 0.012) * turn;
  float radius = 3.4 + aSeed.y * 11.5;
  float y = 0.6 + mod(aSeed.z * 12.5 + uTime * (0.06 + aSeed.w * 0.07), 12.5);
  vec3 pos = vec3(
    cos(angle) * radius + sin(uTime * 0.4 + aSeed.z * 9.0) * 0.3,
    y,
    sin(angle) * radius + cos(uTime * 0.35 + aSeed.x * 7.0) * 0.3
  );
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(-mv.z, 1.0);
  gl_PointSize = max(1.0, (0.035 + aSeed.w * 0.05) * uPointScale / depth);
  float fadeY = smoothstep(0.6, 2.0, y) * (1.0 - smoothstep(10.5, 13.1, y));
  float twinkle = 0.45 + 0.55 * sin(uTime * (0.9 + aSeed.w * 1.3) + aSeed.x * 20.0);
  // Motes glow where the firelight reaches them and fade into the gloom by the walls.
  float lit = 1.0 - smoothstep(3.4, 14.9, radius) * 0.75;
  vAlpha = fadeY * twinkle * lit * smoothstep(2.0, 5.0, depth);
}
`;

const DUST_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uBurn;
varying float vAlpha;
${FIRE_PALETTE}
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = (1.0 - smoothstep(0.05, 0.5, d)) * vAlpha;
  gl_FragColor = vec4(mix(fireBody(uBurn), vec3(1.0), 0.35) * a * 0.55, 1.0);
}
`;

/** Merges same-material stonework into one geometry (one draw call) and frees the parts. */
const mergeStone = (parts: BufferGeometry[]): BufferGeometry => {
  const merged = mergeGeometries(parts);
  for (const part of parts) {
    part.dispose();
  }
  return merged;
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
  const { halfWidth: winHalf, sill: sillY, spring: springY, apex: apexY } = LANCET;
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

/** A wall bay or pier, with the outward direction it faces, for hiding the near side. */
export type RingSection = { readonly group: Group; readonly dx: number; readonly dz: number };

export type Hall = {
  readonly group: Group;
  readonly ringSections: readonly RingSection[];
  /** `inscription` is how brightly the medallion's runes are answering the fire. */
  readonly update: (frame: Frame, inscription: number) => void;
};

export const createHall = ({ track, compact, textures, pointScale }: BuildContext): Hall => {
  const { stone: stoneMap, flagstones, ashlar, medallion } = textures;

  const floorMaterial = track(
    new MeshStandardMaterial({
      color: new Color(0.4, 0.44, 0.56),
      map: flagstones?.map ?? null,
      bumpMap: flagstones?.bump ?? null,
      bumpScale: 0.12,
      roughnessMap: flagstones?.rough ?? null,
      roughness: flagstones === undefined ? 0.6 : 1,
      metalness: 0.0,
    }),
  );
  const medallionMaterial = track(
    new MeshStandardMaterial({
      color: new Color(0.6, 0.64, 0.76),
      map: medallion?.map ?? null,
      bumpMap: medallion?.bump ?? null,
      bumpScale: 0.16,
      roughnessMap: medallion?.surface ?? null,
      metalnessMap: medallion?.surface ?? null,
      emissiveMap: medallion?.glow ?? null,
      emissive: new Color(0, 0, 0),
      roughness: medallion === undefined ? 0.55 : 1,
      metalness: medallion === undefined ? 0 : 1,
    }),
  );
  // The walls and piers are diffuse-only: at their distance the soft highlight of rough stone is
  // too faint to see, and shading it for every light is not cheap. Their colours are a little
  // brighter and less blue than the stone itself, to stand in for the sheen that would add.
  const wallMaterial = track(
    new MeshLambertMaterial({
      color: new Color(0.471, 0.484, 0.541),
      map: ashlar?.map ?? null,
      bumpMap: ashlar?.bump ?? null,
      bumpScale: 0.2,
    }),
  );
  const pierMaterial = track(
    new MeshLambertMaterial({
      color: new Color(0.374, 0.383, 0.46),
      map: stoneMap ?? null,
    }),
  );
  const dimGiltMaterial = track(
    new MeshStandardMaterial({
      color: 0x8f7542,
      metalness: 0.78,
      roughness: 0.48,
    }),
  );

  const group = new Group();

  // --- Floor: flagstones out to the walls, with the inlaid medallion set flush at the centre ----
  const floor = new Mesh(
    track(new RingGeometry(MEDALLION_RADIUS, FLOOR_RADIUS, 96, 1)),
    floorMaterial,
  );
  floor.rotation.x = -Math.PI / 2;
  const medallionMesh = new Mesh(
    track(new CircleGeometry(MEDALLION_RADIUS, 96)),
    medallionMaterial,
  );
  medallionMesh.rotation.x = -Math.PI / 2;
  // The floor has the dearest shading in the hall and runs on under the walls and the Goblet, so
  // it is drawn after them: a GPU that shades in draw order then skips the parts they hide.
  floor.renderOrder = 1;
  medallionMesh.renderOrder = 1;
  group.add(floor, medallionMesh);

  // --- Walls, windows, piers and vault ribs -----------------------------------------------------
  const bayAngle = BAY_ANGLE;
  const bayWidth = BAY_WIDTH;
  const paneSize = new Vector2(bayWidth * 0.58, 16.0);
  const windowUniforms = { uBurn: { value: 0 }, uSize: { value: paneSize } };
  const windowMaterial = track(
    new ShaderMaterial({
      vertexShader: UV_VERTEX,
      fragmentShader: WINDOW_FRAGMENT,
      uniforms: windowUniforms,
    }),
  );
  const bayWallGeo = track(buildGothicBayWall(bayWidth, WALL_HEIGHT));
  const windowPaneGeo = track(new PlaneGeometry(paneSize.x, paneSize.y));

  // Everything else in a bay is the same dressed stone, so it is merged into one mesh per bay:
  // the sill and dado, and the mullions and transoms that give each arch its depth parallax.
  const frameZ = -CHAMBER_RADIUS - 0.92;
  const bayStoneGeo = track(
    mergeStone([
      new BoxGeometry(bayWidth * 0.64, 0.42, 1.65).translate(0, 3.15, -CHAMBER_RADIUS - 0.38),
      new BoxGeometry(bayWidth + 0.24, 0.28, 1.45).translate(0, 1.18, -CHAMBER_RADIUS - 0.36),
      ...[-bayWidth * 0.095, 0, bayWidth * 0.095].map(x =>
        new BoxGeometry(0.18, 15.6, 0.28).translate(x, 10.9, frameZ),
      ),
      ...[7.8, 12.6].map(y => new BoxGeometry(bayWidth * 0.56, 0.2, 0.28).translate(0, y, frameZ)),
    ]),
  );

  // Likewise each clustered pier: plinth, shaft, colonnettes, capital, and the vault rib above.
  const pierZ = -CHAMBER_RADIUS + 0.55;
  const ribCurve = new QuadraticBezierCurve3(
    new Vector3(0, 18.2, -CHAMBER_RADIUS + 0.8),
    new Vector3(0, 26.0, -CHAMBER_RADIUS * 0.56),
    new Vector3(0, 30.0, -5.2),
  );
  const pierStoneGeo = track(
    mergeStone([
      new CylinderGeometry(1.18, 1.36, 1.35, 8).translate(0, 0.675, pierZ),
      new CylinderGeometry(0.8, 0.86, 16.6, 12).translate(0, 9.6, pierZ),
      new CylinderGeometry(1.24, 0.84, 1.0, 8).translate(0, 18.1, pierZ),
      ...(
        [
          [0, 0.8],
          [-0.7, 0.44],
          [0.7, 0.44],
        ] as const
      ).map(([x, z]) => new CylinderGeometry(0.21, 0.22, 16.6, 8).translate(x, 9.6, pierZ + z)),
      new TubeGeometry(ribCurve, 18, 0.3, 6, false),
    ]),
  );
  const collarGeo = track(new TorusGeometry(0.86, 0.05, 6, 20));

  const ringSections: RingSection[] = [];
  for (let i = 0; i < CHAMBER_BAYS; i += 1) {
    const theta = i * bayAngle;
    const bay = new Group();
    bay.rotation.y = theta;
    const wall = new Mesh(bayWallGeo, wallMaterial);
    wall.position.set(0, 0, -CHAMBER_RADIUS - 1.1);
    const pane = new Mesh(windowPaneGeo, windowMaterial);
    pane.position.set(0, 11.1, -CHAMBER_RADIUS - 1.24);
    bay.add(wall, pane, new Mesh(bayStoneGeo, pierMaterial));
    group.add(bay);
    ringSections.push({ group: bay, dx: -Math.sin(theta), dz: -Math.cos(theta) });

    // A clustered stone pier on the corner between adjacent bays.
    const pierAngle = theta + bayAngle * 0.5;
    const pier = new Group();
    pier.rotation.y = pierAngle;
    const collar = new Mesh(collarGeo, dimGiltMaterial);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 17.5, pierZ);
    pier.add(new Mesh(pierStoneGeo, pierMaterial), collar);
    group.add(pier);
    ringSections.push({ group: pier, dx: -Math.sin(pierAngle), dz: -Math.cos(pierAngle) });
  }

  // The boss ring where the vault ribs meet, high overhead.
  const bossRing = new Mesh(track(new TorusGeometry(5.2, 0.42, 8, 36)), pierMaterial);
  bossRing.rotation.x = Math.PI / 2;
  bossRing.position.y = 30.0;
  group.add(bossRing);

  // --- Dust motes: slow parallax depth while orbiting -------------------------------------------
  const dustCount = compact ? 70 : 130;
  const dustGeo = track(new BufferGeometry());
  const dustSeeds = new Float32Array(dustCount * 4);
  const random = seeded(701);
  for (let i = 0; i < dustSeeds.length; i += 1) {
    dustSeeds[i] = random();
  }
  dustGeo.setAttribute('aSeed', new BufferAttribute(dustSeeds, 4));
  dustGeo.setAttribute('position', new BufferAttribute(new Float32Array(dustCount * 3), 3));
  const dustUniforms = { uTime: { value: 0 }, uBurn: { value: 0 }, uPointScale: pointScale };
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
        premultipliedAlpha: true,
      }),
    ),
  );
  dust.frustumCulled = false;
  dust.renderOrder = 2;
  group.add(dust);

  return {
    group,
    ringSections,
    update: (frame, inscription) => {
      firelightColour(medallionMaterial.emissive, frame.burn).multiplyScalar(inscription);
      windowUniforms.uBurn.value = frame.burn;
      dustUniforms.uTime.value = frame.time;
      dustUniforms.uBurn.value = frame.burn;
    },
  };
};
