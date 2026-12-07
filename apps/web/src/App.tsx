import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApplicationSheet } from './components/ApplicationSheet';
import { ArrivalStage } from './components/ArrivalStage';
import { AudioControls } from './components/AudioControls';
import { type FoldOriginRect, FoldTransition } from './components/FoldTransition';
import { GobletCanvas } from './components/GobletCanvas';
import { GobletFallback } from './components/GobletFallback';
import { HallBackdrop } from './components/HallBackdrop';
import { Lockup, UtilityLinks, Whisper } from './components/HallChrome';
import { HumanCheckOverlay } from './components/HumanCheckOverlay';
import { ReceiptSheet } from './components/ReceiptSheet';
import { SoundPrompt } from './components/SoundPrompt';
import { ThrowStage } from './components/ThrowStage';
import { TurnstileHost } from './components/TurnstileHost';
import { useHumanCheckOpen } from './hooks/useHumanCheckOpen';
import {
  COARSE_POINTER_QUERY,
  useMediaQuery,
  usePrefersReducedMotion,
} from './hooks/useMediaQuery';
import { useViewport } from './hooks/useViewport';
import { analytics } from './lib/analytics';
import { gobletAudio } from './lib/audio';
import type { EngineMode, GobletEngine } from './scene/engineTypes';
import {
  computeHallLayout,
  DESKTOP_MIN_WIDTH,
  desktopSheetWidth,
  SHEET_MARGIN,
} from './scene/layout';
import { audioStore, useAudio } from './store/audioStore';
import { gobletStore, type Stage, useGoblet } from './store/gobletStore';

const ENGINE_MODE: Readonly<Record<Stage, EngineMode>> = {
  arrival: 'arrival',
  form: 'idle',
  folding: 'aiming',
  throw: 'aiming',
  burning: 'burning',
  receipt: 'receipt',
};

/** Delay after first 3D orbit/zoom on mobile before showing the breathing cup outline glow. */
const MOBILE_OUTLINE_DELAY_MS = 3_000;
const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

type Renderer = 'fallback' | 'webgl';

