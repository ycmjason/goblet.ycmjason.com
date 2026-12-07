import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { AUDIO } from '../copy';
import { isIosDevice } from '../lib/audio';

const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

const SoundPromptDialog = ({
  reducedMotion,
  showIosSilentHint,
  onChoose,
}: {
  readonly reducedMotion: boolean;
  readonly showIosSilentHint: boolean;
  readonly onChoose: (enabled: boolean) => void;
}) => {
  const isPresent = useIsPresent();
  const headingRef = useRef<HTMLHeadingElement>(null);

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
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPresent, onChoose]);

  return (
    <motion.div
      className={`fixed inset-x-0 top-[var(--sponsor-bar-h)] bottom-0 z-30 flex items-end justify-center overflow-y-auto overscroll-contain bg-[radial-gradient(circle_at_50%_40%,rgb(4_5_9/0.08),rgb(4_5_9/0.46)_84%)] px-5 pt-3 pb-[max(20px,min(8vh,78px),calc(env(safe-area-inset-bottom)+14px))] min-[900px]:pb-[max(24px,min(11.5vh,84px))] ${isPresent ? '' : 'pointer-events-none'}`}
      role="dialog"
      aria-labelledby="sound-prompt-heading"
      aria-describedby={
        showIosSilentHint ? 'sound-prompt-note sound-prompt-ios-hint' : 'sound-prompt-note'
      }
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
        className="sound-prompt-card max-h-full w-full max-w-[316px] overflow-y-auto"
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
            type="button"
            className="sound-btn sound-btn-yes"
            onClick={event => dismiss(true, event.detail === 0)}
          >
            {AUDIO.promptYes}
          </button>
          <button
            type="button"
            className="sound-btn sound-btn-no"
            onClick={event => dismiss(false, event.detail === 0)}
          >
            {AUDIO.promptNo}
          </button>
        </div>

        {showIosSilentHint ? (
          <p id="sound-prompt-ios-hint" className="sound-prompt-ios-hint m-0">
            {AUDIO.promptIosSilentHint}
          </p>
        ) : null}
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
  showIosSilentHint,
  onChoose,
}: {
  readonly open: boolean;
  readonly reducedMotion?: boolean;
  /** Defaults to whether this is an iPhone, iPad or iPod. */
  readonly showIosSilentHint?: boolean;
  readonly onChoose: (enabled: boolean) => void;
}) => {
  const [onIos] = useState(() => isIosDevice());
  return (
    <AnimatePresence>
      {open ? (
        <SoundPromptDialog
          key="sound-prompt"
          reducedMotion={reducedMotion}
          showIosSilentHint={showIosSilentHint ?? onIos}
          onChoose={onChoose}
        />
      ) : null}
    </AnimatePresence>
  );
};
