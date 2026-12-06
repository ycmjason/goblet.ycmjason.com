#!/usr/bin/env node
/**
 * Applies SQL files under `migrations/` to local or remote Cloudflare D1 via `cf d1 migrations apply`.
 * `cf@1.0.0-rc.7` targets remote D1 by default (there is no `--remote` flag); pass `--local` for
 * local Miniflare state backed by `LOCAL_D1_ID`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_D1_ID, PERSONAL_ACCOUNT_ID } from '../cloudflare.config.ts';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isLocal = process.argv.includes('--local');
const remoteId = process.env.GOBLET_D1_ID?.trim();

if (!isLocal && !remoteId) {
  throw new Error(
    'GOBLET_D1_ID (the D1 database UUID returned by `cf d1 create --name ycmjason-goblet-db`) is required for remote migrations. Store it in baymutt or pass it in the environment.',
  );
}

const target = isLocal ? LOCAL_D1_ID : (remoteId ?? '');
const deployToken = process.env.CLOUDFLARE_DEPLOY_TOKEN?.trim();

const args = isLocal
  ? ['d1', 'migrations', 'apply', target, '--local']
  : ['d1', 'migrations', 'apply', target];

execFileSync('cf', args, {
  cwd: packageDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    CLOUDFLARE_ACCOUNT_ID: PERSONAL_ACCOUNT_ID,
    ...(deployToken ? { CLOUDFLARE_API_TOKEN: deployToken } : {}),
  },
});
