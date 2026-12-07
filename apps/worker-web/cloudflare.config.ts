import { bindings, defineConfig, triggers } from 'cf/config';

/**
 * The Cloudflare account to deploy to. Unset, `cf` uses the account its login or API token can
 * reach; `cf build` needs none.
 */
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
export const WORKER_NAME = 'ycmjason-goblet-web';
export const D1_DATABASE_NAME = 'ycmjason-goblet-db';
export const PRODUCTION_DOMAIN = 'goblet.ycmjason.com';

/** Stable synthetic UUID shared by `cf dev` and `db:migrate:local` for local Miniflare D1 state. */
export const LOCAL_D1_ID = '00000000-0000-4000-8000-000000000001';

const DEV_ORIGINS = [
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:8788',
  'http://127.0.0.1:8788',
].join(',');

export default defineConfig(({ mode }) => {
  const isDevelopment = mode === 'development';
  const isProduction = mode === 'production';
  const remoteD1Id = process.env.GOBLET_D1_ID?.trim();
  const d1Id = isDevelopment ? LOCAL_D1_ID : remoteD1Id;

  return {
    ...(accountId ? { accountId } : {}),
    worker: {
      name: WORKER_NAME,
      entrypoint: './src/index.ts',
      compatibilityDate: '2026-12-01',
      compatibilityFlags: ['nodejs_compat'],
      assets: {
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api/*', '/decide/*', '/sponsor-embed'],
      },
      ...(isProduction ? { domains: [PRODUCTION_DOMAIN] } : {}),
      workersDev: false,
      previewUrls: false,
      triggers: [triggers.scheduled({ schedule: '* * * * *' })],
      // Keep invocation logs disabled so single-use decision tokens in URL paths are never stored.
      observability: {
        enabled: true,
        logs: {
          enabled: true,
          invocationLogs: false,
        },
      },
      env: {
        GOBLET_DB: bindings.d1({
          name: D1_DATABASE_NAME,
          ...(d1Id ? { id: d1Id } : {}),
        }),
        FORWARDEMAIL_PASSWORD: bindings.secret(),
        TURNSTILE_SECRET_KEY: bindings.secret(),
        MIN_SALARY_GBP: bindings.secret(),
        CONTACT_PHONE: bindings.secret(),
        BOOKING_URL: bindings.secret(),
        HMAC_SECRET: bindings.secret(),
        // Fail closed: every non-development mode defaults to production origins & ForwardEmail.
        ALLOWED_ORIGINS: bindings.text(
          isDevelopment ? DEV_ORIGINS : `https://${PRODUCTION_DOMAIN}`,
        ),
        PUBLIC_ORIGIN: bindings.text(
          isDevelopment ? 'http://127.0.0.1:8788' : `https://${PRODUCTION_DOMAIN}`,
        ),
        TURNSTILE_EXPECTED_HOST: bindings.text(isDevelopment ? 'example.com' : PRODUCTION_DOMAIN),
        SENDER_ALIAS: bindings.text('no-reply@ycmjason.com'),
        OWNER_EMAIL: bindings.text('me@ycmjason.com'),
        MAX_DAILY_APPLICATIONS: bindings.text('150'),
        EMAIL_TRANSPORT: bindings.text(isDevelopment ? 'console' : 'forwardemail'),
        DEV_EMAIL_PREVIEW_ENABLED: bindings.text(isDevelopment ? 'true' : 'false'),
        // Distinct namespaces from diary.ycmjason.com (3101 / 3102).
        APPLY_BURST_LIMIT: bindings.rateLimit({
          namespace: '3201',
          simple: { limit: 4, period: 10 },
        }),
        APPLY_MINUTE_LIMIT: bindings.rateLimit({
          namespace: '3202',
          simple: { limit: 8, period: 60 },
        }),
      },
    },
  };
});
