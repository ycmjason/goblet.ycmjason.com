import {
  isValidEmail,
  isValidExternalUrl,
  MAX_EMAIL_CHARS,
  MAX_SPONSOR_BRAND_CHARS,
  MAX_SPONSOR_NOTE_CHARS,
  MAX_SPONSOR_URL_CHARS,
} from '@goblet/api';
import * as Effect from 'effect/Effect';
import { motion, useIsPresent } from 'motion/react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { SPONSORS } from '../copy';
import { useTurnstile } from '../hooks/useTurnstile';
import { analytics } from '../lib/analytics';
import { GobletClient, type SponsorFormField, type SponsorSubmitFailure } from '../lib/api';
import { ICON_HOSTING_URL, SPONSOR_MAX_SLOTS, SPONSOR_SPOTS_LEFT } from '../lib/sponsors';
import { TurnstileCancelled, turnstile } from '../lib/turnstile';
import { registerSlot } from '../lib/turnstileSlots';
import { Deckle } from './Deckle';

const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

type FieldErrors = Partial<Record<SponsorFormField, string>>;
type ModalStep = 'overview' | 'form' | 'sent';
type SubmitPhase = 'idle' | 'turnstile' | 'sending';

const copy = SPONSORS.modal;
const overview = copy.overview;

const CloseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <path
      d="M2.5 2.5L11.5 11.5M11.5 2.5L2.5 11.5"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
);

const BackIcon = () => (
  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <path
      d="M8.75 3.25L4.75 7L8.75 10.75"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const ArrowRightIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <path
      d="M2.75 7H11.25M7.75 3.5L11.25 7L7.75 10.5"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const SitesIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M8 2.25L13.75 5.25L8 8.25L2.25 5.25L8 2.25Z"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinejoin="round"
    />
    <path
      d="M2.75 8.25L8 11L13.25 8.25M2.75 11L8 13.75L13.25 11"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const RotationIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M2.25 4.75H4.5L9.5 11.25H13.25M11.5 9.5L13.25 11.25L11.5 13"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M2.25 11.25H4.5L6.1 9.15M8.1 6.55L9.5 4.75H13.25M11.5 3L13.25 4.75L11.5 6.5"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const BoltIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M9 1.75L3.5 9H7.75L7 14.25L12.5 7H8.25L9 1.75Z"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const newSubmissionId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const hex = () =>
    Math.floor(Math.random() * 0x10000)
      .toString(16)
      .padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
};

const validateFields = (
  email: string,
  brandName: string,
  websiteUrl: string,
  iconUrl: string,
): FieldErrors => {
  const errors: FieldErrors = {};
  if (!isValidEmail(email)) {
    errors.email = copy.errors.email;
  }
  if (brandName.trim().length === 0 || brandName.trim().length > MAX_SPONSOR_BRAND_CHARS) {
    errors.brandName = copy.errors.brandName;
  }
  if (!isValidExternalUrl(websiteUrl)) {
    errors.websiteUrl = copy.errors.websiteUrl;
  }
  if (iconUrl.trim().length > 0 && !isValidExternalUrl(iconUrl)) {
    errors.iconUrl = copy.errors.iconUrl;
  }
  return errors;
};

const bannerMessageFor = (failure: SponsorSubmitFailure): string => {
  switch (failure.kind) {
    case 'turnstile':
      return copy.errors.turnstile;
    case 'rate-limit':
      return copy.errors.rateLimit;
    case 'offline':
      return copy.errors.offline;
    case 'timeout':
      return copy.errors.timeout;
    case 'invalid':
      return failure.message.length > 0 ? failure.message : copy.errors.server;
    case 'server':
      return copy.errors.server;
  }
};

export type SponsorModalProps = {
  readonly reducedMotion: boolean;
  readonly onClose: () => void;
  /** When embedded inside `diary.ycmjason.com`, the parent overlay paints the frosted backdrop. */
  readonly embed?: boolean;
};

