/**
 * When the human-check overlay is shown: only while an application is held in the flame and
 * Cloudflare needs the visitor, staying open (showing progress) until a token is ready.
 */
import type { Stage } from '../store/gobletStore';
import type { TurnstileStatus } from './turnstile';

const NEEDS_HUMAN: ReadonlySet<TurnstileStatus> = new Set(['interactive', 'expired', 'error']);

export const isHumanCheckOpen = (
  stage: Stage,
  status: TurnstileStatus,
  wasOpen: boolean,
): boolean => stage === 'burning' && (NEEDS_HUMAN.has(status) || (wasOpen && status !== 'ready'));
