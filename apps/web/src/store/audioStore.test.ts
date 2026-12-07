import { describe, expect, it } from 'vitest';
import { createAudioStore } from './audioStore';

describe('audioStore', () => {
  it('starts unprompted with both BGM and SFX muted', () => {
    const store = createAudioStore();
    const state = store.getState();
    expect(state.prompted).toBe(false);
    expect(state.bgmMuted).toBe(true);
    expect(state.sfxMuted).toBe(true);
  });

  it('enables both channels when choosing Sound on', () => {
    const store = createAudioStore();
    store.getState().chooseSound(true);
    expect(store.getState()).toMatchObject({
      prompted: true,
      bgmMuted: false,
      sfxMuted: false,
    });
  });

  it('keeps both channels muted when choosing Sound off', () => {
    const store = createAudioStore();
    store.getState().chooseSound(false);
    expect(store.getState()).toMatchObject({
      prompted: true,
      bgmMuted: true,
      sfxMuted: true,
    });
  });

  it('toggles BGM and SFX independently', () => {
    const store = createAudioStore();
    store.getState().chooseSound(true);
    store.getState().toggleBgm();
    expect(store.getState()).toMatchObject({ bgmMuted: true, sfxMuted: false });
    store.getState().toggleSfx();
    expect(store.getState()).toMatchObject({ bgmMuted: true, sfxMuted: true });
    store.getState().toggleBgm();
    expect(store.getState()).toMatchObject({ bgmMuted: false, sfxMuted: true });
  });
});
