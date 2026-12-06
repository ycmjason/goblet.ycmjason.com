import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RenderOptions = {
  readonly callback: (token: string) => void;
  readonly 'before-interactive-callback': () => void;
};

const fakeApi = () => {
  const api = {
    options: undefined as RenderOptions | undefined,
    renders: 0,
    resets: 0,
    render: (_container: unknown, options: RenderOptions) => {
      api.options = options;
      api.renders += 1;
      return 'widget-1';
    },
    reset: () => {
      api.resets += 1;
    },
    remove: () => undefined,
  };
  return api;
};

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** A fresh module per test, so the cached script promise never leaks between cases. */
const loadManager = async () => {
  vi.resetModules();
  const module = await import('./turnstile');
  return { manager: new module.TurnstileManager(), module };
};

describe('TurnstileManager', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { innerWidth: 1440, turnstile: undefined });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hands out a cached token without eagerly resetting the widget', async () => {
    const api = fakeApi();
    vi.stubGlobal('window', { innerWidth: 1440, turnstile: api });
    const { manager } = await loadManager();
    manager.mount({} as HTMLElement);
    await flush();
    api.options?.callback('token-1');

    const token = await manager.acquireToken(new AbortController().signal);
    expect(token).toBe('token-1');
    expect(api.resets).toBe(0);
    expect(manager.getSnapshot()).toEqual({ status: 'ready', hasToken: false });
  });

  it('resets lazily, only when a caller explicitly needs a new token', async () => {
    const api = fakeApi();
    vi.stubGlobal('window', { innerWidth: 1440, turnstile: api });
    const { manager } = await loadManager();
    manager.mount({} as HTMLElement);
    await flush();
    api.options?.callback('token-1');
    await manager.acquireToken(new AbortController().signal);

    const next = manager.acquireToken(new AbortController().signal);
    expect(api.resets).toBe(1);
    api.options?.callback('token-2');
    await expect(next).resolves.toBe('token-2');
    expect(api.resets).toBe(1);

    manager.refresh();
    expect(api.resets).toBe(2);
  });

  it('can retry after the script loads without Turnstile on the page', async () => {
    const listeners = new Map<string, () => void>();
    const script = {
      addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
      remove: () => undefined,
    };
    vi.stubGlobal('document', {
      createElement: () => script,
      head: { append: () => undefined },
    });
    const { manager } = await loadManager();
    manager.mount({} as HTMLElement);
    listeners.get('load')?.();
    await flush();
    expect(manager.getSnapshot().status).toBe('error');

    const api = fakeApi();
    vi.stubGlobal('window', { innerWidth: 1440, turnstile: api });
    manager.retry();
    await flush();
    expect(api.renders).toBe(1);
    expect(manager.getSnapshot().status).toBe('verifying');
  });

  it('reserves the compact widget on narrow phones', async () => {
    vi.stubGlobal('window', { innerWidth: 360, turnstile: undefined });
    const { manager } = await loadManager();
    expect(manager.size).toBe('compact');
  });
});
