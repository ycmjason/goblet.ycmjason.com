/**
 * Guards against leaking server-only compensation threshold configuration into the client bundle
 * or committed public repository files.
 *
 * - Always verifies `apps/web/src` and (when built) `apps/web/dist` never reference
 *   `MIN_SALARY_GBP`, `FORWARDEMAIL_PASSWORD`, `TURNSTILE_SECRET_KEY`, `CONTACT_PHONE`,
 *   `BOOKING_URL`, or `HMAC_SECRET`.
 * - When `MIN_SALARY_GBP` or `BOOKING_URL` is supplied in the environment (e.g. from your local
 *   secret store), also scans tracked repository files and `apps/web/dist` so the secret value is
 *   never committed into this public repository.
 * - Never hardcodes the secret value inside the script itself.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

// This project's root (the parent of `scripts/`), whether it is a repository of its own or a
// directory inside a larger one. Git runs from the repository root with a pathspec for the project:
// a git hook exports GIT_DIR, under which git would take any other working directory for the root.
const PROJECT_ROOT = realpathSync(path.resolve(import.meta.dirname, '..'));
const { GIT_DIR: _gitDir, GIT_WORK_TREE: _gitWorkTree, ...discoveryEnv } = process.env;
const GIT_ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: PROJECT_ROOT,
  env: discoveryEnv,
  encoding: 'utf8',
}).trim();
const PROJECT_PATH = path.relative(GIT_ROOT, PROJECT_ROOT) || '.';
// Paths in messages, and the web app's directories, are relative to the project.
const REPO_ROOT = PROJECT_ROOT;

const SERVER_ONLY_IDENTIFIERS = [
  'MIN_SALARY_GBP',
  'FORWARDEMAIL_PASSWORD',
  'TURNSTILE_SECRET_KEY',
  'CONTACT_PHONE',
  'BOOKING_URL',
  'HMAC_SECRET',
];

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.json',
  '.md',
  '.sql',
  '.yml',
  '.yaml',
  '.txt',
]);

const walkFiles = (dir: string): string[] => {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (TEXT_EXTENSIONS.has(path.extname(entry))) {
      results.push(full);
    }
  }
  return results;
};

const violations: string[] = [];

const webDirs = [path.join(REPO_ROOT, 'apps/web/src'), path.join(REPO_ROOT, 'apps/web/dist')];
for (const dir of webDirs) {
  for (const file of walkFiles(dir)) {
    const content = readFileSync(file, 'utf8');
    for (const token of SERVER_ONLY_IDENTIFIERS) {
      if (content.includes(token)) {
        violations.push(`${path.relative(REPO_ROOT, file)}: forbidden server token "${token}"`);
      }
    }
  }
}

const rawThreshold = process.env.MIN_SALARY_GBP?.trim();
const rawBookingUrl = process.env.BOOKING_URL?.trim();
const hasThreshold = Boolean(rawThreshold && /^[1-9]\d{3,}$/.test(rawThreshold));
const hasBookingUrl = Boolean(rawBookingUrl && rawBookingUrl.length >= 12);
const scannedWithSecret = hasThreshold || hasBookingUrl;

if (scannedWithSecret) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', PROJECT_PATH], {
    cwd: GIT_ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean)
    .filter(file => TEXT_EXTENSIONS.has(path.extname(file)))
    .map(file => path.join(GIT_ROOT, file));

  const distFiles = walkFiles(path.join(REPO_ROOT, 'apps/web/dist'));
  const thresholdPatterns =
    hasThreshold && rawThreshold
      ? (() => {
          const formatted = Number(rawThreshold).toLocaleString('en-GB');
          const shortK =
            Number(rawThreshold) % 1_000 === 0
              ? `${Math.floor(Number(rawThreshold) / 1_000)}k`
              : null;
          return [rawThreshold, formatted, ...(shortK ? [shortK] : [])].map(
            needle =>
              new RegExp(`(?<!\\d)${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'i'),
          );
        })()
      : [];

  for (const file of new Set([...tracked, ...distFiles])) {
    if (!existsSync(file)) continue;
    const content = readFileSync(file, 'utf8');
    for (const pattern of thresholdPatterns) {
      if (pattern.test(content)) {
        violations.push(`${path.relative(REPO_ROOT, file)}: matches secret MIN_SALARY_GBP pattern`);
        break;
      }
    }
    if (hasBookingUrl && rawBookingUrl && content.includes(rawBookingUrl)) {
      violations.push(`${path.relative(REPO_ROOT, file)}: contains secret BOOKING_URL value`);
    }
  }
}

if (violations.length > 0) {
  for (const line of violations) {
    console.error(line);
  }
  process.exit(1);
}

console.log(
  scannedWithSecret
    ? 'Threshold leak guard OK (server tokens + env threshold scanned).'
    : 'Threshold leak guard OK (server tokens scanned; set MIN_SALARY_GBP locally to also scan numeric value).',
);
