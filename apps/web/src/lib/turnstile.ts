/**
 * Cloudflare Turnstile manager: one explicit widget for the whole visit (Stages 1-3), rendered in
 * `interaction-only` mode so it stays invisible unless Cloudflare asks for a human check.
 */

/** Cloudflare's public "always passes" test key, used only when no site key is configured. */
export const DEFAULT_TEST_SITE_KEY = '1x00000000000000000000AA';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** How long to wait for a non-interactive token before giving up. */
export const TOKEN_WAIT_MS = 10_000;

type TurnstileRenderOptions = {
  readonly sitekey: string;
  readonly appearance: 'always' | 'execute' | 'interaction-only';
  readonly theme: 'light' | 'dark' | 'auto';
  readonly 'refresh-expired': 'auto' | 'manual' | 'never';
  readonly size: TurnstileSize;
  readonly language?: string;
  readonly callback: (token: string) => void;
  readonly 'expired-callback': () => void;
  readonly 'error-callback': () => boolean | undefined;
  readonly 'before-interactive-callback': () => void;
  readonly 'after-interactive-callback': () => void;
  readonly 'unsupported-callback': () => void;
};

type TurnstileApi = {
  readonly render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  readonly reset: (widgetId: string) => void;
  readonly remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export type TurnstileStatus =
  | 'idle'
  | 'loading'
  | 'verifying'
  | 'ready'
  | 'interactive'
  | 'expired'
  | 'error';

export type TurnstileSnapshot = {
  readonly status: TurnstileStatus;
  readonly hasToken: boolean;
};

export class TurnstileUnavailable extends Error {
  readonly kind = 'unavailable';
}

export class TurnstileCancelled extends Error {
  readonly kind = 'cancelled';
}

export type TurnstileSize = 'normal' | 'compact';

/** `compact` (150 x 140) on narrow phones, where the 300 x 65 `normal` widget would overflow. */
export const turnstileSizeFor = (viewportWidth: number): TurnstileSize =>
  viewportWidth < 400 ? 'compact' : 'normal';

const siteKey = (): string => {
  const configured = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim();
  return configured !== undefined && configured.length > 0 ? configured : DEFAULT_TEST_SITE_KEY;
};

let scriptPromise: Promise<TurnstileApi> | undefined;

const loadScript = (): Promise<TurnstileApi> => {
  if (scriptPromise !== undefined) {
    return scriptPromise;
  }
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile !== undefined) {
      resolve(window.turnstile);
      return;
    }
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', () => {
      if (window.turnstile === undefined) {
        // Never cache a failed load: `Retry check` must be able to try again.
        scriptPromise = undefined;
        script.remove();
        reject(new TurnstileUnavailable('Turnstile did not initialise.'));
        return;
      }
      resolve(window.turnstile);
    });
    script.addEventListener('error', () => {
      scriptPromise = undefined;
      script.remove();
      reject(new TurnstileUnavailable('Turnstile could not load.'));
    });
    document.head.append(script);
  });
  return scriptPromise;
};

type Waiter = {
  readonly resolve: (token: string) => void;
  readonly reject: (error: Error) => void;
};

