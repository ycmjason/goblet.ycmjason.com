/**
 * Ephemeral visit audio state. Kept out of `sessionStorage` so every fresh visit asks `Sound on?`
 * and captures a real user gesture before unlocking Web Audio playback.
 */
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

export type AudioState = {
  /** Whether the visitor has answered the entry `Sound on?` prompt during this visit. */
  readonly prompted: boolean;
  /** Whether the looping acapella background music is muted. */
  readonly bgmMuted: boolean;
  /** Whether the reactive fire and throw sound effects are muted. */
  readonly sfxMuted: boolean;
  /** Dismisses the entry prompt, turning both BGM and SFX on (`true`) or off (`false`). */
  readonly chooseSound: (enabled: boolean) => void;
  /** Toggles background music independently of fire SFX. */
  readonly toggleBgm: () => void;
  /** Toggles fire and throw sound effects independently of background music. */
  readonly toggleSfx: () => void;
};

export const createAudioStore = (): StoreApi<AudioState> =>
  createStore<AudioState>()(set => ({
    prompted: false,
    bgmMuted: true,
    sfxMuted: true,
    chooseSound: enabled =>
      set({
        prompted: true,
        bgmMuted: !enabled,
        sfxMuted: !enabled,
      }),
    toggleBgm: () =>
      set(state => ({
        prompted: true,
        bgmMuted: !state.bgmMuted,
      })),
    toggleSfx: () =>
      set(state => ({
        prompted: true,
        sfxMuted: !state.sfxMuted,
      })),
  }));

export const audioStore = createAudioStore();

export const useAudio = <T>(selector: (state: AudioState) => T): T =>
  useStore(audioStore, selector);
