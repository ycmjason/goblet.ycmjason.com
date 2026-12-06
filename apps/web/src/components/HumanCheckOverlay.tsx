import { useEffect, useRef } from 'react';
import { HUMAN_CHECK, THROW } from '../copy';
import { useTurnstile } from '../hooks/useTurnstile';
import { cancelSubmission } from '../lib/submission';
import { turnstile } from '../lib/turnstile';
import { registerSlot } from '../lib/turnstileSlots';
import { useGoblet } from '../store/gobletStore';
import { Deckle } from './Deckle';

const NEEDS_HUMAN = new Set(['interactive', 'expired', 'error']);

/**
 * A calm cotton-rag card over the flaring Goblet, shown only when Cloudflare asks for a human
 * check while an application is waiting to be recorded. The draft is never at risk.
 */
export const HumanCheckOverlay = () => {
  const stage = useGoblet(state => state.stage);
  const { status } = useTurnstile();
  const wasOpen = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const open =
    stage === 'burning' && (NEEDS_HUMAN.has(status) || (wasOpen.current && status !== 'ready'));
  useEffect(() => {
    if (open && !wasOpen.current) {
      headingRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return null;
  }

  const message = (() => {
    switch (status) {
      case 'expired':
        return HUMAN_CHECK.expired;
      case 'error':
        return HUMAN_CHECK.failed;
      case 'verifying':
      case 'loading':
        return HUMAN_CHECK.loading;
      default:
        return undefined;
    }
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(4,5,9,0.55)] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="human-check-heading"
    >
      <div className="paper-shadow w-full max-w-[420px]">
        <Deckle seed={57} amp={1.6} className="px-7 pt-7 pb-6 text-center">
          <div className="stamp">{HUMAN_CHECK.stamp}</div>
          <h2
            id="human-check-heading"
            ref={headingRef}
            tabIndex={-1}
            className="receipt-heading mt-4 mb-3 text-[24px]"
          >
            {HUMAN_CHECK.heading}
          </h2>
          <p className="m-0 text-left text-[16px] leading-[1.5]">{HUMAN_CHECK.body}</p>
          <div className="mt-5 flex justify-center">
            <div ref={element => registerSlot('overlay', element)} className="turnstile-slot" />
          </div>
          {message === undefined ? null : (
            <p className="field-help mt-3 text-center" role="status">
              {message}
            </p>
          )}
          {status === 'error' ? (
            <button type="button" className="paper-ctl mt-1" onClick={() => turnstile.retry()}>
              <span>{HUMAN_CHECK.retry}</span>
            </button>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-8 border-t border-[rgba(31,25,20,0.16)] pt-3">
            <button type="button" className="paper-ctl" onClick={() => cancelSubmission('throw')}>
              <span>{HUMAN_CHECK.returnToAim}</span>
            </button>
            <button type="button" className="paper-ctl" onClick={() => cancelSubmission('form')}>
              <span>{THROW.unfold}</span>
            </button>
          </div>
        </Deckle>
      </div>
    </div>
  );
};
