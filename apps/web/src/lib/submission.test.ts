import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gobletStore } from '../store/gobletStore';
import type { SubmitOutcome } from './submit';

const submitApplication = vi.fn<(...args: unknown[]) => Promise<SubmitOutcome>>();
const refresh = vi.fn();

vi.mock('./submit', () => ({ submitApplication }));
vi.mock('./turnstile', () => ({ turnstile: { refresh } }));

const { cancelSubmission, startSubmission } = await import('./submission');

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('startSubmission', () => {
  beforeEach(() => {
    submitApplication.mockReset();
    refresh.mockReset();
    gobletStore.getState().writeAnother();
    gobletStore.getState().setField('email', 'head@hogwarts.example');
    gobletStore.getState().setStage('throw');
  });

  it('marks the id as attempted and, on success, starts a blank draft and re-arms Turnstile', async () => {
    const spent = gobletStore.getState().draft.submissionId;
    submitApplication.mockImplementation(async (_draft, options) => {
      (options as { onAttempt: () => void }).onAttempt();
      expect(gobletStore.getState().submissionAttempted).toBe(true);
      return { ok: true, email: 'head@hogwarts.example' };
    });
    startSubmission();
    await settle();
    const state = gobletStore.getState();
    expect(state.stage).toBe('receipt');
    expect(state.draft.email).toBe('');
    expect(state.draft.submissionId).not.toBe(spent);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the id after a dropped connection so the identical retry is de-duplicated', async () => {
    const id = gobletStore.getState().draft.submissionId;
    submitApplication.mockResolvedValue({ ok: false, failure: { kind: 'timeout' } });
    startSubmission();
    await settle();
    expect(gobletStore.getState().submitError).toBe('timeout');
    expect(gobletStore.getState().draft.submissionId).toBe(id);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('rotates a refused id and offers a calm, retryable error', async () => {
    const id = gobletStore.getState().draft.submissionId;
    submitApplication.mockResolvedValue({
      ok: false,
      failure: { kind: 'server', staleSubmission: true },
    });
    startSubmission();
    await settle();
    expect(gobletStore.getState().stage).toBe('throw');
    expect(gobletStore.getState().submitError).toBe('server');
    expect(gobletStore.getState().draft.submissionId).not.toBe(id);
    expect(gobletStore.getState().draft.email).toBe('head@hogwarts.example');
  });

  it('never submits or touches the draft while in practice throw mode', async () => {
    const id = gobletStore.getState().draft.submissionId;
    gobletStore.getState().startPractice();
    startSubmission();
    await settle();
    expect(submitApplication).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(gobletStore.getState().stage).toBe('throw');
    expect(gobletStore.getState().practice).toBe(true);
    expect(gobletStore.getState().draft.submissionId).toBe(id);
    expect(gobletStore.getState().draft.email).toBe('head@hogwarts.example');
  });

  it('never submits outside the active throw stage and ignores late cancels after receipt', async () => {
    gobletStore.getState().setStage('arrival');
    startSubmission();
    await settle();
    expect(submitApplication).not.toHaveBeenCalled();

    gobletStore.getState().setStage('throw');
    submitApplication.mockResolvedValue({ ok: true, email: 'head@hogwarts.example' });
    startSubmission();
    await settle();
    expect(gobletStore.getState().stage).toBe('receipt');
    cancelSubmission('throw');
    cancelSubmission('form');
    expect(gobletStore.getState().stage).toBe('receipt');
  });
});
