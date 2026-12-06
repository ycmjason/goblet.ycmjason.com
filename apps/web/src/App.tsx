import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApplicationSheet } from './components/ApplicationSheet';
import { ArrivalStage } from './components/ArrivalStage';
import { GobletCanvas } from './components/GobletCanvas';
import { GobletFallback } from './components/GobletFallback';
import { HallBackdrop } from './components/HallBackdrop';
import { Lockup, UtilityLinks, Whisper } from './components/HallChrome';
import { HumanCheckOverlay } from './components/HumanCheckOverlay';
import { ReceiptSheet } from './components/ReceiptSheet';
import { ThrowStage } from './components/ThrowStage';
import { TurnstileHost } from './components/TurnstileHost';
import { useHumanCheckOpen } from './hooks/useHumanCheckOpen';
import { usePrefersReducedMotion } from './hooks/useMediaQuery';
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
  arrival: 'idle',
  form: 'idle',
  throw: 'aiming',
  burning: 'burning',
  receipt: 'receipt',
};

type Renderer = 'fallback' | 'webgl';

export const App = () => {
  const stage = useGoblet(state => state.stage);
  const { width, height } = useViewport();
  const isDesktop = width >= DESKTOP_MIN_WIDTH;
  const reducedMotion = usePrefersReducedMotion();
  const [renderer, setRenderer] = useState<Renderer>('fallback');
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const engineRef = useRef<GobletEngine | undefined>(undefined);

  // Arrival is the mobile front door; desktop always opens with the application beside the Goblet.
  useEffect(() => {
    if (isDesktop && stage === 'arrival') {
      gobletStore.getState().setStage('form');
    }
  }, [isDesktop, stage]);

  const layout = useMemo(() => computeHallLayout(width, height, stage), [width, height, stage]);
  const warm = stage === 'burning';
  const useWebgl = !reducedMotion && !webglUnavailable;

  const onReady = useCallback((engine: GobletEngine) => {
    engineRef.current = engine;
    setRenderer('webgl');
  }, []);
  const onUnavailable = useCallback(() => {
    engineRef.current = undefined;
    setWebglUnavailable(true);
    setRenderer('fallback');
  }, []);
  const onIgnite = useCallback(() => engineRef.current?.ignite(), []);

  useEffect(() => {
    if (!useWebgl) {
      engineRef.current = undefined;
      setRenderer('fallback');
    }
  }, [useWebgl]);

  const sheetWidth = desktopSheetWidth(width);
  const motionProps = reducedMotion
    ? { initial: false as const, exit: { opacity: 0, transition: { duration: 0 } } }
    : {
        initial: { opacity: 0, y: 36 },
        animate: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.45, ease: [0.22, 0.7, 0.2, 1] as const },
        },
        exit: {
          opacity: 0,
          y: 140,
          scaleY: 0.18,
          scaleX: 0.5,
          rotateX: 48,
          transition: { duration: 0.48, ease: [0.55, 0, 0.7, 0.4] as const },
        },
      };
  const rootStyle = {
    '--rim-x': `${layout.rimX}px`,
    '--rim-y': `${layout.rimY}px`,
    '--s': String(layout.scale),
  } as CSSProperties;

  const showDesktopChrome = isDesktop && stage !== 'arrival';
  const humanCheckOpen = useHumanCheckOpen();

  return (
    <div
      className="relative min-h-dvh"
      data-stage={stage}
      data-renderer={renderer}
      style={rootStyle}
    >
      {/* While the human check is up, everything but the overlay and the widget is inert. */}
      <div inert={humanCheckOpen}>
        <HallBackdrop layout={layout} warm={warm} width={width} height={height} />
        <GobletFallback
          layout={layout}
          warm={warm}
          visible={renderer === 'fallback'}
          animate={!reducedMotion}
        />
        {useWebgl ? (
          <GobletCanvas
            layout={layout}
            mode={ENGINE_MODE[stage]}
            width={width}
            height={height}
            visible={renderer === 'webgl'}
            onReady={onReady}
            onUnavailable={onUnavailable}
          />
        ) : null}

        {showDesktopChrome ? (
          <div className="pointer-events-auto fixed top-[52px] left-16 z-20">
            <Lockup />
            {stage === 'form' ? <Whisper className="mt-3" /> : null}
          </div>
        ) : null}
        {!isDesktop && (stage === 'throw' || stage === 'burning') ? (
          <div className="fixed top-[18px] left-5 z-20">
            <Lockup compact />
          </div>
        ) : null}
        {showDesktopChrome && (stage === 'form' || stage === 'receipt') ? (
          <UtilityLinks className="fixed bottom-[22px] left-16 z-20" />
        ) : null}

        {stage === 'arrival' && !isDesktop ? <ArrivalStage /> : null}

        <AnimatePresence>
          {stage === 'form' ? (
            <motion.div
              key="sheet"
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
                  <ApplicationSheet isDesktop />
                </div>
              ) : (
                <ApplicationSheet isDesktop={false} />
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>

        {stage === 'throw' || stage === 'burning' ? (
          <ThrowStage
            layout={layout}
            width={width}
            height={height}
            isDesktop={isDesktop}
            staticRenderer={renderer === 'fallback'}
            reducedMotion={reducedMotion}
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
