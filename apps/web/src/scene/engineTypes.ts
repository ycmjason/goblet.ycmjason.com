/**
 * The contract between React and the lazily loaded Three.js engine. Lives in its own module so
 * nothing on the critical path imports `three`.
 */
import type { HallLayout } from './layout';

export type EngineMode = 'idle' | 'aiming' | 'burning' | 'receipt';

export type GobletEngine = {
  readonly setMode: (mode: EngineMode) => void;
  /** Glides the rim to a new screen anchor (or snaps there with `immediate`). */
  readonly setLayout: (layout: HallLayout, immediate?: boolean) => void;
  /** Normalised pointer position (`-1..1`) for the faint parallax drift. */
  readonly setPointer: (x: number, y: number) => void;
  /** A landed application: a burst of sparks and a lick of flame. */
  readonly ignite: () => void;
  readonly resize: (width: number, height: number) => void;
  readonly dispose: () => void;
};

export type EngineOptions = {
  readonly width: number;
  readonly height: number;
  readonly layout: HallLayout;
  readonly mode: EngineMode;
  /** Called once if the GPU drops the context; the page then swaps to the static poster. */
  readonly onContextLost: () => void;
};

export type CreateGobletEngine = (
  canvas: HTMLCanvasElement,
  options: EngineOptions,
) => GobletEngine | undefined;
