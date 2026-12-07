/**
 * The lazily loaded Three.js Great Hall: a Gothic stone chamber hung with floating candles, and at
 * its heart the carved wooden Goblet, burning with cold blue fire inside the Age Line.
 *
 * This module is the orchestrator. It owns the renderer, the HDR post chain, the camera rig
 * (damped 360° orbit + wheel/pinch zoom in `arrival`, raycast hover/click, the glide into the
 * Paper-Toss lane), the clock, and the handful of numbers every part of the hall animates from
 * (`burn`, `ignite`, `awake`, ...). The hall itself is built by its neighbours: `hall.ts`,
 * `candles.ts`, `goblet.ts`, `flame.ts`, `ageLine.ts`, `lights.ts` and `paper.ts`.
 *
 * Plain TypeScript (no Effect): this is a render loop. `three` stays in its own chunk: the page
 * preloads it at low priority from the HTML and imports it as soon as the canvas mounts. The engine
 * is built synchronously, but the first frame waits until every shader has compiled in parallel in
 * the background (`onFirstFrame`), so the page never stalls on a first render.
 */
import {
  Color,
  FogExp2,
  MathUtils,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import paperUrl from '../assets/paper.webp';
import { createAgeLine } from './ageLine';
import { createCandles } from './candles';
import type { CreateGobletEngine, EngineMode, GobletEngine } from './engineTypes';
import { createFlame } from './flame';
import { createGoblet } from './goblet';
import { CHAMBER_RADIUS, createHall } from './hall';
import type { HallLayout } from './layout';
import { createEnvironment, createLights } from './lights';
import { createMoonlight } from './moonlight';
import { createNoiseTexture } from './noise';
import { createPaper, PAPER_WORLD_WIDTH } from './paper';
import { createPostFx, supportsHdrTargets } from './postfx';
import { createQualityGovernor, edgeSamplesFor, pixelRatioFor, qualityTiers } from './quality';
import { DEFAULT_LAUNCH_POS, type Vec3, WORLD_RIM_Y } from './resolveThrow';
import type { BuildContext, Disposable, Frame } from './sceneParts';
import { createHallTextures } from './textures';

/** World units are sketch units / 100. The floor is y = 0. */
const RIM_Y = WORLD_RIM_Y;
const BASE_FOV = 30;
const AIMING_FOV = 41;
const BURNING_FOV = 36;
/** Look down on the rim a little, so its ellipse reads cleanly (ry / rx = 0.22). */
const BASE_ELEVATION = Math.asin(0.22);
const AIMING_ELEVATION = 0.33;
const BURNING_ELEVATION = 0.26;
const MIN_ELEVATION = 0.06;
const MAX_ELEVATION = 0.95;
const MIN_DIST_SCALE = 0.55;
const MAX_DIST_SCALE = 1.65;
const CLICK_MAX_TRAVEL_PX = 8;
const INTERACT_MIN_TRAVEL_PX = 4;

/** The haze the far walls sink into: deep blue at rest, ember-brown while an application burns. */
const FOG_DENSITY = 0.0135;
const HAZE_REST = new Color(0.006, 0.011, 0.028);
const HAZE_BURNING = new Color(0.03, 0.012, 0.006);
const EXPOSURE = 1.0;
const BLOOM = 0.9;

/** Once woken, the hall comes alive over this long: flame, Age Line, runes, then candles. */
const AWAKE_DELAY_S = 0.25;
const AWAKE_DURATION_S = 2.8;
/** A sleeping hall is watched from a little further off; the camera leans in as it wakes. */
const ASLEEP_DISTANCE = 1.07;
/** Left alone, the fire gathers itself and flares every so often. */
const IDLE_FLARE_MIN_GAP_S = 7;
const IDLE_FLARE_MAX_GAP_S = 13;
/** While an application burns, rings of light keep rolling out across the floor. */
const BURNING_PULSE_GAP_S = 1.5;

const wrapAngle = (radians: number): number => {
  const twoPi = Math.PI * 2;
  return ((((radians + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
};

const FLAKE_LEVEL: Readonly<Record<EngineMode, number>> = {
  arrival: 0,
  idle: 0,
  aiming: 0,
  burning: 1,
  receipt: 0.3,
};

export const createGobletEngine: CreateGobletEngine = (canvas, options) => {
  let renderer: WebGLRenderer;
  try {
    // The hall renders into its own multisampled HDR buffer (see `postfx.ts`); the canvas only
    // receives the finished frame, so it needs neither edge samples nor a depth buffer of its own.
    renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      depth: false,
      stencil: false,
      alpha: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: true,
    });
  } catch {
    return undefined;
  }
  // The hall's light is authored in linear HDR. A GPU that cannot render it keeps the poster.
  if (!supportsHdrTargets(renderer)) {
    renderer.dispose();
    return undefined;
  }

  const disposables: Disposable[] = [];
  const track = <T extends Disposable>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const compact = options.width < 900;
  const pointScale = { value: 1 };
  const context: BuildContext = {
    track,
    compact,
    pointScale,
    noise: { value: createNoiseTexture(renderer, track) },
    textures: createHallTextures(
      track,
      Math.min(8, renderer.capabilities.getMaxAnisotropy()),
      paperUrl,
    ),
  };

  const scene = new Scene();
  // One colour for both: the haze the far walls sink into is also what lies beyond them.
  const fog = new FogExp2(HAZE_REST, FOG_DENSITY);
  scene.fog = fog;
  scene.background = fog.color;
  // Disposing the PMREM render target frees its texture, framebuffer, and renderbuffer.
  // Every lit material reflects this at full strength: three ignores a material's own
  // `envMapIntensity` when the environment comes from the scene (`scene.environmentIntensity`
  // is the one dial), so dim a reflection through the material's roughness or colour instead.
  scene.environment = track(createEnvironment(renderer)).texture;

  const camera = new PerspectiveCamera(BASE_FOV, options.width / options.height, 0.5, 140);
  const postfx = createPostFx(renderer, track);

  const lights = createLights();
  const hall = createHall(context);
  const candles = createCandles(context);
  const moonlight = createMoonlight(context);
  const goblet = createGoblet(context);
  const flame = createFlame(context);
  const ageLine = createAgeLine(context);
  const paper = createPaper(context);
  scene.add(
    lights.group,
    hall.group,
    moonlight.group,
    candles.group,
    goblet.group,
    ageLine.group,
    flame.group,
    paper.group,
  );

  // --- State ----------------------------------------------------------------------------------
  let width = options.width;
  let height = options.height;
  let mode: EngineMode = options.mode;
  const target = { ...options.layout };
  const current = { ...options.layout };
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

  // Orbit & zoom state (active in `arrival`, smoothly glides back to canonical angle elsewhere).
  let orbitAzimuth = 0;
  let orbitAzimuthGoal = 0;
  let orbitAzimuthVel = 0;
  let orbitElevation = BASE_ELEVATION;
  let orbitElevationGoal = BASE_ELEVATION;
  let orbitDistScale = 1;
  let orbitDistScaleGoal = 1;
  let arrivalSway = 1;
  let currentFov = mode === 'aiming' ? AIMING_FOV : BASE_FOV;
  let idleOutline = mode === 'arrival';
  let hovered = false;
  let interacted = false;

  // Pointer tracking for orbit drag, 2-finger pinch zoom, and click-vs-drag.
  const activePointers = new Map<number, { x: number; y: number }>();
  let dragging = false;
  let dragPointerId: number | undefined;
  let dragLastX = 0;
  let dragLastY = 0;
  let dragTravelPx = 0;
  let dragDownHit = false;
  let hadPinch = false;
  let lastPinchDist = 0;
  let windowListenersAttached = false;

  let burn = mode === 'burning' ? 1 : 0;
  let burnPulse = 0;
  let burnPulseHold = 0;
  let flakeLevel = 0;
  let embers = mode === 'receipt' ? 1 : 0;
  let ignite = 0;
  // Only a visitor arriving sees the hall wake; any later engine starts already awake. A dormant
  // hall waits for `wake()` (`wokenAt` is in seconds on the engine's clock).
  let awake = mode === 'arrival' ? 0 : 1;
  let wokenAt = options.dormant ? undefined : 0;
  // The outline holds a low rim while the hall sleeps, and pulses from `pulseEpoch` once awake.
  let outlineLevel = mode === 'arrival' ? 0.38 : 0;
  let pulseEpoch: number | undefined;
  let nextIdleFlare = awake >= 1 ? IDLE_FLARE_MIN_GAP_S : Number.POSITIVE_INFINITY;
  let nextBurningPulse = 0;
  let frame = 0;
  // Nothing renders until the shaders have compiled (`compiled`); the loop then runs while the tab
  // is visible (`running`). `lost` and `disposed` are final.
  let running = false;
  let compiled = false;
  let firstFrameShown = false;
  let lost = false;
  let disposed = false;
  const start = performance.now();
  let last = start;

  const tiers = qualityTiers(compact);
  const governor = createQualityGovernor({ tierCount: tiers.length });
  let tierIndex = 0;
  let pixelRatio = 1;
  let edgeSamples = 2;

  const cameraTarget = new Vector3(0, RIM_Y, 0);
  const raycaster = new Raycaster();
  const rayNdc = new Vector2();
  const bufferSize = new Vector2();
  const cupHitProxy = goblet.hitProxy;

  const wake = () => {
    wokenAt ??= (performance.now() - start) / 1000;
  };

  /** The fire gathers and flares, and a ring of light rolls out from the Age Line. */
  const flare = (power: number) => {
    ignite = Math.max(ignite, power);
    ageLine.pulse(power);
  };

  const syncCursor = () => {
    if (mode !== 'arrival') {
      canvas.style.cursor = '';
      return;
    }
    if (dragging) {
      canvas.style.cursor = 'grabbing';
      return;
    }
    canvas.style.cursor = hovered ? 'pointer' : 'grab';
  };

  const notifyInteract = () => {
    if (interacted || mode !== 'arrival') {
      return;
    }
    interacted = true;
    options.onInteract();
  };

  const hitTestCup = (clientX: number, clientY: number): boolean => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    rayNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    camera.updateMatrixWorld();
    raycaster.setFromCamera(rayNdc, camera);
    return raycaster.intersectObject(cupHitProxy, false).length > 0;
  };

  const pinchDistance = (): number => {
    const iter = activePointers.values();
    const first = iter.next().value;
    const second = iter.next().value;
    if (first === undefined || second === undefined) {
      return 0;
    }
    return Math.hypot(second.x - first.x, second.y - first.y);
  };

  const detachWindowOrbit = () => {
    if (!windowListenersAttached) {
      return;
    }
    windowListenersAttached = false;
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);
    window.removeEventListener('blur', onWindowBlur);
  };

  const clearOrbitPointers = () => {
    activePointers.clear();
    dragging = false;
    dragPointerId = undefined;
    hadPinch = false;
    lastPinchDist = 0;
    detachWindowOrbit();
    syncCursor();
  };

  const onWindowPointerMove = (event: PointerEvent) => {
    if (!activePointers.has(event.pointerId)) {
      return;
    }
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      finishOrbitPointer(event, false);
      return;
    }
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (activePointers.size >= 2) {
      const dist = pinchDistance();
      if (lastPinchDist > 8 && dist > 8) {
        const factor = lastPinchDist / dist;
        orbitDistScaleGoal = MathUtils.clamp(
          orbitDistScaleGoal * factor,
          MIN_DIST_SCALE,
          MAX_DIST_SCALE,
        );
        if (Math.abs(dist - lastPinchDist) > 1.5) {
          notifyInteract();
        }
      }
      lastPinchDist = dist;
      hadPinch = true;
      return;
    }

    if (dragPointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - dragLastX;
    const dy = event.clientY - dragLastY;
    dragLastX = event.clientX;
    dragLastY = event.clientY;
    dragTravelPx += Math.hypot(dx, dy);

    if (dragTravelPx >= INTERACT_MIN_TRAVEL_PX) {
      notifyInteract();
    }
    const sensitivity = Math.min(0.0085, 4.6 / Math.max(width, 420));
    const dAz = -dx * sensitivity;
    const dEl = dy * sensitivity * 0.72;
    orbitAzimuthGoal += dAz;
    orbitAzimuthVel = dAz * 26;
    orbitElevationGoal = MathUtils.clamp(orbitElevationGoal + dEl, MIN_ELEVATION, MAX_ELEVATION);
  };

  const finishOrbitPointer = (event: PointerEvent, cancelled: boolean) => {
    if (!activePointers.has(event.pointerId)) {
      return;
    }
    const wasPrimary = dragPointerId === event.pointerId;
    const wasClickCandidate =
      !cancelled &&
      wasPrimary &&
      !hadPinch &&
      activePointers.size === 1 &&
      dragTravelPx < CLICK_MAX_TRAVEL_PX &&
      mode === 'arrival';

    activePointers.delete(event.pointerId);
    if (activePointers.size < 2) {
      lastPinchDist = 0;
    }

    if (activePointers.size === 1) {
      const remaining = activePointers.entries().next().value;
      if (remaining !== undefined) {
        dragPointerId = remaining[0];
        dragLastX = remaining[1].x;
        dragLastY = remaining[1].y;
      }
      return;
    }

    const downHit = dragDownHit;
    const travel = dragTravelPx;
    dragging = false;
    dragPointerId = undefined;
    dragDownHit = false;
    hadPinch = false;
    detachWindowOrbit();

    if (
      wasClickCandidate &&
      (hitTestCup(event.clientX, event.clientY) || (downHit && travel < 6))
    ) {
      hovered = false;
      syncCursor();
      flare(0.5);
      options.onGobletClick();
      return;
    }

    if (event.pointerType === 'mouse' && mode === 'arrival') {
      hovered = hitTestCup(event.clientX, event.clientY);
    }
    syncCursor();
  };

  const onWindowPointerUp = (event: PointerEvent) => finishOrbitPointer(event, false);
  const onWindowPointerCancel = (event: PointerEvent) => finishOrbitPointer(event, true);
  const onWindowBlur = () => clearOrbitPointers();

  const onCanvasPointerDown = (event: PointerEvent) => {
    if (mode !== 'arrival') {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Window-level listeners still track the drag cleanly.
    }

    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!windowListenersAttached) {
      windowListenersAttached = true;
      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);
      window.addEventListener('blur', onWindowBlur);
    }

    if (activePointers.size === 1) {
      dragging = true;
      dragPointerId = event.pointerId;
      dragLastX = event.clientX;
      dragLastY = event.clientY;
      dragTravelPx = 0;
      hadPinch = false;
      orbitAzimuthVel = 0;
      dragDownHit = hitTestCup(event.clientX, event.clientY);
    } else if (activePointers.size === 2) {
      hadPinch = true;
      lastPinchDist = pinchDistance();
    }
    syncCursor();
  };

  const onCanvasPointerMove = (event: PointerEvent) => {
    if (mode !== 'arrival' || dragging || event.pointerType !== 'mouse') {
      return;
    }
    const hit = hitTestCup(event.clientX, event.clientY);
    if (hit !== hovered) {
      hovered = hit;
      syncCursor();
    }
  };

  const onCanvasPointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || dragging) {
      return;
    }
    if (hovered) {
      hovered = false;
      syncCursor();
    }
  };

  const onCanvasWheel = (event: WheelEvent) => {
    if (mode !== 'arrival') {
      return;
    }
    event.preventDefault();
    let delta = event.deltaY;
    if (event.deltaMode === 1) {
      delta = event.deltaY * 28;
    } else if (event.deltaMode === 2) {
      delta = event.deltaY * height;
    }
    orbitDistScaleGoal = MathUtils.clamp(
      orbitDistScaleGoal * Math.exp(delta * 0.0011),
      MIN_DIST_SCALE,
      MAX_DIST_SCALE,
    );
    notifyInteract();
  };

  const goalFovFor = (nextMode: EngineMode): number => {
    if (nextMode === 'aiming') {
      return AIMING_FOV;
    }
    if (nextMode === 'burning') {
      return BURNING_FOV;
    }
    return BASE_FOV;
  };

  const goalElevationFor = (nextMode: EngineMode): number => {
    if (nextMode === 'aiming') {
      return AIMING_ELEVATION;
    }
    if (nextMode === 'burning') {
      return BURNING_ELEVATION;
    }
    return BASE_ELEVATION;
  };

  const applyCamera = (layout: HallLayout, time: number) => {
    const pxPerUnit = layout.scale * 100;
    const baseDistance = height / (2 * Math.tan(MathUtils.degToRad(currentFov / 2)) * pxPerUnit);
    // A landed application punches the camera in a hair, then lets it breathe back out.
    const distance =
      baseDistance *
      orbitDistScale *
      (1 - 0.035 * ignite * ignite) *
      MathUtils.lerp(ASLEEP_DISTANCE, 1, awake);

    let ambientAz = 0;
    let ambientEl = 0;
    if (mode === 'arrival') {
      // A slow pendulum round the Goblet, so the candles and windows drift in parallax behind it.
      ambientAz = Math.sin(time * 0.13) * 0.05 * arrivalSway;
      ambientEl = Math.sin(time * 0.09) * 0.007 * arrivalSway;
    } else {
      const swayAz = mode === 'aiming' ? 0.012 : 0.04;
      const ptrAz = mode === 'aiming' ? 0.018 : 0.06;
      const ptrEl = mode === 'aiming' ? 0.009 : 0.022;
      ambientAz = Math.sin(time * 0.11) * swayAz + pointer.x * ptrAz;
      ambientEl = Math.sin(time * 0.07) * 0.006 - pointer.y * ptrEl;
    }

    const azimuth = orbitAzimuth + ambientAz;
    const elevation = MathUtils.clamp(orbitElevation + ambientEl, 0.03, 1.05);

    camera.fov = currentFov;
    camera.position.set(
      Math.sin(azimuth) * Math.cos(elevation) * distance,
      Math.max(0.85, RIM_Y + Math.sin(elevation) * distance),
      Math.cos(azimuth) * Math.cos(elevation) * distance,
    );
    camera.aspect = width / height;
    camera.lookAt(cameraTarget);
    camera.setViewOffset(
      width,
      height,
      width / 2 - layout.rimX,
      height / 2 - layout.rimY,
      width,
      height,
    );
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // Hide any chamber wall/pier behind the viewer when a tall viewport or max zoom-out places the
    // camera beyond the stone ring, so near-side mullions never pass in front of the Goblet.
    const camR = Math.hypot(camera.position.x, camera.position.z);
    const clipNear = camR > CHAMBER_RADIUS - 3.2;
    const invCamR = camR > 1e-4 ? 1 / camR : 0;
    const camUx = camera.position.x * invCamR;
    const camUz = camera.position.z * invCamR;
    for (const section of hall.ringSections) {
      section.group.visible = !clipNear || section.dx * camUx + section.dz * camUz < 0.25;
    }
  };

  const getThrowStartWorld = (screenX: number, screenY: number, paperWidthPx: number): Vec3 => {
    if (width <= 0 || height <= 0 || paperWidthPx <= 0) {
      return DEFAULT_LAUNCH_POS;
    }
    camera.updateMatrixWorld();
    const ndcX = (screenX / width) * 2 - 1;
    const ndcY = -(screenY / height) * 2 + 1;
    rayNdc.set(ndcX, ndcY);
    raycaster.setFromCamera(rayNdc, camera);

    // Distance along camera view axis where `PAPER_WORLD_WIDTH` projects to `paperWidthPx` CSS px.
    const halfTan = Math.tan(MathUtils.degToRad(camera.fov / 2));
    const viewDepth = (PAPER_WORLD_WIDTH * height) / (2 * halfTan * paperWidthPx);
    const camForward = new Vector3();
    camera.getWorldDirection(camForward);
    const cosAngle = Math.max(0.45, raycaster.ray.direction.dot(camForward));
    const rayDist = MathUtils.clamp(viewDepth / cosAngle, 3.2, camera.position.length() - 3.5);
    const point = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, rayDist);
    return {
      x: point.x,
      y: Math.max(1.2, point.y),
      z: Math.max(4.5, point.z),
    };
  };

  /** Sizes the canvas and every buffer for the viewport, within the current quality tier. */
  const resize = (nextWidth: number, nextHeight: number) => {
    width = Math.max(1, nextWidth);
    height = Math.max(1, nextHeight);
    const tier = tiers[tierIndex];
    if (tier !== undefined) {
      pixelRatio = pixelRatioFor(tier, width, height, window.devicePixelRatio || 1);
      edgeSamples = edgeSamplesFor(tier, pixelRatio);
      postfx.setBloomEnabled(tier.bloom);
    }
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(bufferSize);
    postfx.setSize(bufferSize.x, bufferSize.y, edgeSamples);
  };
  resize(width, height);

  const applyQuality = (nextTier: number) => {
    if (nextTier !== tierIndex) {
      tierIndex = nextTier;
      resize(width, height);
    }
  };

  const approach = (value: number, goal: number, rate: number, dt: number) =>
    value + (goal - value) * (1 - Math.exp(-rate * dt));

  const tick = () => {
    if (!running) {
      return;
    }
    frame = requestAnimationFrame(tick);
    const now = performance.now();
    const frameMs = now - last;
    const dt = Math.min(0.1, frameMs / 1000);
    last = now;
    const time = (now - start) / 1000;
    applyQuality(governor.sample(frameMs));

    current.rimX = approach(current.rimX, target.rimX, 3.8, dt);
    current.rimY = approach(current.rimY, target.rimY, 3.8, dt);
    current.scale = approach(current.scale, target.scale, 3.8, dt);
    pointer.x = approach(pointer.x, pointer.tx, 1.8, dt);
    pointer.y = approach(pointer.y, pointer.ty, 1.8, dt);
    currentFov = approach(currentFov, goalFovFor(mode), 3.6, dt);

    if (mode === 'arrival') {
      if (!dragging) {
        orbitAzimuthGoal += orbitAzimuthVel * dt;
        orbitAzimuthVel *= Math.exp(-5.4 * dt);
        if (Math.abs(orbitAzimuthVel) < 0.001) {
          orbitAzimuthVel = 0;
        }
      }
      orbitAzimuth = approach(orbitAzimuth, orbitAzimuthGoal, 9.5, dt);
      orbitElevation = approach(orbitElevation, orbitElevationGoal, 9.5, dt);
      orbitDistScale = approach(orbitDistScale, orbitDistScaleGoal, 8.5, dt);
    } else {
      orbitAzimuthVel = 0;
      orbitAzimuth = approach(orbitAzimuth, 0, 4.2, dt);
      orbitAzimuthGoal = orbitAzimuth;
      orbitElevation = approach(orbitElevation, goalElevationFor(mode), 3.8, dt);
      orbitElevationGoal = orbitElevation;
      orbitDistScale = approach(orbitDistScale, mode === 'burning' ? 0.94 : 1, 3.8, dt);
      orbitDistScaleGoal = orbitDistScale;
    }
    // The idle pendulum eases out while the visitor holds the orbit, and back in once they let go.
    const orbitIdle = !dragging && Math.abs(orbitAzimuthVel) < 0.02;
    arrivalSway = approach(arrivalSway, orbitIdle ? 1 : 0, orbitIdle ? 0.9 : 6, dt);

    // Practice-mode brief warm crimson-gold pulse that cools smoothly back to cobalt blue.
    if (burnPulseHold > 0) {
      burnPulseHold = Math.max(0, burnPulseHold - dt);
      burnPulse = approach(burnPulse, 1, 6.5, dt);
    } else if (burnPulse > 0.001) {
      burnPulse = approach(burnPulse, 0, 2.2, dt);
    } else {
      burnPulse = 0;
    }

    const burnGoal = Math.max(mode === 'burning' ? 1 : 0, burnPulse);
    burn = approach(burn, burnGoal, burnGoal > burn ? 3.8 : 1.35, dt);
    const flakeGoal = Math.max(FLAKE_LEVEL[mode], burnPulse * 0.85);
    flakeLevel = approach(flakeLevel, flakeGoal, 2.2, dt);
    embers = approach(embers, mode === 'receipt' ? 1 : 0, 0.6, dt);
    ignite = approach(ignite, 0, 1.5, dt);

    if (awake < 1 && wokenAt !== undefined) {
      const p = MathUtils.clamp((time - wokenAt - AWAKE_DELAY_S) / AWAKE_DURATION_S, 0, 1);
      if (p > 0 && awake === 0) {
        // The first breath: a ring of light rolls out across the floor and the hall follows it.
        ageLine.pulse(0.7);
      }
      awake = p * p * (3 - 2 * p);
      if (awake >= 1) {
        nextIdleFlare = time + IDLE_FLARE_MIN_GAP_S;
      }
    }
    if (mode === 'burning') {
      if (time >= nextBurningPulse) {
        ageLine.pulse(0.6);
        nextBurningPulse = time + BURNING_PULSE_GAP_S;
      }
    } else if (awake >= 1 && time >= nextIdleFlare) {
      flare(mode === 'aiming' ? 0.2 : 0.34);
      nextIdleFlare =
        time + IDLE_FLARE_MIN_GAP_S + Math.random() * (IDLE_FLARE_MAX_GAP_S - IDLE_FLARE_MIN_GAP_S);
    }

    // Cup-only silhouette outline glow in `arrival`: a rhythmic asymmetric pulse (brisk swell, slow
    // decay, C¹-smooth) so the Goblet reads immediately as clickable, surging brightly on hover.
    // While the hall sleeps it only holds a calm low rim.
    if (mode === 'arrival' && awake >= 1) {
      pulseEpoch ??= time;
    }
    let outlineGoal = 0;
    if (mode === 'arrival') {
      if (hovered) {
        outlineGoal = 1.54 + 0.12 * Math.sin(time * 5.0);
      } else if (idleOutline) {
        if (awake < 1) {
          outlineGoal = 0.38 + 0.2 * awake;
        } else {
          const period = 2.1;
          const riseFrac = 0.24; // ~0.50s brisk luminous swell, ~1.60s slow glowing decay
          const elapsed = Math.max(0, time - (pulseEpoch ?? time));
          const phase = (elapsed % period) / period;
          const pulse =
            phase < riseFrac
              ? 0.5 - 0.5 * Math.cos((phase / riseFrac) * Math.PI)
              : (0.5 + 0.5 * Math.cos(((phase - riseFrac) / (1 - riseFrac)) * Math.PI)) ** 1.5;
          outlineGoal = 0.58 + 0.84 * pulse; // always-visible gold floor -> blooming HDR crest
        }
      }
    }
    outlineLevel = approach(outlineLevel, outlineGoal, outlineGoal > outlineLevel ? 11 : 8.5, dt);

    applyCamera(current, time);
    pointScale.value = (height * pixelRatio) / (2 * Math.tan(MathUtils.degToRad(currentFov / 2)));

    const flicker =
      0.86 +
      Math.sin(time * 13.1) * 0.05 +
      Math.sin(time * 7.3 + 1.2) * 0.06 +
      Math.sin(time * 23.7) * 0.03;
    const frameState: Frame = {
      time,
      dt,
      burn,
      ignite,
      awake,
      flicker,
      // Derived continuously from eased `outlineLevel` so the flame neither pumps nor snaps on exit.
      attention: MathUtils.clamp(
        0.25 * Math.min(1, outlineLevel / 0.58) + Math.max(0, outlineLevel - 0.58) * 0.35,
        0,
        0.65,
      ),
      embers,
      candlelight: 1 - Math.min(1, burn * 0.9 + ignite * 0.45) * 0.8,
      camera,
    };
    lights.update(frameState);
    moonlight.update(frameState);
    candles.update(frameState, FOG_DENSITY);
    goblet.update(frameState, outlineLevel);
    flame.update(frameState, flakeLevel);
    ageLine.update(frameState);
    hall.update(frameState, ageLine.inscription());
    paper.update(now, burn);
    fog.color.copy(HAZE_REST).lerp(HAZE_BURNING, burn);

    postfx.render(scene, camera, {
      time,
      exposure: EXPOSURE,
      bloom: BLOOM * (1 + burn * 0.25 + ignite * 0.35),
      flash: ignite * ignite,
      warmth: burn,
    });
    if (!firstFrameShown) {
      firstFrameShown = true;
      options.onFirstFrame?.();
    }
  };

  const onVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      running = false;
      clearOrbitPointers();
      return;
    }
    if (compiled && !running && !lost && !disposed) {
      running = true;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    if (lost) {
      return;
    }
    lost = true;
    running = false;
    cancelAnimationFrame(frame);
    clearOrbitPointers();
    interruptCompile();
    options.onContextLost();
  };

  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  canvas.addEventListener('pointermove', onCanvasPointerMove);
  canvas.addEventListener('pointerleave', onCanvasPointerLeave);
  canvas.addEventListener('wheel', onCanvasWheel, { passive: false });
  canvas.addEventListener('webglcontextlost', onContextLost);
  document.addEventListener('visibilitychange', onVisibility);
  syncCursor();
  applyCamera(current, 0);

  // three polls each program every 10 ms until it links, and a lost context never answers, so a
  // context loss or `dispose()` settles the wait itself.
  let interruptCompile = () => {};
  const interrupted = new Promise<void>(resolve => {
    interruptCompile = resolve;
  });
  const startRendering = () => {
    if (disposed || lost) {
      return;
    }
    compiled = true;
    if (document.hidden) {
      // `onVisibility` starts the loop when the visitor comes back.
      return;
    }
    running = true;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  Promise.race([postfx.compileAsync(scene, camera), interrupted]).then(startRendering, () => {
    if (disposed || lost) {
      return;
    }
    lost = true;
    clearOrbitPointers();
    options.onContextLost();
  });

  const engine: GobletEngine = {
    setMode: next => {
      if (next === mode) {
        return;
      }
      if (mode === 'arrival' && next !== 'arrival') {
        clearOrbitPointers();
        hovered = false;
        // Re-entering `arrival` starts from the beginning of a swell.
        pulseEpoch = undefined;
        // Shortest angular path back to front-facing 0.
        orbitAzimuth = wrapAngle(orbitAzimuth);
        orbitAzimuthGoal = 0;
        // Nobody writes an application to a sleeping Goblet.
        wake();
      }
      if (next === 'arrival') {
        interacted = false;
        orbitElevationGoal = BASE_ELEVATION;
        orbitDistScaleGoal = 1;
      }
      mode = next;
      syncCursor();
    },
    setLayout: (layout, immediate = false) => {
      Object.assign(target, layout);
      if (immediate) {
        Object.assign(current, layout);
      }
    },
    setPointer: (x, y) => {
      pointer.tx = MathUtils.clamp(x, -1, 1);
      pointer.ty = MathUtils.clamp(y, -1, 1);
    },
    setIdleOutline: active => {
      idleOutline = active;
    },
    getThrowStartWorld,
    launchPaper: paper.launch,
    cancelPaper: paper.cancel,
    ignite: (warmPulse = false) => {
      flare(1);
      if (warmPulse) {
        burnPulse = Math.max(burnPulse, 0.35);
        burnPulseHold = 0.62;
      }
    },
    wake,
    resize,
    dispose: () => {
      disposed = true;
      running = false;
      interruptCompile();
      cancelAnimationFrame(frame);
      clearOrbitPointers();
      canvas.removeEventListener('pointerdown', onCanvasPointerDown);
      canvas.removeEventListener('pointermove', onCanvasPointerMove);
      canvas.removeEventListener('pointerleave', onCanvasPointerLeave);
      canvas.removeEventListener('wheel', onCanvasWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      document.removeEventListener('visibilitychange', onVisibility);
      for (const item of disposables) {
        item.dispose();
      }
      renderer.dispose();
    },
  };
  return engine;
};
