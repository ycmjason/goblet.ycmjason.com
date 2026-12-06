import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BURNING, PRACTICE, SUBMIT_ERRORS, THROW, THROW_AGAIN } from '../copy';
import { useStableCallback } from '../hooks/useStableCallback';
import { prefetchSubmit, startSubmission } from '../lib/submission';
import { turnstile } from '../lib/turnstile';
import type { GobletEngine } from '../scene/engineTypes';
import {
  computeRestPoint,
  FOLDED_PAPER_RATIO,
  foldedPaperWidth,
  type HallLayout,
} from '../scene/layout';
import {
  DEFAULT_LAUNCH_POS,
  extractFlingVelocity,
  type GestureSample,
  isThrowGesture,
  perfectThrow,
  pickMissLine,
  resolveThrow,
  sampleTrajectory,
  type ThrowTrajectory3D,
  type Vec2,
  WORLD_RIM_Y,
} from '../scene/resolveThrow';
import { gobletStore, useGoblet } from '../store/gobletStore';
import { FoldedPaper } from './FoldedPaper';
import { UtilityLinks } from './HallChrome';

const REST_TILT_X_DEG = 16;
const REST_TILT_Z_DEG = -2.5;
const HIT_PAD_PX = 28;
const PRACTICE_RESET_DELAY_MS = 380;
const ZERO: Vec2 = { x: 0, y: 0 };

type Phase = 'ready' | 'dragging' | 'flying' | 'returning';

type ActiveGesture = {
  readonly id: number;
  readonly origin: Vec2;
  readonly samples: GestureSample[];
  offset: Vec2;
};

type Props = {
  readonly layout: HallLayout;
  readonly width: number;
  readonly height: number;
  readonly isDesktop: boolean;
  readonly staticRenderer: boolean;
  readonly reducedMotion: boolean;
  readonly engineRef: RefObject<GobletEngine | undefined>;
  readonly onIgnite: (warmPulse?: boolean) => void;
};

/**
 * Stage 2 (Paper-Toss lane) and Stage 3 hold (burning), plus practice throw mode (`practice`).
 *
 * - Dead-centre Goblet straight ahead, quarter-folded cream parchment dead-centre at the bottom.
 * - Zero dotted aiming preview or ghost miss arc; no visible resting throw instruction line.
 * - Window-level pointer listeners attached on `pointerdown` so fast desktop mouse flings ending
 *   far outside the paper element (or outside the viewport) always release cleanly and launch.
 * - Honest fixed 3D ballistic physics — zero mercy lock or progressive rim widening.
 */
