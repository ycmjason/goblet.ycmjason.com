/**
 * Privacy-safe client analytics backed by PostHog (`posthog-js`), loaded lazily only in production
 * builds when `VITE_POSTHOG_KEY` is configured.
 *
 * Strictly zero applicant PII: never pass email, company, role text, salary, job spec links, pitch
 * copy, or threshold figures to `track`. Every call is wrapped so analytics can never disrupt UI
 * interactions, throws, or form submission.
 */
import type { SubmitErrorKind } from '../copy';
import type { ThrowKind } from '../scene/resolveThrow';
import type { Stage } from '../store/gobletStore';
import type { SponsorId } from './sponsors';

export type AnalyticsEvent =
  | { readonly name: 'sound_choice'; readonly props: { readonly enabled: boolean } }
  | {
      readonly name: 'audio_toggled';
      readonly props: { readonly channel: 'bgm' | 'sfx'; readonly muted: boolean };
    }
  | {
      readonly name: 'stage_changed';
      readonly props: { readonly stage: Stage; readonly practice: boolean };
    }
  | {
      readonly name: 'throw_completed';
      readonly props:
        | {
            readonly mode: 'practice' | 'real';
            readonly outcome: 'hit';
            readonly method: 'fling' | 'cast';
            readonly streak?: number;
          }
        | {
            readonly mode: 'practice' | 'real';
            readonly outcome: 'miss';
            readonly method: 'fling' | 'cast';
            readonly tier: number;
            readonly grazed: boolean;
            readonly direction: ThrowKind;
          };
    }
  | {
      readonly name: 'application_submitted';
      readonly props: { readonly outcome: 'received' | SubmitErrorKind | 'cancelled' };
    }
  | {
      readonly name: 'sponsor_clicked';
      readonly props: { readonly sponsor: SponsorId };
    }
  | {
      readonly name: 'sponsor_enquiry_opened';
      readonly props: Record<string, never>;
    }
  | {
      readonly name: 'sponsor_enquiry_submitted';
      readonly props: { readonly outcome: 'received' | 'error' };
    };

type PostHogClient = {
  readonly init: (key: string, config: Record<string, unknown>) => void;
  readonly capture: (event: string, properties?: Record<string, unknown>) => void;
};

export type AnalyticsOptions = {
  readonly enabled: boolean;
  readonly apiKey: string | undefined;
  readonly apiHost: string | undefined;
  readonly loadClient: () => Promise<PostHogClient>;
};

const MAX_QUEUED_EVENTS = 50;

export const createAnalytics = (options: AnalyticsOptions) => {
  const key = options.apiKey?.trim() ?? '';
  const host = options.apiHost?.trim() ?? '';
  const active = options.enabled && key.length > 0;

  let client: PostHogClient | undefined;
  let booted = false;
  let failed = false;
  const queue: AnalyticsEvent[] = [];

  const send = (ph: PostHogClient, event: AnalyticsEvent): void => {
    try {
      ph.capture(event.name, event.props);
    } catch {
      // Analytics must never interrupt user actions or animation frames.
    }
  };

  const init = (): void => {
    if (!active || booted || failed) {
      return;
    }
    booted = true;
    void options
      .loadClient()
      .then(ph => {
        ph.init(key, {
          ...(host.length > 0 ? { api_host: host } : {}),
          person_profiles: 'always',
          // Keep CSP strict (no remote script injection from PostHog's asset CDN).
          disable_external_dependency_loading: true,
          // Avoid WebGL canvas dead-click noise, blank/sensitive replays, and uninvited overlays.
          capture_dead_clicks: false,
          capture_heatmaps: false,
          disable_session_recording: true,
          disable_surveys: true,
        });
        client = ph;
        for (const pending of queue) {
          send(ph, pending);
        }
        queue.length = 0;
      })
      .catch(() => {
        failed = true;
        queue.length = 0;
      });
  };

  const track = <E extends AnalyticsEvent>(event: E): void => {
    if (!active || failed) {
      return;
    }
    if (client !== undefined) {
      send(client, event);
      return;
    }
    if (queue.length < MAX_QUEUED_EVENTS) {
      queue.push(event);
    }
  };

  return { init, track };
};

export const analytics = createAnalytics({
  enabled: import.meta.env.PROD,
  apiKey: import.meta.env.VITE_POSTHOG_KEY,
  apiHost: import.meta.env.VITE_POSTHOG_HOST,
  loadClient: async () => {
    const mod = await import('posthog-js');
    return mod.default;
  },
});
