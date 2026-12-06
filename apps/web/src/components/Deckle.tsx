import { createElement, type FormHTMLAttributes, useLayoutEffect, useRef } from 'react';

const seeded = (seed: number) => {
  let state = seed | 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** A rough-torn cotton-rag edge as a clip-path polygon (crisp at every size). */
export const deckledPolygon = (width: number, height: number, seed: number, amp: number) => {
  const random = seeded(seed);
  const step = 7;
  const points: string[] = [];
  for (let x = 0; x <= width; x += step) {
    points.push(`${x.toFixed(1)}px ${(random() * amp).toFixed(2)}px`);
  }
  for (let y = 0; y <= height; y += step) {
    points.push(`${(width - random() * amp).toFixed(2)}px ${y.toFixed(1)}px`);
  }
  for (let x = width; x >= 0; x -= step) {
    points.push(`${x.toFixed(1)}px ${(height - random() * amp).toFixed(2)}px`);
  }
  for (let y = height; y >= 0; y -= step) {
    points.push(`${(random() * amp).toFixed(2)}px ${y.toFixed(1)}px`);
  }
  return `polygon(${points.join(',')})`;
};

type DeckleProps = {
  readonly as?: 'div' | 'form' | 'section';
  readonly seed?: number;
  readonly amp?: number;
} & FormHTMLAttributes<HTMLElement>;

/** Cotton-rag paper with a deckled edge that re-tears itself to fit as the sheet resizes. */
export const Deckle = ({ as = 'div', seed = 31, amp = 1.8, className, ...rest }: DeckleProps) => {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const apply = () => {
      element.style.clipPath = deckledPolygon(element.offsetWidth, element.offsetHeight, seed, amp);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    return () => observer.disconnect();
  }, [seed, amp]);
  return createElement(as, { ...rest, ref, className: `paper on-paper ${className ?? ''}` });
};
