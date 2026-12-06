import { bindings, defineConfig, triggers } from 'cf/config';

/** Personal Cloudflare account (`Jaosn Yu (Personal)` — never Fishball Ltd). */
export const PERSONAL_ACCOUNT_ID = 'f14805605564f75d06b7ac4e0ff53b70';
export const WORKER_NAME = 'ycmjason-goblet-web';
export const D1_DATABASE_NAME = 'ycmjason-goblet-db';
export const PRODUCTION_DOMAIN = 'goblet.ycmjason.com';

const DEV_ORIGINS = [
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:8788',
  'http://127.0.0.1:8788',
].join(',');

export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production';

  return {
    accountId: PERSONAL_ACCOUNT_ID,
    worker: {
      name: WORKER_NAME,
      entrypoint: './src/index.ts',
      compatibilityDate: '2026-12-01',
      compatibilityFlags: ['nodejs_compat'],
      assets: {
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api/*', '/decide/*'],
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
          ...(process.env.GOBLET_D1_ID ? { id: process.env.GOBLET_D1_ID } : {}),
        }),
        FORWARDEMAIL_PASSWORD: bindings.secret(),
        TURNSTILE_SECRET_KEY: bindings.secret(),
        MIN_SALARY_GBP: bindings.secret(),
        CONTACT_PHONE: bindings.secret(),
        HMAC_SECRET: bindings.secret(),
        ALLOWED_ORIGINS: bindings.text(isProduction ? `https://${PRODUCTION_DOMAIN}` : DEV_ORIGINS),
        PUBLIC_ORIGIN: bindings.text(
          isProduction ? `https://${PRODUCTION_DOMAIN}` : 'http://127.0.0.1:8788',
        ),
        TURNSTILE_EXPECTED_HOST: bindings.text(isProduction ? PRODUCTION_DOMAIN : 'example.com'),
        SENDER_ALIAS: bindings.text('no-reply@ycmjason.com'),
        OWNER_EMAIL: bindings.text('me@ycmjason.com'),
        MAX_DAILY_APPLICATIONS: bindings.text('150'),
        EMAIL_TRANSPORT: bindings.text(isProduction ? 'forwardemail' : 'console'),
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
