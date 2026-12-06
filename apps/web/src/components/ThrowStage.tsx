import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BURNING, SUBMIT_ERRORS, THROW, THROW_AGAIN } from '../copy';
import { COARSE_POINTER_QUERY, useMediaQuery } from '../hooks/useMediaQuery';
import { useStableCallback } from '../hooks/useStableCallback';
import { prefetchSubmit, startSubmission } from '../lib/submission';
import { turnstile } from '../lib/turnstile';
import { computeRestPoint, type HallLayout } from '../scene/layout';
import {
  type AimArc,
  aimFromGesture,
  computeAimArc,
  GUARANTEED_HIT_AFTER,
  MIN_AIM_PX,
  perfectAim,
  pickMissLine,
  pointOnArc,
  type RimTarget,
  resolveThrow,
  tangentOnArc,
  type Vec2,
} from '../scene/resolveThrow';
import { gobletStore, useGoblet } from '../store/gobletStore';
import { Envelope } from './Envelope';
import { UtilityLinks } from './HallChrome';

const FLIGHT_MS = 640;
const TUMBLE_MS = 420;
const REST_TILT_DEG = -8;
const ZERO: Vec2 = { x: 0, y: 0 };

type Phase = 'ready' | 'dragging' | 'flying';

type Sample = { readonly x: number; readonly y: number; readonly t: number };

const ArcDots = ({
  arc,
  count,
  ghost,
}: {
  readonly arc: AimArc;
  readonly count: number;
  readonly ghost: boolean;
}) => (
  <g>
    {Array.from({ length: count - 1 }, (_, i) => {
      const t = (i + (ghost ? 2 : 1)) / count;
      const point = pointOnArc(arc, t);
      return ghost ? (
        <circle
          key={i}
          cx={point.x}
          cy={point.y}
          r={1.6}
          fill="#c3b8a6"
          opacity={0.38 * (1 - t) + 0.05}
        />
      ) : (
        <circle
          key={i}
          cx={point.x}
          cy={point.y}
          r={3.6 - t * 2.2}
          fill="#d2ad66"
          opacity={0.95 - t * 0.45}
        />
      );
    })}
  </g>
);

const velocityOf = (samples: readonly Sample[]): Vec2 => {
  const last = samples[samples.length - 1];
  const first = samples.find(sample => last !== undefined && last.t - sample.t <= 90);
  if (last === undefined || first === undefined || last.t - first.t < 8) {
    return ZERO;
  }
  const dt = last.t - first.t;
  return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
};

type Props = {
  readonly layout: HallLayout;
  readonly width: number;
  readonly height: number;
  readonly isDesktop: boolean;
  readonly staticRenderer: boolean;
  readonly reducedMotion: boolean;
  readonly onIgnite: () => void;
};

