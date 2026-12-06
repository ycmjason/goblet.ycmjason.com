# AGENTS.md

Agent guide for **The Goblet of Fire** (`goblet.ycmjason.com`), a public MIT pnpm monorepo.
`CLAUDE.md` is a symlink to this file. Sister project to `diary.ycmjason.com`.

## Layout

| Path                               | Package              | Role                                                                                                                               |
| ---------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| [packages/api](packages/api)       | `@goblet/api`        | Shared Effect v4 `HttpApi` contract (`GobletApi`), schemas, typed wire errors (`code`), email canonicalizer, and text sanitizers   |
| [apps/web](apps/web)               | `@goblet/web`        | Vite 8 + React 19 + Tailwind v4 + Motion + Zustand + lazy Three.js 3D Goblet SPA                                                   |
| [apps/worker-web](apps/worker-web) | `@goblet/worker-web` | Single Cloudflare Worker (`ycmjason-goblet-web`): serves static SPA assets, `/api/*`, SSR `/decide/*` pages, D1 outbox, and cron   |

## Conventions

- **pnpm 12 strict catalog** ([pnpm-workspace.yaml](pnpm-workspace.yaml)): `catalogMode: strict`,
  `cleanupUnusedCatalogs: true`, explicit `minimumReleaseAge: 1440` with
  `minimumReleaseAgeStrict: true`. Never add third-party packages to `minimumReleaseAgeExclude`.
  Always run workspace scripts from the repo root via `pnpm -F <pkg> <script>` (`pnpm -F <pkg> run deploy`
  for `deploy`).
- **Strict TypeScript 7 + Effect v4** (`effect@4.2.0` exact lockstep pin): deep-import one module per
  import (`effect/Effect`, `effect/Schema`; never `from 'effect'`). `noExplicitAny`,
  `noNonNullAssertion`, `noNestedTernary`, `noConsole`, `noFloatingPromises`, `multiline-if-braces`,
  and `no-date` are enforced by [biome.json](biome.json). Pure Three.js/canvas/RAF code stays plain
  TypeScript; IO, validation, config, and error handling live in Effect.
- **`Temporal` over `Date`:** the browser entry [apps/web/src/main.tsx](apps/web/src/main.tsx) loads
  `temporal-polyfill/global` conditionally before dynamically importing `boot.tsx` (zero static
  imports, checked by `pnpm check:web-entry`). The Worker installs `temporal-polyfill/shim` once in
  [apps/worker-web/src/temporal.ts](apps/worker-web/src/temporal.ts) and converts from
  `Clock.currentTimeMillis` rather than calling `Temporal.Now`.
- **Terminology & voice:** always say **`application`** (never `"slip"`). British English (`en-GB`),
  zero emoji. Plain 7-bit ASCII email `Subject:` lines only (ForwardEmail REST API double-encodes
  non-ASCII subjects).
- **Threshold & contact secrecy:** NEVER commit the production compensation threshold
  (`MIN_SALARY_GBP`) or Jason's direct phone number (`CONTACT_PHONE`) anywhere in code, docs, tests,
  commit messages, or PR descriptions. Both are Worker runtime secrets stored in baymutt.
  Tests use synthetic fixture values (e.g. `123_456` and Ofcom dummy `+44 7700 900123`).
  Never reveal `me@ycmjason.com` or `CONTACT_PHONE` on the web page or in any email other than the
  manual acceptance email (`#5`). Never reject an application on the web page — every accepted
  `POST /api/apply` returns the same serene, spoiler-free confirmation receipt.
- **Single Worker, one origin:** `ycmjason-goblet-web` serves static SPA files, `/api/*`, and SSR
  `/decide/*` pages (`runWorkerFirst: ['/api/*', '/decide/*']`). `invocationLogs` stays `false` so
  decision tokens in URL paths are never logged.
- **Email pacing:** all outbound mail flows through the D1 `email_outbox` table using a global
  single-row `outbox_meta` lease spacing sends at least 2 seconds apart (ForwardEmail severs
  simultaneous bursts with `ECONNRESET`). Sending alias is `no-reply@ycmjason.com` (with hyphen)
  using ForwardEmail `AliasAuth` HTTP Basic (`POST https://api.forwardemail.net/v1/emails`).

## Cloudflare & Secrets

- **Personal account only:** `Jaosn Yu (Personal)` (`f14805605564f75d06b7ac4e0ff53b70`), zone
  `ycmjason.com` (`3e5a1d9c3fe79d2e31a99fb78d9d7303`). Never target Fishball Ltd's account.
- **Use `cf` first** (`cf@1.0.0-rc.7` + [apps/worker-web/cloudflare.config.ts](apps/worker-web/cloudflare.config.ts)
  - `@cloudflare/vite-plugin`); fall back to `wrangler` only for a documented gap.
- **Secrets live in baymutt** (`ycmjason/goblet.ycmjason.com/production`), loaded through `varlock`
  via [apps/worker-web/.env.schema](apps/worker-web/.env.schema):
  `FORWARDEMAIL_PASSWORD`, `TURNSTILE_SECRET_KEY`, `MIN_SALARY_GBP`, `CONTACT_PHONE`, `HMAC_SECRET`.
  Push or rotate explicitly with `pnpm -F @goblet/worker-web run secrets:push`.
  Apply D1 migrations with `pnpm db:migrate:remote` (or `pnpm db:migrate:local` for local dev).

## Gates

Run before pushing:

```sh
pnpm repojj:check
pnpm check
pnpm exec tsc -b --force
pnpm test
pnpm build
pnpm check:no-threshold-leak
```
