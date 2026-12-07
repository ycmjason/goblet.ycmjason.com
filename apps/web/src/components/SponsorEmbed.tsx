import { useCallback, useEffect } from 'react';
import { analytics } from '../lib/analytics';
import { SponsorModal } from './SponsorModal';
import { TurnstileHost } from './TurnstileHost';

const PRODUCTION_EMBED_PARENT = 'https://diary.ycmjason.com';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const resolveParentOrigin = (): string | null => {
  if (typeof window === 'undefined' || window.self === window.top) {
    return null;
  }
  const ref = document.referrer;
  if (ref === '') {
    return PRODUCTION_EMBED_PARENT;
  }
  try {
    const parsed = new URL(ref);
    if (parsed.origin === PRODUCTION_EMBED_PARENT) {
      return parsed.origin;
    }
    if (
      LOOPBACK_HOSTS.has(window.location.hostname) &&
      LOOPBACK_HOSTS.has(parsed.hostname) &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    ) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
};

/**
 * Lightweight `/sponsor-embed` entry framed inside `diary.ycmjason.com`'s modal overlay.
 * Skips the 3D hall, audio, and `SoundPrompt` so Diary gets the exact same Turnstile-protected
 * sponsor modal with a single source of truth and zero extra secrets.
 */
export const SponsorEmbed = () => {
  const isFramed = typeof window !== 'undefined' && window.self !== window.top;
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const postToParent = useCallback((type: 'goblet-sponsor:ready' | 'goblet-sponsor:close') => {
    const targetOrigin = resolveParentOrigin();
    if (targetOrigin !== null) {
      window.parent.postMessage({ type }, targetOrigin);
    }
  }, []);

  useEffect(() => {
    analytics.init();
    if (isFramed) {
      postToParent('goblet-sponsor:ready');
    }
  }, [isFramed, postToParent]);

  const handleClose = useCallback(() => {
    if (isFramed) {
      postToParent('goblet-sponsor:close');
      return;
    }
    window.location.assign('/');
  }, [isFramed, postToParent]);

  return (
    <>
      <TurnstileHost />
      <SponsorModal embed={isFramed} reducedMotion={reducedMotion} onClose={handleClose} />
    </>
  );
};
