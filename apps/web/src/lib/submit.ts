/**
 * Stage 3: turns a landed throw into `POST /api/apply`. Acquires a single-use Turnstile token,
 * silently retries once on a retryable Turnstile rejection, and holds the burning flare for a
 * minimum time so the moment never flickers past.
 */
import type { ApplyRequest } from '@goblet/api';
import { parseSalaryInput } from '@goblet/api';
import * as Effect from 'effect/Effect';
import { GobletClient, type SubmitFailure } from './api';
import { TurnstileCancelled, turnstile } from './turnstile';
import type { Draft } from './validation';

export type SubmitOutcome =
  | { readonly ok: true; readonly email: string }
  | { readonly ok: false; readonly failure: SubmitFailure }
  | { readonly ok: false; readonly cancelled: true };

type Cancelled = { readonly kind: 'cancelled' };

/** Builds the wire payload (minus the token) from a validated draft. */
export const toPayload = (draft: Draft): Omit<ApplyRequest, 'turnstileToken'> | undefined => {
  const salaryGbp = parseSalaryInput(draft.salaryRaw);
  if (salaryGbp === null || draft.arrangement === '') {
    return undefined;
  }
  const jobSpecUrl = draft.jobSpecUrl.trim();
  return {
    submissionId: draft.submissionId,
    email: draft.email.trim(),
    company: draft.company.trim(),
    senderRole: draft.senderRole.trim(),
    role: draft.role.trim(),
    salaryGbp,
    arrangement: draft.arrangement,
    ...(jobSpecUrl.length > 0 ? { jobSpecUrl } : {}),
    pitch: draft.pitch.trim(),
    isRealJob: draft.isRealJob,
  };
};

const acquireToken = (signal: AbortSignal) =>
  Effect.tryPromise({
    try: () => turnstile.acquireToken(signal),
    catch: (error): SubmitFailure | Cancelled =>
      error instanceof TurnstileCancelled
        ? { kind: 'cancelled' }
        : { kind: 'turnstile', retryable: false },
  });

const submitProgram = (draft: Draft, signal: AbortSignal, onAttempt: () => void) =>
  Effect.gen(function* () {
    const payload = toPayload(draft);
    if (payload === undefined) {
      return yield* Effect.fail<SubmitFailure>({ kind: 'invalid', field: 'salary', message: '' });
    }
    const client = yield* GobletClient;
    const attempt = Effect.gen(function* () {
      const turnstileToken = yield* acquireToken(signal);
      yield* Effect.sync(onAttempt);
      return yield* client.submit({ ...payload, turnstileToken });
    });
    // The token is consumed on use and the widget re-arms itself, so one retry gets a fresh one.
    return yield* attempt.pipe(
      Effect.catchIf(
        failure => failure.kind === 'turnstile' && failure.retryable,
        () => attempt,
      ),
    );
  });

export const submitApplication = (
  draft: Draft,
  options: {
    readonly signal: AbortSignal;
    readonly holdMs: number;
    /** Called just before each request goes over the wire with this draft's `submissionId`. */
    readonly onAttempt: () => void;
  },
): Promise<SubmitOutcome> =>
  Effect.runPromise(
    Effect.all(
      [
        submitProgram(draft, options.signal, options.onAttempt).pipe(
          Effect.match({
            onSuccess: ({ email }): SubmitOutcome => ({ ok: true, email }),
            onFailure: (failure): SubmitOutcome =>
              failure.kind === 'cancelled'
                ? { ok: false, cancelled: true }
                : { ok: false, failure },
          }),
        ),
        Effect.sleep(options.holdMs),
      ],
      { concurrency: 'unbounded' },
    ).pipe(
      Effect.map(([outcome]) => outcome),
      Effect.provide(GobletClient.layer),
    ),
  );
