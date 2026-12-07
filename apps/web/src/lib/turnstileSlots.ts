/**
 * Where the single Turnstile widget should appear. The widget's iframe must never move in the DOM
 * (moving it reloads the challenge), so a fixed host floats over whichever slot is registered.
 */
export type SlotName = 'overlay' | 'sponsor' | 'form';

const slots = new Map<SlotName, HTMLElement>();
const listeners = new Set<() => void>();
let snapshot: HTMLElement | undefined;

const recompute = () => {
  const next = slots.get('overlay') ?? slots.get('sponsor') ?? slots.get('form');
  if (next !== snapshot) {
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  }
};

export const registerSlot = (name: SlotName, element: HTMLElement | null): void => {
  if (element === null) {
    slots.delete(name);
  } else {
    slots.set(name, element);
  }
  recompute();
};

export const subscribeSlot = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getActiveSlot = (): HTMLElement | undefined => snapshot;
