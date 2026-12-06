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
  readonly idleOutline: boolean;
  readonly onGobletClick: () => void;
  readonly onInteract: () => void;
  /** Receives the live engine once the lazy chunk has drawn its first frame. */
  readonly onReady: (engine: GobletEngine) => void;
  /** WebGL refused or lost its context: the page keeps the static poster. */
  readonly onUnavailable: () => void;
};

const afterFirstPaint = (run: () => void): (() => void) => {
  let cancelled = false;
  const frame = requestAnimationFrame(() => {
    setTimeout(() => {
      if (!cancelled) {
        run();
      }
    }, 0);
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
  };
};

/**
 * Mounts the WebGL Great Hall canvas and dynamically imports `../scene/gobletEngine` after the
 * first paint, so `three` lands in its own chunk off the critical path.
 */
export const GobletCanvas = ({
  layout,
  mode,
  width,
  height,
  visible,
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
    idleOutline,
    onGobletClick,
    onInteract,
    onReady,
    onUnavailable,
  });

  useEffect(() => {
    let disposed = false;
    const cancel = afterFirstPaint(() => {
      import('../scene/gobletEngine').then(
        ({ createGobletEngine }) => {
          const canvas = canvasRef.current;
          if (disposed || canvas === null) {
            return;
          }
          const current = latest.current;
          const engine = createGobletEngine(canvas, {
            width: current.width,
            height: current.height,
            layout: current.layout,
            mode: current.mode,
            onGobletClick: () => latest.current.onGobletClick(),
            onInteract: () => latest.current.onInteract(),
            onContextLost: () => latest.current.onUnavailable(),
          });
          if (engine === undefined) {
            latest.current.onUnavailable();
            return;
          }
          engine.setIdleOutline(current.idleOutline);
          engineRef.current = engine;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (!disposed) {
                latest.current.onReady(engine);
              }
            });
          });
        },
        () => {
          if (!disposed) {
            latest.current.onUnavailable();
          }
        },
      );
    });
    return () => {
      disposed = true;
      cancel();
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
