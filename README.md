# The Goblet of Fire

Apply to hire Jason Yu at **[goblet.ycmjason.com](https://goblet.ycmjason.com/)** — a reverse job-application sister object to [YCMJason's Diary](https://diary.ycmjason.com/).

Visitors fill out an application on cotton-rag paper, fold it into a sealed packet, and flick it into an animated 3D Goblet of Fire. Every accepted submission shows the same spoiler-free confirmation receipt; outcomes arrive strictly by branded HTML email.

## Architecture

- [`packages/api`](packages/api) (`@goblet/api`) — shared Effect v4 `HttpApi` contract, typed wire errors, email quota canonicalization, and anti-phishing text sanitizers.
- [`apps/web`](apps/web) (`@goblet/web`) — Vite 8 + React 19 + Tailwind v4 + Motion + Zustand SPA with a lazy-loaded Three.js 3D Goblet, custom GLSL blue-to-gold/crimson flame shader, scripted parabolic throw arc, and reduced-motion static fallback.
- [`apps/worker-web`](apps/worker-web) (`@goblet/worker-web`) — single Cloudflare Worker serving static assets, `POST /api/apply`, `GET /api/health`, server-rendered single-use `/decide/:token/*` pages, a transactional D1 mail outbox with global pacing lease, and a 1-minute cron sweeper.

## Local Development

```sh
pnpm install
pnpm db:migrate:local
pnpm dev:worker
# In a second terminal:
pnpm dev:web
```

Local development defaults to Cloudflare's official Turnstile always-pass test keys and `EMAIL_TRANSPORT=console` so no real email is sent. Create `apps/worker-web/.dev.vars` to supply synthetic dev secrets (for example `MIN_SALARY_GBP`, `HMAC_SECRET`, `CONTACT_PHONE`, `TURNSTILE_SECRET_KEY`, `FORWARDEMAIL_PASSWORD`).

## Quality Gates

```sh
pnpm repojj:check
pnpm check
pnpm exec tsc -b --force
pnpm test
pnpm build
pnpm check:no-threshold-leak
```

To verify no committed file or built asset contains the real production threshold locally, run `pnpm check:no-threshold-leak` with `MIN_SALARY_GBP` set in your environment (via `varlock`).

## First-Time Production Rollout

1. Create the D1 database `ycmjason-goblet-db` on the personal Cloudflare account (`cf d1 create ycmjason-goblet-db`) and apply migrations (`pnpm db:migrate:remote`).
2. Create a Cloudflare Turnstile widget (Managed mode) for `goblet.ycmjason.com` and record its public site key (`VITE_TURNSTILE_SITE_KEY`) and secret key (`TURNSTILE_SECRET_KEY`).
3. Create the `no-reply@ycmjason.com` alias password in ForwardEmail (`FORWARDEMAIL_PASSWORD`).
4. Populate baymutt environment `ycmjason/goblet.ycmjason.com/production` with `FORWARDEMAIL_PASSWORD`, `TURNSTILE_SECRET_KEY`, `MIN_SALARY_GBP`, `CONTACT_PHONE`, and `HMAC_SECRET` (32+ random bytes).
5. Push runtime secrets (`pnpm -F @goblet/worker-web run secrets:push`).
6. Connect **Cloudflare Workers Builds** on `main` (plain build vars: `NODE_VERSION=26`, `VITE_TURNSTILE_SITE_KEY`; build command: `pnpm build`; deploy command: `cf deploy --mode production --prebuilt`). Apply new D1 migrations before deploying schema changes.

## Licence

MIT — see [LICENSE](LICENSE).
