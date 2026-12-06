import { describe, expect, it } from 'vitest';
import type { StateStorage } from 'zustand/middleware';
import { MISS_LINES } from '../copy';
import type { AimArc } from '../scene/resolveThrow';
import {
  createGobletStore,
  DRAFT_STORAGE_KEY,
  initialStageFor,
  safeSessionStorage,
} from './gobletStore';

const memoryStorage = (): StateStorage & { readonly data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: name => data.get(name) ?? null,
    setItem: (name, value) => {
      data.set(name, value);
    },
    removeItem: name => {
      data.delete(name);
    },
  };
};

const arc: AimArc = {
  start: { x: 0, y: 0 },
  control: { x: 1, y: -1 },
  end: { x: 2, y: 0 },
  locked: false,
};

describe('gobletStore', () => {
  it('starts with a blank application: nothing pre-filled or pre-selected', () => {
    const { draft } = createGobletStore(memoryStorage(), 1440).getState();
    expect(draft.salaryRaw).toBe('');
    expect(draft.arrangement).toBe('');
    expect(draft.pitch).toBe('');
    expect(draft.isRealJob).toBe(false);
    expect(draft.submissionId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('opens on the form on desktop and on the arrival hall on mobile', () => {
    expect(initialStageFor(1440)).toBe('form');
    expect(initialStageFor(900)).toBe('form');
    expect(initialStageFor(375)).toBe('arrival');
    expect(initialStageFor(undefined)).toBe('arrival');
  });

  it('persists only the draft to session storage', () => {
    const storage = memoryStorage();
    const store = createGobletStore(storage, 1440);
    store.getState().setField('company', 'Hogwarts School');
    store.getState().fold();
    const saved = JSON.parse(storage.data.get(DRAFT_STORAGE_KEY) ?? '{}');
    expect(saved.state).toEqual({ draft: store.getState().draft });
    expect(saved.state.stage).toBeUndefined();

    const restored = createGobletStore(storage, 1440);
    expect(restored.getState().draft.company).toBe('Hogwarts School');
    expect(restored.getState().stage).toBe('form');
  });

  it('ignores a corrupt saved draft', () => {
    const storage = memoryStorage();
    storage.data.set(DRAFT_STORAGE_KEY, JSON.stringify({ state: { draft: { email: 3 } } }));
    expect(createGobletStore(storage, 1440).getState().draft.email).toBe('');
  });

  it('survives storage that throws', () => {
    const throwing = safeSessionStorage(() => {
      throw new Error('SecurityError');
    });
    const store = createGobletStore(throwing, 1440);
    store.getState().setField('role', 'Dark lord');
    expect(store.getState().draft.role).toBe('Dark lord');
  });

  it('tracks misses and clears them on a successful submission', () => {
    const store = createGobletStore(memoryStorage(), 1440);
    store.getState().recordMiss({ index: 2, line: MISS_LINES[2] }, arc);
    store.getState().recordMiss({ index: 4, line: MISS_LINES[4] }, arc);
    expect(store.getState().missCount).toBe(2);
    expect(store.getState().lastMissIndex).toBe(4);
    store.getState().submitSucceeded('head@hogwarts.example');
    expect(store.getState().stage).toBe('receipt');
    expect(store.getState().missCount).toBe(0);
    expect(store.getState().receiptEmail).toBe('head@hogwarts.example');
  });

  it('keeps the draft when a submission fails', () => {
    const store = createGobletStore(memoryStorage(), 1440);
    store.getState().setField('pitch', 'Draughty castle, excellent owls.');
    store.getState().beginBurning();
    store.getState().submitFailed('server');
    expect(store.getState().stage).toBe('throw');
    expect(store.getState().draft.pitch).toBe('Draughty castle, excellent owls.');
    store.getState().submitFailed('invalid', { field: 'email', message: 'Enter your email.' });
    expect(store.getState().stage).toBe('form');
  });

  it('writes another application with a fresh submission id', () => {
    const store = createGobletStore(memoryStorage(), 1440);
    const before = store.getState().draft.submissionId;
    store.getState().setField('email', 'head@hogwarts.example');
    store.getState().submitSucceeded('head@hogwarts.example');
    store.getState().writeAnother();
    expect(store.getState().draft.email).toBe('');
    expect(store.getState().draft.submissionId).not.toBe(before);
    expect(store.getState().stage).toBe('form');
  });
});
