import { useEffect, useRef, useSyncExternalStore } from 'react';
import { turnstile } from '../lib/turnstile';
import { getActiveSlot, subscribeSlot } from '../lib/turnstileSlots';

/**
 * The one Turnstile mount for the whole visit. It stays in place in the DOM and, when Cloudflare
 * asks for a human check, floats over the active slot (above `Fold application`, or inside the
 * human-check overlay); otherwise it is parked out of sight.
 */
export const TurnstileHost = () => {
  const hostRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const slot = useSyncExternalStore(subscribeSlot, getActiveSlot, getActiveSlot);

  useEffect(() => {
    const mount = mountRef.current;
    if (mount !== null) {
      turnstile.mount(mount);
    }
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) {
      return;
    }
    if (slot === undefined) {
      host.dataset.parked = 'true';
      host.style.height = '';
      return;
    }
    host.dataset.parked = 'false';
    let frame = 0;
    const follow = () => {
      const rect = slot.getBoundingClientRect();
      host.style.transform = `translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`;
      host.style.width = `${Math.round(rect.width)}px`;
      host.style.height = `${Math.round(rect.height)}px`;
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [slot]);

  return (
    <div ref={hostRef} className="turnstile-host" data-parked="true">
      <div ref={mountRef} />
    </div>
  );
};
