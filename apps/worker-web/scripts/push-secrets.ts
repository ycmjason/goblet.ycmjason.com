#!/usr/bin/env node
/**
 * Pushes all runtime secrets declared in `.env.schema` to the personal Cloudflare account via
 * `cf workers secrets bulk-edit` using a temporary `0600` JSON file that is always deleted in `finally`.
 * Never puts secret values on argv or stdout.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERSONAL_ACCOUNT_ID, WORKER_NAME } from '../cloudflare.config.ts';

const REQUIRED_SECRETS = [
  'FORWARDEMAIL_PASSWORD',
  'TURNSTILE_SECRET_KEY',
  'MIN_SALARY_GBP',
  'CONTACT_PHONE',
  'HMAC_SECRET',
] as const;

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const secretEntries: Record<string, { name: string; type: 'secret_text'; text: string }> = {};

for (const name of REQUIRED_SECRETS) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `${name} is missing. Run via \`pnpm -F @goblet/worker-web run secrets:push\` (varlock + baymutt).`,
    );
  }
  secretEntries[name] = { name, type: 'secret_text', text: value };
}

const tempDir = mkdtempSync(path.join(tmpdir(), 'goblet-secrets-'));
const bodyPath = path.join(tempDir, 'secrets.json');

try {
  writeFileSync(bodyPath, JSON.stringify({ secrets: secretEntries }), { mode: 0o600 });
  chmodSync(bodyPath, 0o600);

  const deployToken = process.env.CLOUDFLARE_DEPLOY_TOKEN?.trim();
  execFileSync(
    'cf',
    ['workers', 'secrets', 'bulk-edit', '--worker', WORKER_NAME, '--file', bodyPath],
    {
      cwd: packageDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        CI: 'true',
        CLOUDFLARE_ACCOUNT_ID: PERSONAL_ACCOUNT_ID,
        ...(deployToken ? { CLOUDFLARE_API_TOKEN: deployToken } : {}),
      },
    },
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
