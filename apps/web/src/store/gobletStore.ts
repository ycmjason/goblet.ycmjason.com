/**
 * The single client store. Persists only the application draft (with its idempotency
 * `submissionId`, and whether that id has been sent) to `sessionStorage`; stage, misses, and
 * errors are ephemeral.
 *
 * `submissionId` rules: an identical payload retried after a network drop keeps its id (so the
 * server can de-duplicate), but any edit after an attempt, a successful submission, or a server
 * rejection of the id mints a fresh UUID — a spent id is never sent with different content.
 */
import { useStore } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SubmitErrorKind } from '../copy';
import type { Draft, FieldName } from '../lib/validation';
import type { HallStage } from '../scene/layout';
import type { MissFeedback } from '../scene/resolveThrow';

export type Stage = HallStage;

export type EditableField = Exclude<keyof Draft, 'submissionId'>;

export type ServerFieldError = { readonly field: FieldName; readonly message: string };

export type GobletState = {
  readonly draft: Draft;
  readonly stage: Stage;
  readonly practice: boolean;
  readonly practiceHits: number;
  readonly practiceStreak: number;
  readonly lastPracticeLine: string | undefined;
  readonly missCount: number;
  readonly lastMiss: MissFeedback | undefined;
  readonly lastMissKey: string | undefined;
  readonly submitError: SubmitErrorKind | undefined;
  readonly serverFieldError: ServerFieldError | undefined;
  readonly receiptEmail: string | undefined;
  /** A field to focus when the sheet next unfolds (e.g. `Your email` after a per-address limit). */
  readonly pendingFocus: FieldName | undefined;
  /** Whether `draft.submissionId` has already gone over the wire in `POST /api/apply`. */
  readonly submissionAttempted: boolean;
  readonly setField: <K extends EditableField>(field: K, value: Draft[K]) => void;
  readonly setStage: (stage: Stage) => void;
  readonly startPractice: () => void;
  readonly beginPracticeFolding: () => void;
  readonly exitPractice: (nextStage: 'arrival' | 'form') => void;
  readonly recordPracticeHit: (line: string) => void;
  readonly beginFolding: () => void;
  readonly fold: () => void;
  readonly unfold: (focus?: FieldName) => void;
  readonly clearPendingFocus: () => void;
  readonly recordMiss: (miss: MissFeedback) => void;
  readonly beginBurning: () => void;
  readonly submitSucceeded: (email: string) => void;
  readonly submitFailed: (kind: SubmitErrorKind, fieldError?: ServerFieldError) => void;
  readonly clearServerFieldError: () => void;
  readonly clearSubmitError: () => void;
  readonly markAttempted: () => void;
  readonly rotateSubmissionId: () => void;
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
  senderRole: '',
  role: '',
  salaryRaw: '',
  arrangement: '',
  jobSpecUrl: '',
  pitch: '',
  isRealJob: false,
  submissionId: randomUuid(),
});

export const initialStageFor = (_viewportWidth?: number): Stage => 'arrival';

/** Practice throws (hits + misses) after which the application CTA gently escalates even without a hit. */
export const PRACTICE_NUDGE_THROW_THRESHOLD = 5;

/**
 * Whether practice mode should escalate the bottom application control into a pulsing gilt nudge:
 * once the thrower has landed a shot or thrown at least `PRACTICE_NUDGE_THROW_THRESHOLD` times.
 */
export const shouldNudgePracticeApplication = (practiceHits: number, missCount: number): boolean =>
  practiceHits >= 1 || practiceHits + missCount >= PRACTICE_NUDGE_THROW_THRESHOLD;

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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_PATTERN.test(value);

const ARRANGEMENTS: readonly unknown[] = ['', 'remote', 'hybrid', 'onsite'];

/**
 * Strictly rebuilds a saved draft: every field must have the right type or the whole draft is
 * dropped; a missing or malformed `submissionId` is replaced with a fresh UUID.
 */
export const restoreDraft = (value: unknown): Draft | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const { email, company, senderRole, role, salaryRaw, jobSpecUrl, pitch, isRealJob, arrangement } =
    record;
  if (
    typeof email !== 'string' ||
    typeof company !== 'string' ||
    (senderRole !== undefined && typeof senderRole !== 'string') ||
    typeof role !== 'string' ||
    typeof salaryRaw !== 'string' ||
    (jobSpecUrl !== undefined && typeof jobSpecUrl !== 'string') ||
    typeof pitch !== 'string' ||
    typeof isRealJob !== 'boolean' ||
    !ARRANGEMENTS.includes(arrangement)
  ) {
    return undefined;
  }
  return {
    email,
    company,
    senderRole: senderRole ?? '',
    role,
    salaryRaw,
    jobSpecUrl: jobSpecUrl ?? '',
    pitch,
    isRealJob,
    arrangement: arrangement as Draft['arrangement'],
    submissionId: isUuid(record.submissionId) ? record.submissionId : randomUuid(),
  };
};

