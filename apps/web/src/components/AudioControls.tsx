import { motion, useIsPresent } from 'motion/react';
import { useState } from 'react';
import { AUDIO } from '../copy';

const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

/** Beamed double eighth-note icon representing looping background music (BGM). */
const BgmIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="21"
    height="21"
    fill="none"
    aria-hidden="true"
    className="audio-glyph"
  >
    <path
      d="M9 17V6.2L19.5 4v10.8"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path d="M9 9.1L19.5 6.9V4L9 6.2Z" fill="currentColor" />
    <ellipse
      cx="6.7"
      cy="17.4"
      rx="2.9"
      ry="2.2"
      transform="rotate(-14 6.7 17.4)"
      fill="currentColor"
    />
    <ellipse
      cx="17.2"
      cy="15.2"
      rx="2.9"
      ry="2.2"
      transform="rotate(-14 17.2 15.2)"
      fill="currentColor"
    />
  </svg>
);

/** Layered flame silhouette with concentric sound-wave arcs representing fire SFX. */
const SfxIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="21"
    height="21"
    fill="none"
    aria-hidden="true"
    className="audio-glyph"
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M9.1 4.1c.6 2.9 4.2 4.7 4.2 9.2 0 3.5-2.2 6.2-5 6.2s-4.8-2.5-4.8-5.6c0-2.2 1.1-3.9 2.3-5-.2 1.3.2 2.2.9 2.6-.5-2.6.6-5.3 2.4-7.4Zm-.7 8.1c-1.4 1.5-2 2.4-2 3.5 0 1.2.8 2 1.9 2s2-.8 2-2c0-1.3-.8-2.3-1.9-3.5Z"
      fill="currentColor"
    />
    <path
      d="M15.7 9.4a4.2 4.2 0 0 1 0 6"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
    <path
      d="M18.3 6.8a7.8 7.8 0 0 1 0 11.2"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
  </svg>
);

/** Classic non-emoji circle-and-diagonal-slash prohibition overlay signifying muted state. */
const MutedOverlay = ({ muted }: { readonly muted: boolean }) => (
  <svg
    viewBox="0 0 28 28"
    width="28"
    height="28"
    fill="none"
    aria-hidden="true"
    className="audio-ban"
    data-muted={muted ? 'true' : 'false'}
  >
    <circle cx="14" cy="14" r="10.5" stroke="rgb(8 10 15 / 0.88)" strokeWidth="4.2" />
    <line
      x1="6.58"
      y1="6.58"
      x2="21.42"
      y2="21.42"
      stroke="rgb(8 10 15 / 0.88)"
      strokeWidth="4.2"
      strokeLinecap="round"
    />
    <circle cx="14" cy="14" r="10.5" stroke="currentColor" strokeWidth="2.25" />
    <line
      x1="6.58"
      y1="6.58"
      x2="21.42"
      y2="21.42"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * Independent BGM and fire SFX mute toggles shown on the arrival stage (before the form opens):
 * top-right row on desktop, bottom-right vertical stack above utility links on mobile.
 */
export const AudioControls = ({
  bgmMuted,
  sfxMuted,
  isDesktop,
  reducedMotion = false,
  onToggleBgm,
  onToggleSfx,
}: {
  readonly bgmMuted: boolean;
  readonly sfxMuted: boolean;
  readonly isDesktop: boolean;
  readonly reducedMotion?: boolean;
  readonly onToggleBgm: () => void;
  readonly onToggleSfx: () => void;
}) => {
  const isPresent = useIsPresent();
  const [announcement, setAnnouncement] = useState('');

  const handleToggleBgm = () => {
    if (!isPresent) {
      return;
    }
    const nextMuted = !bgmMuted;
    onToggleBgm();
    setAnnouncement(nextMuted ? AUDIO.bgmOffAnnouncement : AUDIO.bgmOnAnnouncement);
  };

  const handleToggleSfx = () => {
    if (!isPresent) {
      return;
    }
    const nextMuted = !sfxMuted;
    onToggleSfx();
    setAnnouncement(nextMuted ? AUDIO.sfxOffAnnouncement : AUDIO.sfxOnAnnouncement);
  };

  const hiddenOffset = isDesktop ? { opacity: 0, y: -14 } : { opacity: 0, x: 16 };
  const layoutClass = isDesktop
    ? 'fixed top-[calc(var(--sponsor-bar-h)+max(16px,2vh))] right-12 z-20 flex flex-row items-center gap-2.5'
    : 'fixed right-4 bottom-[max(64px,calc(env(safe-area-inset-bottom)+58px))] z-20 flex flex-col items-center gap-2.5';

  return (
    <motion.div
      role="group"
      aria-label={AUDIO.controlsGroup}
      inert={!isPresent}
      className={`${layoutClass} ${isPresent ? 'pointer-events-auto' : 'pointer-events-none'}`}
      initial={reducedMotion ? false : hiddenOffset}
      animate={{
        opacity: 1,
        x: 0,
        y: 0,
        transition: { duration: reducedMotion ? 0 : 0.36, ease: ENTER_EASE },
      }}
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : { ...hiddenOffset, transition: { duration: 0.22, ease: EXIT_EASE } }
      }
    >
      <button
        type="button"
        className="audio-ctl"
        data-control="bgm"
        data-muted={bgmMuted ? 'true' : 'false'}
        aria-label={AUDIO.bgmLabel}
        aria-pressed={!bgmMuted}
        title={bgmMuted ? AUDIO.unmuteBgm : AUDIO.muteBgm}
        onClick={handleToggleBgm}
      >
        <span className="audio-icon-box">
          <BgmIcon />
          <MutedOverlay muted={bgmMuted} />
        </span>
        <span className="audio-ctl-tag" aria-hidden="true">
          {AUDIO.bgmShort}
        </span>
      </button>

      <button
        type="button"
        className="audio-ctl"
        data-control="sfx"
        data-muted={sfxMuted ? 'true' : 'false'}
        aria-label={AUDIO.sfxLabel}
        aria-pressed={!sfxMuted}
        title={sfxMuted ? AUDIO.unmuteSfx : AUDIO.muteSfx}
        onClick={handleToggleSfx}
      >
        <span className="audio-icon-box">
          <SfxIcon />
          <MutedOverlay muted={sfxMuted} />
        </span>
        <span className="audio-ctl-tag" aria-hidden="true">
          {AUDIO.sfxShort}
        </span>
      </button>

      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </motion.div>
  );
};
