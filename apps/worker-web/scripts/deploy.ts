#!/usr/bin/env node
/**
 * Manual deploy helper (normal releases deploy via Cloudflare Workers Builds on push to `main`).
 * Builds and assembles `@goblet/web`, runs `cf build --mode production`, and deploys with a
 * temporary `0600` secrets file cleaned up unconditionally in `finally`.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERSONAL_ACCOUNT_ID } from '../cloudflare.config.ts';

const REQUIRED_SECRETS = [
  'FORWARDEMAIL_PASSWORD',
  'TURNSTILE_SECRET_KEY',
  'MIN_SALARY_GBP',
  'CONTACT_PHONE',
  'HMAC_SECRET',
] as const;

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const secretsPayload: Record<string, string> = {};

for (const name of REQUIRED_SECRETS) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `${name} is missing. Run via \`pnpm -F @goblet/worker-web run deploy\` (varlock + baymutt).`,
    );
  }
  secretsPayload[name] = value;
}

const tempDir = mkdtempSync(path.join(tmpdir(), 'goblet-deploy-'));
const secretsPath = path.join(tempDir, 'secrets.json');

try {
  writeFileSync(secretsPath, JSON.stringify(secretsPayload), { mode: 0o600 });
  chmodSync(secretsPath, 0o600);

  const deployToken = process.env.CLOUDFLARE_DEPLOY_TOKEN?.trim();
  const siteKey =
    process.env.TURNSTILE_SITE_KEY?.trim() || process.env.VITE_TURNSTILE_SITE_KEY?.trim();

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    CI: 'true',
    CLOUDFLARE_ACCOUNT_ID: PERSONAL_ACCOUNT_ID,
    ...(deployToken ? { CLOUDFLARE_API_TOKEN: deployToken } : {}),
    ...(siteKey ? { VITE_TURNSTILE_SITE_KEY: siteKey } : {}),
  };

  execFileSync('pnpm', ['run', 'build'], { cwd: packageDir, stdio: 'inherit', env: childEnv });
  execFileSync(
    'cf',
    ['deploy', '--mode', 'production', '--prebuilt', '--secrets-file', secretsPath],
    { cwd: packageDir, stdio: 'inherit', env: childEnv },
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
