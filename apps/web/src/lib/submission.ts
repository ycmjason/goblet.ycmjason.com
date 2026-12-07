/**
 * Owns the single in-flight `POST /api/apply`. Locks out further throws while the flame has the
 * application, and lets the human-check overlay cancel back to aiming or editing.
 */
import { matchesMedia, REDUCED_MOTION_QUERY } from '../hooks/useMediaQuery';
import { gobletStore } from '../store/gobletStore';
import { analytics } from './analytics';
import type { SubmitFailure } from './api';
import { turnstile } from './turnstile';

export const BURN_HOLD_MS = 1_400;
export const BURN_HOLD_REDUCED_MS = 250;

/** The Effect HTTP client stack is only needed once an application lands, so it loads lazily. */
const loadSubmit = () => import('./submit');

/** Warms the submit chunk while the visitor aims, so a landed throw never waits on a download. */
export const prefetchSubmit = (): void => {
  loadSubmit().then(
    () => undefined,
    () => undefined,
  );
};

let active: { readonly id: number; readonly controller: AbortController } | undefined;
let sequence = 0;

const fail = (failure: SubmitFailure) => {
  analytics.track({ name: 'application_submitted', props: { outcome: failure.kind } });
  const store = gobletStore.getState();
  if (failure.kind === 'invalid') {
    store.submitFailed(
      'invalid',
      failure.field === undefined ? undefined : { field: failure.field, message: failure.message },
    );
    return;
  }
  if (failure.kind !== 'turnstile' && failure.staleSubmission === true) {
    store.rotateSubmissionId();
  }
  store.submitFailed(failure.kind);
};

export const startSubmission = (): void => {
  const store = gobletStore.getState();
  if (store.practice || active !== undefined || store.stage !== 'throw') {
    return;
  }
  store.beginBurning();
  sequence += 1;
  const id = sequence;
  const controller = new AbortController();
  active = { id, controller };
  const holdMs = matchesMedia(REDUCED_MOTION_QUERY) ? BURN_HOLD_REDUCED_MS : BURN_HOLD_MS;
  loadSubmit()
    .then(({ submitApplication }) =>
      submitApplication(store.draft, {
        signal: controller.signal,
        holdMs,
        onAttempt: () => gobletStore.getState().markAttempted(),
      }),
    )
    .then(
      outcome => {
        if (active?.id !== id) {
          return;
        }
        active = undefined;
        if (outcome.ok) {
          analytics.track({ name: 'application_submitted', props: { outcome: 'received' } });
          gobletStore.getState().submitSucceeded(outcome.email);
          // The spent token is only replaced now, so no second challenge flashes mid-flight.
          turnstile.refresh();
          return;
        }
        if ('cancelled' in outcome) {
          return;
        }
        fail(outcome.failure);
      },
      () => {
        if (active?.id !== id) {
          return;
        }
        active = undefined;
        fail({ kind: 'server' });
      },
    );
};

/** Abandons the pending submission (only offered while waiting on the human check). */
export const cancelSubmission = (to: 'throw' | 'form'): void => {
  const store = gobletStore.getState();
  if (active === undefined && store.stage !== 'burning') {
    return;
  }
  active?.controller.abort();
  active = undefined;
  analytics.track({ name: 'application_submitted', props: { outcome: 'cancelled' } });
  if (to === 'form') {
    store.unfold();
    return;
  }
  store.setStage('throw');
};