/**
 * Two-step cotton-rag modal for advertising across both the Goblet and the Diary:
 * 1. TrustMRR-inspired overview with availability, rotation details, live preview, and pricing.
 * 2. Five-field email enquiry sheet (`POST /api/sponsor`), with confirmation receipt.
 *
 * Loaded lazily via `defineLazyStage` so `@goblet/api` and `effect` stay out of `boot`.
 */
export const SponsorModal = ({ reducedMotion, onClose, embed = false }: SponsorModalProps) => {
  const isPresent = useIsPresent();
  const baseId = useId();
  const id = (name: string) => `${baseId}-${name}`;

  const [step, setStep] = useState<ModalStep>('overview');
  const [email, setEmail] = useState('');
  const [brandName, setBrandName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [phase, setPhase] = useState<SubmitPhase>('idle');
  const [needsHumanFirst, setNeedsHumanFirst] = useState(false);
  const [sent, setSent] = useState<{ readonly brandName: string; readonly email: string } | null>(
    null,
  );

  const headingRef = useRef<HTMLHeadingElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const submissionIdRef = useRef<string | null>(null);
  const backdropDownRef = useRef(false);
  const { status: turnstileStatus } = useTurnstile();

  const submitting = phase !== 'idle';
  const canDismiss = phase !== 'sending';
  const showTurnstileSlot = step === 'form' && turnstileStatus === 'interactive';

  const requestClose = () => {
    if (!canDismiss) {
      return;
    }
    abortRef.current?.abort();
    onClose();
  };

  useEffect(() => {
    if (!isPresent) {
      registerSlot('sponsor', null);
      return;
    }
    if (step === 'form') {
      emailRef.current?.focus();
    } else {
      headingRef.current?.focus();
    }
  }, [isPresent, step]);

  useEffect(() => {
    if (step !== 'form') {
      registerSlot('sponsor', null);
    }
  }, [step]);

  useEffect(() => {
    if (!isPresent) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && phase !== 'sending') {
        event.preventDefault();
        abortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPresent, onClose, phase]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const url = new URL(window.location.href);
    if (url.searchParams.has('sponsor')) {
      url.searchParams.delete('sponsor');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      registerSlot('sponsor', null);
    },
    [],
  );

  const clearFieldError = (field: SponsorFormField) => {
    setErrors(current => {
      if (current[field] === undefined) {
        return current;
      }
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLElement>) => {
    event.preventDefault();
    if (submitting || step !== 'form') {
      return;
    }
    const nextErrors = validateFields(email, brandName, websiteUrl, iconUrl);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setNotice(undefined);
      const firstKey = (['email', 'brandName', 'websiteUrl', 'iconUrl'] as const).find(
        key => nextErrors[key] !== undefined,
      );
      if (firstKey !== undefined) {
        document.getElementById(id(firstKey))?.focus();
      }
      return;
    }

    if (turnstileStatus === 'interactive') {
      setNeedsHumanFirst(true);
      setNotice(undefined);
      return;
    }

    setErrors({});
    setNotice(undefined);
    setNeedsHumanFirst(false);
    setPhase('turnstile');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let token: string;
      try {
        token = await turnstile.acquireToken(controller.signal);
      } catch (error) {
        if (error instanceof TurnstileCancelled) {
          return;
        }
        setNotice(copy.errors.turnstile);
        analytics.track({ name: 'sponsor_enquiry_submitted', props: { outcome: 'error' } });
        return;
      }

      if (controller.signal.aborted) {
        return;
      }

      setPhase('sending');
      if (submissionIdRef.current === null) {
        submissionIdRef.current = newSubmissionId();
      }
      const trimmedIconUrl = iconUrl.trim();
      const trimmedNote = note.trim();
      const trimmedBrand = brandName.trim();
      const payload = {
        submissionId: submissionIdRef.current,
        email: email.trim(),
        brandName: trimmedBrand,
        websiteUrl: websiteUrl.trim(),
        ...(trimmedIconUrl.length > 0 ? { iconUrl: trimmedIconUrl } : {}),
        ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
        turnstileToken: token,
      };

      const outcome = await Effect.runPromise(
        Effect.gen(function* () {
          const client = yield* GobletClient;
          return yield* client.enquireSponsor(payload);
        }).pipe(Effect.provide(GobletClient.layer), Effect.result),
      );

      if (controller.signal.aborted) {
        return;
      }

      turnstile.refresh();

      if (outcome._tag === 'Success') {
        submissionIdRef.current = null;
        analytics.track({ name: 'sponsor_enquiry_submitted', props: { outcome: 'received' } });
        setSent({ brandName: trimmedBrand, email: outcome.success.email });
        setStep('sent');
        return;
      }

      const failure = outcome.failure;
      analytics.track({ name: 'sponsor_enquiry_submitted', props: { outcome: 'error' } });
      if (failure.kind === 'invalid' && failure.field !== undefined) {
        const message =
          failure.field === 'note' ? bannerMessageFor(failure) : copy.errors[failure.field];
        setErrors({ [failure.field]: message });
        document.getElementById(id(failure.field))?.focus();
        return;
      }
      setNotice(bannerMessageFor(failure));
    } finally {
      abortRef.current = null;
      setPhase('idle');
    }
  };

  const renderPreview = (placeholder: string, className = '') => (
    <div className={`sponsor-preview ${className}`} aria-hidden="true">
      <span className="sponsor-preview-label">{SPONSORS.label}</span>
      <span className="sponsor-preview-ghost">YOZZ</span>
      <span className="sponsor-preview-sep">·</span>
      <span className="sponsor-preview-slot">
        <span className="sponsor-preview-tile">{(brandName.trim()[0] ?? '+').toUpperCase()}</span>
        <span className="sponsor-preview-name">{brandName.trim() || placeholder}</span>
      </span>
      <span className="sponsor-preview-sep">·</span>
      <span className="sponsor-preview-ghost">Fishball</span>
    </div>
  );

  const renderSheet = () => {
    if (step === 'overview') {
      return (
        <Deckle
          seed={43}
          amp={1.6}
          className="relative max-h-[calc(100dvh-32px)] overflow-y-auto px-6 py-6 sheet-scroll min-[480px]:px-8 min-[480px]:py-7"
        >
          <button
            type="button"
            className="sheet-close absolute top-3.5 right-3.5"
            aria-label={copy.close}
            title={copy.close}
            onClick={requestClose}
          >
            <CloseIcon />
          </button>

          <div className="text-center">
            <div className="stamp">{copy.stamp}</div>
          </div>
          <h2
            id={id('heading')}
            ref={headingRef}
            tabIndex={-1}
            className="receipt-heading mt-3 mb-1.5 text-center text-[26px]"
          >
            {overview.heading}
          </h2>
          <p className="m-0 mb-5 text-center text-[15px] leading-[1.45] text-balance text-ink-faded">
            {overview.lead}
          </p>

          <div className="sponsor-stats">
            <div className="sponsor-stat">
              <span className="sponsor-stat-icon" aria-hidden="true">
                <SitesIcon />
              </span>
              <span className="sponsor-stat-value">{overview.stats.sitesValue}</span>
              <span className="sponsor-stat-label">{overview.stats.sitesLabel}</span>
            </div>
            <div className="sponsor-stat">
              <span className="sponsor-stat-icon" aria-hidden="true">
                <RotationIcon />
              </span>
              <span className="sponsor-stat-value">{overview.stats.rotationValue}</span>
              <span className="sponsor-stat-label">{overview.stats.rotationLabel}</span>
            </div>
            <div className="sponsor-stat sponsor-stat--urgent">
              <span className="sponsor-stat-icon" aria-hidden="true">
                <BoltIcon />
              </span>
              <span className="sponsor-stat-value">
                {overview.stats.spotsValue(SPONSOR_SPOTS_LEFT, SPONSOR_MAX_SLOTS)}
              </span>
              <span className="sponsor-stat-label">{overview.stats.spotsLabel}</span>
            </div>
          </div>

          <div className="mb-4 text-left">
            <h3 className="m-0 mb-1 text-[13px] font-semibold uppercase tracking-[0.14em] text-ink">
              {overview.howHeading}
            </h3>
            <p className="m-0 mb-3 text-[15px] leading-[1.5] text-ink-faded">{overview.howBody}</p>
            {renderPreview(overview.previewPlaceholder, '!mb-0')}
          </div>

          <div className="sponsor-pricing mb-5">
            <p className="m-0 mb-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-ink">
              {overview.pricingHeading}
            </p>
            <p className="m-0 mb-1 text-[16px] leading-[1.4] text-ink-faded">
              {overview.rateLabel}{' '}
              <strong className="font-semibold text-ink">{overview.rateValue}</strong>{' '}
              <span className="text-[14px]">({overview.rateScope})</span>
            </p>
            <p className="m-0 text-[14.5px] leading-[1.45] text-ink-faded">
              {overview.availability(SPONSOR_SPOTS_LEFT)}
            </p>
          </div>

          <button
            type="button"
            data-sponsor-start=""
            className="press inline-flex w-full items-center justify-center gap-2"
            onClick={() => setStep('form')}
          >
            <span>{overview.cta(SPONSOR_SPOTS_LEFT)}</span>
            <ArrowRightIcon />
          </button>
          <p className="foot-hint mt-2 mb-0 text-center">{overview.footHint}</p>
        </Deckle>
      );
    }

    if (step === 'form') {
      return (
        <Deckle
          as="form"
          seed={43}
          amp={1.6}
          noValidate
          onSubmit={event => {
            void handleSubmit(event);
          }}
          className="relative max-h-[calc(100dvh-32px)] overflow-y-auto px-6 py-5 sheet-scroll min-[480px]:px-8 min-[480px]:py-6"
        >
          <button
            type="button"
            className="sheet-back absolute top-3.5 left-3.5"
            disabled={submitting}
            onClick={() => setStep('overview')}
          >
            <BackIcon />
            <span>{copy.back}</span>
          </button>
          <button
            type="button"
            className="sheet-close absolute top-3.5 right-3.5"
            aria-label={copy.close}
            title={copy.close}
            disabled={!canDismiss}
            onClick={requestClose}
          >
            <CloseIcon />
          </button>

          <div className="text-center">
            <div className="stamp">{copy.formStamp}</div>
          </div>
          <h2
            id={id('heading')}
            ref={headingRef}
            tabIndex={-1}
            className="receipt-heading mt-2.5 mb-1 text-center text-[25px]"
          >
            {copy.heading}
          </h2>
          <p className="m-0 mb-3 text-center text-[14.5px] leading-[1.42] text-ink-faded">
            {copy.lead}
          </p>

          {renderPreview(copy.brandName.placeholder)}

          {notice === undefined ? null : (
            <p className="paper-notice m-0 mb-4 text-[14.5px] leading-[1.45]" role="alert">
              {notice}
            </p>
          )}

          <div className="flex flex-col gap-2.5">
            <div>
              <div className="field-label">
                <label htmlFor={id('email')}>{copy.email.label}</label>
              </div>
              <div className="ink-line" data-invalid={errors.email !== undefined}>
                <input
                  ref={emailRef}
                  id={id('email')}
                  className="ink-input"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  spellCheck={false}
                  autoCapitalize="none"
                  required
                  disabled={submitting}
                  maxLength={MAX_EMAIL_CHARS}
                  placeholder={copy.email.placeholder}
                  value={email}
                  onChange={event => {
                    setEmail(event.target.value);
                    clearFieldError('email');
                  }}
                  aria-invalid={errors.email !== undefined}
                  aria-describedby={errors.email === undefined ? undefined : id('email-error')}
                />
              </div>
              {errors.email === undefined ? null : (
                <p id={id('email-error')} className="field-error">
                  {errors.email}
                </p>
              )}
            </div>

            <div>
              <div className="field-label">
                <label htmlFor={id('brandName')}>{copy.brandName.label}</label>
              </div>
              <div className="ink-line" data-invalid={errors.brandName !== undefined}>
                <input
                  id={id('brandName')}
                  className="ink-input"
                  type="text"
                  autoComplete="organization"
                  required
                  disabled={submitting}
                  maxLength={MAX_SPONSOR_BRAND_CHARS}
                  placeholder={copy.brandName.placeholder}
                  value={brandName}
                  onChange={event => {
                    setBrandName(event.target.value);
                    clearFieldError('brandName');
                  }}
                  aria-invalid={errors.brandName !== undefined}
                  aria-describedby={
                    errors.brandName === undefined ? undefined : id('brandName-error')
                  }
                />
              </div>
              {errors.brandName === undefined ? null : (
                <p id={id('brandName-error')} className="field-error">
                  {errors.brandName}
                </p>
              )}
            </div>

            <div>
              <div className="field-label">
                <label htmlFor={id('websiteUrl')}>{copy.websiteUrl.label}</label>
              </div>
              <div className="ink-line" data-invalid={errors.websiteUrl !== undefined}>
                <input
                  id={id('websiteUrl')}
                  className="ink-input"
                  type="url"
                  inputMode="url"
                  spellCheck={false}
                  autoCapitalize="none"
                  required
                  disabled={submitting}
                  maxLength={MAX_SPONSOR_URL_CHARS}
                  placeholder={copy.websiteUrl.placeholder}
                  value={websiteUrl}
                  onChange={event => {
                    setWebsiteUrl(event.target.value);
                    clearFieldError('websiteUrl');
                  }}
                  aria-invalid={errors.websiteUrl !== undefined}
                  aria-describedby={
                    errors.websiteUrl === undefined ? undefined : id('websiteUrl-error')
                  }
                />
              </div>
              {errors.websiteUrl === undefined ? null : (
                <p id={id('websiteUrl-error')} className="field-error">
                  {errors.websiteUrl}
                </p>
              )}
            </div>

            <div>
              <div className="field-label">
                <label htmlFor={id('iconUrl')} aria-label={copy.iconUrl.ariaLabel}>
                  {copy.iconUrl.label}
                </label>
                <span className="text-[11px] font-normal italic tracking-normal text-ink-faded">
                  {copy.iconUrl.optional}
                </span>
              </div>
              <div className="ink-line" data-invalid={errors.iconUrl !== undefined}>
                <input
                  id={id('iconUrl')}
                  className="ink-input"
                  type="url"
                  inputMode="url"
                  spellCheck={false}
                  autoCapitalize="none"
                  disabled={submitting}
                  maxLength={MAX_SPONSOR_URL_CHARS}
                  placeholder={copy.iconUrl.placeholder}
                  value={iconUrl}
                  onChange={event => {
                    setIconUrl(event.target.value);
                    clearFieldError('iconUrl');
                  }}
                  aria-invalid={errors.iconUrl !== undefined}
                  aria-describedby={
                    errors.iconUrl === undefined
                      ? id('iconUrl-help')
                      : `${id('iconUrl-help')} ${id('iconUrl-error')}`
                  }
                />
              </div>
              <p id={id('iconUrl-help')} className="field-help m-0">
                {copy.iconUrl.helpLead}
                <a
                  href={ICON_HOSTING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="not-italic underline decoration-[rgb(27_43_75/0.45)] underline-offset-[2.5px] transition-colors hover:decoration-[rgb(27_43_75/0.95)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-wet"
                  style={{ color: 'var(--color-ink-wet)' }}
                >
                  {copy.iconUrl.helpLink}
                </a>
                {copy.iconUrl.helpTrail}
              </p>
              {errors.iconUrl === undefined ? null : (
                <p id={id('iconUrl-error')} className="field-error">
                  {errors.iconUrl}
                </p>
              )}
            </div>

            <div>
              <div className="field-label">
                <label htmlFor={id('note')} aria-label={copy.note.ariaLabel}>
                  {copy.note.label}
                </label>
                <span className="text-[11px] font-normal italic tracking-normal text-ink-faded">
                  {copy.note.optional}
                </span>
              </div>
              <div className="ink-line" data-invalid={errors.note !== undefined}>
                <textarea
                  id={id('note')}
                  className="ink-input min-h-[46px] resize-y py-1"
                  rows={2}
                  disabled={submitting}
                  maxLength={MAX_SPONSOR_NOTE_CHARS}
                  placeholder={copy.note.placeholder}
                  value={note}
                  onChange={event => {
                    setNote(event.target.value);
                    clearFieldError('note');
                  }}
                  aria-invalid={errors.note !== undefined}
                  aria-describedby={errors.note === undefined ? undefined : id('note-error')}
                />
              </div>
              {errors.note === undefined ? null : (
                <p id={id('note-error')} className="field-error">
                  {errors.note}
                </p>
              )}
            </div>
          </div>

          <div className="sheet-section mt-4 flex flex-col items-center gap-1.5 pt-3.5">
            {needsHumanFirst && showTurnstileSlot ? (
              <p className="paper-notice m-0 w-full text-[14px] italic" role="alert">
                {copy.humanCheckFirst}
              </p>
            ) : null}
            {showTurnstileSlot ? (
              <div
                ref={element => registerSlot('sponsor', isPresent ? element : null)}
                className="turnstile-slot"
                data-size={turnstile.size}
              />
            ) : null}
            {turnstileStatus === 'error' ? (
              <button type="button" className="paper-ctl" onClick={() => turnstile.retry()}>
                <span>{copy.retryCheck}</span>
              </button>
            ) : null}
            <button type="submit" className="press w-full" disabled={submitting}>
              {submitting ? copy.submitting : copy.submit}
            </button>
            <p className="foot-hint m-0 text-center">{copy.footHint}</p>
          </div>
        </Deckle>
      );
    }

    return (
      <Deckle seed={43} amp={1.6} className="relative px-6 pt-7 pb-7 text-center min-[480px]:px-8">
        <button
          type="button"
          className="sheet-close absolute top-3.5 right-3.5"
          aria-label={copy.close}
          title={copy.close}
          onClick={requestClose}
        >
          <CloseIcon />
        </button>
        <div className="stamp">{copy.sentStamp}</div>
        <h2
          id={id('heading')}
          ref={headingRef}
          tabIndex={-1}
          className="receipt-heading mt-4 mb-2.5 text-[26px]"
        >
          {copy.sentHeading}
        </h2>
        <p className="m-0 mb-6 text-[16px] leading-[1.55] text-ink">
          {sent === null ? '' : copy.sentBody(sent.brandName, sent.email)}
        </p>
        <button type="button" className="press" onClick={requestClose}>
          {copy.done}
        </button>
      </Deckle>
    );
  };

  return (
    <motion.div
      data-sponsor-modal=""
      data-sponsor-step={step}
      className={`fixed inset-0 z-40 flex items-center justify-center overflow-y-auto overscroll-contain p-4 ${embed ? 'bg-transparent' : 'bg-[rgba(4,5,9,0.62)] backdrop-blur-[4px]'} ${isPresent ? '' : 'pointer-events-none'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={id('heading')}
      inert={!isPresent}
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reducedMotion ? 0 : 0.24, ease: ENTER_EASE } }}
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : { opacity: 0, transition: { duration: 0.2, ease: EXIT_EASE } }
      }
      onPointerDown={event => {
        backdropDownRef.current = event.target === event.currentTarget;
      }}
      onClick={event => {
        if (backdropDownRef.current && event.target === event.currentTarget) {
          requestClose();
        }
        backdropDownRef.current = false;
      }}
    >
      <motion.div
        className="paper-shadow my-auto w-full max-w-[472px]"
        initial={reducedMotion ? false : { opacity: 0, y: 20, scale: 0.97 }}
        animate={{
          opacity: 1,
          y: 0,
          scale: 1,
          transition: { duration: reducedMotion ? 0 : 0.34, ease: ENTER_EASE },
        }}
        exit={
          reducedMotion
            ? { opacity: 0, transition: { duration: 0 } }
            : { opacity: 0, y: 14, scale: 0.97, transition: { duration: 0.2, ease: EXIT_EASE } }
        }
      >
        {renderSheet()}
      </motion.div>
    </motion.div>
  );
};