export class TurnstileManager {
  /** The widget's size, fixed at first render so slots can reserve the right height. */
  readonly size: TurnstileSize =
    typeof window === 'undefined' ? 'normal' : turnstileSizeFor(window.innerWidth);
  private api: TurnstileApi | undefined;
  private widgetId: string | undefined;
  private container: HTMLElement | undefined;
  private token: string | undefined;
  /** A token was handed out and the widget has not been reset since. */
  private spent = false;
  private status: TurnstileStatus = 'idle';
  private snapshot: TurnstileSnapshot = { status: 'idle', hasToken: false };
  private readonly listeners = new Set<() => void>();
  private readonly waiters = new Set<Waiter>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): TurnstileSnapshot => this.snapshot;

  private update(status: TurnstileStatus): void {
    this.status = status;
    const hasToken = this.token !== undefined;
    if (this.snapshot.status !== status || this.snapshot.hasToken !== hasToken) {
      this.snapshot = { status, hasToken };
      for (const listener of this.listeners) {
        listener();
      }
    }
  }

  /**
   * Hands a single-use token to whoever is waiting. The widget is deliberately *not* reset here:
   * a fresh challenge must not flash up while `POST /api/apply` is still in flight. It is reset
   * lazily by `refresh()` (after a submission) or by the next `acquireToken()` that needs one.
   */
  private settleWaiters(token: string): void {
    for (const waiter of this.waiters) {
      waiter.resolve(token);
    }
    this.waiters.clear();
    this.token = undefined;
    this.spent = true;
    this.update(this.status);
  }

  private failWaiters(error: Error): void {
    for (const waiter of this.waiters) {
      waiter.reject(error);
    }
    this.waiters.clear();
  }

  /** Renders the widget into a stable container once; later calls are no-ops. */
  mount(container: HTMLElement): void {
    if (this.container === container && this.status !== 'error') {
      return;
    }
    this.container = container;
    this.update('loading');
    loadScript().then(
      api => this.renderInto(api, container),
      () => {
        this.update('error');
        this.failWaiters(new TurnstileUnavailable('Turnstile could not load.'));
      },
    );
  }

  private renderInto(api: TurnstileApi, container: HTMLElement): void {
    this.api = api;
    if (this.widgetId !== undefined) {
      api.remove(this.widgetId);
      this.widgetId = undefined;
    }
    this.update('verifying');
    this.widgetId = api.render(container, {
      sitekey: siteKey(),
      appearance: 'interaction-only',
      theme: 'light',
      'refresh-expired': 'auto',
      size: this.size,
      callback: token => {
        if (this.waiters.size > 0) {
          this.update('ready');
          this.settleWaiters(token);
          return;
        }
        this.token = token;
        this.spent = false;
        this.update('ready');
      },
      'expired-callback': () => {
        this.token = undefined;
        this.spent = false;
        this.update('expired');
      },
      'error-callback': () => {
        this.token = undefined;
        this.update('error');
        this.failWaiters(new TurnstileUnavailable('Turnstile reported an error.'));
        return true;
      },
      'before-interactive-callback': () => {
        this.update('interactive');
      },
      'after-interactive-callback': () => {
        if (this.status === 'interactive') {
          this.update('verifying');
        }
      },
      'unsupported-callback': () => {
        this.update('error');
        this.failWaiters(new TurnstileUnavailable('Turnstile is not supported here.'));
      },
    });
  }

  /** Clears the current token and asks Cloudflare for a fresh one. */
  refresh(): void {
    this.token = undefined;
    this.spent = false;
    if (this.api !== undefined && this.widgetId !== undefined) {
      this.update('verifying');
      this.api.reset(this.widgetId);
      return;
    }
    if (this.container !== undefined && (this.status === 'error' || this.status === 'idle')) {
      this.mount(this.container);
    }
  }

  /** Retries after a load failure or error (the overlay's `Retry check`). */
  retry(): void {
    if (this.container === undefined) {
      return;
    }
    if (this.api === undefined) {
      this.mount(this.container);
      return;
    }
    this.refresh();
  }

  /**
   * Resolves with a single-use token. Waits up to `TOKEN_WAIT_MS` while Cloudflare verifies in the
   * background; the clock pauses while an interactive check is on screen.
   */
  acquireToken(signal: AbortSignal): Promise<string> {
    if (this.token !== undefined) {
      const token = this.token;
      this.settleWaiters(token);
      return Promise.resolve(token);
    }
    if (this.status === 'error' && this.container !== undefined) {
      this.retry();
    } else if (this.spent) {
      // The last token was used; this caller explicitly needs a new one.
      this.refresh();
    }
    return new Promise<string>((resolve, reject) => {
      let elapsed = 0;
      let lastTick = performance.now();
      const cleanup = () => {
        clearInterval(timer);
        signal.removeEventListener('abort', onAbort);
        this.waiters.delete(waiter);
      };
      const waiter: Waiter = {
        resolve: token => {
          cleanup();
          resolve(token);
        },
        reject: error => {
          cleanup();
          reject(error);
        },
      };
      const onAbort = () => waiter.reject(new TurnstileCancelled('Cancelled.'));
      const timer = setInterval(() => {
        const now = performance.now();
        if (this.status !== 'interactive') {
          elapsed += now - lastTick;
        }
        lastTick = now;
        if (elapsed >= TOKEN_WAIT_MS) {
          waiter.reject(new TurnstileUnavailable('Timed out waiting for Turnstile.'));
        }
      }, 250);
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort);
      this.waiters.add(waiter);
    });
  }
}

export const turnstile = new TurnstileManager();
