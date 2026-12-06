#!/usr/bin/env node
/**
 * Applies SQL files under `migrations/` to local or remote Cloudflare D1 via `cf d1 migrations apply`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1_DATABASE_NAME, PERSONAL_ACCOUNT_ID } from '../cloudflare.config.ts';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isRemote = process.argv.includes('--remote');
const target = process.env.GOBLET_D1_ID?.trim() || D1_DATABASE_NAME;
const deployToken = process.env.CLOUDFLARE_DEPLOY_TOKEN?.trim();

const args = ['d1', 'migrations', 'apply', target, isRemote ? '--remote' : '--local'];
execFileSync('cf', args, {
  cwd: packageDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    CLOUDFLARE_ACCOUNT_ID: PERSONAL_ACCOUNT_ID,
    ...(deployToken ? { CLOUDFLARE_API_TOKEN: deployToken } : {}),
  },
});
