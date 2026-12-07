import { useEffect, useRef } from 'react';
import { useLatestRef } from '../hooks/useLatestRef';
import type { EngineMode, GobletEngine } from '../scene/engineTypes';
import type { HallLayout } from '../scene/layout';

type Props = {
  readonly layout: HallLayout;
  readonly mode: EngineMode;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
  /** `false` keeps the hall asleep (the Goblet smouldering in the dark) until it turns `true`. */
  readonly awake: boolean;
  readonly idleOutline: boolean;
  readonly onGobletClick: () => void;
  readonly onInteract: () => void;
  /** Receives the live engine once its shaders have compiled and its first frame is drawn. */
  readonly onReady: (engine: GobletEngine) => void;
  /** WebGL refused, timed out, or lost its context: the page falls back to the static poster. */
  readonly onUnavailable: () => void;
};

/**
 * Safety watchdog for stalled network fetches or hung shader compiles (counted only while the tab
 * is visible, so a background tab never downgrades before the visitor looks at it).
 */
const LOAD_TIMEOUT_MS = 10_000;

type VisibleWatchdog = {
  readonly isSettled: () => boolean;
  readonly cancel: () => void;
};

/**
 * Counts down `timeoutMs` while the tab is visible, calling `onTimeout` once unless `cancel()`
 * settles it first.
 */
const startVisibleWatchdog = (timeoutMs: number, onTimeout: () => void): VisibleWatchdog => {
  let settled = false;
  let remainingMs = timeoutMs;
  let timerStartedAt: number | undefined;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const pauseTimer = () => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    if (timerStartedAt !== undefined) {
      remainingMs = Math.max(0, remainingMs - (performance.now() - timerStartedAt));
      timerStartedAt = undefined;
    }
  };

  const onVisibility = () => {
    if (document.hidden) {
      pauseTimer();
    } else {
      startTimer();
    }
  };

  const cancel = () => {
    if (settled) {
      return;
    }
    settled = true;
    pauseTimer();
    document.removeEventListener('visibilitychange', onVisibility);
  };

  const startTimer = () => {
    if (settled || document.hidden || timeoutId !== undefined) {
      return;
    }
    timerStartedAt = performance.now();
    timeoutId = setTimeout(() => {
      timeoutId = undefined;
      timerStartedAt = undefined;
      if (!settled) {
        cancel();
        onTimeout();
      }
    }, remainingMs);
  };

  document.addEventListener('visibilitychange', onVisibility);
  startTimer();

  return { isSettled: () => settled, cancel };
};

/**
 * Mounts the WebGL Great Hall canvas and imports `../scene/gobletEngine` (preloaded at low priority
 * from the HTML) as soon as it mounts, so `three` lands in its own chunk off the critical path. The
 * hall is created asleep in `arrival`, and wakes once its first frame is on screen and the visitor
 * has answered the sound prompt, whichever comes last, so the awakening is always seen.
 */
export const GobletCanvas = ({
  layout,
  mode,
  width,
  height,
  visible,
  awake,
  idleOutline,
  onGobletClick,
  onInteract,
  onReady,
  onUnavailable,
}: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GobletEngine | undefined>(undefined);
  const latest = useLatestRef({
    layout,
    mode,
    width,
    height,
    awake,
    idleOutline,
    onGobletClick,
    onInteract,
    onReady,
    onUnavailable,
  });

  useEffect(() => {
    let disposed = false;
    const watchdog = startVisibleWatchdog(LOAD_TIMEOUT_MS, () => {
      if (!disposed) {
        latest.current.onUnavailable();
      }
    });

    import('../scene/gobletEngine').then(
      ({ createGobletEngine }) => {
        const canvas = canvasRef.current;
        if (disposed || watchdog.isSettled() || canvas === null) {
          return;
        }
        const current = latest.current;
        const engine: GobletEngine | undefined = createGobletEngine(canvas, {
          width: current.width,
          height: current.height,
          layout: current.layout,
          mode: current.mode,
          dormant: current.mode === 'arrival',
          onGobletClick: () => latest.current.onGobletClick(),
          onInteract: () => latest.current.onInteract(),
          onContextLost: () => {
            watchdog.cancel();
            if (!disposed) {
              latest.current.onUnavailable();
            }
          },
          onFirstFrame: () => {
            watchdog.cancel();
            if (!disposed && engine !== undefined) {
              // Wake directly here as well as in the effect so Fast Refresh replacing an already-
              // visible engine does not leave it dormant. `wake()` is idempotent.
              if (latest.current.awake) {
                engine.wake();
              }
              latest.current.onReady(engine);
            }
          },
        });
        if (engine === undefined) {
          watchdog.cancel();
          latest.current.onUnavailable();
          return;
        }
        engine.setIdleOutline(current.idleOutline);
        engineRef.current = engine;
      },
      () => {
        watchdog.cancel();
        if (!disposed) {
          latest.current.onUnavailable();
        }
      },
    );
    return () => {
      disposed = true;
      watchdog.cancel();
      engineRef.current?.dispose();
      engineRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    engineRef.current?.setLayout(layout);
  }, [layout]);

  useEffect(() => {
    engineRef.current?.setIdleOutline(idleOutline);
  }, [idleOutline]);

  // `visible` turns `true` only once the engine has drawn its first frame, so `engineRef` is set.
  useEffect(() => {
    if (visible && awake) {
      engineRef.current?.wake();
    }
  }, [visible, awake]);

  useEffect(() => {
    engineRef.current?.resize(width, height);
  }, [width, height]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        return;
      }
      engineRef.current?.setPointer(
        (event.clientX / window.innerWidth) * 2 - 1,
        (event.clientY / window.innerHeight) * 2 - 1,
      );
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  const interactive = visible && mode === 'arrival';

  return (
    <div aria-hidden="true">
      <canvas
        ref={canvasRef}
        className="hall-canvas"
        style={{
          opacity: visible ? 1 : 0,
          zIndex: 1,
          pointerEvents: interactive ? 'auto' : 'none',
          touchAction: interactive ? 'none' : 'auto',
        }}
      />
    </div>
  );
};
