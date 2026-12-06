import paperUrl from '../assets/paper.webp';

const MAX_TITLE_CHARS = 30;

const truncateTitle = (role: string): string => {
  const collapsed = role.replaceAll(/\s+/g, ' ').trim().toUpperCase();
  const characters = [...collapsed];
  return characters.length > MAX_TITLE_CHARS
    ? `${characters
        .slice(0, MAX_TITLE_CHARS - 1)
        .join('')
        .trimEnd()}…`
    : collapsed;
};

/** The folded, sealed application: cream envelope, flap crease, blind-embossed Goblet seal. */
export const Envelope = ({
  role,
  showGrip,
}: {
  readonly role: string;
  readonly showGrip: boolean;
}) => (
  <svg viewBox="0 0 240 164" aria-hidden="true" className="block h-auto w-full overflow-visible">
    <defs>
      <pattern id="env-tex" patternUnits="userSpaceOnUse" width="320" height="320">
        <image href={paperUrl} width="320" height="320" />
      </pattern>
      <linearGradient id="env-body" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#f4eee0" />
        <stop offset=".6" stopColor="#e9e0cc" />
        <stop offset="1" stopColor="#d9cfb9" />
      </linearGradient>
      <linearGradient id="env-flap" x1="0.8" y1="0" x2="0.3" y2="1">
        <stop offset="0" stopColor="#f7f3ea" />
        <stop offset=".55" stopColor="#ece4d2" />
        <stop offset="1" stopColor="#ddd3bd" />
      </linearGradient>
      <linearGradient id="env-cool" x1="1" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="rgba(140,175,255,.38)" />
        <stop offset=".5" stopColor="rgba(140,175,255,0)" />
      </linearGradient>
      <filter id="env-soft" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="2.2" />
      </filter>
      <radialGradient id="env-seal" cx=".42" cy=".38" r=".7">
        <stop offset="0" stopColor="#f6f1e6" />
        <stop offset="1" stopColor="#d8ceb8" />
      </radialGradient>
    </defs>
    <path d="M14 146 L232 138 L233 145 L15 153 Z" fill="#bfb49d" />
    <path d="M14 148.5 L232.5 140.5" stroke="#efe7d5" strokeWidth=".8" opacity=".7" />
    <path d="M14.5 151 L232.8 143" stroke="#efe7d5" strokeWidth=".6" opacity=".5" />
    <path d="M10 30 L228 22 L232 138 L14 146 Z" fill="url(#env-body)" />
    <path
      d="M10 30 L228 22 L232 138 L14 146 Z"
      fill="url(#env-tex)"
      style={{ mixBlendMode: 'multiply' }}
      opacity=".55"
    />
    <path d="M12 88 L230 80" stroke="rgba(31,25,20,.10)" strokeWidth="1" />
    <path d="M12 89.2 L230 81.2" stroke="rgba(255,255,255,.45)" strokeWidth=".8" />
    <text
      x="124"
      y="131"
      textAnchor="middle"
      transform="rotate(-2.1 124 131)"
      fontFamily="EB Garamond, Georgia, serif"
      fontSize="9"
      letterSpacing="1.7"
      fill="#5c5043"
    >
      {truncateTitle(role)}
    </text>
    <path
      d="M12 32 L124 108 L228 24"
      fill="none"
      stroke="rgba(30,20,10,.45)"
      strokeWidth="5"
      filter="url(#env-soft)"
    />
    <path d="M10 30 L228 22 L124 104 Z" fill="url(#env-flap)" />
    <path
      d="M10 30 L228 22 L124 104 Z"
      fill="url(#env-tex)"
      style={{ mixBlendMode: 'multiply' }}
      opacity=".4"
    />
    <path d="M10 30 L228 22 L124 104 Z" fill="url(#env-cool)" />
    <path d="M10 30 L124 104 L228 22" fill="none" stroke="rgba(31,25,20,.22)" strokeWidth=".9" />
    <path d="M10 30 L228 22" stroke="rgba(185,210,255,.95)" strokeWidth="1.4" />
    <path d="M228 22 L232 138" stroke="rgba(185,210,255,.6)" strokeWidth="1" />
    <circle
      cx="124"
      cy="92"
      r="11"
      fill="url(#env-seal)"
      stroke="rgba(31,25,20,.18)"
      strokeWidth=".8"
    />
    <circle cx="124" cy="92" r="8.4" fill="none" stroke="rgba(255,255,255,.6)" strokeWidth=".6" />
    <path
      d="M119.5 86.5 h9 q-.6 5.2 -3.4 6.6 v2.6 h2.2 v1.2 h-6.6 v-1.2 h2.2 v-2.6 q-2.8 -1.4 -3.4 -6.6 z"
      fill="rgba(31,25,20,.18)"
      stroke="rgba(255,255,255,.55)"
      strokeWidth=".5"
    />
    {showGrip ? (
      <g>
        <circle
          cx="62"
          cy="118"
          r="15"
          fill="rgba(31,25,20,.06)"
          stroke="#1f1914"
          strokeOpacity=".7"
          strokeWidth="1.4"
        />
        <circle cx="62" cy="118" r="3" fill="#1f1914" fillOpacity=".8" />
      </g>
    ) : null}
  </svg>
);
