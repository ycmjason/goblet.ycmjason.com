/**
 * The small contract every part of the hall (chamber, candles, Goblet, flame, Age Line) is built
 * against, so `gobletEngine.ts` can stay an orchestrator: it owns the renderer, the camera rig and
 * the clock, and hands each part one `Frame` per tick.
 */
import type { PerspectiveCamera, Texture } from 'three';
import type { HallTextures } from './textures';

export type Disposable = { readonly dispose: () => void };

/** Registers a GPU resource to be freed when the engine is disposed. */
export type Track = <T extends Disposable>(item: T) => T;

export type SharedUniform = { value: number };

export type BuildContext = {
  readonly track: Track;
  /** Narrow viewports get lighter particle counts. */
  readonly compact: boolean;
  readonly textures: HallTextures;
  /** Device pixels per world unit at a view depth of 1, for sizing point sprites. */
  readonly pointScale: SharedUniform;
  /** The baked tiling noise the fire, mist and moonlight shaders read as `tNoise` (`noise.ts`). */
  readonly noise: { readonly value: Texture };
};

/** Everything a part animates from, recomputed once per frame by the engine. */
export type Frame = {
  readonly time: number;
  readonly dt: number;
  /** `0` is the cobalt flame at rest, `1` the crimson-gold blaze while an application burns. */
  readonly burn: number;
  /** A decaying `1 → 0` impulse: a landed paper, a click on the cup, or an idle flare. */
  readonly ignite: number;
  /** `0 → 1` once, as the hall wakes on arrival. */
  readonly awake: number;
  /** Shared firelight flicker, roughly `0.78..1.06`. */
  readonly flicker: number;
  /** Gently damped cup-outline attention fed to the flame, `0..0.65`. */
  readonly attention: number;
  /** Gold embers drifting after a submission, `0..1`. */
  readonly embers: number;
  /** How bright the candles burn: `1` at rest, guttering low whenever the Goblet blazes. */
  readonly candlelight: number;
  readonly camera: PerspectiveCamera;
};
