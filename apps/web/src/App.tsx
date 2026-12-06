import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApplicationSheet } from './components/ApplicationSheet';
import { ArrivalStage } from './components/ArrivalStage';
import { type FoldOriginRect, FoldTransition } from './components/FoldTransition';
import { GobletCanvas } from './components/GobletCanvas';
import { GobletFallback } from './components/GobletFallback';
import { HallBackdrop } from './components/HallBackdrop';
import { Lockup, UtilityLinks, Whisper } from './components/HallChrome';
import { HumanCheckOverlay } from './components/HumanCheckOverlay';
import { ReceiptSheet } from './components/ReceiptSheet';
import { ThrowStage } from './components/ThrowStage';
import { TurnstileHost } from './components/TurnstileHost';
import { useHumanCheckOpen } from './hooks/useHumanCheckOpen';
import {
  COARSE_POINTER_QUERY,
  useMediaQuery,
  usePrefersReducedMotion,
} from './hooks/useMediaQuery';
import { useViewport } from './hooks/useViewport';
import type { EngineMode, GobletEngine } from './scene/engineTypes';
import {
  computeHallLayout,
  DESKTOP_MIN_WIDTH,
  desktopSheetWidth,
  SHEET_MARGIN,
} from './scene/layout';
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

type Renderer = 'fallback' | 'webgl';

export const App = () => {
  const stage = useGoblet(state => state.stage);
  const draft = useGoblet(state => state.draft);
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
  const onIgnite = useCallback((warmPulse = false) => {
    engineRef.current?.ignite(warmPulse);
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

  const onFoldComplete = useCallback(() => {
    if (gobletStore.getState().stage === 'folding') {
      gobletStore.getState().fold();
    }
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
    hidden: { opacity: 0, y: 28 },
    visible: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.45, ease: [0.22, 0.7, 0.2, 1] as const },
    },
    exit: (nextStage: Stage) =>
      reducedMotion || nextStage === 'folding'
        ? { opacity: 0, transition: { duration: 0 } }
        : {
            opacity: 0,
            y: 28,
            transition: { duration: 0.3, ease: [0.4, 0, 0.6, 1] as const },
          },
  };
  const motionProps = {
    variants: sheetVariants,
    initial: reducedMotion ? (false as const) : 'hidden',
    animate: 'visible',
    exit: 'exit',
  };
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
      {/* While the human check is up, everything but the overlay and the widget is inert. */}
      <div inert={humanCheckOpen}>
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

        {showDesktopSideChrome ? (
          <div className="pointer-events-auto fixed top-[52px] left-16 z-20">
            <Lockup />
            {stage === 'form' ? <Whisper className="mt-3" /> : null}
          </div>
        ) : null}
        {isDesktop && isTossChrome ? (
          <div className="pointer-events-none fixed top-[32px] left-12 z-20 opacity-90">
            <Lockup compact />
          </div>
        ) : null}
        {!isDesktop && isTossChrome ? (
          <div className="pointer-events-none fixed top-[18px] left-5 z-20 opacity-90">
            <Lockup compact />
          </div>
        ) : null}
        {showDesktopSideChrome ? (
          <UtilityLinks className="fixed bottom-[22px] left-16 z-20" />
        ) : null}

        {stage === 'arrival' ? <ArrivalStage /> : null}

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
                  <ApplicationSheet isDesktop onRequestFold={onRequestFold} />
                </div>
              ) : (
                <ApplicationSheet isDesktop={false} onRequestFold={onRequestFold} />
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
            onComplete={onFoldComplete}
            onCancel={onFoldCancel}
          />
        ) : null}

        {stage === 'throw' || stage === 'burning' ? (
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
        ) : null}

        {stage === 'receipt' && isDesktop ? <ReceiptSheet isDesktop /> : null}
        {stage === 'receipt' && !isDesktop ? (
          <div className="relative z-10 flex min-h-dvh flex-col items-center gap-6 px-0 pt-10 pb-4">
            <Lockup centred />
            <ReceiptSheet isDesktop={false} />
            <UtilityLinks className="justify-center text-[10px]" />
          </div>
        ) : null}
      </div>

      <TurnstileHost />
      <HumanCheckOverlay open={humanCheckOpen} />
    </div>
  );
};
