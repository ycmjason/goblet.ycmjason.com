import { describe, expect, it, vi } from 'vitest';
import { createAnalytics } from './analytics';

describe('createAnalytics', () => {
  it('stays completely inert when disabled or missing an API key', () => {
    const loadClient = vi.fn();
    const dev = createAnalytics({
      enabled: false,
      apiKey: 'phc_test',
      apiHost: 'https://eu.i.posthog.com',
      loadClient,
    });
    dev.init();
    dev.track({ name: 'sound_choice', props: { enabled: true } });

    const keyless = createAnalytics({
      enabled: true,
      apiKey: '   ',
      apiHost: 'https://eu.i.posthog.com',
      loadClient,
    });
    keyless.init();
    keyless.track({ name: 'sound_choice', props: { enabled: false } });

    expect(loadClient).not.toHaveBeenCalled();
  });

  it('queues early events, initialises once with strict privacy/CSP flags, and flushes in order', async () => {
    const init = vi.fn();
    const capture = vi.fn();
    let resolveLoad: ((client: { init: typeof init; capture: typeof capture }) => void) | undefined;
    const loadClient = vi.fn(
      () =>
        new Promise<{ init: typeof init; capture: typeof capture }>(resolve => {
          resolveLoad = resolve;
        }),
    );

    const analytics = createAnalytics({
      enabled: true,
      apiKey: 'phc_test_token',
      apiHost: 'https://eu.i.posthog.com',
      loadClient,
    });

    analytics.init();
    analytics.init();
    expect(loadClient).toHaveBeenCalledTimes(1);

    analytics.track({ name: 'sound_choice', props: { enabled: true } });
    analytics.track({ name: 'stage_changed', props: { stage: 'form', practice: false } });
    expect(capture).not.toHaveBeenCalled();

    resolveLoad?.({ init, capture });
    await vi.waitFor(() => {
      expect(capture).toHaveBeenCalledTimes(2);
    });

    expect(init).toHaveBeenCalledWith(
      'phc_test_token',
      expect.objectContaining({
        api_host: 'https://eu.i.posthog.com',
        person_profiles: 'always',
        disable_external_dependency_loading: true,
        disable_session_recording: true,
        disable_surveys: true,
        capture_dead_clicks: false,
      }),
    );
    expect(capture.mock.calls).toEqual([
      ['sound_choice', { enabled: true }],
      ['stage_changed', { stage: 'form', practice: false }],
    ]);

    analytics.track({ name: 'audio_toggled', props: { channel: 'bgm', muted: true } });
    expect(capture).toHaveBeenLastCalledWith('audio_toggled', { channel: 'bgm', muted: true });
  });

  it('swallows loader and capture errors without throwing', async () => {
    const loadFailing = createAnalytics({
      enabled: true,
      apiKey: 'phc_test',
      apiHost: undefined,
      loadClient: () => Promise.reject(new Error('network blocked')),
    });
    loadFailing.init();
    loadFailing.track({ name: 'sound_choice', props: { enabled: false } });
    await Promise.resolve();
    await Promise.resolve();

    const captureFailing = createAnalytics({
      enabled: true,
      apiKey: 'phc_test',
      apiHost: undefined,
      loadClient: async () => ({
        init: vi.fn(),
        capture: () => {
          throw new Error('boom');
        },
      }),
    });
    captureFailing.init();
    await Promise.resolve();
    expect(() =>
      captureFailing.track({ name: 'application_submitted', props: { outcome: 'received' } }),
    ).not.toThrow();
  });
});
