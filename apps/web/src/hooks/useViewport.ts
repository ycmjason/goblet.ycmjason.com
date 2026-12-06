import { useSyncExternalStore } from 'react';

export type Viewport = { readonly width: number; readonly height: number };

let snapshot: Viewport = { width: 1440, height: 900 };

const read = (): Viewport => {
  if (typeof window === 'undefined') {
    return snapshot;
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (snapshot.width !== width || snapshot.height !== height) {
    snapshot = { width, height };
  }
  return snapshot;
};

const subscribe = (onChange: () => void) => {
  window.addEventListener('resize', onChange);
  window.addEventListener('orientationchange', onChange);
  return () => {
    window.removeEventListener('resize', onChange);
    window.removeEventListener('orientationchange', onChange);
  };
};

/** The layout viewport in CSS pixels, stable between resizes. */
export const useViewport = (): Viewport => useSyncExternalStore(subscribe, read, () => snapshot);
