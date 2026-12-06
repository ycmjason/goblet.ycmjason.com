import { useSyncExternalStore } from 'react';
import { type TurnstileSnapshot, turnstile } from '../lib/turnstile';

export const useTurnstile = (): TurnstileSnapshot =>
  useSyncExternalStore(turnstile.subscribe, turnstile.getSnapshot, turnstile.getSnapshot);