/** Stage 2 (and the Stage 3 hold): aim, flick, and throw the folded application. */
export const ThrowStage = ({
  layout,
  width,
  height,
  isDesktop,
  staticRenderer,
  reducedMotion,
  onIgnite,
}: Props) => {
  const stage = useGoblet(state => state.stage);
  const role = useGoblet(state => state.draft.role);
  const missCount = useGoblet(state => state.missCount);
  const lastMissLine = useGoblet(state => state.lastMissLine);
  const lastMissArc = useGoblet(state => state.lastMissArc);
  const submitError = useGoblet(state => state.submitError);
  const coarse = useMediaQuery(COARSE_POINTER_QUERY);

  const [phase, setPhase] = useState<Phase>('ready');
  const [drag, setDrag] = useState<{ aim: Vec2; offset: Vec2 } | undefined>(undefined);
  const [announcement, setAnnouncement] = useState('');
  const [slow, setSlow] = useState(false);
  const envelopeRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ id: number; origin: Vec2; samples: Sample[] } | undefined>(undefined);
  const flightFrame = useRef(0);

  const burning = stage === 'burning';
  const envelopeWidth = isDesktop ? 272 : Math.round(Math.min(196, height * 0.26, width * 0.6));
  const envelopeHeight = (envelopeWidth * 164) / 240;
  const restSlotRef = useRef<HTMLDivElement>(null);
  const [measuredRest, setMeasuredRest] = useState<Vec2 | undefined>(undefined);
  const rest = useMemo(
    () => (isDesktop ? undefined : measuredRest) ?? computeRestPoint(width, height),
    [isDesktop, measuredRest, width, height],
  );

  // On phones the envelope rests in a measured slot just above the hint and controls.
  useLayoutEffect(() => {
    const slot = restSlotRef.current;
    if (isDesktop || slot === null) {
      return;
    }
    const measure = () => {
      const rect = slot.getBoundingClientRect();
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
  const target: RimTarget = useMemo(
    () => ({
      x: layout.rimX,
      y: layout.rimY - 4 * layout.scale,
      halfWidth: 96 * layout.scale,
      halfDepth: Math.max(60 * layout.scale, 30),
    }),
    [layout],
  );
  const restTransform = `translate(${rest.x - envelopeWidth / 2}px, ${rest.y - envelopeHeight / 2}px) rotate(${REST_TILT_DEG}deg)`;

  useEffect(() => {
    window.scrollTo(0, 0);
    prefetchSubmit();
    setAnnouncement(THROW.foldedAnnouncement);
  }, []);

  useEffect(() => {
    if (!burning) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 4_000);
    return () => clearTimeout(timer);
  }, [burning]);

  useEffect(() => () => cancelAnimationFrame(flightFrame.current), []);

  const placeEnvelope = (transform: string, opacity: number) => {
    const element = envelopeRef.current;
    if (element !== null) {
      element.style.transform = transform;
      element.style.opacity = String(opacity);
    }
  };

  const settle = () => {
    setPhase('ready');
  };

  const land = (arc: AimArc, hit: boolean, outcome: ReturnType<typeof resolveThrow>) => {
    if (hit) {
      placeEnvelope(restTransform, 0);
      onIgnite();
      startSubmission();
      setPhase('ready');
      return;
    }
    const state = gobletStore.getState();
    const miss = pickMissLine(state.missCount + 1, state.lastMissIndex, outcome);
    state.recordMiss(miss, arc);
    setAnnouncement(THROW.missAnnouncement(miss.line));
    settle();
  };

  const launch = useStableCallback((aim: Vec2) => {
    if (phase === 'flying' || burning) {
      return;
    }
    gobletStore.getState().clearSubmitError();
    const outcome = resolveThrow({ start: rest, aim, target }, gobletStore.getState().missCount);
    const hit = outcome.kind === 'hit';
    setDrag(undefined);
    if (reducedMotion) {
      land(outcome.arc, hit, outcome);
      return;
    }
    setPhase('flying');
    const started = performance.now();
    const arc = outcome.arc;
    const tangentEnd = tangentOnArc(arc, 1);
    const tangentLength = Math.hypot(tangentEnd.x, tangentEnd.y) || 1;
    const step = () => {
      const elapsed = performance.now() - started;
      if (elapsed <= FLIGHT_MS) {
        const t = elapsed / FLIGHT_MS;
        const point = pointOnArc(arc, t);
        const tangent = tangentOnArc(arc, t);
        const heading = (Math.atan2(tangent.y, tangent.x) * 180) / Math.PI;
        const shrink = hit ? 1 - 0.5 * t - (t > 0.82 ? (t - 0.82) * 2.2 : 0) : 1 - 0.35 * t;
        const spin = REST_TILT_DEG + heading * 0.18 + t * (hit ? 40 : 160);
        placeEnvelope(
          `translate(${point.x - envelopeWidth / 2}px, ${point.y - envelopeHeight / 2}px) rotate(${spin}deg) scale(${Math.max(shrink, 0.12)})`,
          hit && t > 0.85 ? 1 - (t - 0.85) / 0.15 : 1,
        );
        flightFrame.current = requestAnimationFrame(step);
        return;
      }
      if (hit) {
        land(arc, true, outcome);
        return;
      }
      const p = Math.min(1, (elapsed - FLIGHT_MS) / TUMBLE_MS);
      if (p < 1) {
        const x = arc.end.x + (tangentEnd.x / tangentLength) * 140 * p;
        const y = arc.end.y + (tangentEnd.y / tangentLength) * 140 * p + 420 * p * p;
        placeEnvelope(
          `translate(${x - envelopeWidth / 2}px, ${y - envelopeHeight / 2}px) rotate(${REST_TILT_DEG + 160 + 220 * p}deg) scale(0.65)`,
          1 - p,
        );
        flightFrame.current = requestAnimationFrame(step);
        return;
      }
      placeEnvelope(restTransform, 0);
      requestAnimationFrame(() => land(arc, false, outcome));
    };
    flightFrame.current = requestAnimationFrame(step);
  });

  const cast = () => launch(perfectAim(rest, target));

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (phase !== 'ready' || burning || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      id: event.pointerId,
      origin: { x: event.clientX, y: event.clientY },
      samples: [{ x: event.clientX, y: event.clientY, t: event.timeStamp }],
    };
    setPhase('dragging');
    setDrag({ aim: ZERO, offset: ZERO });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (current === undefined || current.id !== event.pointerId) {
      return;
    }
    current.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
    if (current.samples.length > 12) {
      current.samples.shift();
    }
    const delta = { x: event.clientX - current.origin.x, y: event.clientY - current.origin.y };
    const pull = Math.hypot(delta.x, delta.y);
    const follow = pull > 0 ? Math.min(pull * 0.35, 56) / pull : 0;
    setDrag({
      aim: aimFromGesture(delta, velocityOf(current.samples), rest, target),
      offset: { x: delta.x * follow, y: delta.y * follow },
    });
  };

  const endGesture = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const current = gesture.current;
    if (current === undefined || current.id !== event.pointerId) {
      return;
    }
    gesture.current = undefined;
    const delta = { x: event.clientX - current.origin.x, y: event.clientY - current.origin.y };
    const aim = aimFromGesture(delta, velocityOf(current.samples), rest, target);
    if (cancelled || Math.hypot(aim.x, aim.y) < MIN_AIM_PX) {
      setDrag(undefined);
      setPhase('ready');
      return;
    }
    launch(aim);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !burning && phase !== 'flying') {
        gobletStore.getState().unfold();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [burning, phase]);

  const liveArc = useMemo(() => {
    if (burning || phase === 'flying') {
      return undefined;
    }
    return computeAimArc(rest, drag?.aim ?? perfectAim(rest, target), target, missCount);
  }, [burning, phase, rest, drag, target, missCount]);

  const hint = (() => {
    if (missCount >= GUARANTEED_HIT_AFTER) {
      return THROW.mercy;
    }
    if (staticRenderer || reducedMotion) {
      return THROW.hintStatic;
    }
    return coarse ? THROW.hintCoarse : THROW.hintFine;
  })();
  const error =
    submitError === undefined || submitError === 'invalid' ? undefined : SUBMIT_ERRORS[submitError];
  const envelopeTransform =
    drag === undefined
      ? restTransform
      : `translate(${rest.x - envelopeWidth / 2 + drag.offset.x}px, ${rest.y - envelopeHeight / 2 + drag.offset.y}px) rotate(${REST_TILT_DEG + drag.offset.x * 0.08}deg)`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: placeEnvelope only touches the ref.
  useLayoutEffect(() => {
    if (phase !== 'flying') {
      placeEnvelope(envelopeTransform, 1);
    }
  }, [phase, envelopeTransform, burning]);

  const srStatus = (() => {
    if (!burning) {
      return '';
    }
    return slow ? BURNING.srSlow : BURNING.srEntry;
  })();

  const controls = (
    <>
      {lastMissLine !== undefined && !burning && error === undefined ? (
        <p key={missCount} className="hall-line m-0 text-[19px] min-[900px]:text-[23px]">
          {lastMissLine}
        </p>
      ) : null}
      {burning ? (
        <p className="hall-hint m-0 text-[#d9c08a]" aria-hidden="true">
          {slow ? BURNING.statusSlow : BURNING.status}
        </p>
      ) : (
        <p className="hall-hint m-0 text-balance">{hint}</p>
      )}
      {burning ? null : (
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 min-[900px]:gap-x-10">
          <button
            type="button"
            className="hall-ctl"
            disabled={phase === 'flying'}
            onClick={() =>
              gobletStore.getState().unfold(submitError === 'rate-email' ? 'email' : undefined)
            }
          >
            <span>{THROW.unfold}</span>
          </button>
          <button
            type="button"
            className="hall-ctl gilt"
            disabled={phase === 'flying'}
            aria-label={THROW.castAria}
            onClick={cast}
          >
            <span>{THROW.cast}</span>
          </button>
        </div>
      )}
    </>
  );

  return (
    <div className="fixed inset-0 z-10 overflow-hidden" style={{ overscrollBehavior: 'contain' }}>
      <svg
        className="pointer-events-none absolute inset-0"
        width={width}
        height={height}
        aria-hidden="true"
      >
        {lastMissArc !== undefined && !burning ? (
          <ArcDots arc={lastMissArc} count={34} ghost />
        ) : null}
        {liveArc !== undefined ? <ArcDots arc={liveArc} count={26} ghost={false} /> : null}
      </svg>

      {burning ? null : (
        <div
          ref={envelopeRef}
          role="img"
          aria-label={THROW.parcelLabel}
          className="absolute top-0 left-0 cursor-grab select-none active:cursor-grabbing"
          style={{
            width: envelopeWidth,
            transformOrigin: '50% 50%',
            transition: phase === 'ready' ? 'opacity 280ms ease, transform 280ms ease' : 'none',
            touchAction: 'none',
            filter: 'drop-shadow(0 26px 22px rgba(0,0,0,.7)) drop-shadow(0 2px 2px rgba(0,0,0,.5))',
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={event => endGesture(event, false)}
          onPointerCancel={event => endGesture(event, true)}
        >
          <Envelope role={role} showGrip={phase === 'dragging'} />
        </div>
      )}

      {isDesktop ? (
        <>
          <div
            className="absolute flex flex-col items-center gap-3 text-center"
            style={{
              left: rest.x,
              transform: 'translateX(-50%)',
              bottom: 76,
              width: 'min(390px, 34vw)',
            }}
          >
            {controls}
          </div>
          <UtilityLinks className="absolute bottom-[22px] left-16" />
        </>
      ) : (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end px-4 pb-1">
          <div
            ref={restSlotRef}
            aria-hidden="true"
            style={{ width: envelopeWidth, height: envelopeHeight, marginBottom: 18 }}
          />
          <div className="pointer-events-auto flex w-full flex-col items-center gap-2.5 text-center">
            {controls}
          </div>
          <UtilityLinks className="pointer-events-auto mt-1 justify-center text-[10px]" />
        </div>
      )}

      {error !== undefined && !burning ? (
        <div
          className={
            isDesktop
              ? 'notice absolute top-[150px] left-16 max-w-[440px]'
              : 'notice absolute top-[60px] right-4 left-4'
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
