/**
 * The single client store. Persists only the application draft (and its idempotency
 * `submissionId`) to `sessionStorage`; stage, misses, and errors are ephemeral.
 */
import { useStore } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SubmitErrorKind } from '../copy';
import type { Draft, FieldName } from '../lib/validation';
import { DESKTOP_MIN_WIDTH, type HallStage } from '../scene/layout';
import type { AimArc, MissLine } from '../scene/resolveThrow';

export type Stage = HallStage;

export type EditableField = Exclude<keyof Draft, 'submissionId'>;

export type ServerFieldError = { readonly field: FieldName; readonly message: string };

export type GobletState = {
  readonly draft: Draft;
  readonly stage: Stage;
  readonly missCount: number;
  readonly lastMissLine: string | undefined;
  readonly lastMissIndex: number | undefined;
  readonly lastMissArc: AimArc | undefined;
  readonly submitError: SubmitErrorKind | undefined;
  readonly serverFieldError: ServerFieldError | undefined;
  readonly receiptEmail: string | undefined;
  /** A field to focus when the sheet next unfolds (e.g. `Your email` after a per-address limit). */
  readonly pendingFocus: FieldName | undefined;
  readonly setField: <K extends EditableField>(field: K, value: Draft[K]) => void;
  readonly setStage: (stage: Stage) => void;
  readonly fold: () => void;
  readonly unfold: (focus?: FieldName) => void;
  readonly clearPendingFocus: () => void;
  readonly recordMiss: (miss: MissLine, arc: AimArc) => void;
  readonly beginBurning: () => void;
  readonly submitSucceeded: (email: string) => void;
  readonly submitFailed: (kind: SubmitErrorKind, fieldError?: ServerFieldError) => void;
  readonly clearServerFieldError: () => void;
  readonly clearSubmitError: () => void;
  readonly writeAnother: () => void;
};

const randomUuid = (): string => {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** A blank application: nothing pre-filled, no arrangement chosen, real-job unticked. */
export const blankDraft = (): Draft => ({
  email: '',
  company: '',
  role: '',
  salaryRaw: '',
  arrangement: '',
  techStack: '',
  pitch: '',
  isRealJob: false,
  submissionId: randomUuid(),
});

export const initialStageFor = (viewportWidth: number | undefined): Stage =>
  viewportWidth !== undefined && viewportWidth >= DESKTOP_MIN_WIDTH ? 'form' : 'arrival';

const viewportWidth = (): number | undefined =>
  typeof window === 'undefined' ? undefined : window.innerWidth;

/** `sessionStorage`, or a no-op when it is missing or throws (SSR, private mode, quota). */
export const safeSessionStorage = (getStorage: () => Storage | undefined): StateStorage => ({
  getItem: name => {
    try {
      return getStorage()?.getItem(name) ?? null;
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      getStorage()?.setItem(name, value);
    } catch {
      // Storage full or forbidden: the draft simply lives in memory for this visit.
    }
  },
  removeItem: name => {
    try {
      getStorage()?.removeItem(name);
    } catch {
      // Ignore: nothing to clean up.
    }
  },
});

const browserSessionStorage = (): Storage | undefined =>
  typeof window === 'undefined' ? undefined : window.sessionStorage;

export const DRAFT_STORAGE_KEY = 'goblet:draft';

const isDraft = (value: unknown): value is Draft => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    ['email', 'company', 'role', 'salaryRaw', 'techStack', 'pitch', 'submissionId'].every(
      key => typeof record[key] === 'string',
    ) &&
    typeof record.isRealJob === 'boolean' &&
    ['', 'remote', 'hybrid', 'onsite'].includes(String(record.arrangement))
  );
};

const resetThrowState = {
  missCount: 0,
  lastMissLine: undefined,
  lastMissIndex: undefined,
  lastMissArc: undefined,
} as const;

export const createGobletStore = (
  storage: StateStorage = safeSessionStorage(browserSessionStorage),
  width: number | undefined = viewportWidth(),
): StoreApi<GobletState> =>
  createStore<GobletState>()(
    persist(
      set => ({
        draft: blankDraft(),
        stage: initialStageFor(width),
        ...resetThrowState,
        submitError: undefined,
        serverFieldError: undefined,
        receiptEmail: undefined,
        pendingFocus: undefined,
        setField: (field, value) => set(state => ({ draft: { ...state.draft, [field]: value } })),
        setStage: stage => set({ stage }),
        fold: () => set({ stage: 'throw', serverFieldError: undefined }),
        unfold: focus => set({ stage: 'form', pendingFocus: focus }),
        clearPendingFocus: () => set({ pendingFocus: undefined }),
        recordMiss: (miss, arc) =>
          set(state => ({
            missCount: state.missCount + 1,
            lastMissLine: miss.line,
            lastMissIndex: miss.index,
            lastMissArc: arc,
          })),
        beginBurning: () => set({ stage: 'burning', submitError: undefined }),
        submitSucceeded: email =>
          set({
            stage: 'receipt',
            receiptEmail: email,
            submitError: undefined,
            ...resetThrowState,
          }),
        submitFailed: (kind, fieldError) =>
          set({
            stage: kind === 'invalid' ? 'form' : 'throw',
            submitError: kind,
            serverFieldError: fieldError,
            pendingFocus: fieldError?.field,
          }),
        clearServerFieldError: () => set({ serverFieldError: undefined }),
        clearSubmitError: () => set({ submitError: undefined }),
        writeAnother: () =>
          set({
            draft: blankDraft(),
            stage: 'form',
            ...resetThrowState,
            submitError: undefined,
            serverFieldError: undefined,
            receiptEmail: undefined,
            pendingFocus: undefined,
          }),
      }),
      {
        name: DRAFT_STORAGE_KEY,
        version: 1,
        storage: createJSONStorage(() => storage),
        partialize: state => ({ draft: state.draft }),
        merge: (persisted, current) => {
          const draft = (persisted as { draft?: unknown } | undefined)?.draft;
          return isDraft(draft) ? { ...current, draft } : current;
        },
      },
    ),
  );

export const gobletStore = createGobletStore();

export const useGoblet = <T>(selector: (state: GobletState) => T): T =>
  useStore(gobletStore, selector);