export const App = () => {
  const stage = useGoblet(state => state.stage);
  const practice = useGoblet(state => state.practice);
  const draft = useGoblet(state => state.draft);
  const soundPrompted = useAudio(state => state.prompted);
  const bgmMuted = useAudio(state => state.bgmMuted);
  const sfxMuted = useAudio(state => state.sfxMuted);
  const { width, height } = useViewport();
  const isDesktop = width >= DESKTOP_MIN_WIDTH;
  const coarse = useMediaQuery(COARSE_POINTER_QUERY);
  const reducedMotion = usePrefersReducedMotion();
  const [renderer, setRenderer] = useState<Renderer>('fallback');
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [idleOutline, setIdleOutline] = useState(false);
  const [fallbackWarm, setFallbackWarm] = useState(false);
  const engineRef = useRef<GobletEngine | undefined>(undefined);
  const outlineTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const warmTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const foldOriginRef = useRef<FoldOriginRect | undefined>(undefined);
  const humanCheckOpen = useHumanCheckOpen();
  const soundPromptOpen = !soundPrompted && stage === 'arrival';
  const showAudioControls = soundPrompted && stage === 'arrival';

  const layout = useMemo(() => computeHallLayout(width, height, stage), [width, height, stage]);
  const warm = stage === 'burning' || fallbackWarm;
  const useWebgl = !reducedMotion && !webglUnavailable;
  const isMobileLike = !isDesktop || coarse;

  const clearOutlineTimer = useCallback(() => {
    if (outlineTimerRef.current !== undefined) {
      clearTimeout(outlineTimerRef.current);
      outlineTimerRef.current = undefined;
    }
  }, []);

  // Reset the post-interaction mobile outline timer whenever leaving arrival or changing mode.
  useEffect(() => {
    if (stage !== 'arrival' || !isMobileLike) {
      clearOutlineTimer();
      setIdleOutline(false);
    }
    return clearOutlineTimer;
  }, [stage, isMobileLike, clearOutlineTimer]);

  // Allow pressing Escape in `form` (when no human-check overlay is up) to glide back to arrival.
  useEffect(() => {
    if (stage !== 'form' || humanCheckOpen) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) {
        return;
      }
      const active = event.target;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement
      ) {
        return;
      }
      gobletStore.getState().setStage('arrival');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, humanCheckOpen]);

  const onReady = useCallback((engine: GobletEngine) => {
    engineRef.current = engine;
    setRenderer('webgl');
  }, []);
  const onUnavailable = useCallback(() => {
    engineRef.current = undefined;
    setWebglUnavailable(true);
    setRenderer('fallback');
  }, []);
  const onChooseSound = useCallback((enabled: boolean) => {
    audioStore.getState().chooseSound(enabled);
    gobletAudio.setMuted(!enabled, !enabled);
    analytics.track({ name: 'sound_choice', props: { enabled } });
  }, []);

  const onToggleBgm = useCallback(() => {
    audioStore.getState().toggleBgm();
    const { bgmMuted: nextBgm, sfxMuted: nextSfx } = audioStore.getState();
    gobletAudio.setMuted(nextBgm, nextSfx);
    analytics.track({ name: 'audio_toggled', props: { channel: 'bgm', muted: nextBgm } });
  }, []);

  const onToggleSfx = useCallback(() => {
    audioStore.getState().toggleSfx();
    const { bgmMuted: nextBgm, sfxMuted: nextSfx } = audioStore.getState();
    gobletAudio.setMuted(nextBgm, nextSfx);
    analytics.track({ name: 'audio_toggled', props: { channel: 'sfx', muted: nextSfx } });
  }, []);

  const lastTrackedStageRef = useRef<string>('arrival:false');
  useEffect(() => {
    gobletAudio.setMode(ENGINE_MODE[stage]);
    const key = `${stage}:${String(practice)}`;
    if (lastTrackedStageRef.current !== key) {
      lastTrackedStageRef.current = key;
      analytics.track({ name: 'stage_changed', props: { stage, practice } });
    }
  }, [stage, practice]);

  useEffect(() => {
    const { bgmMuted: initialBgm, sfxMuted: initialSfx } = audioStore.getState();
    if (!initialBgm || !initialSfx) {
      gobletAudio.setMuted(initialBgm, initialSfx);
    }
    return () => {
      gobletAudio.setMuted(true, true);
    };
  }, []);

  const onIgnite = useCallback((warmPulse = false) => {
    engineRef.current?.ignite(warmPulse);
    gobletAudio.playIgnite(warmPulse);
    if (warmPulse && engineRef.current === undefined) {
      if (warmTimerRef.current !== undefined) {
        clearTimeout(warmTimerRef.current);
      }
      setFallbackWarm(true);
      warmTimerRef.current = setTimeout(() => {
        warmTimerRef.current = undefined;
        setFallbackWarm(false);
      }, 900);
    }
  }, []);

  useEffect(
    () => () => {
      if (warmTimerRef.current !== undefined) {
        clearTimeout(warmTimerRef.current);
      }
    },
    [],
  );

  const onGobletClick = useCallback(() => {
    if (gobletStore.getState().stage !== 'arrival') {
      return;
    }
    clearOutlineTimer();
    setIdleOutline(false);
    gobletStore.getState().setStage('form');
  }, [clearOutlineTimer]);

  const onArrivalInteract = useCallback(() => {
    if (gobletStore.getState().stage !== 'arrival' || !isMobileLike) {
      return;
    }
    if (outlineTimerRef.current !== undefined || idleOutline) {
      return;
    }
    outlineTimerRef.current = setTimeout(() => {
      outlineTimerRef.current = undefined;
      if (gobletStore.getState().stage === 'arrival') {
        setIdleOutline(true);
      }
    }, MOBILE_OUTLINE_DELAY_MS);
  }, [isMobileLike, idleOutline]);

  const onRequestFold = useCallback(
    (rect: FoldOriginRect | undefined) => {
      if (gobletStore.getState().stage !== 'form') {
        return;
      }
      foldOriginRef.current = rect;
      if (reducedMotion) {
        gobletStore.getState().fold();
        return;
      }
      gobletStore.getState().beginFolding();
    },
    [reducedMotion],
  );

  const onRequestPractice = useCallback(
    (rect: FoldOriginRect | undefined) => {
      if (gobletStore.getState().stage !== 'form') {
        return;
      }
      foldOriginRef.current = rect;
      if (reducedMotion) {
        gobletStore.getState().startPractice();
        return;
      }
      gobletStore.getState().beginPracticeFolding();
    },
    [reducedMotion],
  );

  const onFoldComplete = useCallback(() => {
    const state = gobletStore.getState();
    if (state.stage !== 'folding') {
      return;
    }
    if (state.practice) {
      state.startPractice();
      return;
    }
    state.fold();
  }, []);

  const onFoldCancel = useCallback(() => {
    if (gobletStore.getState().stage === 'folding') {
      gobletStore.getState().unfold();
    }
  }, []);

  useEffect(() => {
    if (!useWebgl) {
      engineRef.current = undefined;
      setRenderer('fallback');
    }
  }, [useWebgl]);

  const sheetWidth = desktopSheetWidth(width);
  const sheetVariants = {
    hidden: isDesktop ? { opacity: 0, x: 76, y: 12, rotate: 1.1 } : { opacity: 0, y: 54 },
    visible: {
      opacity: 1,
      x: 0,
      y: 0,
      rotate: 0,
      transition: { duration: isDesktop ? 0.5 : 0.44, ease: ENTER_EASE },
    },
    exit: (nextStage: Stage) => {
      if (reducedMotion || nextStage === 'folding') {
        return { opacity: 0, transition: { duration: 0 } };
      }
      return isDesktop
        ? {
            opacity: 0,
            x: 68,
            y: 12,
            rotate: 0.9,
            transition: { duration: 0.32, ease: EXIT_EASE },
          }
        : {
            opacity: 0,
            y: 44,
            transition: { duration: 0.28, ease: EXIT_EASE },
          };
    },
  };
  const motionProps = {
    variants: sheetVariants,
    initial: reducedMotion ? (false as const) : 'hidden',
    animate: 'visible',
    exit: 'exit',
  };
  const instantExit = { opacity: 0, transition: { duration: 0 } };
  const rootStyle = {
    '--rim-x': `${layout.rimX}px`,
    '--rim-y': `${layout.rimY}px`,
    '--s': String(layout.scale),
  } as CSSProperties;

  const isTossChrome = stage === 'folding' || stage === 'throw' || stage === 'burning';
  const showDesktopSideChrome = isDesktop && (stage === 'form' || stage === 'receipt');

  return (
    <div
      className="relative min-h-dvh"
      data-stage={stage}
      data-renderer={renderer}
      data-idle-outline={idleOutline ? 'true' : 'false'}
      style={rootStyle}
    >
      {/* While a modal overlay is up, everything behind it stays inert. */}
      <div inert={humanCheckOpen || soundPromptOpen}>
        <HallBackdrop
          layout={layout}
          warm={warm}
          width={width}
          height={height}
          minimal={renderer === 'webgl'}
        />
        <GobletFallback
          layout={layout}
          warm={warm}
          visible={renderer === 'fallback'}
          animate={!reducedMotion}
          interactive={stage === 'arrival'}
          idleOutline={idleOutline}
          onGobletClick={onGobletClick}
        />
        {useWebgl ? (
          <GobletCanvas
            layout={layout}
            mode={ENGINE_MODE[stage]}
            width={width}
            height={height}
            visible={renderer === 'webgl'}
            idleOutline={idleOutline}
            onGobletClick={onGobletClick}
            onInteract={onArrivalInteract}
            onReady={onReady}
            onUnavailable={onUnavailable}
          />
        ) : null}

        <AnimatePresence>
          {showDesktopSideChrome ? (
            <motion.div
              key="desktop-side-lockup"
              className="pointer-events-auto fixed top-[52px] left-16 z-20"
              initial={reducedMotion ? false : { opacity: 0, x: -30 }}
              animate={{
                opacity: 1,
                x: 0,
                transition: { duration: reducedMotion ? 0 : 0.46, ease: ENTER_EASE },
              }}
              exit={
                reducedMotion
                  ? instantExit
                  : { opacity: 0, x: -24, transition: { duration: 0.28, ease: EXIT_EASE } }
              }
            >
              <Lockup />
              <AnimatePresence>
                {stage === 'form' ? (
                  <motion.div
                    key="desktop-whisper"
                    initial={reducedMotion ? false : { opacity: 0, y: -8 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: {
                        duration: reducedMotion ? 0 : 0.36,
                        delay: reducedMotion ? 0 : 0.08,
                        ease: ENTER_EASE,
                      },
                    }}
                    exit={
                      reducedMotion
                        ? instantExit
                        : { opacity: 0, y: -6, transition: { duration: 0.2, ease: EXIT_EASE } }
                    }
                  >
                    <Whisper className="mt-3" />
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {isDesktop && isTossChrome ? (
            <motion.div
              key="desktop-toss-lockup"
              className="pointer-events-none fixed top-[32px] left-12 z-20"
              initial={reducedMotion ? false : { opacity: 0, x: -16, y: -12 }}
              animate={{
                opacity: 0.9,
                x: 0,
                y: 0,
                transition: { duration: reducedMotion ? 0 : 0.4, ease: ENTER_EASE },
              }}
              exit={
                reducedMotion
                  ? instantExit
                  : { opacity: 0, y: -12, transition: { duration: 0.24, ease: EXIT_EASE } }
              }
            >
              <Lockup compact />
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {!isDesktop && isTossChrome ? (
            <motion.div
              key="mobile-toss-lockup"
              className="pointer-events-none fixed top-[18px] left-5 z-20"
              initial={reducedMotion ? false : { opacity: 0, y: -14 }}
              animate={{
                opacity: 0.9,
                y: 0,
                transition: { duration: reducedMotion ? 0 : 0.36, ease: ENTER_EASE },
              }}
              exit={
                reducedMotion
                  ? instantExit
                  : { opacity: 0, y: -12, transition: { duration: 0.22, ease: EXIT_EASE } }
              }
            >
              <Lockup compact />
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {showDesktopSideChrome ? (
            <motion.div
              key="desktop-side-links"
              className="pointer-events-none fixed bottom-[22px] left-16 z-20"
              initial={reducedMotion ? false : { opacity: 0, y: 18 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: {
                  duration: reducedMotion ? 0 : 0.42,
                  delay: reducedMotion ? 0 : 0.06,
                  ease: ENTER_EASE,
                },
              }}
              exit={
                reducedMotion
                  ? instantExit
                  : { opacity: 0, y: 14, transition: { duration: 0.24, ease: EXIT_EASE } }
              }
            >
              <UtilityLinks />
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {stage === 'arrival' ? (
            <ArrivalStage key="arrival" reducedMotion={reducedMotion} />
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {showAudioControls ? (
            <AudioControls
              key="audio-controls"
              bgmMuted={bgmMuted}
              sfxMuted={sfxMuted}
              isDesktop={isDesktop}
              reducedMotion={reducedMotion}
              onToggleBgm={onToggleBgm}
              onToggleSfx={onToggleSfx}
            />
          ) : null}
        </AnimatePresence>

        <AnimatePresence custom={stage}>
          {stage === 'form' ? (
            <motion.div
              key="sheet"
              custom={stage}
              {...motionProps}
              className={isDesktop ? 'fixed top-[26px] bottom-[24px] z-10' : 'relative z-10'}
              style={
                isDesktop
                  ? { right: SHEET_MARGIN, width: sheetWidth, transformPerspective: 1200 }
                  : { transformPerspective: 1200 }
              }
            >
              {isDesktop ? (
                <div className="paper-shadow h-full rotate-[-0.55deg]">
                  <ApplicationSheet
                    isDesktop
                    onRequestFold={onRequestFold}
                    onRequestPractice={onRequestPractice}
                  />
                </div>
              ) : (
                <ApplicationSheet
                  isDesktop={false}
                  onRequestFold={onRequestFold}
                  onRequestPractice={onRequestPractice}
                />
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>

        {stage === 'folding' ? (
          <FoldTransition
            originRect={foldOriginRef.current}
            width={width}
            height={height}
            isDesktop={isDesktop}
            draft={draft}
            practice={practice}
            onComplete={onFoldComplete}
            onCancel={onFoldCancel}
          />
        ) : null}

        <AnimatePresence>
          {stage === 'throw' || stage === 'burning' ? (
            <motion.div
              key="throw-stage"
              className="pointer-events-none fixed inset-0 z-10"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              exit={
                reducedMotion
                  ? instantExit
                  : {
                      opacity: 0,
                      y: 16,
                      transition: { duration: 0.26, ease: EXIT_EASE },
                    }
              }
            >
              <ThrowStage
                layout={layout}
                width={width}
                height={height}
                isDesktop={isDesktop}
                staticRenderer={renderer === 'fallback'}
                reducedMotion={reducedMotion}
                engineRef={engineRef}
                onIgnite={onIgnite}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {stage === 'receipt' && isDesktop ? (
            <div
              key="desktop-receipt"
              className="pointer-events-none fixed top-1/2 z-10 -translate-y-1/2"
              style={{ right: 'max(32px, calc(25vw - 250px))' }}
            >
              <motion.div
                className="pointer-events-auto"
                initial={reducedMotion ? false : { opacity: 0, x: 72, y: 12, scale: 0.98 }}
                animate={{
                  opacity: 1,
                  x: 0,
                  y: 0,
                  scale: 1,
                  transition: { duration: reducedMotion ? 0 : 0.52, ease: ENTER_EASE },
                }}
                exit={
                  reducedMotion
                    ? instantExit
                    : { opacity: 0, x: -40, transition: { duration: 0.28, ease: EXIT_EASE } }
                }
              >
                <ReceiptSheet isDesktop />
              </motion.div>
            </div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {stage === 'receipt' && !isDesktop ? (
            <motion.div
              key="mobile-receipt"
              className="fixed inset-0 z-10 flex flex-col items-center gap-6 overflow-y-auto px-0 pt-10 pb-4"
              initial={reducedMotion ? false : { opacity: 0, y: 48 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: { duration: reducedMotion ? 0 : 0.48, ease: ENTER_EASE },
              }}
              exit={
                reducedMotion
                  ? instantExit
                  : { opacity: 0, y: 40, transition: { duration: 0.26, ease: EXIT_EASE } }
              }
            >
              <Lockup centred />
              <ReceiptSheet isDesktop={false} />
              <UtilityLinks className="justify-center text-[10px]" />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <TurnstileHost />
      <SoundPrompt open={soundPromptOpen} reducedMotion={reducedMotion} onChoose={onChooseSound} />
      <HumanCheckOverlay open={humanCheckOpen} reducedMotion={reducedMotion} />
    </div>
  );
};
