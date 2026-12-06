import { useId } from 'react';
import paperUrl from '../assets/paper.webp';

const MAX_TITLE_CHARS = 21;

const truncateTitle = (role: string): string => {
  const collapsed = role.replaceAll(/\s+/g, ' ').trim();
  const characters = [...collapsed];
  return characters.length > MAX_TITLE_CHARS
    ? `${characters
        .slice(0, MAX_TITLE_CHARS - 1)
        .join('')
        .trimEnd()}…`
    : collapsed;
};

/**
 * Quarter-folded cotton-rag parchment sheet (`180 x 214`): smooth folded spines on the left and
 * top, four staggered deckled paper plies peeking along the open right and bottom edges, recessed
 * fold crease ridges, faint interior ink bleed-through, and a cool firelight catch along the top.
 * Never an envelope — zero triangular flap, zero wax/embossed seal.
 */
export const FoldedPaper = ({
  role,
  showGrip = false,
}: {
  readonly role: string;
  readonly showGrip?: boolean;
}) => {
  const uid = useId().replaceAll(':', '');
  const id = (name: string) => `${uid}-${name}`;
  const label = truncateTitle(role);

  // Smooth folded top & left spines, subtly deckled open right & bottom paper edges.
  const frontSheet =
    'M 12 12 C 62 11.2, 118 11.6, 160 13.5 ' +
    'L 161.2 44 L 159.8 78 L 161.6 112 L 160.1 148 L 161.4 182 L 159.6 196 ' +
    'L 128 197.4 L 92 195.8 L 56 197.2 L 13 195.6 ' +
    'C 11.4 148, 11.2 76, 12 12 Z';

  return (
    <svg viewBox="0 0 180 214" aria-hidden="true" className="block h-auto w-full overflow-visible">
      <defs>
        <pattern id={id('tex')} patternUnits="userSpaceOnUse" width="240" height="240">
          <image href={paperUrl} width="240" height="240" />
        </pattern>
        <linearGradient id={id('face')} x1="0.08" y1="0.02" x2="0.94" y2="0.98">
          <stop offset="0" stopColor="#f6f1e4" />
          <stop offset="0.48" stopColor="#ede4d0" />
          <stop offset="0.82" stopColor="#e2d7c0" />
          <stop offset="1" stopColor="#d5c8ae" />
        </linearGradient>
        <linearGradient id={id('spine-l')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="rgba(60,44,26,0.28)" />
          <stop offset="0.18" stopColor="rgba(255,253,248,0.44)" />
          <stop offset="0.52" stopColor="rgba(255,253,248,0.12)" />
          <stop offset="1" stopColor="rgba(255,253,248,0)" />
        </linearGradient>
        <linearGradient id={id('spine-t')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(60,44,26,0.22)" />
          <stop offset="0.22" stopColor="rgba(255,253,248,0.38)" />
          <stop offset="1" stopColor="rgba(255,253,248,0)" />
        </linearGradient>
        <linearGradient id={id('fire')} x1="0.5" y1="0" x2="0.5" y2="1">
          <stop offset="0" stopColor="rgba(128,184,255,0.46)" />
          <stop offset="0.28" stopColor="rgba(116,172,255,0.14)" />
          <stop offset="0.7" stopColor="rgba(116,172,255,0)" />
        </linearGradient>
        <linearGradient id={id('crease-h')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(31,25,20,0)" />
          <stop offset="0.44" stopColor="rgba(31,25,20,0.13)" />
          <stop offset="0.52" stopColor="rgba(255,255,255,0.52)" />
          <stop offset="0.68" stopColor="rgba(255,255,255,0.12)" />
          <stop offset="1" stopColor="rgba(255,255,255,0)" />
        </linearGradient>
        <linearGradient id={id('crease-v')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="rgba(31,25,20,0)" />
          <stop offset="0.44" stopColor="rgba(31,25,20,0.11)" />
          <stop offset="0.53" stopColor="rgba(255,255,255,0.44)" />
          <stop offset="1" stopColor="rgba(255,255,255,0)" />
        </linearGradient>
        <linearGradient id={id('pillow')} x1="0.15" y1="0.1" x2="0.85" y2="0.9">
          <stop offset="0" stopColor="rgba(255,255,255,0.18)" />
          <stop offset="0.5" stopColor="rgba(255,255,255,0)" />
          <stop offset="1" stopColor="rgba(52,38,22,0.12)" />
        </linearGradient>
        <clipPath id={id('clip')}>
          <path d={frontSheet} />
        </clipPath>
      </defs>

      {/* Bottom-most (4th) folded ply peeking out slightly along right & bottom open edges */}
      <path
        d="M 19 20 L 169 22.5 L 168.4 205.5 L 18 204 Z"
        fill="#b8ac94"
        stroke="rgba(31,25,20,0.26)"
        strokeWidth="0.6"
      />
      {/* 3rd folded ply */}
      <path
        d="M 16.5 17.5 L 166.4 19.6 L 167 110 L 165.8 202.8 L 16 201.4 Z"
        fill="#cabfa8"
        stroke="rgba(31,25,20,0.22)"
        strokeWidth="0.6"
      />
      {/* 2nd folded ply */}
      <path
        d="M 14.2 14.8 L 163.8 16.6 L 164.4 98 L 163.2 199.6 L 14.2 198.4 Z"
        fill="#dcd2bc"
        stroke="rgba(31,25,20,0.18)"
        strokeWidth="0.6"
      />
      {/* Bright cotton-edge glint between separated open plies */}
      <path
        d="M 163.5 17 L 163 199.2 L 15 198"
        fill="none"
        stroke="rgba(255,251,242,0.62)"
        strokeWidth="0.7"
      />
      <path
        d="M 166.2 20 L 165.6 202.4 L 16.5 201"
        fill="none"
        stroke="rgba(255,251,242,0.45)"
        strokeWidth="0.6"
      />

      {/* Subtle gap shadow tucked right underneath the top folded face */}
      <path
        d="M 160 15.5 L 162.2 197.8 L 14.5 197"
        fill="none"
        stroke="rgba(26,18,10,0.34)"
        strokeWidth="2.2"
      />

      {/* Top outer folded sheet face */}
      <path d={frontSheet} fill={`url(#${id('face')})`} />

      <g clipPath={`url(#${id('clip')})`}>
        <rect
          x="10"
          y="10"
          width="154"
          height="190"
          fill={`url(#${id('tex')})`}
          style={{ mixBlendMode: 'multiply' }}
          opacity="0.48"
        />

        {/* Subtle pillowed paper loft */}
        <rect x="10" y="10" width="154" height="190" fill={`url(#${id('pillow')})`} />

        {/* Very faint reversed form rules bleeding through cotton rag */}
        <g stroke="rgba(31,25,20,0.065)" strokeWidth="0.9">
          <line x1="28" y1="54" x2="142" y2="54" />
          <line x1="28" y1="58" x2="142" y2="58" />
          <line x1="28" y1="88" x2="132" y2="88" />
          <line x1="28" y1="128" x2="138" y2="128" />
          <line x1="28" y1="150" x2="122" y2="150" />
          <line x1="28" y1="172" x2="136" y2="172" />
        </g>

        {/* Horizontal & vertical quarter-fold memory crease ridges */}
        <rect x="10" y="97" width="154" height="16" fill={`url(#${id('crease-h')})`} />
        <line
          x1="11"
          y1="104.2"
          x2="162"
          y2="104.6"
          stroke="rgba(31,25,20,0.12)"
          strokeWidth="0.8"
        />
        <line
          x1="11"
          y1="105.4"
          x2="162"
          y2="105.8"
          stroke="rgba(255,255,255,0.58)"
          strokeWidth="0.8"
        />

        <rect x="79" y="10" width="14" height="190" fill={`url(#${id('crease-v')})`} />
        <line x1="85.4" y1="11" x2="85.8" y2="198" stroke="rgba(31,25,20,0.09)" strokeWidth="0.7" />
        <line
          x1="86.5"
          y1="11"
          x2="86.9"
          y2="198"
          stroke="rgba(255,255,255,0.48)"
          strokeWidth="0.7"
        />

        {/* Rounded folded spine shading along the left (2nd fold) and top (1st fold) */}
        <rect x="11" y="10" width="22" height="190" fill={`url(#${id('spine-l')})`} />
        <rect x="10" y="11" width="154" height="18" fill={`url(#${id('spine-t')})`} />

        {/* Cool blue Goblet firelight grazing the top edge */}
        <rect x="10" y="10" width="154" height="90" fill={`url(#${id('fire')})`} />

        {/* Faint handwritten role inked lightly on the outer face (blank in practice mode) */}
        {label.length > 0 ? (
          <text
            x="87"
            y="84"
            textAnchor="middle"
            transform="rotate(-1.6 87 84)"
            fontFamily="'La Belle Aurore', 'EB Garamond', Georgia, serif"
            fontSize="11"
            fill="rgba(27,43,75,0.68)"
          >
            {label}
          </text>
        ) : null}
      </g>

      {/* Outer crisp edge definition + bright firelight catch along the top folded lip */}
      <path d={frontSheet} fill="none" stroke="rgba(52,38,22,0.24)" strokeWidth="0.75" />
      <path
        d="M 12.5 12.2 C 62 11.4, 118 11.8, 160 13.6"
        fill="none"
        stroke="rgba(182,216,255,0.88)"
        strokeWidth="1.4"
      />
      <path
        d="M 12 12 C 11.3 58, 11.3 100, 11.8 140"
        fill="none"
        stroke="rgba(182,216,255,0.34)"
        strokeWidth="0.9"
      />

      {showGrip ? (
        <g>
          <circle
            cx="88"
            cy="146"
            r="14"
            fill="rgba(31,25,20,0.06)"
            stroke="#1f1914"
            strokeOpacity="0.6"
            strokeWidth="1.2"
          />
          <circle cx="88" cy="146" r="2.6" fill="#1f1914" fillOpacity="0.72" />
        </g>
      ) : null}
    </svg>
  );
};