export const ThrowStage = ({
  layout,
  width,
  height,
  isDesktop,
  staticRenderer,
  reducedMotion,
  engineRef,
  onIgnite,
}: Props) => {
  const stage = useGoblet(state => state.stage);
  const practice = useGoblet(state => state.practice);
  const practiceHits = useGoblet(state => state.practiceHits);
  const practiceStreak = useGoblet(state => state.practiceStreak);
  const lastPracticeLine = useGoblet(state => state.lastPracticeLine);
  const role = useGoblet(state => state.draft.role);
  const missCount = useGoblet(state => state.missCount);
  const lastMissLine = useGoblet(state => state.lastMissLine);
  const submitError = useGoblet(state => state.submitError);

  const [phase, setPhase] = useState<Phase>('ready');
  const phaseRef = useRef<Phase>('ready');
  phaseRef.current = phase;
  const [dragOffset, setDragOffset] = useState<Vec2 | undefined>(undefined);
  const [announcement, setAnnouncement] = useState('');
  const [slow, setSlow] = useState(false);

  const paperRef = useRef<HTMLDivElement>(null);
  const restSlotRef = useRef<HTMLDivElement>(null);
  const [measuredRest, setMeasuredRest] = useState<Vec2 | undefined>(undefined);
  const gestureRef = useRef<ActiveGesture | undefined>(undefined);
  const detachListenersRef = useRef<(() => void) | undefined>(undefined);
  const flightFrameRef = useRef(0);
  const returnTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const burning = stage === 'burning';
  const paperWidth = foldedPaperWidth(width, height);
  const paperHeight = paperWidth * FOLDED_PAPER_RATIO;
  const rest = useMemo(
    () => (isDesktop ? undefined : measuredRest) ?? computeRestPoint(width, height),
    [isDesktop, measuredRest, width, height],
  );

  // Measure the mobile resting slot directly above the quiet bottom controls.
  useLayoutEffect(() => {
    const slot = restSlotRef.current;
    if (isDesktop || slot === null) {
      return;
    }
    const measure = () => {
      const rect = slot.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return;
      }
      const next = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      setMeasuredRest(current =>
        current !== undefined &&
        Math.abs(current.x - next.x) < 0.5 &&
        Math.abs(current.y - next.y) < 0.5
          ? current
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    const column = slot.parentElement;
    if (column !== null) {
      for (const child of column.children) {
        observer.observe(child);
      }
    }
    return () => observer.disconnect();
  });

  const restTransform = `translate3d(${rest.x - paperWidth / 2}px, ${rest.y - paperHeight / 2}px, 0) perspective(720px) rotateX(${REST_TILT_X_DEG}deg) rotateZ(${REST_TILT_Z_DEG}deg)`;

  useEffect(() => {
    window.scrollTo(0, 0);
    if (practice) {
      setAnnouncement(PRACTICE.entryAnnouncement);
      return;
    }
    prefetchSubmit();
    setAnnouncement(THROW.foldedAnnouncement);
  }, [practice]);

  useEffect(() => {
    if (!burning) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 4_000);
    return () => clearTimeout(timer);
  }, [burning]);

  useEffect(() => {
    if (!staticRenderer || phase !== 'flying' || flightFrameRef.current !== 0) {
      return;
    }
    // WebGL context lost mid-3D-flight: restore the resting paper so controls never stay locked.
    setPhase('ready');
  }, [staticRenderer, phase]);

  useEffect(
    () => () => {
      detachListenersRef.current?.();
      cancelAnimationFrame(flightFrameRef.current);
      if (returnTimerRef.current !== undefined) {
        clearTimeout(returnTimerRef.current);
      }
      engineRef.current?.cancelPaper();
    },
    [engineRef],
  );

  const placePaper = (transform: string, opacity: number) => {
    const element = paperRef.current;
    if (element !== null) {
      element.style.transform = transform;
      element.style.opacity = String(opacity);
    }
  };

  const completeThrow = useStableCallback(
    (trajectory: ThrowTrajectory3D, ignitedEarly: boolean) => {
      const state = gobletStore.getState();
      if (trajectory.kind === 'hit') {
        placePaper(restTransform, 0);
        if (state.practice) {
          if (!ignitedEarly) {
            onIgnite(true);
          }
          const nextHits = state.practiceHits + 1;
          const nextStreak = state.practiceStreak + 1;
          const line =
            PRACTICE.hitLines[(nextHits - 1) % PRACTICE.hitLines.length] ?? PRACTICE.hitLines[0];
          state.recordPracticeHit(line);
          setAnnouncement(PRACTICE.hitAnnouncement(line, nextHits, nextStreak));
          setPhase('returning');
          returnTimerRef.current = setTimeout(() => {
            returnTimerRef.current = undefined;
            setPhase('ready');
          }, PRACTICE_RESET_DELAY_MS);
          return;
        }
        if (!ignitedEarly) {
          onIgnite(false);
        }
        startSubmission();
        setPhase('ready');
        return;
      }

      const miss = pickMissLine(state.missCount + 1, state.lastMissIndex, trajectory);
      state.recordMiss(miss);
      setAnnouncement(
        state.practice ? PRACTICE.missAnnouncement(miss.line) : THROW.missAnnouncement(miss.line),
      );
      placePaper(restTransform, 0);
      requestAnimationFrame(() => setPhase('ready'));
    },
  );

  /** Runs a simple perspective-projected 2D DOM flight when WebGL is unavailable. */
  const animateFallbackFlight = useStableCallback(
    (trajectory: ThrowTrajectory3D, releaseScreen: Vec2) => {
      const started = performance.now();
      const camZ = 18.8;
      const pxPerUnit = layout.scale * 100;
      const blendS = 0.12;
      const step = () => {
        const elapsedS = (performance.now() - started) / 1000;
        const sample = sampleTrajectory(trajectory, elapsedS);
        const depth = Math.max(2.5, camZ - sample.pos.z);
        const proj = camZ / depth;
        const projX = layout.rimX + sample.pos.x * pxPerUnit * proj;
        const projY = layout.rimY - (sample.pos.y - WORLD_RIM_Y) * pxPerUnit * proj * 0.92;
        const rawT = Math.min(1, elapsedS / blendS);
        const blend = rawT * rawT * (3 - 2 * rawT);
        const sx = releaseScreen.x + (projX - releaseScreen.x) * blend;
        const sy = releaseScreen.y + (projY - releaseScreen.y) * blend;
        const projScale = Math.max(0.24, Math.min(1.15, 0.56 * proj));
        const scale = 1 + (projScale - 1) * blend;
        const rotDeg = (sample.rot.z * 180) / Math.PI + elapsedS * 48;
        const tiltXDeg = ((sample.rot.x * 180) / Math.PI) % 360;
        placePaper(
          `translate3d(${sx - paperWidth / 2}px, ${sy - paperHeight / 2}px, 0) perspective(720px) rotateX(${tiltXDeg}deg) rotateZ(${rotDeg}deg) scale(${scale})`,
          sample.opacity,
        );
        if (elapsedS >= trajectory.totalDuration) {
          flightFrameRef.current = 0;
          completeThrow(trajectory, false);
          return;
        }
        flightFrameRef.current = requestAnimationFrame(step);
      };
      flightFrameRef.current = requestAnimationFrame(step);
    },
  );

  const launchTrajectory = useStableCallback(
    (trajectory: ThrowTrajectory3D, use3D: boolean, releaseScreen: Vec2) => {
      if (phaseRef.current === 'flying' || phaseRef.current === 'returning' || burning) {
        return;
      }
      // Drop any in-progress pointer gesture so releasing it later cannot interrupt this flight.
      gestureRef.current = undefined;
      detachListenersRef.current?.();
      detachListenersRef.current = undefined;
      if (!practice) {
        gobletStore.getState().clearSubmitError();
      }
      setDragOffset(undefined);

      if (reducedMotion) {
        completeThrow(trajectory, false);
        return;
      }

      phaseRef.current = 'flying';
      setPhase('flying');
      const engine = engineRef.current;
      if (use3D && !staticRenderer && engine !== undefined) {
        // Hide the DOM paper on the exact frame the 3D paper spawns for a zero-jump handoff.
        placePaper(restTransform, 0);
        let ignitedEarly = false;
        engine.launchPaper(trajectory, {
          onHitRim: () => {
            ignitedEarly = true;
            onIgnite(gobletStore.getState().practice);
          },
          onComplete: () => completeThrow(trajectory, ignitedEarly),
        });
        return;
      }
      animateFallbackFlight(trajectory, releaseScreen);
    },
  );

  const launchFromGesture = useStableCallback((drag: Vec2, velocity: Vec2, releaseOffset: Vec2) => {
    const engine = engineRef.current;
    const use3D = !staticRenderer && !reducedMotion && engine !== undefined;
    const releaseScreen = { x: rest.x + releaseOffset.x, y: rest.y + releaseOffset.y };
    const startWorld = use3D
      ? engine.getThrowStartWorld(releaseScreen.x, releaseScreen.y, paperWidth)
      : DEFAULT_LAUNCH_POS;
    const trajectory = resolveThrow({ drag, velocity, viewportHeight: height }, startWorld);
    launchTrajectory(trajectory, use3D, releaseScreen);
  });

  const castDirectly = () => {
    if (practice || phaseRef.current !== 'ready') {
      return;
    }
    const engine = engineRef.current;
    const use3D = !staticRenderer && !reducedMotion && engine !== undefined;
    const startWorld = use3D
      ? engine.getThrowStartWorld(rest.x, rest.y, paperWidth)
      : DEFAULT_LAUNCH_POS;
    launchTrajectory(perfectThrow(startWorld), use3D, rest);
  };

  const finishGesture = useStableCallback(
    (
      pointerId: number,
      clientX: number,
      clientY: number,
      timeStamp: number,
      cancelled: boolean,
    ) => {
      const current = gestureRef.current;
      if (current === undefined || current.id !== pointerId) {
        return;
      }
      // Clear ref and detach window listeners immediately so each gesture terminates at most once.
      gestureRef.current = undefined;
      detachListenersRef.current?.();
      detachListenersRef.current = undefined;

      const last = current.samples[current.samples.length - 1];
      if (
        !cancelled &&
        (last === undefined || last.x !== clientX || last.y !== clientY || timeStamp - last.t >= 1)
      ) {
        current.samples.push({ x: clientX, y: clientY, t: timeStamp });
      }
      const drag: Vec2 = { x: clientX - current.origin.x, y: clientY - current.origin.y };
      const velocity = extractFlingVelocity(current.samples);
      if (cancelled || !isThrowGesture(drag, velocity)) {
        setDragOffset(undefined);
        if (phaseRef.current === 'dragging') {
          phaseRef.current = 'ready';
          setPhase('ready');
        }
        return;
      }
      launchFromGesture(drag, velocity, current.offset);
    },
  );

  const updateGesture = useStableCallback(
    (pointerId: number, clientX: number, clientY: number, timeStamp: number) => {
      const current = gestureRef.current;
      if (current === undefined || current.id !== pointerId) {
        return;
      }
      current.samples.push({ x: clientX, y: clientY, t: timeStamp });
      if (current.samples.length > 18) {
        current.samples.shift();
      }
      const dx = clientX - current.origin.x;
      const dy = clientY - current.origin.y;
      const pull = Math.hypot(dx, dy);
      const follow = pull > 0 ? Math.min(pull * 0.28, 48) / pull : 0;
      const nextOffset = { x: dx * follow, y: dy * follow };
      current.offset = nextOffset;
      setDragOffset(nextOffset);
    },
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (phase !== 'ready' || burning || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Window-level listeners still handle fast drags cleanly outside the element and viewport.
    }

    const pointerId = event.pointerId;
    gestureRef.current = {
      id: pointerId,
      origin: { x: event.clientX, y: event.clientY },
      samples: [{ x: event.clientX, y: event.clientY, t: event.timeStamp }],
      offset: ZERO,
    };

    const onWinMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      // If a fast mouse button release occurred outside the viewport without capture, release now.
      if (moveEvent.pointerType === 'mouse' && moveEvent.buttons === 0) {
        finishGesture(pointerId, moveEvent.clientX, moveEvent.clientY, moveEvent.timeStamp, false);
        return;
      }
      updateGesture(pointerId, moveEvent.clientX, moveEvent.clientY, moveEvent.timeStamp);
    };

    const onWinUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) {
        return;
      }
      finishGesture(pointerId, upEvent.clientX, upEvent.clientY, upEvent.timeStamp, false);
    };

    const onWinCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) {
        return;
      }
      finishGesture(
        pointerId,
        cancelEvent.clientX,
        cancelEvent.clientY,
        cancelEvent.timeStamp,
        true,
      );
    };

    const onDocLeave = (leaveEvent: PointerEvent) => {
      if (
        leaveEvent.pointerId !== pointerId ||
        leaveEvent.pointerType !== 'mouse' ||
        leaveEvent.buttons !== 0
      ) {
        return;
      }
      finishGesture(pointerId, leaveEvent.clientX, leaveEvent.clientY, leaveEvent.timeStamp, false);
    };

    const onWinBlur = () => {
      const active = gestureRef.current;
      if (active === undefined || active.id !== pointerId) {
        return;
      }
      // Never submit on an involuntary window blur (Alt-Tab / OS prompt); cancel safely to rest.
      finishGesture(pointerId, active.origin.x, active.origin.y, performance.now(), true);
    };

    detachListenersRef.current?.();
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinCancel);
    window.addEventListener('blur', onWinBlur);
    document.documentElement.addEventListener('pointerleave', onDocLeave);
    detachListenersRef.current = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinCancel);
      window.removeEventListener('blur', onWinBlur);
      document.documentElement.removeEventListener('pointerleave', onDocLeave);
    };

    setPhase('dragging');
    setDragOffset(ZERO);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || burning || phase === 'flying') {
        return;
      }
      if (gobletStore.getState().practice) {
        gobletStore.getState().exitPractice('arrival');
      } else {
        gobletStore.getState().unfold();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [burning, phase]);

  const error =
    practice || submitError === undefined || submitError === 'invalid'
      ? undefined
      : SUBMIT_ERRORS[submitError];

  const paperTransform =
    dragOffset === undefined
      ? restTransform
      : `translate3d(${rest.x - paperWidth / 2 + dragOffset.x}px, ${rest.y - paperHeight / 2 + dragOffset.y}px, 0) perspective(720px) rotateX(${Math.max(4, REST_TILT_X_DEG + dragOffset.y * 0.14)}deg) rotateZ(${REST_TILT_Z_DEG + dragOffset.x * 0.14}deg)`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: placePaper only writes to the ref.
  useLayoutEffect(() => {
    if (phase === 'ready' || phase === 'dragging') {
      placePaper(paperTransform, 1);
    } else if (phase === 'returning') {
      placePaper(restTransform, 0);
    }
  }, [phase, paperTransform, restTransform, burning]);

  const srStatus = (() => {
    if (!burning) {
      return '';
    }
    return slow ? BURNING.srSlow : BURNING.srEntry;
  })();

  const busy = phase === 'flying' || phase === 'returning';
  const actionsDisabled = busy || phase === 'dragging';
  const staticHint = !practice && !burning && (staticRenderer || reducedMotion);
  const reactionLine = (() => {
    if (burning || error !== undefined) {
      return undefined;
    }
    if (practice && lastPracticeLine !== undefined) {
      return { key: `hit-${practiceHits}`, text: lastPracticeLine, warm: true };
    }
    if (lastMissLine !== undefined) {
      return { key: `miss-${missCount}`, text: lastMissLine, warm: false };
    }
    return undefined;
  })();

  let actionButtons = null;
  if (!burning) {
    actionButtons = practice ? (
      <div className="flex items-center justify-center gap-x-6 min-[900px]:gap-x-7">
        <button
          type="button"
          className="hall-ctl text-[11px] tracking-[0.22em]"
          disabled={actionsDisabled}
          onClick={() => gobletStore.getState().exitPractice('arrival')}
        >
          <span>{PRACTICE.back}</span>
        </button>
        <button
          type="button"
          className="hall-ctl gilt text-[11px] tracking-[0.22em]"
          disabled={actionsDisabled}
          onClick={() => gobletStore.getState().exitPractice('form')}
        >
          <span>{PRACTICE.writeApplication}</span>
        </button>
      </div>
    ) : (
      <div className="flex items-center justify-center gap-x-6 min-[900px]:gap-x-7">
        <button
          type="button"
          className="hall-ctl text-[11px] tracking-[0.22em]"
          disabled={actionsDisabled}
          onClick={() =>
            gobletStore.getState().unfold(submitError === 'rate-email' ? 'email' : undefined)
          }
        >
          <span>{THROW.unfold}</span>
        </button>
        <button
          type="button"
          className="hall-ctl gilt text-[11px] tracking-[0.22em]"
          disabled={actionsDisabled}
          aria-label={THROW.castAria}
          onClick={castDirectly}
        >
          <span>{THROW.cast}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-10 overflow-hidden"
      style={{ overscrollBehavior: 'contain' }}
      data-practice={practice ? 'true' : 'false'}
      data-throw-phase={phase}
    >
      {/* Subtle practice landed/streak counter tucked cleanly at top-right */}
      {practice && practiceHits > 0 ? (
        <p
          className="hall-hint pointer-events-none fixed top-[26px] right-5 z-20 m-0 text-[10.5px] text-[#d9c08a] min-[900px]:top-[40px] min-[900px]:right-12 min-[900px]:text-[11px]"
          data-practice-counter=""
        >
          {PRACTICE.counter(practiceHits, practiceStreak)}
        </p>
      ) : null}

      {/* Resting / dragged quarter-folded parchment sheet (with generous invisible grab padding) */}
      {burning ? null : (
        <div
          ref={paperRef}
          role="img"
          aria-label={practice ? PRACTICE.parcelLabel : THROW.parcelLabel}
          data-folded-paper=""
          className="paper-handle absolute top-0 left-0"
          data-dragging={phase === 'dragging' ? 'true' : 'false'}
          style={{
            width: paperWidth,
            height: paperHeight,
            transformOrigin: '50% 50%',
            transition: phase === 'ready' ? 'opacity 260ms ease, transform 240ms ease' : 'none',
            pointerEvents: busy ? 'none' : 'auto',
            filter:
              'drop-shadow(0 26px 24px rgba(0,0,0,0.72)) drop-shadow(0 2px 3px rgba(0,0,0,0.52))',
          }}
          onPointerDown={onPointerDown}
        >
          {/* Invisible hit area extension so quick drags near the paper edge never miss */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: -HIT_PAD_PX,
            }}
          />
          <FoldedPaper role={practice ? '' : role} showGrip={phase === 'dragging'} />
        </div>
      )}

      {/* Reaction line (miss line / practice hit line / burning hold status) — zero resting hint */}
      {isDesktop ? (
        <>
          {reactionLine !== undefined ? (
            <p
              key={reactionLine.key}
              className={`hall-line pointer-events-none fixed left-1/2 z-20 m-0 -translate-x-1/2 text-center text-[20px] ${reactionLine.warm ? 'text-[#ebd6a6]' : ''}`}
              style={{
                bottom: width >= 1180 ? 22 : Math.round(height - rest.y + paperHeight * 0.5 + 26),
                maxWidth: width >= 1180 ? 'min(520px, calc(100vw - 680px))' : 'min(480px, 80vw)',
              }}
              data-throw-reaction=""
            >
              {reactionLine.text}
            </p>
          ) : null}

          {burning ? (
            <p
              className="hall-hint pointer-events-none fixed bottom-12 left-1/2 z-20 m-0 -translate-x-1/2 text-center text-[#d9c08a]"
              aria-hidden="true"
            >
              {slow ? BURNING.statusSlow : BURNING.status}
            </p>
          ) : null}

          {staticHint ? (
            <p className="hall-hint pointer-events-none fixed bottom-[28px] left-1/2 z-20 m-0 -translate-x-1/2 text-center">
              {THROW.hintStatic}
            </p>
          ) : null}

          <UtilityLinks className="fixed bottom-[16px] left-12 z-20 opacity-80" />
          {actionButtons !== null ? (
            <div className="fixed right-12 bottom-[16px] z-20">{actionButtons}</div>
          ) : null}
        </>
      ) : (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end px-4 pb-1.5">
          {reactionLine !== undefined ? (
            <p
              key={reactionLine.key}
              className={`hall-line mb-3 m-0 max-w-[92vw] text-center text-[17.5px] ${reactionLine.warm ? 'text-[#ebd6a6]' : ''}`}
              data-throw-reaction=""
            >
              {reactionLine.text}
            </p>
          ) : null}
          {burning ? (
            <p className="hall-hint mb-6 m-0 text-center text-[#d9c08a]" aria-hidden="true">
              {slow ? BURNING.statusSlow : BURNING.status}
            </p>
          ) : null}
          <div
            ref={restSlotRef}
            aria-hidden="true"
            style={{ width: paperWidth, height: paperHeight, marginBottom: 14 }}
          />
          {staticHint ? (
            <p className="hall-hint mb-1.5 m-0 text-center text-balance">{THROW.hintStatic}</p>
          ) : null}
          {actionButtons !== null ? (
            <div className="pointer-events-auto flex w-full justify-center">{actionButtons}</div>
          ) : null}
          <UtilityLinks className="mt-0.5 justify-center text-[10px] opacity-80" />
        </div>
      )}

      {error !== undefined && !burning ? (
        <div
          className={
            isDesktop
              ? 'notice fixed top-[118px] left-12 z-20 max-w-[390px]'
              : 'notice fixed top-[58px] right-4 left-4 z-20'
          }
          role="alert"
        >
          <p className="notice-line m-0">{error.line}</p>
          <p className="notice-reason m-0">{error.reason}</p>
          {error.canThrowAgain ? (
            <button
              type="button"
              className="hall-ctl gilt mt-1"
              onClick={() => {
                if (submitError === 'turnstile') {
                  turnstile.refresh();
                }
                gobletStore.getState().clearSubmitError();
              }}
            >
              <span>{THROW_AGAIN}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="sr-only" aria-live="polite">
        {burning ? '' : announcement}
      </p>
      <p className="sr-only" role="status">
        {srStatus}
      </p>
    </div>
  );
};
