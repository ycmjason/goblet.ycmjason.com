import type { Stage } from '../store/gobletStore';

/**
 * Which picture of the Great Hall is on screen. `loading` is the hall shell in `index.html` (a dark
 * hall with the Goblet's ember breathing) while the 3D hall downloads and compiles; `webgl` is the
 * live 3D hall; `fallback` is the static 2D poster, kept under reduced motion and whenever WebGL is
 * refused or lost.
 */
export type HallRenderer = 'loading' | 'webgl' | 'fallback';

/** Reduced motion never loads the 3D hall, so it goes straight to the poster. */
export const initialHallRenderer = (reducedMotion: boolean): HallRenderer =>
  reducedMotion ? 'fallback' : 'loading';

/** Follows WebGL becoming usable or unusable mid-visit (reduced motion toggled, context lost). */
export const hallRendererFor = (current: HallRenderer, useWebgl: boolean): HallRenderer => {
  if (!useWebgl) {
    return 'fallback';
  }
  return current === 'fallback' ? 'loading' : current;
};

/**
 * Work the first view does not need (the later stages' chunks, the Turnstile widget, analytics)
 * waits until the hall has settled, or until the visitor has already moved on from arrival.
 */
export const isDeferredWorkDue = (renderer: HallRenderer, stage: Stage): boolean =>
  renderer !== 'loading' || stage !== 'arrival';

/**
 * Shows the static 2D poster whenever WebGL is unavailable, and also if the visitor has already
 * left `arrival` while WebGL is still loading (so the form/throw lane always has a stage-aligned
 * Goblet target instead of the arrival-only shell ember).
 */
export const shouldShowPoster = (renderer: HallRenderer, stage: Stage): boolean =>
  renderer === 'fallback' || (renderer === 'loading' && stage !== 'arrival');
