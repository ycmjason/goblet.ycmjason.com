import { AnimatePresence, motion } from 'motion/react';
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrivalStage } from './components/ArrivalStage';
import { AudioControls } from './components/AudioControls';
import type { FoldOriginRect } from './components/FoldTransition';
import { GobletCanvas } from './components/GobletCanvas';
import { GobletFallback } from './components/GobletFallback';
import { HallBackdrop } from './components/HallBackdrop';
import { Lockup, UtilityLinks, Whisper } from './components/HallChrome';
import { HumanCheckOverlay } from './components/HumanCheckOverlay';
import { ReceiptSheet } from './components/ReceiptSheet';
import { SoundPrompt } from './components/SoundPrompt';
import { SponsorBanner } from './components/SponsorBanner';
import { defineLazyStage, LazyStage } from './components/StageBoundary';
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
import {
  type HallRenderer,
  hallRendererFor,
  initialHallRenderer,
  isDeferredWorkDue,
  shouldShowPoster,
} from './lib/hallRenderer';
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

/** Analytics loads once the hall settles, or after this long at the latest. */
const ANALYTICS_DEADLINE_MS = 3_000;

// The heavy interactive stages (and `@goblet/api`, `effect` and the throw physics they pull in)
// stay out of the boot chunk and prefetch once the hall settles (`prefetchStages`). `ReceiptSheet`
// stays eager (~1 kB gz, zero extra deps) so a confirmed submission can never fail to render.
const applicationStage = defineLazyStage(
  async () => (await import('./components/ApplicationSheet')).ApplicationSheet,
);
const foldStage = defineLazyStage(
  async () => (await import('./components/FoldTransition')).FoldTransition,
);
const throwStage = defineLazyStage(
  async () => (await import('./components/ThrowStage')).ThrowStage,
);
const sponsorStage = defineLazyStage(
  async () => (await import('./components/SponsorModal')).SponsorModal,
);

const prefetchStages = (): void => {
  applicationStage.prefetch();
  foldStage.prefetch();
  throwStage.prefetch();
};

const wrapDesktopSheet = (node: ReactNode) => (
  <div className="paper-shadow h-full rotate-[-0.55deg]">{node}</div>
);

