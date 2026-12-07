import { describe, expect, it } from 'vitest';
import {
  hallRendererFor,
  initialHallRenderer,
  isDeferredWorkDue,
  shouldShowPoster,
} from './hallRenderer';

describe('initialHallRenderer', () => {
  it('starts loading the 3D hall', () => {
    expect(initialHallRenderer(false)).toBe('loading');
  });

  it('goes straight to the poster under reduced motion, never flashing the loading shell', () => {
    expect(initialHallRenderer(true)).toBe('fallback');
  });
});

describe('hallRendererFor', () => {
  it('falls back whenever WebGL becomes unusable', () => {
    expect(hallRendererFor('loading', false)).toBe('fallback');
    expect(hallRendererFor('webgl', false)).toBe('fallback');
    expect(hallRendererFor('fallback', false)).toBe('fallback');
  });

  it('loads the 3D hall again when reduced motion is switched off mid-visit', () => {
    expect(hallRendererFor('fallback', true)).toBe('loading');
  });

  it('leaves a loading or live hall alone', () => {
    expect(hallRendererFor('loading', true)).toBe('loading');
    expect(hallRendererFor('webgl', true)).toBe('webgl');
  });
});

describe('isDeferredWorkDue', () => {
  it('waits while the hall loads on arrival', () => {
    expect(isDeferredWorkDue('loading', 'arrival')).toBe(false);
  });

  it('starts once the hall has settled either way', () => {
    expect(isDeferredWorkDue('webgl', 'arrival')).toBe(true);
    expect(isDeferredWorkDue('fallback', 'arrival')).toBe(true);
  });

  it('starts at once if the visitor opens the application mid-load', () => {
    expect(isDeferredWorkDue('loading', 'form')).toBe(true);
    expect(isDeferredWorkDue('loading', 'receipt')).toBe(true);
  });
});

describe('shouldShowPoster', () => {
  it('hides the poster while loading on arrival so the shell ember leads into 3D', () => {
    expect(shouldShowPoster('loading', 'arrival')).toBe(false);
  });

  it('shows the aligned poster if the visitor leaves arrival before WebGL is ready', () => {
    expect(shouldShowPoster('loading', 'form')).toBe(true);
    expect(shouldShowPoster('loading', 'throw')).toBe(true);
  });

  it('always shows the poster in fallback and never once WebGL is live', () => {
    expect(shouldShowPoster('fallback', 'arrival')).toBe(true);
    expect(shouldShowPoster('fallback', 'throw')).toBe(true);
    expect(shouldShowPoster('webgl', 'arrival')).toBe(false);
    expect(shouldShowPoster('webgl', 'throw')).toBe(false);
  });
});
