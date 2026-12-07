import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { useEffect, useRef } from 'react';
import { HUMAN_CHECK, THROW } from '../copy';
import { useTurnstile } from '../hooks/useTurnstile';
import { cancelSubmission } from '../lib/submission';
import { turnstile } from '../lib/turnstile';
import { registerSlot } from '../lib/turnstileSlots';
import { Deckle } from './Deckle';

const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

const HumanCheckDialog = ({
  reducedMotion,
  status,
  message,
}: {
  readonly reducedMotion: boolean;
  readonly status: ReturnType<typeof useTurnstile>['status'];
  readonly message: string | undefined;
}) => {
  const isPresent = useIsPresent();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!isPresent) {
      // Park Turnstile immediately when the exit animation starts so the widget never lingers.
      registerSlot('overlay', null);
      return;
    }
    headingRef.current?.focus();
    // Escape returns to aiming, even though the flame is still holding the application.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelSubmission('throw');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPresent]);

  return (
    <motion.div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-[rgba(4,5,9,0.58)] p-4 backdrop-blur-[4px] ${isPresent ? '' : 'pointer-events-none'}`}
      role="dialog"
      aria-labelledby="human-check-heading"
      inert={!isPresent}
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reducedMotion ? 0 : 0.24 } }}
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : { opacity: 0, transition: { duration: 0.2, ease: EXIT_EASE } }
      }
    >
      <motion.div
        className="paper-shadow w-full max-w-[420px]"
        initial={reducedMotion ? false : { opacity: 0, y: 24, scale: 0.96 }}
        animate={{
          opacity: 1,
          y: 0,
          scale: 1,
          transition: { duration: reducedMotion ? 0 : 0.34, ease: ENTER_EASE },
        }}
        exit={
          reducedMotion
            ? { opacity: 0, transition: { duration: 0 } }
            : { opacity: 0, y: 18, scale: 0.97, transition: { duration: 0.2, ease: EXIT_EASE } }
        }
      >
        <Deckle seed={57} amp={1.6} className="px-5 pt-7 pb-6 text-center min-[480px]:px-7">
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
            <div
              ref={element => registerSlot('overlay', isPresent ? element : null)}
              className="turnstile-slot"
              data-size={turnstile.size}
            />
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
            <button
              type="button"
              className="paper-ctl"
              onClick={() => {
                if (isPresent) {
                  cancelSubmission('throw');
                }
              }}
            >
              <span>{HUMAN_CHECK.returnToAim}</span>
            </button>
            <button
              type="button"
              className="paper-ctl"
              onClick={() => {
                if (isPresent) {
                  cancelSubmission('form');
                }
              }}
            >
              <span>{THROW.unfold}</span>
            </button>
          </div>
        </Deckle>
      </motion.div>
    </motion.div>
  );
};

/**
 * A calm cotton-rag card over the flaring Goblet, shown only when Cloudflare asks for a human
 * check while an application is waiting to be recorded. The draft is never at risk.
 */
export const HumanCheckOverlay = ({
  open,
  reducedMotion = false,
}: {
  readonly open: boolean;
  readonly reducedMotion?: boolean;
}) => {
  const { status } = useTurnstile();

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
    <AnimatePresence>
      {open ? (
        <HumanCheckDialog
          key="human-check"
          reducedMotion={reducedMotion}
          status={status}
          message={message}
        />
      ) : null}
    </AnimatePresence>
  );
};
