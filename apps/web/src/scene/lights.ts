/**
 * The hall's light: cold fire from the Goblet, warm candlelight from above, a thread of moonlight
 * from the windows behind, and a little of each bouncing round the stone.
 *
 * The fire's light is a point light with a twin: a spot light of exactly opposite strength at the
 * same place, aimed straight down. Inside its cone the two cancel, which is the shadow the bowl
 * itself casts — the pedestal and the floor beneath it sit in a soft-edged pool of shade, lit only
 * by the Age Line and the candles — with no shadow map to render.
 */
import {
  BackSide,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  type Material,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  PointLight,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SpotLight,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { CANDLE_CLUSTERS } from './candleField';
import { firelightColour } from './firelight';
import { WORLD_RIM_Y } from './resolveThrow';
import type { Frame } from './sceneParts';

/** The fire's light comes from the middle of the flame, well above the rim. */
const FLAME_LIGHT_HEIGHT = WORLD_RIM_Y + 3.0;
const FLAME_CANDELA = 300;
/** The bowl's shadow: full shade within ~12° of straight down, fading out by 36°. */
const SHADE_ANGLE = (36 * Math.PI) / 180;
const SHADE_PENUMBRA = 0.66;
const CANDLE_CANDELA = 45;

const CANDLE_COLOUR = new Color(1.0, 0.6, 0.27);
const MOON_COLOUR = new Color(0.5, 0.66, 1.0);
const SKY_COOL = new Color(0.2, 0.17, 0.14);
const SKY_WARM = new Color(0.34, 0.2, 0.11);
const BOUNCE_REST = new Color(0.07, 0.15, 0.4);

/**
 * A dim image of the hall for gold and polished stone to reflect: the fire overhead, the three
 * candle clusters, and dark stone everywhere else. The caller owns the render target.
 */
export const createEnvironment = (renderer: WebGLRenderer): WebGLRenderTarget => {
  const scene = new Scene();
  const meshes: Mesh[] = [];
  const add = (mesh: Mesh): Mesh => {
    meshes.push(mesh);
    scene.add(mesh);
    return mesh;
  };
  add(
    new Mesh(
      new SphereGeometry(10, 32, 16),
      new ShaderMaterial({
        side: BackSide,
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            float up = vDir.y * 0.5 + 0.5;
            vec3 colour = mix(vec3(0.012, 0.02, 0.05), vec3(0.02, 0.028, 0.06), smoothstep(0.3, 0.6, up));
            colour = mix(colour, vec3(0.006, 0.008, 0.016), smoothstep(0.62, 1.0, up));
            gl_FragColor = vec4(colour, 1.0);
          }
        `,
      }),
    ),
  );
  const fire = add(
    new Mesh(
      new SphereGeometry(1.5, 16, 8),
      new MeshBasicMaterial({ color: new Color(0.5, 1.5, 4.2) }),
    ),
  );
  fire.position.set(0, 6.2, 0.6);
  for (const cluster of CANDLE_CLUSTERS) {
    const glow = add(
      new Mesh(
        new SphereGeometry(0.85, 12, 8),
        new MeshBasicMaterial({ color: new Color(3.2, 1.7, 0.6) }),
      ),
    );
    glow.position.set(Math.sin(cluster.azimuth) * 7.4, 4.4, Math.cos(cluster.azimuth) * 7.4);
  }
  const generator = new PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.04);
  generator.dispose();
  for (const mesh of meshes) {
    mesh.geometry.dispose();
    (mesh.material as Material).dispose();
  }
  return target;
};

export type Lights = {
  readonly group: Group;
  readonly update: (frame: Frame) => void;
};

export const createLights = (): Lights => {
  const group = new Group();

  const flame = new PointLight(0xffffff, FLAME_CANDELA, 0, 2);
  flame.position.set(0, FLAME_LIGHT_HEIGHT, 0);
  const shade = new SpotLight(0xffffff, -FLAME_CANDELA, 0, SHADE_ANGLE, SHADE_PENUMBRA, 2);
  shade.position.copy(flame.position);
  shade.target.position.set(0, 0, 0);

  const candles = CANDLE_CLUSTERS.map(cluster => {
    const light = new PointLight(CANDLE_COLOUR, CANDLE_CANDELA, 0, 2);
    light.position.set(
      Math.sin(cluster.azimuth) * cluster.radius,
      cluster.height,
      Math.cos(cluster.azimuth) * cluster.radius,
    );
    return light;
  });

  // Moonlight through the windows behind the Goblet: a cold rim on every silhouette.
  const moon = new DirectionalLight(MOON_COLOUR, 0.2);
  moon.position.set(-9, 15, -13);

  const hemisphere = new HemisphereLight(SKY_COOL, BOUNCE_REST, 0.3);

  group.add(flame, shade, shade.target, ...candles, moon, moon.target, hemisphere);

  const bounce = new Color();
  return {
    group,
    update: frame => {
      const { burn, ignite, awake, flicker } = frame;
      const candela =
        FLAME_CANDELA * (1 + burn * 0.85 + ignite * 0.9) * flicker * (0.45 + 0.55 * awake);
      firelightColour(flame.color, burn);
      flame.intensity = candela;
      shade.color.copy(flame.color);
      shade.intensity = -candela;

      // The candle lights come up behind the ripple that wakes the candles themselves.
      const woken = Math.min(1, Math.max(0, awake * 1.6 - 0.45));
      for (const candle of candles) {
        candle.intensity = CANDLE_CANDELA * woken * frame.candlelight * (0.94 + 0.06 * flicker);
      }

      hemisphere.color.copy(SKY_COOL).lerp(SKY_WARM, burn);
      firelightColour(bounce, burn);
      hemisphere.groundColor.copy(BOUNCE_REST).lerp(bounce.multiplyScalar(0.34), burn);
    },
  };
};
