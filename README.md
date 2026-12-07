# The Goblet of Fire

Apply to hire Jason Yu at **[goblet.ycmjason.com](https://goblet.ycmjason.com/)** — a reverse job-application sister object to [YCMJason's Diary](https://diary.ycmjason.com/).

Visitors arrive at an interactive 3D Goblet of Fire inside a stone chamber, click it to fill out an application on cotton-rag paper, fold it into a quarter-folded sheet of paper, and flick it into the flame. Every accepted submission shows the same spoiler-free confirmation receipt; outcomes arrive strictly by branded HTML email.

## Architecture

- [`packages/api`](packages/api) (`@goblet/api`) — shared Effect v4 `HttpApi` contract, typed wire errors, email quota canonicalization, and anti-phishing text sanitizers.
- [`apps/web`](apps/web) (`@goblet/web`) — Vite 8 + React 19 + Tailwind v4 + Motion + Zustand SPA with a lazy-loaded Three.js 3D Great Hall and Goblet ([how the scene is built](apps/web/src/scene/README.md)): HDR bloom, floating candles, moonlight, a custom GLSL blue-to-gold/crimson flame, 3D ballistic paper-toss flight, and a reduced-motion static fallback.
- [`apps/worker-web`](apps/worker-web) (`@goblet/worker-web`) — single Cloudflare Worker serving static assets, `POST /api/apply`, `POST /api/sponsor`, `GET /api/health`, server-rendered single-use `/decide/:token/*` pages, a transactional D1 mail outbox with global pacing lease, and a 1-minute cron sweeper.

## Local Development

```sh
pnpm install
pnpm db:migrate:local
pnpm dev:worker
# In a second terminal:
pnpm dev:web
```

Local development (`--mode development`) uses Cloudflare's official Turnstile always-pass test keys, a stable local D1 UUID (`00000000-0000-4000-8000-000000000001`), and `EMAIL_TRANSPORT=console` with loopback-only email previews at `GET /api/__dev/emails`. Copy [apps/worker-web/.env.example](apps/worker-web/.env.example) to `apps/worker-web/.dev.vars` (git ignores it) for synthetic dev secrets (`MIN_SALARY_GBP`, `HMAC_SECRET`, `CONTACT_PHONE`, `TURNSTILE_SECRET_KEY`, `FORWARDEMAIL_PASSWORD`).

## Quality Gates

```sh
pnpm repojj:check
pnpm check
pnpm exec tsc -b --force
pnpm test
pnpm build
pnpm check:no-threshold-leak
```

To verify no committed file or built asset contains your real production threshold, run `pnpm check:no-threshold-leak` with `MIN_SALARY_GBP` set in your environment.

## Deploying your own

The Worker is configured in [cloudflare.config.ts](apps/worker-web/cloudflare.config.ts) for the `cf` CLI: Worker `ycmjason-goblet-web`, D1 database `ycmjason-goblet-db`, and custom domain `goblet.ycmjason.com` in `production` mode. Change `WORKER_NAME`, `D1_DATABASE_NAME`, `PRODUCTION_DOMAIN`, `SENDER_ALIAS` and `OWNER_EMAIL` there for your own deployment. The runtime secrets (five required, plus optional `BOOKING_URL` for acceptance email `#5`) are Cloudflare Worker secrets and are never committed.

1. Sign in with `pnpm -F @goblet/worker-web exec cf auth login`, or export `CLOUDFLARE_API_TOKEN`. Set `CLOUDFLARE_ACCOUNT_ID` when the login can reach more than one account.
2. Create the D1 database and apply migrations, passing the returned UUID as `GOBLET_D1_ID`:
   ```sh
   pnpm -F @goblet/worker-web exec cf d1 create --name ycmjason-goblet-db
   GOBLET_D1_ID=<uuid> pnpm db:migrate:remote
   ```
3. Create a Cloudflare Turnstile widget (Managed mode) for your domain: its public site key is the build variable `VITE_TURNSTILE_SITE_KEY`, its secret key is `TURNSTILE_SECRET_KEY`.
4. Create a [ForwardEmail](https://forwardemail.net) alias password for the sending alias (`FORWARDEMAIL_PASSWORD`).
5. Build and deploy with all five secrets (`FORWARDEMAIL_PASSWORD`, `TURNSTILE_SECRET_KEY`, `MIN_SALARY_GBP`, `CONTACT_PHONE`, and `HMAC_SECRET` of 32+ random bytes) from a JSON file outside the repository:
   ```sh
   GOBLET_D1_ID=<uuid> VITE_TURNSTILE_SITE_KEY=<site key> pnpm build
   GOBLET_D1_ID=<uuid> pnpm -F @goblet/worker-web exec cf deploy --mode production --prebuilt --secrets-file <secrets.json>
   ```
   Rotate a secret later with `cf workers secrets bulk-edit --worker <name> --file <json>` (avoid rotating `HMAC_SECRET` while pending 90-day decision links still need to be used).
6. Later deploys can run from **Cloudflare Workers Builds** on `main` (plain build vars: `NODE_VERSION=26`, `VITE_TURNSTILE_SITE_KEY`, `GOBLET_D1_ID`, plus optional `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` for analytics; build command: `pnpm build`; deploy command: `pnpm -F @goblet/worker-web exec cf deploy --mode production --prebuilt`). A deploy without `--secrets-file` keeps the Worker's existing secrets. Apply new D1 migrations before deploying schema changes.

## Licence

MIT — see [LICENSE](LICENSE).
