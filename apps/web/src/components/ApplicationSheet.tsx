import {
  ARRANGEMENT_LABELS,
  type Arrangement,
  MAX_COMPANY_CHARS,
  MAX_EMAIL_CHARS,
  MAX_JOB_SPEC_URL_CHARS,
  MAX_PITCH_CHARS,
  MAX_ROLE_CHARS,
  MAX_SENDER_ROLE_CHARS,
} from '@goblet/api';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ERRORS, FORM, HALL, pitchMilestone, SENDER_ROLE_OPTIONS, SUBMIT_ERRORS } from '../copy';
import { useTurnstile } from '../hooks/useTurnstile';
import { turnstile } from '../lib/turnstile';
import { registerSlot } from '../lib/turnstileSlots';
import {
  countChars,
  type FieldErrors,
  type FieldName,
  fieldError,
  formatSalaryInput,
  validateDraft,
} from '../lib/validation';
import { type EditableField, gobletStore, useGoblet } from '../store/gobletStore';
import { Deckle } from './Deckle';
import type { FoldOriginRect } from './FoldTransition';
import { RoleCombobox } from './RoleCombobox';

const ARRANGEMENTS: readonly Arrangement[] = ['remote', 'hybrid', 'onsite'];

const todayLabel = (): string =>
  Temporal.Now.plainDateISO().toLocaleString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

const FIELD_FOR_KEY: Partial<Record<EditableField, FieldName>> = {
  email: 'email',
  company: 'company',
  senderRole: 'senderRole',
  role: 'role',
  salaryRaw: 'salary',
  arrangement: 'arrangement',
  jobSpecUrl: 'jobSpecUrl',
  pitch: 'pitch',
};

const describedBy = (...ids: readonly (string | false | undefined)[]): string | undefined => {
  const present = ids.filter((id): id is string => typeof id === 'string');
  return present.length > 0 ? present.join(' ') : undefined;
};

const FieldError = ({ id, error }: { readonly id: string; readonly error: string | undefined }) =>
  error === undefined ? null : (
    <p id={id} className="field-error">
      {error}
    </p>
  );

const Label = ({
  htmlFor,
  children,
  aside,
}: {
  readonly htmlFor: string;
  readonly children: ReactNode;
  readonly aside?: ReactNode;
}) => (
  <div className="field-label">
    <label htmlFor={htmlFor}>{children}</label>
    {aside}
  </div>
);

type Props = {
  readonly isDesktop: boolean;
  readonly onRequestFold: (rect: FoldOriginRect | undefined) => void;
  readonly onRequestPractice: (rect: FoldOriginRect | undefined) => void;
};