const resetThrowState = {
  missCount: 0,
  lastMiss: undefined,
  lastMissKey: undefined,
  practiceHits: 0,
  practiceStreak: 0,
  lastPracticeLine: undefined,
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
        practice: false,
        ...resetThrowState,
        submitError: undefined,
        serverFieldError: undefined,
        receiptEmail: undefined,
        pendingFocus: undefined,
        submissionAttempted: false,
        setField: (field, value) =>
          set(state => {
            if (state.draft[field] === value) {
              return {};
            }
            // An edit after an attempt is a different application: never reuse the spent id.
            const submissionId = state.submissionAttempted
              ? randomUuid()
              : state.draft.submissionId;
            return {
              draft: { ...state.draft, [field]: value, submissionId },
              submissionAttempted: false,
            };
          }),
        setStage: stage => set({ stage }),
        startPractice: () =>
          set({
            practice: true,
            stage: 'throw',
            submitError: undefined,
            ...resetThrowState,
          }),
        beginPracticeFolding: () =>
          set({
            practice: true,
            stage: 'folding',
            submitError: undefined,
            ...resetThrowState,
          }),
        exitPractice: nextStage =>
          set({
            practice: false,
            stage: nextStage,
            ...resetThrowState,
          }),
        recordPracticeHit: line =>
          set(state => ({
            practiceHits: state.practiceHits + 1,
            practiceStreak: state.practiceStreak + 1,
            lastPracticeLine: line,
            lastMiss: undefined,
          })),
        beginFolding: () =>
          set({
            practice: false,
            stage: 'folding',
            serverFieldError: undefined,
            practiceHits: 0,
            practiceStreak: 0,
            lastPracticeLine: undefined,
          }),
        fold: () =>
          set({
            practice: false,
            stage: 'throw',
            serverFieldError: undefined,
            practiceHits: 0,
            practiceStreak: 0,
            lastPracticeLine: undefined,
          }),
        unfold: focus => set({ practice: false, stage: 'form', pendingFocus: focus }),
        clearPendingFocus: () => set({ pendingFocus: undefined }),
        recordMiss: miss =>
          set(state => ({
            missCount: state.missCount + 1,
            lastMiss: miss,
            lastMissKey: miss.key,
            practiceStreak: 0,
            lastPracticeLine: undefined,
          })),
        beginBurning: () => set({ stage: 'burning', submitError: undefined }),
        submitSucceeded: email =>
          set({
            stage: 'receipt',
            receiptEmail: email,
            submitError: undefined,
            serverFieldError: undefined,
            // A reload on the receipt starts blank, with an id that has never been sent.
            draft: blankDraft(),
            submissionAttempted: false,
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
        markAttempted: () => set({ submissionAttempted: true }),
        rotateSubmissionId: () =>
          set(state => ({
            draft: { ...state.draft, submissionId: randomUuid() },
            submissionAttempted: false,
          })),
        writeAnother: () =>
          set({
            draft: blankDraft(),
            stage: 'form',
            practice: false,
            ...resetThrowState,
            submitError: undefined,
            serverFieldError: undefined,
            receiptEmail: undefined,
            pendingFocus: undefined,
            submissionAttempted: false,
          }),
      }),
      {
        name: DRAFT_STORAGE_KEY,
        version: 3,
        storage: createJSONStorage(() => storage),
        partialize: state => ({
          draft: state.draft,
          submissionAttempted: state.submissionAttempted,
        }),
        migrate: persisted => persisted,
        merge: (persisted, current) => {
          const saved = persisted as { draft?: unknown; submissionAttempted?: unknown } | undefined;
          const draft = restoreDraft(saved?.draft);
          if (draft === undefined) {
            return current;
          }
          const savedId = (saved?.draft as { submissionId?: unknown } | undefined)?.submissionId;
          const keptId = isUuid(savedId);
          return {
            ...current,
            draft,
            submissionAttempted: keptId && saved?.submissionAttempted === true,
          };
        },
      },
    ),
  );

export const gobletStore = createGobletStore();

export const useGoblet = <T>(selector: (state: GobletState) => T): T =>
  useStore(gobletStore, selector);
