/**
 * Typed Effect client for the same-origin `POST /api/apply` and `POST /api/sponsor` routes,
 * decoding `{ code, message, ... }` wire errors from `@goblet/api` into calm failure kinds.
 */
import {
  type ApplyField,
  type ApplyRequest,
  GobletApi,
  type SponsorField,
  type SponsorRequest,
} from '@goblet/api';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpApiClient from 'effect/http-api/HttpApiClient';
import * as Layer from 'effect/Layer';
import type { SubmitErrorKind } from '../copy';
import type { FieldName } from './validation';

/** Give up on a silent server after this long (the receipt may still arrive by email). */
export const REQUEST_TIMEOUT = '20 seconds';

export type SubmitFailure =
  | { readonly kind: 'turnstile'; readonly retryable: boolean }
  | {
      readonly kind: 'invalid';
      readonly field: FieldName | undefined;
      readonly message: string;
    }
  | {
      readonly kind: Exclude<SubmitErrorKind, 'turnstile' | 'invalid'>;
      /** The server refused this `submissionId`; a fresh one is needed before throwing again. */
      readonly staleSubmission?: boolean;
    };

const FIELD_FOR: Partial<Record<ApplyField, FieldName>> = {
  email: 'email',
  company: 'company',
  senderRole: 'senderRole',
  role: 'role',
  salaryGbp: 'salary',
  arrangement: 'arrangement',
  jobSpecUrl: 'jobSpecUrl',
  pitch: 'pitch',
};

const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

type WireFailure = { readonly _tag: string } & Record<string, unknown>;

export const toSubmitFailure = (error: WireFailure): SubmitFailure => {
  switch (error._tag) {
    case 'TurnstileError':
      return { kind: 'turnstile', retryable: error.retryable === true };
    case 'RateLimitedError':
      return { kind: error.scope === 'email' ? 'rate-email' : 'rate-ip' };
    case 'ServiceUnavailableError':
      return { kind: error.reason === 'capacity' ? 'capacity' : 'server' };
    case 'InvalidRequestError': {
      const field = typeof error.field === 'string' ? error.field : undefined;
      if (field === 'turnstileToken') {
        return { kind: 'turnstile', retryable: true };
      }
      if (field === 'submissionId') {
        return { kind: 'server', staleSubmission: true };
      }
      return {
        kind: 'invalid',
        field: field === undefined ? undefined : FIELD_FOR[field as ApplyField],
        message: typeof error.message === 'string' ? error.message : '',
      };
    }
    case 'RequestTimeout':
      return { kind: 'timeout' };
    case 'HttpClientError':
      return {
        kind:
          isOffline() || (error.reason as { _tag?: string } | undefined)?._tag === 'TransportError'
            ? 'offline'
            : 'server',
      };
    default:
      return { kind: 'server' };
  }
};

export type SponsorFormField = 'email' | 'brandName' | 'websiteUrl' | 'iconUrl' | 'note';

export type SponsorSubmitFailure =
  | { readonly kind: 'turnstile'; readonly retryable: boolean }
  | { readonly kind: 'rate-limit' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'server' }
  | {
      readonly kind: 'invalid';
      readonly field: SponsorFormField | undefined;
      readonly message: string;
    };

const SPONSOR_FIELD_FOR: Partial<Record<SponsorField, SponsorFormField>> = {
  email: 'email',
  brandName: 'brandName',
  websiteUrl: 'websiteUrl',
  iconUrl: 'iconUrl',
  note: 'note',
};

export const toSponsorSubmitFailure = (error: WireFailure): SponsorSubmitFailure => {
  switch (error._tag) {
    case 'TurnstileError':
      return { kind: 'turnstile', retryable: error.retryable === true };
    case 'RateLimitedError':
      return { kind: 'rate-limit' };
    case 'InvalidRequestError': {
      const field = typeof error.field === 'string' ? error.field : undefined;
      if (field === 'turnstileToken') {
        return { kind: 'turnstile', retryable: true };
      }
      return {
        kind: 'invalid',
        field: field === undefined ? undefined : SPONSOR_FIELD_FOR[field as SponsorField],
        message: typeof error.message === 'string' ? error.message : '',
      };
    }
    case 'RequestTimeout':
      return { kind: 'timeout' };
    case 'HttpClientError':
      return {
        kind:
          isOffline() || (error.reason as { _tag?: string } | undefined)?._tag === 'TransportError'
            ? 'offline'
            : 'server',
      };
    default:
      return { kind: 'server' };
  }
};

export class GobletClient extends Context.Service<
  GobletClient,
  {
    readonly submit: (
      payload: ApplyRequest,
    ) => Effect.Effect<{ readonly email: string }, SubmitFailure>;
    readonly enquireSponsor: (
      payload: SponsorRequest,
    ) => Effect.Effect<{ readonly email: string }, SponsorSubmitFailure>;
  }
>()('@goblet/web/lib/GobletClient') {
  static readonly layer = Layer.effect(
    GobletClient,
    Effect.gen(function* () {
      const baseUrl = globalThis.location?.origin ?? 'http://localhost';
      const api = yield* HttpApiClient.make(GobletApi, { baseUrl });
      return GobletClient.of({
        submit: Effect.fn('GobletClient.submit')(function* (payload) {
          const response = yield* api.applications.submit({ payload }).pipe(
            Effect.timeoutOrElse({
              duration: REQUEST_TIMEOUT,
              orElse: () => Effect.fail({ _tag: 'RequestTimeout' } as const),
            }),
            Effect.mapError(error => toSubmitFailure(error as WireFailure)),
          );
          return { email: response.email };
        }),
        enquireSponsor: Effect.fn('GobletClient.enquireSponsor')(function* (payload) {
          const response = yield* api.sponsors.enquire({ payload }).pipe(
            Effect.timeoutOrElse({
              duration: REQUEST_TIMEOUT,
              orElse: () => Effect.fail({ _tag: 'RequestTimeout' } as const),
            }),
            Effect.mapError(error => toSponsorSubmitFailure(error as WireFailure)),
          );
          return { email: response.email };
        }),
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
}