const CloseIcon = ({ size = 14 }: { readonly size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
    />
  </svg>
);

const closeSheet = () => gobletStore.getState().setStage('arrival');

/** Stage 1: the deckled cotton-rag application, nine fields in a clear stationery order. */
export const ApplicationSheet = ({ isDesktop, onRequestFold, onRequestPractice }: Props) => {
  const sheetWrapRef = useRef<HTMLDivElement>(null);
  const draft = useGoblet(state => state.draft);
  const submitError = useGoblet(state => state.submitError);
  const serverFieldError = useGoblet(state => state.serverFieldError);
  const pendingFocus = useGoblet(state => state.pendingFocus);
  const { status: turnstileStatus } = useTurnstile();
  const [errors, setErrors] = useState<FieldErrors>(() =>
    serverFieldError === undefined
      ? {}
      : {
          [serverFieldError.field]:
            fieldError(gobletStore.getState().draft, serverFieldError.field) ??
            (serverFieldError.message.length > 0 ? serverFieldError.message : undefined),
        },
  );
  const [summary, setSummary] = useState('');
  const [needsHumanFirst, setNeedsHumanFirst] = useState(false);
  const [milestone, setMilestone] = useState('');
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const [date] = useState(todayLabel);

  const pitchCount = countChars(draft.pitch);
  const currentMilestone = pitchMilestone(pitchCount, MAX_PITCH_CHARS);
  useEffect(() => {
    setMilestone(currentMilestone ?? '');
  }, [currentMilestone]);

  const focusField = (field: FieldName) => {
    const target =
      field === 'arrangement'
        ? document.getElementById(
            id(`arrangement-${gobletStore.getState().draft.arrangement || 'remote'}`),
          )
        : document.getElementById(id(field));
    target?.focus();
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per requested focus.
  useEffect(() => {
    if (pendingFocus !== undefined) {
      focusField(pendingFocus);
      gobletStore.getState().clearPendingFocus();
    }
  }, [pendingFocus]);

  const update = <K extends EditableField>(key: K, value: (typeof draft)[K]) => {
    gobletStore.getState().setField(key, value);
    const field = FIELD_FOR_KEY[key];
    if (field !== undefined && errors[field] !== undefined) {
      const next = fieldError({ ...gobletStore.getState().draft }, field);
      setErrors(current => {
        const copy = { ...current };
        if (next === undefined) {
          delete copy[field];
        } else {
          copy[field] = next;
        }
        return copy;
      });
    }
    if (serverFieldError !== undefined && field === serverFieldError.field) {
      gobletStore.getState().clearServerFieldError();
    }
  };

  const measureSheetRect = (): FoldOriginRect | undefined => {
    const bounds = sheetWrapRef.current?.getBoundingClientRect();
    return bounds === undefined
      ? undefined
      : { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height };
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (gobletStore.getState().stage !== 'form') {
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const found = validateDraft(gobletStore.getState().draft);
    const names = Object.keys(found) as FieldName[];
    setErrors(found);
    const first = names[0];
    if (first !== undefined) {
      setSummary(ERRORS.summary(names.length));
      focusField(first);
      return;
    }
    setSummary('');
    if (turnstileStatus === 'interactive') {
      setNeedsHumanFirst(true);
      return;
    }
    setNeedsHumanFirst(false);
    onRequestFold(measureSheetRect());
  };

  const showSlot = turnstileStatus === 'interactive';
  const invalidBanner = submitError === 'invalid' ? SUBMIT_ERRORS.invalid : undefined;

  const groupGap = isDesktop ? 'flex flex-col gap-[9px]' : 'flex flex-col gap-[16px]';
  const sectionClass = groupGap;

  const sheet = (
    <Deckle
      as="form"
      seed={isDesktop ? 31 : 44}
      amp={1.8}
      noValidate
      aria-label={FORM.heading}
      onSubmit={onSubmit}
      className={
        isDesktop
          ? 'sheet-scroll flex h-full flex-col overflow-y-auto px-[36px] pt-[20px] pb-[18px]'
          : 'flex flex-col px-5 pt-[20px] pb-8'
      }
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="sheet-title m-0">{FORM.heading}</h2>
        <div className="flex items-center gap-3">
          <span className="smallcaps whitespace-nowrap text-right">{date}</span>
          {isDesktop ? (
            <button
              type="button"
              className="sheet-close"
              aria-label={HALL.closeApplication}
              title={HALL.closeApplication}
              onClick={closeSheet}
            >
              <CloseIcon size={14} />
            </button>
          ) : null}
        </div>
      </div>
      <div className="rule-double mt-2 shrink-0" />
      <div
        className={
          isDesktop
            ? 'mt-1.5 mb-2.5 flex items-center justify-center'
            : 'mt-1.5 mb-3 flex items-center justify-center'
        }
      >
        <button
          type="button"
          data-compact={isDesktop ? 'true' : undefined}
          className={
            isDesktop
              ? 'paper-ctl text-[10.5px] tracking-[0.2em] text-ink-faded hover:text-ink'
              : 'paper-ctl text-[11px] tracking-[0.2em] text-ink-faded hover:text-ink'
          }
          onClick={() => {
            if (gobletStore.getState().stage !== 'form') {
              return;
            }
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
            onRequestPractice(measureSheetRect());
          }}
        >
          <span>{HALL.justThrow}</span>
        </button>
      </div>

      {invalidBanner === undefined ? null : (
        <div className="paper-notice mb-3" role="alert">
          <p className="m-0 text-[17px] italic">{invalidBanner.line}</p>
          <p className="m-0 mt-1 text-[14.5px] leading-[1.45] text-ink-faded">
            {invalidBanner.reason}
          </p>
        </div>
      )}

      <div className={isDesktop ? 'flex flex-1 flex-col gap-[22px]' : 'flex flex-col gap-[30px]'}>
        {/* Sender details */}
        <div className={groupGap}>
          <div>
            <Label htmlFor={id('email')}>{FORM.email.label}</Label>
            <div className="ink-line" data-invalid={errors.email !== undefined}>
              <input
                id={id('email')}
                className="ink-input"
                type="email"
                autoComplete="email"
                inputMode="email"
                spellCheck={false}
                autoCapitalize="none"
                required
                maxLength={MAX_EMAIL_CHARS}
                placeholder={FORM.email.placeholder}
                value={draft.email}
                onChange={event => update('email', event.target.value)}
                aria-invalid={errors.email !== undefined}
                aria-describedby={describedBy(
                  id('email-help'),
                  errors.email !== undefined && id('email-error'),
                )}
              />
            </div>
            <p id={id('email-help')} className="field-help">
              {FORM.email.help}
            </p>
            <FieldError id={id('email-error')} error={errors.email} />
          </div>

          <div className={isDesktop ? 'grid grid-cols-2 gap-x-6' : 'flex flex-col gap-[16px]'}>
            <div className="min-w-0">
              <Label htmlFor={id('company')}>{FORM.company.label}</Label>
              <div className="ink-line" data-invalid={errors.company !== undefined}>
                <input
                  id={id('company')}
                  className="ink-input"
                  type="text"
                  autoComplete="organization"
                  required
                  maxLength={MAX_COMPANY_CHARS}
                  placeholder={FORM.company.placeholder}
                  value={draft.company}
                  onChange={event => update('company', event.target.value)}
                  aria-invalid={errors.company !== undefined}
                  aria-describedby={describedBy(
                    errors.company !== undefined && id('company-error'),
                  )}
                />
              </div>
              <FieldError id={id('company-error')} error={errors.company} />
            </div>

            <div className="min-w-0">
              <Label htmlFor={id('senderRole')}>{FORM.senderRole.label}</Label>
              <RoleCombobox
                id={id('senderRole')}
                value={draft.senderRole}
                options={SENDER_ROLE_OPTIONS}
                maxLength={MAX_SENDER_ROLE_CHARS}
                placeholder={FORM.senderRole.placeholder}
                toggleLabel={FORM.senderRole.toggleLabel}
                listLabel={FORM.senderRole.listLabel}
                invalid={errors.senderRole !== undefined}
                describedBy={describedBy(errors.senderRole !== undefined && id('senderRole-error'))}
                onChange={next => update('senderRole', next)}
              />
              <FieldError id={id('senderRole-error')} error={errors.senderRole} />
            </div>
          </div>
        </div>

        {/* Role & terms */}
        <div className={sectionClass}>
          <div>
            <Label htmlFor={id('role')}>{FORM.role.label}</Label>
            <div className="ink-line" data-invalid={errors.role !== undefined}>
              <input
                id={id('role')}
                className="ink-input"
                type="text"
                autoComplete="off"
                required
                maxLength={MAX_ROLE_CHARS}
                placeholder={FORM.role.placeholder}
                value={draft.role}
                onChange={event => update('role', event.target.value)}
                aria-invalid={errors.role !== undefined}
                aria-describedby={describedBy(
                  id('role-help'),
                  errors.role !== undefined && id('role-error'),
                )}
              />
            </div>
            <p id={id('role-help')} className="field-help">
              {FORM.role.help}
            </p>
            <FieldError id={id('role-error')} error={errors.role} />
          </div>

          <div>
            <Label htmlFor={id('salary')}>{FORM.salary.label}</Label>
            <div className="ink-line" data-invalid={errors.salary !== undefined}>
              <span className="ink-affix" aria-hidden="true">
                {FORM.salary.prefix}
              </span>
              <input
                id={id('salary')}
                className="ink-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                required
                maxLength={24}
                placeholder={FORM.salary.placeholder}
                value={draft.salaryRaw}
                onChange={event => update('salaryRaw', event.target.value)}
                onBlur={event => {
                  const formatted = formatSalaryInput(event.target.value);
                  if (formatted !== event.target.value) {
                    update('salaryRaw', formatted);
                  }
                }}
                aria-invalid={errors.salary !== undefined}
                aria-describedby={describedBy(
                  id('salary-help'),
                  errors.salary !== undefined && id('salary-error'),
                )}
              />
              <span className="ink-affix whitespace-nowrap italic" aria-hidden="true">
                {FORM.salary.suffix}
              </span>
            </div>
            <p id={id('salary-help')} className="field-help">
              {FORM.salary.help}
            </p>
            <FieldError id={id('salary-error')} error={errors.salary} />
          </div>

          <fieldset
            className="m-0 min-w-0 border-0 p-0"
            aria-describedby={describedBy(
              errors.arrangement !== undefined && id('arrangement-error'),
            )}
          >
            <legend className="field-label">{FORM.arrangement.legend}</legend>
            <div className="radios" role="presentation">
              {ARRANGEMENTS.map(value => (
                <label key={value} className="ink-radio">
                  <input
                    id={id(`arrangement-${value}`)}
                    type="radio"
                    name={id('arrangement')}
                    value={value}
                    required
                    checked={draft.arrangement === value}
                    onChange={() => update('arrangement', value)}
                    aria-invalid={errors.arrangement !== undefined}
                  />
                  <i aria-hidden="true" />
                  {ARRANGEMENT_LABELS[value]}
                </label>
              ))}
            </div>
            <FieldError id={id('arrangement-error')} error={errors.arrangement} />
          </fieldset>

          <div>
            <Label
              htmlFor={id('jobSpecUrl')}
              aside={
                <span className="field-optional" aria-hidden="true">
                  {FORM.jobSpecUrl.optional}
                </span>
              }
            >
              {FORM.jobSpecUrl.label}
            </Label>
            <div className="ink-line" data-invalid={errors.jobSpecUrl !== undefined}>
              <input
                id={id('jobSpecUrl')}
                className="ink-input"
                type="url"
                inputMode="url"
                autoComplete="url"
                spellCheck={false}
                autoCapitalize="none"
                maxLength={MAX_JOB_SPEC_URL_CHARS}
                placeholder={FORM.jobSpecUrl.placeholder}
                aria-label={FORM.jobSpecUrl.ariaLabel}
                value={draft.jobSpecUrl}
                onChange={event => update('jobSpecUrl', event.target.value)}
                aria-invalid={errors.jobSpecUrl !== undefined}
                aria-describedby={describedBy(
                  errors.jobSpecUrl !== undefined && id('jobSpecUrl-error'),
                )}
              />
            </div>
            <FieldError id={id('jobSpecUrl-error')} error={errors.jobSpecUrl} />
          </div>
        </div>

        {/* Pitch & declaration */}
        <div className={sectionClass}>
          <div>
            <Label
              htmlFor={id('pitch')}
              aside={
                <span
                  className="pitch-count"
                  aria-hidden="true"
                  data-near={pitchCount >= 360 && pitchCount <= MAX_PITCH_CHARS}
                  data-over={pitchCount > MAX_PITCH_CHARS}
                >
                  {pitchCount} / {MAX_PITCH_CHARS}
                </span>
              }
            >
              {FORM.pitch.label}
            </Label>
            <textarea
              id={id('pitch')}
              className="ink-pitch"
              rows={isDesktop ? 3 : 4}
              required
              maxLength={MAX_PITCH_CHARS}
              placeholder={FORM.pitch.placeholder}
              value={draft.pitch}
              onChange={event => update('pitch', event.target.value)}
              aria-invalid={errors.pitch !== undefined}
              aria-describedby={describedBy(errors.pitch !== undefined && id('pitch-error'))}
            />
            <p className="sr-only" aria-live="polite">
              {milestone}
            </p>
            <FieldError id={id('pitch-error')} error={errors.pitch} />
          </div>

          <div>
            <label className="ink-check">
              <input
                id={id('real')}
                type="checkbox"
                checked={draft.isRealJob}
                onChange={event => update('isRealJob', event.target.checked)}
                aria-describedby={id('real-note')}
              />
              <i aria-hidden="true" />
              {FORM.realJob.label}
            </label>
            <p id={id('real-note')} className="field-help -mt-0.5 pl-[29px]">
              {FORM.realJob.disclosure}
            </p>
          </div>
        </div>

        <div
          className={
            isDesktop
              ? 'sheet-section mt-auto flex flex-col items-center gap-2 pt-[14px]'
              : 'sheet-section flex flex-col items-center gap-2.5 pt-[22px]'
          }
        >
          {needsHumanFirst && showSlot ? (
            <p className="paper-notice m-0 w-full text-[14.5px] italic" role="alert">
              {FORM.humanCheckFirst}
            </p>
          ) : null}
          {showSlot ? (
            <div
              ref={element => registerSlot('form', element)}
              className="turnstile-slot"
              data-size={turnstile.size}
            />
          ) : null}
          <button type="submit" className={`press ${isDesktop ? '' : 'w-full'}`}>
            <svg width="15" height="17" viewBox="0 0 15 17" aria-hidden="true">
              <path
                d="M3.5 2.5 H13.5 V15.5 H3.5 Z"
                fill="none"
                stroke="#c8a55a"
                strokeOpacity="0.6"
                strokeWidth="0.9"
              />
              <path d="M1.5 1 H11.5 V14 H1.5 Z" fill="#172030" stroke="#efe7d5" strokeWidth="1" />
              <path d="M1.5 7.5 H11.5 M6.5 1 V14" fill="none" stroke="#c8a55a" strokeWidth="0.9" />
            </svg>
            {FORM.fold}
          </button>
          <p className="foot-hint m-0 px-1">{FORM.footHint}</p>
        </div>
      </div>
      <p className="sr-only" aria-live="assertive">
        {summary}
      </p>
    </Deckle>
  );

  if (isDesktop) {
    return (
      <div ref={sheetWrapRef} className="h-full">
        {sheet}
      </div>
    );
  }
  return (
    <div className="relative z-10 min-h-dvh pb-6">
      <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[rgb(200_165_90/0.16)] bg-[rgba(8,9,13,0.9)] px-5 py-1.5 backdrop-blur-md">
        <p className="lockup-title m-0 whitespace-nowrap text-[19px] min-[400px]:text-[21px]">
          {HALL.title}
        </p>
        <button
          type="button"
          className="hall-close"
          aria-label={HALL.closeApplication}
          title={HALL.closeApplication}
          onClick={closeSheet}
        >
          <CloseIcon size={17} />
        </button>
      </div>
      <div ref={sheetWrapRef} className="paper-shadow mx-[10px] mt-2.5">
        {sheet}
      </div>
    </div>
  );
};
