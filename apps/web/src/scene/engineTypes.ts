/**
 * The contract between React and the lazily loaded Three.js engine. Lives in its own module so
 * nothing on the critical path imports `three`.
 */
import type { HallLayout } from './layout';
import type { ThrowTrajectory3D, Vec3 } from './resolveThrow';

export type EngineMode = 'arrival' | 'idle' | 'aiming' | 'burning' | 'receipt';

export type GobletEngine = {
  readonly setMode: (mode: EngineMode) => void;
  /** Glides the rim to a new screen anchor (or snaps there with `immediate`). */
  readonly setLayout: (layout: HallLayout, immediate?: boolean) => void;
  /** Normalised pointer position (`-1..1`) for the faint ambient drift outside arrival. */
  readonly setPointer: (x: number, y: number) => void;
  /** Drives the post-interaction mobile cup outline glow (`true` in coarse arrival after 3s). */
  readonly setIdleOutline: (active: boolean) => void;
  /** Unprojects a CSS-pixel release point to the world position matching `paperWidthPx`. */
  readonly getThrowStartWorld: (screenX: number, screenY: number, paperWidthPx: number) => Vec3;
  /** Launches the depth-occluded 3D quarter-folded paper along a pre-solved ballistic path. */
  readonly launchPaper: (
    trajectory: ThrowTrajectory3D,
    callbacks: {
      readonly onHitRim?: () => void;
      readonly onComplete: () => void;
    },
  ) => void;
  /** Cancels any active 3D paper flight (e.g. unfolding mid-throw). */
  readonly cancelPaper: () => void;
  /** A landed paper: a burst of sparks and a lick of flame (`warmPulse` flares gold-crimson briefly). */
  readonly ignite: (warmPulse?: boolean) => void;
  /** Wakes a hall created `dormant`: the fire swells, the Age Line draws itself, the candles light. */
  readonly wake: () => void;
  readonly resize: (width: number, height: number) => void;
  readonly dispose: () => void;
};

export type EngineOptions = {
  readonly width: number;
  readonly height: number;
  readonly layout: HallLayout;
  readonly mode: EngineMode;
  /** Start asleep (the Goblet smouldering in a dark hall) and stay so until `wake()` is called. */
  readonly dormant: boolean;
  /** Called when the visitor clicks/taps the Goblet cup in `arrival` (not an orbit drag/pinch). */
  readonly onGobletClick: () => void;
  /** Called when the visitor performs their first 3D orbit drag (`>= 4px`) or zoom/pinch. */
  readonly onInteract: () => void;
  /** Called once if the GPU drops the context; the page then swaps to the static poster. */
  readonly onContextLost: () => void;
  /**
   * Called once, right after the first frame is submitted to the canvas. Shaders compile in
   * parallel in the background first, so this may come a moment after `createGobletEngine` returns.
   */
  readonly onFirstFrame?: () => void;
};

export type CreateGobletEngine = (
  canvas: HTMLCanvasElement,
  options: EngineOptions,
) => GobletEngine | undefined;
