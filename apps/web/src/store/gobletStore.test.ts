import { describe, expect, it } from 'vitest';
import type { StateStorage } from 'zustand/middleware';
import { MISS_GRILL_TIERS } from '../copy';
import type { MissFeedback } from '../scene/resolveThrow';
import {
  createGobletStore,
  DRAFT_STORAGE_KEY,
  initialStageFor,
  isUuid,
  PRACTICE_NUDGE_THROW_THRESHOLD,
  restoreDraft,
  safeSessionStorage,
  shouldNudgePracticeApplication,
} from './gobletStore';

const sampleMiss = (tier: number, variant: 0 | 1 = 0): MissFeedback => {
  const entry = MISS_GRILL_TIERS[tier - 1] ?? MISS_GRILL_TIERS[0];
  return {
    key: `${entry.tier}-${variant}`,
    tier: entry.tier,
    severity: entry.tier <= 3 ? 'close' : 'brutal',
    rank: entry.rank,
    directionTag: 'SHORT',
    distanceLabel: '0.4m',
    line: entry.lines[variant],
  };
};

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

describe('gobletStore', () => {
  it('starts with a blank application: nothing pre-filled or pre-selected', () => {
    const { draft } = createGobletStore(memoryStorage(), 1440).getState();
    expect(draft.salaryRaw).toBe('');
    expect(draft.arrangement).toBe('');
    expect(draft.pitch).toBe('');
    expect(draft.isRealJob).toBe(false);
    expect(draft.submissionId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('opens on the arrival hall across both desktop and mobile viewports', () => {
    expect(initialStageFor(1440)).toBe('arrival');
    expect(initialStageFor(900)).toBe('arrival');
    expect(initialStageFor(375)).toBe('arrival');
    expect(initialStageFor(undefined)).toBe('arrival');
  });

  it('persists only the draft and its attempt flag to session storage', () => {
    const storage = memoryStorage();
    const store = createGobletStore(storage, 1440);
    store.getState().setField('company', 'Hogwarts School');
    store.getState().beginFolding();
    expect(store.getState().stage).toBe('folding');
    store.getState().fold();
    expect(store.getState().stage).toBe('throw');
    const saved = JSON.parse(storage.data.get(DRAFT_STORAGE_KEY) ?? '{}');
    expect(saved.state).toEqual({ draft: store.getState().draft, submissionAttempted: false });
    expect(saved.state.stage).toBeUndefined();

    const restored = createGobletStore(storage, 1440);
    expect(restored.getState().draft.company).toBe('Hogwarts School');
    expect(restored.getState().stage).toBe('arrival');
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

  it('tracks unbounded misses without forcing mercy and clears them on success', () => {
    const store = createGobletStore(memoryStorage(), 1440);
    for (let i = 0; i < 10; i += 1) {
      store.getState().recordMiss(sampleMiss((i % 12) + 1, (i % 2) as 0 | 1));
    }
    expect(store.getState().missCount).toBe(10);
    expect(store.getState().lastMissKey).toBe('10-1');
    expect(store.getState().lastMiss?.tier).toBe(10);
    expect(store.getState().stage).toBe('arrival');
    store.getState().submitSucceeded('head@hogwarts.example');
    expect(store.getState().stage).toBe('receipt');
    expect(store.getState().missCount).toBe(0);
    expect(store.getState().lastMiss).toBeUndefined();
    expect(store.getState().receiptEmail).toBe('head@hogwarts.example');
  });

  it('runs practice mode ephemerally without touching any saved draft or submissionId', () => {
    const storage = memoryStorage();
    const store = createGobletStore(storage, 1440);
    store.getState().setField('company', 'Hogwarts School');
    store.getState().setField('role', 'Potions master');
    const savedId = store.getState().draft.submissionId;

    store.getState().startPractice();
    expect(store.getState().practice).toBe(true);
    expect(store.getState().stage).toBe('throw');
    expect(store.getState().draft.company).toBe('Hogwarts School');
    expect(store.getState().draft.submissionId).toBe(savedId);

    store.getState().recordPracticeHit('Clean drop. Nothing sent.');
    store.getState().recordPracticeHit('Dead centre. Still no job attached.');
    expect(store.getState().practiceHits).toBe(2);
    expect(store.getState().practiceStreak).toBe(2);

    store.getState().recordMiss(sampleMiss(2, 0));
    expect(store.getState().practiceHits).toBe(2);
    expect(store.getState().practiceStreak).toBe(0);
    expect(store.getState().lastPracticeLine).toBeUndefined();
    expect(store.getState().lastMiss?.tier).toBe(2);

    const persisted = JSON.parse(storage.data.get(DRAFT_STORAGE_KEY) ?? '{}');
    expect(persisted.state.practice).toBeUndefined();
    expect(persisted.state.draft.submissionId).toBe(savedId);

    store.getState().fold();
    expect(store.getState().practice).toBe(false);
    expect(store.getState().practiceHits).toBe(0);

    store.getState().beginPracticeFolding();
    expect(store.getState().practice).toBe(true);
    expect(store.getState().stage).toBe('folding');
    expect(store.getState().draft.role).toBe('Potions master');
    expect(store.getState().draft.submissionId).toBe(savedId);

    store.getState().unfold();
    expect(store.getState().practice).toBe(false);
    expect(store.getState().stage).toBe('form');

    store.getState().beginPracticeFolding();
    store.getState().startPractice();
    expect(store.getState().practice).toBe(true);
    expect(store.getState().stage).toBe('throw');
    store.getState().exitPractice('form');
    expect(store.getState().practice).toBe(false);
    expect(store.getState().stage).toBe('form');
    expect(store.getState().draft.role).toBe('Potions master');
    expect(store.getState().draft.submissionId).toBe(savedId);
  });

  it('nudges practice throwers toward the application after a first hit or five throws', () => {
    expect(PRACTICE_NUDGE_THROW_THRESHOLD).toBe(5);
    expect(shouldNudgePracticeApplication(0, 0)).toBe(false);
    expect(shouldNudgePracticeApplication(0, 4)).toBe(false);
    expect(shouldNudgePracticeApplication(0, 5)).toBe(true);
    expect(shouldNudgePracticeApplication(1, 0)).toBe(true);
    expect(shouldNudgePracticeApplication(2, 4)).toBe(true);

    const store = createGobletStore(memoryStorage(), 1440);
    store.getState().startPractice();
    for (let i = 0; i < 4; i += 1) {
      store.getState().recordMiss(sampleMiss(3, (i % 2) as 0 | 1));
    }
    expect(
      shouldNudgePracticeApplication(store.getState().practiceHits, store.getState().missCount),
    ).toBe(false);

    store.getState().recordMiss(sampleMiss(4, 0));
    expect(
      shouldNudgePracticeApplication(store.getState().practiceHits, store.getState().missCount),
    ).toBe(true);

    store.getState().exitPractice('form');
    store.getState().startPractice();
    expect(
      shouldNudgePracticeApplication(store.getState().practiceHits, store.getState().missCount),
    ).toBe(false);

    store.getState().recordPracticeHit('Clean drop. Nothing sent.');
    expect(
      shouldNudgePracticeApplication(store.getState().practiceHits, store.getState().missCount),
    ).toBe(true);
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

  it('clears the saved draft and mints a fresh id once the application is received', () => {
    const storage = memoryStorage();
    const store = createGobletStore(storage, 1440);
    store.getState().setField('email', 'head@hogwarts.example');
    store.getState().markAttempted();
    const spent = store.getState().draft.submissionId;
    store.getState().submitSucceeded('head@hogwarts.example');
    const { draft } = store.getState();
    expect(draft.email).toBe('');
    expect(draft.submissionId).not.toBe(spent);
    expect(isUuid(draft.submissionId)).toBe(true);
    expect(store.getState().submissionAttempted).toBe(false);

    // A reload on the receipt starts blank with the new, unsent id.
    const reloaded = createGobletStore(storage, 1440).getState();
    expect(reloaded.draft.email).toBe('');
    expect(reloaded.draft.submissionId).toBe(draft.submissionId);
  });

  it('keeps the id for an identical retry but rotates it on any edit after an attempt', () => {
    const store = createGobletStore(memoryStorage(), 1440);
    store.getState().setField('company', 'Hogwarts School');
    const original = store.getState().draft.submissionId;
    expect(store.getState().draft.submissionId).toBe(original);

    store.getState().markAttempted();
    store.getState().submitFailed('timeout');
    store.getState().markAttempted();
    expect(store.getState().draft.submissionId).toBe(original);

    store.getState().setField('company', 'Hogwarts School');
    expect(store.getState().draft.submissionId).toBe(original);

    store.getState().setField('company', 'Durmstrang Institute');
    const rotated = store.getState().draft.submissionId;
    expect(rotated).not.toBe(original);
    expect(store.getState().submissionAttempted).toBe(false);

    store.getState().setField('role', 'Potions master');
    expect(store.getState().draft.submissionId).toBe(rotated);
  });

  it('remembers an attempt across a reload, so an edit after reloading still rotates', () => {
    const storage = memoryStorage();
    const store = createGobletStore(storage, 1440);
    store.getState().setField('pitch', 'Excellent owls.');
    store.getState().markAttempted();
    const restored = createGobletStore(storage, 1440);
    expect(restored.getState().submissionAttempted).toBe(true);
    const before = restored.getState().draft.submissionId;
    restored.getState().setField('pitch', 'Excellent owls, draughty halls.');
    expect(restored.getState().draft.submissionId).not.toBe(before);
  });

  it('rotates the id on request (server refused it) without touching the draft', () => {
    const store = createGobletStore(memoryStorage(), 1440);
    store.getState().setField('role', 'Dark lord');
    store.getState().markAttempted();
    const before = store.getState().draft.submissionId;
    store.getState().rotateSubmissionId();
    expect(store.getState().draft.submissionId).not.toBe(before);
    expect(store.getState().draft.role).toBe('Dark lord');
    expect(store.getState().submissionAttempted).toBe(false);
  });

  it('regenerates a malformed saved submission id but keeps the rest of the draft', () => {
    const storage = memoryStorage();
    const saved = {
      email: 'head@hogwarts.example',
      company: 'Hogwarts School',
      senderRole: 'CEO',
      role: 'Caretaker',
      salaryRaw: '40,000',
      arrangement: 'onsite',
      jobSpecUrl: 'https://hogwarts.example/caretaker',
      pitch: 'Mrs Norris approves.',
      isRealJob: true,
      submissionId: 'not-a-uuid',
    };
    storage.data.set(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ state: { draft: saved, submissionAttempted: true }, version: 3 }),
    );
    const { draft, submissionAttempted } = createGobletStore(storage, 1440).getState();
    expect(draft.company).toBe('Hogwarts School');
    expect(draft.senderRole).toBe('CEO');
    expect(draft.jobSpecUrl).toBe('https://hogwarts.example/caretaker');
    expect(isUuid(draft.submissionId)).toBe(true);
    expect(submissionAttempted).toBe(false);
  });

  it('migrates a v2 draft without senderRole or jobSpecUrl gracefully', () => {
    const legacy = {
      email: 'a@b.example',
      company: 'C',
      role: 'R',
      salaryRaw: '1',
      arrangement: 'remote',
      techStack: 'TypeScript',
      pitch: 'P',
      isRealJob: false,
      submissionId: '6f1c3e1a-1d2b-4f4e-9a1b-2c3d4e5f6a7b',
    };
    expect(restoreDraft(legacy)).toEqual({
      email: 'a@b.example',
      company: 'C',
      senderRole: '',
      role: 'R',
      salaryRaw: '1',
      arrangement: 'remote',
      jobSpecUrl: '',
      pitch: 'P',
      isRealJob: false,
      submissionId: '6f1c3e1a-1d2b-4f4e-9a1b-2c3d4e5f6a7b',
    });
  });

  it('drops a saved draft with any wrongly typed field', () => {
    const base = {
      email: 'a@b.example',
      company: 'C',
      senderRole: 'Founder / Co-founder',
      role: 'R',
      salaryRaw: '1',
      arrangement: 'remote',
      jobSpecUrl: '',
      pitch: 'P',
      isRealJob: false,
      submissionId: '6f1c3e1a-1d2b-4f4e-9a1b-2c3d4e5f6a7b',
    };
    expect(restoreDraft(base)).toEqual(base);
    expect(restoreDraft({ ...base, senderRole: 99 })).toBeUndefined();
    expect(restoreDraft({ ...base, jobSpecUrl: false })).toBeUndefined();
    expect(restoreDraft({ ...base, isRealJob: 'yes' })).toBeUndefined();
    expect(restoreDraft({ ...base, arrangement: 'moon' })).toBeUndefined();
    expect(restoreDraft({ ...base, pitch: 42 })).toBeUndefined();
    expect(restoreDraft([base])).toBeUndefined();
    expect(restoreDraft(null)).toBeUndefined();
  });
});
