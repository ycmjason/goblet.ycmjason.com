import { AnimatePresence, motion } from 'motion/react';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BURNING, MISS_GRILL_TIERS, PRACTICE, SUBMIT_ERRORS, THROW, THROW_AGAIN } from '../copy';
import { useStableCallback } from '../hooks/useStableCallback';
import { analytics } from '../lib/analytics';
import { gobletAudio } from '../lib/audio';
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
  pickMissFeedback,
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
const TOTAL_TIERS = MISS_GRILL_TIERS.length;
const PIP_TIERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

const pipBand = (pip: number): 'close' | 'mid' | 'harsh' | 'brutal' => {
  if (pip <= 3) {
    return 'close';
  }
  if (pip <= 6) {
    return 'mid';
  }
  if (pip <= 9) {
    return 'harsh';
  }
  return 'brutal';
};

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
  const rawStage = useGoblet(state => state.stage);
  const rawPractice = useGoblet(state => state.practice);
  const isStageActive = rawStage === 'throw' || rawStage === 'burning';
  const frozenRef = useRef<{ readonly stage: 'throw' | 'burning'; readonly practice: boolean }>({
    stage: rawStage === 'burning' ? 'burning' : 'throw',
    practice: rawPractice,
  });
  if (isStageActive) {
    frozenRef.current = { stage: rawStage, practice: rawPractice };
  }
  const stage = frozenRef.current.stage;
  const practice = frozenRef.current.practice;
  const practiceHits = useGoblet(state => state.practiceHits);
  const practiceStreak = useGoblet(state => state.practiceStreak);
  const lastPracticeLine = useGoblet(state => state.lastPracticeLine);
  const role = useGoblet(state => state.draft.role);
  const missCount = useGoblet(state => state.missCount);
  const lastMiss = useGoblet(state => state.lastMiss);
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
  const grazeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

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
  const returnOriginTransform = `translate3d(${rest.x - paperWidth / 2}px, ${rest.y - paperHeight / 2 + 24}px, 0) perspective(720px) rotateX(${REST_TILT_X_DEG + 6}deg) rotateZ(${REST_TILT_Z_DEG}deg) scale(0.94)`;

  useEffect(() => {
    if (!isStageActive) {
      return;
    }
    window.scrollTo(0, 0);
    if (practice) {
      setAnnouncement(PRACTICE.entryAnnouncement);
      return;
    }
    prefetchSubmit();
    setAnnouncement(THROW.foldedAnnouncement);
  }, [practice, isStageActive]);

  // Cancel any active pointer gesture or in-flight paper immediately when leaving the throw stage.
  useEffect(() => {
    if (isStageActive) {
      return;
    }
    gestureRef.current = undefined;
    detachListenersRef.current?.();
    detachListenersRef.current = undefined;
    cancelAnimationFrame(flightFrameRef.current);
    flightFrameRef.current = 0;
    if (returnTimerRef.current !== undefined) {
      clearTimeout(returnTimerRef.current);
      returnTimerRef.current = undefined;
    }
    if (grazeTimerRef.current !== undefined) {
      clearTimeout(grazeTimerRef.current);
      grazeTimerRef.current = undefined;
    }
    engineRef.current?.cancelPaper();
  }, [isStageActive, engineRef]);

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
    // WebGL context lost mid-3D-flight: cancel any pending graze sound and restore the resting paper.
    if (grazeTimerRef.current !== undefined) {
      clearTimeout(grazeTimerRef.current);
      grazeTimerRef.current = undefined;
    }
    setPhase('ready');
  }, [staticRenderer, phase]);

  useEffect(
    () => () => {
      detachListenersRef.current?.();
      cancelAnimationFrame(flightFrameRef.current);
      if (returnTimerRef.current !== undefined) {
        clearTimeout(returnTimerRef.current);
      }
      if (grazeTimerRef.current !== undefined) {
        clearTimeout(grazeTimerRef.current);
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
    (
      trajectory: ThrowTrajectory3D,
      ignitedEarly: boolean,
      launchedPractice: boolean,
      method: 'fling' | 'cast',
    ) => {
      const state = gobletStore.getState();
      // Never commit a landing after exiting `throw` or switching between practice and real mode.
      if (state.stage !== 'throw' || state.practice !== launchedPractice) {
        return;
      }
      const mode = launchedPractice ? 'practice' : 'real';
      if (trajectory.kind === 'hit') {
        placePaper(returnOriginTransform, 0);
        if (launchedPractice) {
          if (!ignitedEarly) {
            onIgnite(true);
          }
          const nextHits = state.practiceHits + 1;
          const nextStreak = state.practiceStreak + 1;
          const line =
            PRACTICE.hitLines[(nextHits - 1) % PRACTICE.hitLines.length] ?? PRACTICE.hitLines[0];
          state.recordPracticeHit(line);
          analytics.track({
            name: 'throw_completed',
            props: { mode, outcome: 'hit', method, streak: nextStreak },
          });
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
        analytics.track({ name: 'throw_completed', props: { mode, outcome: 'hit', method } });
        startSubmission();
        setPhase('ready');
        return;
      }

      const miss = pickMissFeedback(state.missCount + 1, state.lastMissKey, trajectory);
      state.recordMiss(miss);
      analytics.track({
        name: 'throw_completed',
        props: {
          mode,
          outcome: 'miss',
          method,
          tier: miss.tier,
          grazed: trajectory.grazed,
          direction: trajectory.kind,
        },
      });
      setAnnouncement(
        launchedPractice
          ? PRACTICE.missAnnouncement(
              miss.rank,
              miss.directionTag,
              miss.distanceLabel,
              miss.tier,
              miss.line,
            )
          : THROW.missAnnouncement(
              miss.rank,
              miss.directionTag,
              miss.distanceLabel,
              miss.tier,
              miss.line,
            ),
      );
      placePaper(reducedMotion ? restTransform : returnOriginTransform, 0);
      requestAnimationFrame(() => setPhase('ready'));
    },
  );

  /** Runs a simple perspective-projected 2D DOM flight when WebGL is unavailable. */
  const animateFallbackFlight = useStableCallback(
    (
      trajectory: ThrowTrajectory3D,
      releaseScreen: Vec2,
      launchedPractice: boolean,
      method: 'fling' | 'cast',
    ) => {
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
          completeThrow(trajectory, false, launchedPractice, method);
          return;
        }
        flightFrameRef.current = requestAnimationFrame(step);
      };
      flightFrameRef.current = requestAnimationFrame(step);
    },
  );

  const launchTrajectory = useStableCallback(
    (
      trajectory: ThrowTrajectory3D,
      use3D: boolean,
      releaseScreen: Vec2,
      method: 'fling' | 'cast',
    ) => {
      const state = gobletStore.getState();
      if (
        state.stage !== 'throw' ||
        phaseRef.current === 'flying' ||
        phaseRef.current === 'returning' ||
        burning
      ) {
        return;
      }
      const launchedPractice = state.practice;
      // Drop any in-progress pointer gesture so releasing it later cannot interrupt this flight.
      gestureRef.current = undefined;
      detachListenersRef.current?.();
      detachListenersRef.current = undefined;
      if (!launchedPractice) {
        state.clearSubmitError();
      }
      setDragOffset(undefined);

      if (grazeTimerRef.current !== undefined) {
        clearTimeout(grazeTimerRef.current);
        grazeTimerRef.current = undefined;
      }
      gobletAudio.playThrow();

      if (reducedMotion) {
        if (trajectory.grazed) {
          gobletAudio.playRimGraze();
        }
        completeThrow(trajectory, false, launchedPractice, method);
        return;
      }

      if (trajectory.grazed) {
        const delayMs = Math.max(0, Math.round(trajectory.eventTime * 1000));
        grazeTimerRef.current = setTimeout(() => {
          grazeTimerRef.current = undefined;
          if (gobletStore.getState().stage === 'throw') {
            gobletAudio.playRimGraze();
          }
        }, delayMs);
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
            onIgnite(launchedPractice);
          },
          onComplete: () => completeThrow(trajectory, ignitedEarly, launchedPractice, method),
        });
        return;
      }
      animateFallbackFlight(trajectory, releaseScreen, launchedPractice, method);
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
    launchTrajectory(trajectory, use3D, releaseScreen, 'fling');
  });

  const castDirectly = () => {
    if (practice || phaseRef.current !== 'ready' || gobletStore.getState().stage !== 'throw') {
      return;
    }
    const engine = engineRef.current;
    const use3D = !staticRenderer && !reducedMotion && engine !== undefined;
    const startWorld = use3D
      ? engine.getThrowStartWorld(rest.x, rest.y, paperWidth)
      : DEFAULT_LAUNCH_POS;
    launchTrajectory(perfectThrow(startWorld), use3D, rest, 'cast');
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
    if (
      phase !== 'ready' ||
      burning ||
      gobletStore.getState().stage !== 'throw' ||
      (event.pointerType === 'mouse' && event.button !== 0)
    ) {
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
      const state = gobletStore.getState();
      if (event.key !== 'Escape' || state.stage !== 'throw' || burning || phase === 'flying') {
        return;
      }
      // Cancel any active drag before leaving `throw` so releasing it cannot launch a late throw.
      gestureRef.current = undefined;
      detachListenersRef.current?.();
      detachListenersRef.current = undefined;
      setDragOffset(undefined);
      if (state.practice) {
        state.exitPractice('arrival');
      } else {
        state.unfold();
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
      placePaper(reducedMotion ? restTransform : returnOriginTransform, 0);
    }
  }, [phase, paperTransform, restTransform, returnOriginTransform, reducedMotion, burning]);

  const srStatus = (() => {
    if (!burning) {
      return '';
    }
    return slow ? BURNING.srSlow : BURNING.srEntry;
  })();

  const busy = phase === 'flying' || phase === 'returning';
  const actionsDisabled = busy || phase === 'dragging';
  const staticHint = !practice && !burning && (staticRenderer || reducedMotion);
  const callout = (() => {
    if (burning || error !== undefined) {
      return undefined;
    }
    if (practice && lastPracticeLine !== undefined) {
      return {
        kind: 'hit' as const,
        key: `hit-${practiceHits}`,
        severity: 'hit' as const,
        rank: PRACTICE.hitStamp(practiceStreak),
        tag: PRACTICE.hitTag(practiceStreak),
        distanceLabel: undefined,
        tier: undefined,
        line: lastPracticeLine,
      };
    }
    if (lastMiss !== undefined) {
      return {
        kind: 'miss' as const,
        key: `miss-${missCount}-${lastMiss.key}`,
        severity: lastMiss.severity,
        rank: lastMiss.rank,
        tag: lastMiss.directionTag,
        distanceLabel: lastMiss.distanceLabel,
        tier: lastMiss.tier,
        line: lastMiss.line,
      };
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

  const instantExit = { opacity: 0, transition: { duration: 0 } };
  const visibleCallout = phase === 'flying' ? undefined : callout;
  let dataPractice: 'true' | 'false' | undefined;
  if (isStageActive) {
    dataPractice = practice ? 'true' : 'false';
  }
  const errorInitial = (() => {
    if (reducedMotion) {
      return false as const;
    }
    return isDesktop ? { opacity: 0, x: -28 } : { opacity: 0, y: -18 };
  })();
  const errorExit = (() => {
    if (reducedMotion) {
      return instantExit;
    }
    return isDesktop
      ? { opacity: 0, x: -24, transition: { duration: 0.2, ease: EXIT_EASE } }
      : { opacity: 0, y: -14, transition: { duration: 0.2, ease: EXIT_EASE } };
  })();

  return (
    <div
      className={`fixed inset-0 z-10 overflow-hidden ${isStageActive ? 'pointer-events-auto' : 'pointer-events-none'}`}
      style={{ overscrollBehavior: 'contain' }}
      inert={!isStageActive}
      data-practice={dataPractice}
      data-throw-phase={isStageActive ? phase : undefined}
    >
      {/* Compact arcade score badge tucked cleanly at top-right once the first practice shot lands */}
      <AnimatePresence>
        {practice && practiceHits > 0 ? (
          <motion.div
            key="practice-hud"
            className="pointer-events-none fixed top-[16px] right-4 z-20 min-[900px]:top-[28px] min-[900px]:right-12"
            initial={reducedMotion ? false : { opacity: 0, x: 24, y: -6, scale: 0.92 }}
            animate={{
              opacity: 1,
              x: 0,
              y: 0,
              scale: 1,
              transition: { duration: reducedMotion ? 0 : 0.36, ease: ENTER_EASE },
            }}
            exit={
              reducedMotion
                ? instantExit
                : {
                    opacity: 0,
                    x: 20,
                    scale: 0.94,
                    transition: { duration: 0.22, ease: EXIT_EASE },
                  }
            }
          >
            <p
              key={`score-${practiceHits}-${practiceStreak}`}
              className="practice-hud m-0 flex items-center gap-2"
              data-practice-counter={isStageActive ? '' : undefined}
              data-streak={practiceStreak >= 2 ? 'true' : 'false'}
            >
              <span className="tabular-nums">{practiceHits} landed</span>
              {practiceStreak >= 2 ? (
                <>
                  <span className="sr-only"> · </span>
                  <span aria-hidden="true" className="toss-diamond" />
                  <span className="practice-hud-streak tabular-nums">{practiceStreak}× streak</span>
                </>
              ) : null}
            </p>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Prominent top-centre arcade/RPG judgment callout for missed throws (both modes) & practice hits */}
      <div
        className={
          isDesktop
            ? 'pointer-events-none fixed top-[62px] left-1/2 z-20 w-[min(560px,82vw)] -translate-x-1/2 min-[1080px]:top-[20px] min-[1080px]:w-auto min-[1080px]:min-w-[380px] min-[1080px]:max-w-[min(600px,calc(100vw-460px))]'
            : 'pointer-events-none fixed top-[50px] left-1/2 z-20 w-[min(92vw,372px)] -translate-x-1/2'
        }
        aria-hidden="true"
      >
        <AnimatePresence mode="popLayout">
          {visibleCallout !== undefined ? (
            <motion.div
              key={visibleCallout.key}
              initial={false}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reducedMotion
                  ? instantExit
                  : {
                      opacity: 0,
                      y: -18,
                      scale: 0.95,
                      transition: { duration: 0.22, ease: EXIT_EASE },
                    }
              }
            >
              <div
                className="toss-callout"
                data-throw-reaction={isStageActive ? '' : undefined}
                data-severity={visibleCallout.severity}
                data-tier={
                  visibleCallout.tier === undefined ? undefined : String(visibleCallout.tier)
                }
              >
                <div className="toss-callout-meta">
                  <span className="toss-callout-rank">{visibleCallout.rank}</span>
                  <span className="toss-diamond" />
                  <span className="toss-callout-telemetry tabular-nums">
                    <span className="-mr-[0.14em]">{visibleCallout.tag}</span>
                    {visibleCallout.distanceLabel !== undefined ? (
                      <>
                        <span className="toss-callout-dot">·</span>
                        <span className="normal-case tracking-[0.04em]">
                          {visibleCallout.distanceLabel}
                        </span>
                      </>
                    ) : null}
                  </span>
                </div>

                {visibleCallout.tier === undefined ? (
                  <div className="toss-hit-rule">
                    <span className="toss-hit-line" />
                    <span className="toss-diamond" />
                    <span className="toss-hit-line" />
                  </div>
                ) : (
                  <div className="toss-gauge-row">
                    <div className="toss-gauge">
                      {PIP_TIERS.map(pip => {
                        const active = pip <= visibleCallout.tier;
                        const lead = pip === visibleCallout.tier;
                        return (
                          <span
                            key={pip}
                            className="toss-pip"
                            data-band={pipBand(pip)}
                            data-active={active ? 'true' : 'false'}
                            data-lead={lead ? 'true' : 'false'}
                            style={{ '--pip-i': pip } as CSSProperties}
                          />
                        );
                      })}
                    </div>
                    <span className="toss-tier-label tabular-nums">
                      {visibleCallout.tier}/{TOTAL_TIERS}
                    </span>
                  </div>
                )}

                <p className="toss-callout-line m-0">{visibleCallout.line}</p>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* Resting / dragged quarter-folded parchment sheet (with generous invisible grab padding) */}
      {burning ? null : (
        <div
          ref={paperRef}
          role="img"
          aria-label={practice ? PRACTICE.parcelLabel : THROW.parcelLabel}
          data-folded-paper={isStageActive ? '' : undefined}
          className="paper-handle absolute top-0 left-0"
          data-dragging={phase === 'dragging' ? 'true' : 'false'}
          style={{
            width: paperWidth,
            height: paperHeight,
            transformOrigin: '50% 50%',
            transition:
              phase === 'ready' && !reducedMotion
                ? 'opacity 280ms ease, transform 320ms cubic-bezier(0.2, 0.88, 0.24, 1)'
                : 'none',
            pointerEvents: busy || !isStageActive ? 'none' : 'auto',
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

      {/* Quiet bottom status (burning hold / static fallback hint) and hall controls */}
      {isDesktop ? (
        <>
          <div className="pointer-events-none fixed bottom-12 left-1/2 z-20 -translate-x-1/2">
            <AnimatePresence mode="wait">
              {burning ? (
                <motion.p
                  key={slow ? 'burning-slow' : 'burning-fast'}
                  className="hall-hint m-0 text-center text-[#d9c08a]"
                  aria-hidden="true"
                  initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    transition: { duration: reducedMotion ? 0 : 0.34, ease: ENTER_EASE },
                  }}
                  exit={
                    reducedMotion
                      ? instantExit
                      : { opacity: 0, y: -10, transition: { duration: 0.2, ease: EXIT_EASE } }
                  }
                >
                  {slow ? BURNING.statusSlow : BURNING.status}
                </motion.p>
              ) : null}
            </AnimatePresence>
          </div>

          <AnimatePresence>
            {staticHint ? (
              <motion.p
                key="static-hint"
                className="hall-hint pointer-events-none fixed bottom-[28px] left-1/2 z-20 m-0 -translate-x-1/2 text-center"
                initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: reducedMotion ? 0 : 0.34, ease: ENTER_EASE },
                }}
                exit={
                  reducedMotion
                    ? instantExit
                    : { opacity: 0, y: 10, transition: { duration: 0.2, ease: EXIT_EASE } }
                }
              >
                {THROW.hintStatic}
              </motion.p>
            ) : null}
          </AnimatePresence>

          <motion.div
            className="pointer-events-none fixed bottom-[16px] left-12 z-20"
            initial={reducedMotion ? false : { opacity: 0, y: 18 }}
            animate={{
              opacity: 0.8,
              y: 0,
              transition: { duration: reducedMotion ? 0 : 0.38, ease: ENTER_EASE },
            }}
          >
            <UtilityLinks />
          </motion.div>

          <AnimatePresence>
            {actionButtons !== null ? (
              <motion.div
                key={practice ? 'actions-practice' : 'actions-real'}
                className="fixed right-12 bottom-[16px] z-20"
                initial={reducedMotion ? false : { opacity: 0, y: 18 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: reducedMotion ? 0 : 0.38, ease: ENTER_EASE },
                }}
                exit={
                  reducedMotion
                    ? instantExit
                    : { opacity: 0, y: 16, transition: { duration: 0.22, ease: EXIT_EASE } }
                }
              >
                {actionButtons}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </>
      ) : (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end px-4 pb-1.5">
          <AnimatePresence mode="wait">
            {burning ? (
              <motion.p
                key={slow ? 'mobile-burning-slow' : 'mobile-burning-fast'}
                className="hall-hint mb-6 m-0 text-center text-[#d9c08a]"
                aria-hidden="true"
                initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: reducedMotion ? 0 : 0.34, ease: ENTER_EASE },
                }}
                exit={
                  reducedMotion
                    ? instantExit
                    : { opacity: 0, y: -10, transition: { duration: 0.2, ease: EXIT_EASE } }
                }
              >
                {slow ? BURNING.statusSlow : BURNING.status}
              </motion.p>
            ) : null}
          </AnimatePresence>
          <div
            ref={restSlotRef}
            aria-hidden="true"
            style={{ width: paperWidth, height: paperHeight, marginBottom: 14 }}
          />
          {staticHint ? (
            <p className="hall-hint mb-1.5 m-0 text-center text-balance">{THROW.hintStatic}</p>
          ) : null}
          <AnimatePresence>
            {actionButtons !== null ? (
              <motion.div
                key={practice ? 'mobile-actions-practice' : 'mobile-actions-real'}
                className="pointer-events-auto flex w-full justify-center"
                initial={reducedMotion ? false : { opacity: 0, y: 18 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: reducedMotion ? 0 : 0.36, ease: ENTER_EASE },
                }}
                exit={
                  reducedMotion
                    ? instantExit
                    : { opacity: 0, y: 14, transition: { duration: 0.2, ease: EXIT_EASE } }
                }
              >
                {actionButtons}
              </motion.div>
            ) : null}
          </AnimatePresence>
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 14 }}
            animate={{
              opacity: 0.8,
              y: 0,
              transition: {
                duration: reducedMotion ? 0 : 0.36,
                delay: reducedMotion ? 0 : 0.05,
                ease: ENTER_EASE,
              },
            }}
          >
            <UtilityLinks className="mt-0.5 justify-center text-[10px]" />
          </motion.div>
        </div>
      )}

      <AnimatePresence>
        {error !== undefined && !burning ? (
          <motion.div
            key={submitError}
            className={
              isDesktop
                ? 'notice fixed top-[118px] left-12 z-20 max-w-[390px]'
                : 'notice fixed top-[58px] right-4 left-4 z-20'
            }
            role="alert"
            initial={errorInitial}
            animate={{
              opacity: 1,
              x: 0,
              y: 0,
              transition: { duration: reducedMotion ? 0 : 0.32, ease: ENTER_EASE },
            }}
            exit={errorExit}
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
          </motion.div>
        ) : null}
      </AnimatePresence>

      <p className="sr-only" aria-live="polite">
        {burning ? '' : announcement}
      </p>
      <p className="sr-only" role="status">
        {srStatus}
      </p>
    </div>
  );
};
