import {
  Component,
  type ComponentType,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useMemo,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { STAGE_LOAD_ERROR } from '../copy';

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
 * discards the visitor's in-memory application draft.
 */
export const LazyStage = <P extends object>({
  loader,
  props,
  onBack,
  wrap,
}: {
  readonly loader: () => Promise<{ readonly default: ComponentType<P> }>;
  readonly props: P;
  readonly onBack?: () => void;
  readonly wrap?: (node: ReactNode) => ReactNode;
}) => {
  const [attempt, setAttempt] = useState(0);
  // Recreate `React.lazy` on retry because it caches rejected promises per instance.
  const LazyComponent = useMemo(() => {
    void attempt;
    return lazy(loader);
  }, [loader, attempt]);
  const element = <LazyComponent {...props} />;

  return (
    <StageErrorBoundary
      onRetry={() => setAttempt(count => count + 1)}
      {...(onBack === undefined ? {} : { onBack })}
    >
      <Suspense fallback={null}>{wrap === undefined ? element : wrap(element)}</Suspense>
    </StageErrorBoundary>
  );
};
