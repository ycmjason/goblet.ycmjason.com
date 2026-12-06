import './temporal';

export interface WorkerEnv {
  readonly ASSETS?: Fetcher;
  readonly GOBLET_DB: D1Database;
  readonly FORWARDEMAIL_PASSWORD?: string;
  readonly TURNSTILE_SECRET_KEY?: string;
  readonly MIN_SALARY_GBP?: string;
  readonly CONTACT_PHONE?: string;
  readonly HMAC_SECRET?: string;
  readonly ALLOWED_ORIGINS: string;
  readonly PUBLIC_ORIGIN: string;
  readonly TURNSTILE_EXPECTED_HOST: string;
  readonly SENDER_ALIAS: string;
  readonly OWNER_EMAIL: string;
  readonly MAX_DAILY_APPLICATIONS: string;
  readonly EMAIL_TRANSPORT: string;
  readonly APPLY_BURST_LIMIT?: RateLimit;
  readonly APPLY_MINUTE_LIMIT?: RateLimit;
}

const worker: ExportedHandler<WorkerEnv> = {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') {
      return Response.json({ ok: true });
    }
    if (env.ASSETS !== undefined) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
  async scheduled(): Promise<void> {
    // Outbox sweeper implemented by worker-web slice.
  },
};

export default worker;