const hasSponsorQueryParam = (): boolean => {
  if (typeof window === 'undefined') {
    return false;
  }
  return new URLSearchParams(window.location.search).get('sponsor') === '1';
};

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
  const [renderer, setRenderer] = useState<HallRenderer>(() => initialHallRenderer(reducedMotion));
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [idleOutline, setIdleOutline] = useState(false);
  const [fallbackWarm, setFallbackWarm] = useState(false);
  const [sheetLoaded, setSheetLoaded] = useState(() => applicationStage.getCached() !== undefined);
  const [sponsorOpen, setSponsorOpen] = useState(hasSponsorQueryParam);
  const sponsorTriggerRef = useRef<HTMLElement | null>(null);
  const onSheetReady = useCallback(() => setSheetLoaded(true), []);
  const engineRef = useRef<GobletEngine | undefined>(undefined);
  const outlineTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const warmTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const foldOriginRef = useRef<FoldOriginRect | undefined>(undefined);
  const humanCheckOpen = useHumanCheckOpen();
  const soundPromptOpen = !soundPrompted && stage === 'arrival' && !sponsorOpen;
  const showAudioControls = soundPrompted && stage === 'arrival';
  const showSponsorBanner = stage === 'arrival' || stage === 'receipt';

  useEffect(() => {
    if (!hasSponsorQueryParam()) {
      return;
    }
    sponsorStage.prefetch();
  }, []);
  const openSponsorEnquiry = useCallback(() => {
    sponsorTriggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sponsorStage.prefetch();
    setSponsorOpen(true);
  }, []);
  const closeSponsorEnquiry = useCallback(() => {
    setSponsorOpen(false);
    if (hasSponsorQueryParam()) {
      const url = new URL(window.location.href);
      url.searchParams.delete('sponsor');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    const trigger = sponsorTriggerRef.current;
    sponsorTriggerRef.current = null;
    if (!soundPrompted && stage === 'arrival') {
      return;
    }
    requestAnimationFrame(() => {
      const target =
        trigger !== null &&
        trigger !== document.body &&
        trigger.isConnected &&
        trigger.closest('[aria-hidden="true"]') === null
          ? trigger
          : document.querySelector<HTMLElement>('[data-sponsor-cta="primary"]');
      target?.focus();
    });
  }, [soundPrompted, stage]);

  useEffect(() => {
    if (!showSponsorBanner && sponsorOpen) {
      setSponsorOpen(false);
    }
  }, [showSponsorBanner, sponsorOpen]);

  const layout = useMemo(() => computeHallLayout(width, height, stage), [width, height, stage]);
  const warm = stage === 'burning' || fallbackWarm;
  const useWebgl = !reducedMotion && !webglUnavailable;
  const isMobileLike = !isDesktop || coarse;
  // Latches: once deferred work has started it stays started (the Turnstile widget mounts once).
  const [deferredStarted, setDeferredStarted] = useState(false);
  const deferredDue = isDeferredWorkDue(renderer, stage);
  const deferredReady = deferredStarted || deferredDue;

  useEffect(() => {
    if (deferredDue) {
      setDeferredStarted(true);
    }
  }, [deferredDue]);

  useEffect(() => {
    if (deferredReady) {
      prefetchStages();
    }
  }, [deferredReady]);

  // Analytics (`posthog-js`) waits for the hall to settle (or `ANALYTICS_DEADLINE_MS` at the
  // latest) so its chunk does not compete with the 3D scene. Trade-off: visitors who leave before
  // either fires are not counted. `init` only ever boots once.
  useEffect(() => {
    if (deferredReady) {
      analytics.init();
      return;
    }
    const timer = setTimeout(() => analytics.init(), ANALYTICS_DEADLINE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [deferredReady]);

  // The hall shell in `index.html` lives outside React; it fades its ember out once the hall
  // settles or the visitor leaves `arrival` mid-load.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.renderer = renderer;
    root.dataset.stage = stage;
    return () => {
      delete root.dataset.renderer;
      delete root.dataset.stage;
    };
  }, [renderer, stage]);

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

  // Allow pressing Escape in `form` (or while `FoldTransition` is still loading) to step back.
  useEffect(() => {
    if ((stage !== 'form' && stage !== 'folding') || humanCheckOpen) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) {
        return;
      }
      if (stage === 'folding') {
        gobletStore.getState().unfold();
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
    }
    setRenderer(current => hallRendererFor(current, useWebgl));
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
  const sheetReady = reducedMotion || sheetLoaded || applicationStage.getCached() !== undefined;
  const motionProps = {
    variants: sheetVariants,
    initial: reducedMotion ? (false as const) : 'hidden',
    animate: sheetReady ? 'visible' : 'hidden',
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

  const showPoster = shouldShowPoster(renderer, stage);

  return (
    <div
      className="relative min-h-dvh"
      data-stage={stage}
      data-renderer={renderer}
      data-idle-outline={idleOutline ? 'true' : 'false'}
      style={rootStyle}
    >
      {/* While a modal overlay is up, everything behind it stays inert. */}
      <div inert={humanCheckOpen || soundPromptOpen || sponsorOpen}>
        <HallBackdrop
          layout={layout}
          warm={warm}
          width={width}
          height={height}
          minimal={!showPoster}
          animate={!reducedMotion}
        />
        {showPoster ? (
          <GobletFallback
            layout={layout}
            warm={warm}
            animate={!reducedMotion}
            interactive={stage === 'arrival'}
            idleOutline={idleOutline}
            asleep={soundPromptOpen}
            onGobletClick={onGobletClick}
          />
        ) : null}
        {useWebgl ? (
          <GobletCanvas
            layout={layout}
            mode={ENGINE_MODE[stage]}
            width={width}
            height={height}
            visible={renderer === 'webgl'}
            awake={!soundPromptOpen}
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
              className={`pointer-events-auto fixed left-16 z-20 ${stage === 'receipt' ? 'top-[calc(var(--sponsor-bar-h)+28px)]' : 'top-[52px]'}`}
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

        {stage === 'form' && isDesktop && !humanCheckOpen ? (
          <div
            aria-hidden="true"
            data-scene-backdrop=""
            className="fixed inset-0 z-[5] cursor-pointer"
            onClick={() => {
              if (gobletStore.getState().stage === 'form') {
                gobletStore.getState().setStage('arrival');
              }
            }}
          />
        ) : null}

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
              <LazyStage
                stage={applicationStage}
                props={{ isDesktop, onRequestFold, onRequestPractice }}
                onBack={() => gobletStore.getState().setStage('arrival')}
                onReady={onSheetReady}
                {...(isDesktop ? { wrap: wrapDesktopSheet } : {})}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>

        {stage === 'folding' ? (
          <LazyStage
            stage={foldStage}
            props={{
              originRect: foldOriginRef.current,
              width,
              height,
              isDesktop,
              draft,
              practice,
              onComplete: onFoldComplete,
              onCancel: onFoldCancel,
            }}
            onBack={onFoldCancel}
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
              <LazyStage
                stage={throwStage}
                props={{
                  layout,
                  width,
                  height,
                  isDesktop,
                  staticRenderer: renderer !== 'webgl',
                  reducedMotion,
                  engineRef,
                  onIgnite,
                }}
                {...(stage === 'throw' ? { onBack: () => gobletStore.getState().unfold() } : {})}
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
              className="fixed inset-0 z-10 flex flex-col items-center gap-6 overflow-y-auto px-0 pt-[calc(var(--sponsor-bar-h)+24px)] pb-4"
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

      {/* Keep the top Sponsors strip bright and clickable while the SoundPrompt sits below it;
          only modal overlays (`SponsorModal` and `HumanCheckOverlay`) dim and inert it. */}
      <div inert={humanCheckOpen || sponsorOpen}>
        <AnimatePresence>
          {showSponsorBanner ? (
            <SponsorBanner
              key="sponsor-banner"
              reducedMotion={reducedMotion}
              onOpenEnquiry={openSponsorEnquiry}
            />
          ) : null}
        </AnimatePresence>
      </div>

      {deferredReady || sponsorOpen ? <TurnstileHost /> : null}
      <AnimatePresence>
        {sponsorOpen ? (
          <LazyStage
            key="sponsor-modal"
            stage={sponsorStage}
            props={{ reducedMotion, onClose: closeSponsorEnquiry }}
            onBack={closeSponsorEnquiry}
          />
        ) : null}
      </AnimatePresence>
      <SoundPrompt open={soundPromptOpen} reducedMotion={reducedMotion} onChoose={onChooseSound} />
      <HumanCheckOverlay open={humanCheckOpen} reducedMotion={reducedMotion} />
    </div>
  );
};
