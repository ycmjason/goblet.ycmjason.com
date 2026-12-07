import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { useEffect, useRef } from 'react';
import { AUDIO } from '../copy';

const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

const SoundPromptDialog = ({
  reducedMotion,
  onChoose,
}: {
  readonly reducedMotion: boolean;
  readonly onChoose: (enabled: boolean) => void;
}) => {
  const isPresent = useIsPresent();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);

  const dismiss = (enabled: boolean, restoreFocus: boolean) => {
    if (!isPresent) {
      return;
    }
    onChoose(enabled);
    if (restoreFocus) {
      // Focus the visible BGM toggle after arrival controls mount so keyboard users never drop to `<body>`
      // without surfacing the `sr-only` arrival control on mouse/touch clicks.
      requestAnimationFrame(() => {
        const target = document.querySelector<HTMLElement>('[data-control="bgm"]');
        target?.focus();
      });
    }
  };

  useEffect(() => {
    if (!isPresent) {
      return;
    }
    headingRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        onChoose(false);
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('[data-control="bgm"]')?.focus();
        });
        return;
      }
      if (event.key === 'Tab') {
        const first = yesRef.current;
        const last = noRef.current;
        if (first === null || last === null) {
          return;
        }
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === headingRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPresent, onChoose]);

  return (
    <motion.div
      className={`fixed inset-0 z-40 flex items-end justify-center overscroll-contain bg-[radial-gradient(circle_at_50%_40%,rgb(4_5_9/0.08),rgb(4_5_9/0.46)_84%)] px-5 pb-[max(78px,11vh)] min-[900px]:pb-[max(84px,11.5vh)] ${isPresent ? '' : 'pointer-events-none'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sound-prompt-heading"
      aria-describedby="sound-prompt-note"
      inert={!isPresent}
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reducedMotion ? 0 : 0.32, ease: ENTER_EASE } }}
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : { opacity: 0, transition: { duration: 0.24, ease: EXIT_EASE } }
      }
    >
      <motion.div
        className="sound-prompt-card w-full max-w-[316px]"
        initial={reducedMotion ? false : { opacity: 0, y: 20, scale: 0.96 }}
        animate={{
          opacity: 1,
          y: 0,
          scale: 1,
          transition: { duration: reducedMotion ? 0 : 0.42, ease: ENTER_EASE },
        }}
        exit={
          reducedMotion
            ? { opacity: 0, transition: { duration: 0 } }
            : { opacity: 0, y: 14, scale: 0.97, transition: { duration: 0.22, ease: EXIT_EASE } }
        }
      >
        <div className="sound-prompt-rule" aria-hidden="true">
          <span className="sound-prompt-line" />
          <span className="toss-diamond" />
          <span className="sound-prompt-line" />
        </div>

        <h2
          id="sound-prompt-heading"
          ref={headingRef}
          tabIndex={-1}
          className="sound-prompt-title m-0"
        >
          {AUDIO.promptHeading}
        </h2>

        <p id="sound-prompt-note" className="sound-prompt-note m-0">
          {AUDIO.promptNote}
        </p>

        <div className="mt-2.5 grid w-full grid-cols-2 gap-3">
          <button
            ref={yesRef}
            type="button"
            className="sound-btn sound-btn-yes"
            onClick={event => dismiss(true, event.detail === 0)}
          >
            {AUDIO.promptYes}
          </button>
          <button
            ref={noRef}
            type="button"
            className="sound-btn sound-btn-no"
            onClick={event => dismiss(false, event.detail === 0)}
          >
            {AUDIO.promptNo}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};

/**
 * Entry prompt positioned in the lower-centre band so the Goblet, smouldering in the sleeping hall,
 * remains clearly visible above it while capturing a real user gesture to unlock looping BGM and
 * reactive fire SFX. Answering it is also what wakes the hall.
 */
export const SoundPrompt = ({
  open,
  reducedMotion = false,
  onChoose,
}: {
  readonly open: boolean;
  readonly reducedMotion?: boolean;
  readonly onChoose: (enabled: boolean) => void;
}) => (
  <AnimatePresence>
    {open ? (
      <SoundPromptDialog key="sound-prompt" reducedMotion={reducedMotion} onChoose={onChoose} />
    ) : null}
  </AnimatePresence>
);
