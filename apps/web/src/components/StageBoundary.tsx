import {
  Component,
  type ComponentType,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { STAGE_LOAD_ERROR } from '../copy';

export type LazyStageHandle<P extends object> = {
  /** Preloads the chunk and stores its component so mounting renders without suspending. */
  readonly prefetch: () => void;
  /** Returns the resolved component synchronously once loaded, else `undefined`. */
  readonly getCached: () => ComponentType<P> | undefined;
  /** Returns a `React.lazy` component cached per retry `attempt`. */
  readonly getLazy: (attempt: number) => ComponentType<P>;
};

/**
 * Wraps a dynamic stage `import()` so prefetching caches the resolved component synchronously at
 * module scope (preventing `Suspense` blank-frame flashes on every open), while still allowing
 * `StageErrorBoundary` retries to create a fresh `React.lazy` instance after a rejection.
 */
export const defineLazyStage = <P extends object>(
  importer: () => Promise<ComponentType<P>>,
): LazyStageHandle<P> => {
  let cached: ComponentType<P> | undefined;
  let lazyEntry: { readonly attempt: number; readonly component: ComponentType<P> } | undefined;

  const load = () =>
    importer().then(component => {
      cached = component;
      return { default: component };
    });

  return {
    prefetch: () => {
      if (cached !== undefined) {
        return;
      }
      load().then(
        () => undefined,
        () => undefined,
      );
    },
    getCached: () => cached,
    getLazy: attempt => {
      if (lazyEntry === undefined || lazyEntry.attempt !== attempt) {
        lazyEntry = { attempt, component: lazy(load) };
      }
      return lazyEntry.component;
    },
  };
};

const NotifyMounted = ({ onReady }: { readonly onReady: () => void }) => {
  useLayoutEffect(() => {
    onReady();
  }, [onReady]);
  return null;
};

type BoundaryProps = {
  readonly onRetry: () => void;
  readonly onBack?: () => void;
  readonly children: ReactNode;
};

type BoundaryState = {
  readonly failed: boolean;
};

class StageErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Recovery UI is rendered below; no console output per project rules.
  }

  private readonly handleRetry = () => {
    this.setState({ failed: false });
    this.props.onRetry();
  };

  override render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }
    const dialog = (
      <div
        className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[radial-gradient(circle_at_50%_40%,rgb(4_5_9/0.35),rgb(4_5_9/0.78)_85%)] px-5"
        role="alert"
      >
        <div className="sound-prompt-card w-full max-w-[388px]">
          <div className="sound-prompt-rule" aria-hidden="true">
            <span className="sound-prompt-line" />
            <span className="toss-diamond" />
            <span className="sound-prompt-line" />
          </div>
          <h2 className="sound-prompt-title m-0">{STAGE_LOAD_ERROR.heading}</h2>
          <p className="sound-prompt-note m-0">{STAGE_LOAD_ERROR.body}</p>
          <div className="mt-2.5 grid w-full grid-cols-2 gap-3">
            <button
              type="button"
              className="sound-btn sound-btn-yes whitespace-nowrap"
              onClick={this.handleRetry}
            >
              {STAGE_LOAD_ERROR.retry}
            </button>
            <button
              type="button"
              className="sound-btn sound-btn-no whitespace-nowrap"
              onClick={() => window.location.reload()}
            >
              {STAGE_LOAD_ERROR.reload}
            </button>
          </div>
          {this.props.onBack !== undefined ? (
            <button
              type="button"
              className="mt-2 cursor-pointer border-0 bg-transparent px-2 py-1 pl-[calc(0.5rem+0.2em)] text-[11px] tracking-[0.2em] uppercase opacity-80 transition-opacity hover:opacity-100"
              style={{ color: 'var(--color-pencil-light)' }}
              onClick={this.props.onBack}
            >
              {STAGE_LOAD_ERROR.back}
            </button>
          ) : null}
        </div>
      </div>
    );
    return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
  }
}

/**
 * Renders a lazily loaded stage behind `Suspense` and an error boundary with retry + reload
 * recovery, so a transient offline blip or post-deploy stale chunk never unmounts the hall or
 * discards the visitor's in-memory application draft. Already-prefetched chunks render
 * synchronously with no suspension frame; `onReady` fires before paint once an uncached chunk
 * commits so parent entrance transitions do not expire while empty.
 */
export const LazyStage = <P extends object>({
  stage,
  props,
  onBack,
  onReady,
  wrap,
}: {
  readonly stage: LazyStageHandle<P>;
  readonly props: P;
  readonly onBack?: () => void;
  readonly onReady?: () => void;
  readonly wrap?: (node: ReactNode) => ReactNode;
}) => {
  const [attempt, setAttempt] = useState(0);
  // Lock the initial tree branch per mount so a lazy chunk resolving into the module cache never
  // swaps `<Suspense><LazyComponent /></Suspense>` for `<Cached />` mid-mount and wipes state.
  const [initialCached] = useState(() => stage.getCached());
  const renderNode = (node: ReactNode) => (wrap === undefined ? node : wrap(node));

  if (initialCached !== undefined) {
    const Cached = initialCached;
    return (
      <StageErrorBoundary
        onRetry={() => setAttempt(count => count + 1)}
        {...(onBack === undefined ? {} : { onBack })}
      >
        {renderNode(<Cached {...props} />)}
        {onReady === undefined ? null : <NotifyMounted onReady={onReady} />}
      </StageErrorBoundary>
    );
  }

  const LazyComponent = stage.getLazy(attempt);
  return (
    <StageErrorBoundary
      onRetry={() => setAttempt(count => count + 1)}
      {...(onBack === undefined ? {} : { onBack })}
    >
      <Suspense fallback={null}>
        {renderNode(<LazyComponent {...props} />)}
        {onReady === undefined ? null : <NotifyMounted onReady={onReady} />}
      </Suspense>
    </StageErrorBoundary>
  );
};
