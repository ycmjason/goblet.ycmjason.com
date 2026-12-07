import { type CSSProperties, memo, useEffect, useRef, useState } from 'react';
import { DENSE, RUNE_BAND, radiusAt } from '../scene/gobletProfile';
import type { HallLayout } from '../scene/layout';

/**
 * The static poster Goblet: a layered SVG carving drawn from the same profile as the 3D lathe.
 * Mounted only when the 3D hall cannot run: permanently under reduced motion, and whenever WebGL
 * is refused or lost. (While `three` loads, the page shows the hall shell in `index.html` instead.)
 * It fades in when it takes over from the 3D hall. All coordinates are sketch units with the rim
 * centre at the origin.
 */

const TILT = 0.22;
const VIEW = { left: -320, top: -470, width: 640, height: 1120 } as const;

const silhouette = (() => {
  const right = DENSE.map(([depth, half]) => `${half.toFixed(1)} ${depth.toFixed(1)}`);
  const left = [...DENSE]
    .reverse()
    .map(([depth, half]) => `${(-half).toFixed(1)} ${depth.toFixed(1)}`);
  return `M ${right.join(' L ')} A 94 15 0 0 1 -94 358 L ${left.join(' L ')} A 100 22 0 0 1 100 0 Z`;
})();

/** A point on the cup's surface at `depth`, around angle `theta` (`0` faces the viewer). */
const onCup = (depth: number, theta: number): [number, number] => {
  const r = radiusAt(depth);
  return [r * Math.sin(theta), depth + TILT * r * Math.cos(theta)];
};

const arcAround = (depth: number, steps = 40): string => {
  const points: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const [x, y] = onCup(depth, -Math.PI / 2 + (i / steps) * Math.PI);
    points.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return points.join(' L ');
};

const runeBand = (() => {
  const top = arcAround(RUNE_BAND[0]);
  const bottom = arcAround(RUNE_BAND[1]).split(' L ').reverse().join(' L ');
  return `M ${top} L ${bottom} Z`;
})();

const facets = Array.from({ length: 12 }, (_, k) => {
  const theta = -Math.PI / 2 + ((k + 1) / 13) * Math.PI;
  const points: string[] = [];
  for (let depth = 64; depth <= 198; depth += 6) {
    const [x, y] = onCup(depth, theta + Math.sin(depth * 0.05 + k) * 0.03);
    points.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return { d: `M ${points.join(' L ')}`, light: Math.cos(theta) };
});

const RUNE_GLYPHS = [
  'M2 0V16M2 2L8 6M2 7L8 11',
  'M2 16V0L8 5V16',
  'M5 0V16M1 4L5 8L9 4',
  'M1 2L9 14M9 2L1 14',
  'M5 0L9 6L5 12L1 6ZM1 16L5 12L9 16',
  'M2 0V16M2 0L8 4L2 8L8 16',
  'M8 2L2 8L8 14',
  'M2 16V0L8 4L2 8',
];

const runes = Array.from({ length: 22 }, (_, i) => {
  const theta = -Math.PI / 2 + ((i + 0.5) / 22) * Math.PI;
  const r = radiusAt((RUNE_BAND[0] + RUNE_BAND[1]) / 2);
  const x = r * Math.sin(theta);
  const y = (RUNE_BAND[0] + RUNE_BAND[1]) / 2 + TILT * r * Math.cos(theta);
  return { x, y, squash: Math.cos(theta), glyph: RUNE_GLYPHS[(i * 5) % RUNE_GLYPHS.length] ?? '' };
});

type Palette = {
  readonly outer: string;
  readonly mid: string;
  readonly core: string;
  readonly glow: string;
  readonly ring: string;
  readonly height: number;
};

const COOL: Palette = {
  outer: '#1e6cff',
  mid: '#5bc8ff',
  core: '#eef9ff',
  glow: 'rgba(70,125,255,0.42)',
  ring: '#5bc8ff',
  height: 1,
};

const WARM: Palette = {
  outer: '#d9381e',
  mid: '#ffbe44',
  core: '#fff3d6',
  glow: 'rgba(255,150,60,0.45)',
  ring: '#ffbe44',
  height: 1.32,
};

const tongue = (x: number, width: number, height: number, lean: number): string =>
  `M ${x - width} 6 C ${x - width} ${-height * 0.38}, ${x - width * 0.25 + lean} ${-height * 0.62}, ${x + lean} ${-height} C ${x + width * 0.25 + lean} ${-height * 0.62}, ${x + width} ${-height * 0.38}, ${x + width} 6 Z`;

const TONGUES = [
  { x: -62, w: 34, h: 190, lean: -18, layer: 'outer' },
  { x: 58, w: 36, h: 205, lean: 16, layer: 'outer' },
  { x: -28, w: 44, h: 270, lean: -10, layer: 'outer' },
  { x: 24, w: 46, h: 300, lean: 12, layer: 'outer' },
  { x: 0, w: 58, h: 250, lean: 4, layer: 'outer' },
  { x: -36, w: 30, h: 190, lean: -6, layer: 'mid' },
  { x: 32, w: 32, h: 210, lean: 8, layer: 'mid' },
  { x: 0, w: 44, h: 230, lean: -3, layer: 'mid' },
  { x: 0, w: 34, h: 120, lean: 2, layer: 'core' },
] as const;

const EMBERS = Array.from({ length: 16 }, (_, i) => ({
  x: Math.sin(i * 12.9898) * 110,
  y: -140 - ((i * 37) % 160),
  r: 1.4 + (i % 3) * 0.7,
  delay: `${-((i * 0.53) % 4.2).toFixed(2)}s`,
}));

const Flame = ({ palette, id }: { readonly palette: Palette; readonly id: string }) => (
  <g>
    <defs>
      <radialGradient id={`${id}-glow`} cx="0.5" cy="0.6" r="0.5">
        <stop offset="0" stopColor={palette.glow} />
        <stop offset="1" stopColor="rgba(0,0,0,0)" />
      </radialGradient>
      {(['outer', 'mid', 'core'] as const).map(layer => (
        <linearGradient key={layer} id={`${id}-${layer}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor={layer === 'core' ? '#ffffff' : palette.core} />
          <stop offset="0.35" stopColor={layer === 'outer' ? palette.mid : palette.core} />
          <stop offset="0.8" stopColor={palette[layer]} stopOpacity="0.75" />
          <stop offset="1" stopColor={palette[layer]} stopOpacity="0" />
        </linearGradient>
      ))}
    </defs>
    <ellipse cx="0" cy="-130" rx="300" ry="320" fill={`url(#${id}-glow)`} />
    <g
      className="fallback-flame"
      style={{ transform: `scaleY(${palette.height})`, transformOrigin: '0 0' }}
    >
      <g filter="url(#fb-blur-soft)" opacity="0.9">
        {TONGUES.filter(t => t.layer === 'outer').map((t, i) => (
          <path key={i} d={tongue(t.x, t.w, t.h, t.lean)} fill={`url(#${id}-outer)`} />
        ))}
      </g>
      <g filter="url(#fb-blur-mid)">
        {TONGUES.filter(t => t.layer === 'mid').map((t, i) => (
          <path key={i} d={tongue(t.x, t.w, t.h, t.lean)} fill={`url(#${id}-mid)`} />
        ))}
      </g>
      <g filter="url(#fb-blur-core)">
        {TONGUES.filter(t => t.layer === 'core').map((t, i) => (
          <path key={i} d={tongue(t.x, t.w, t.h, t.lean)} fill={`url(#${id}-core)`} />
        ))}
        <ellipse cx="0" cy="-4" rx="86" ry="20" fill={palette.core} opacity="0.9" />
      </g>
    </g>
  </g>
);

type Cylinder = {
  readonly top: number;
  readonly rx: number;
  readonly ry: number;
  readonly h: number;
  readonly flutes?: number;
  readonly gilt: readonly number[];
};

const PEDESTAL: readonly Cylinder[] = [
  { top: 548, rx: 196, ry: 40, h: 34, gilt: [] },
  { top: 520, rx: 160, ry: 33, h: 28, gilt: [526] },
  { top: 386, rx: 114, ry: 25, h: 134, flutes: 16, gilt: [400, 506] },
  { top: 362, rx: 150, ry: 32, h: 24, gilt: [372] },
];

const StoneCylinder = ({ c, warm }: { readonly c: Cylinder; readonly warm: boolean }) => {
  const side = `M ${-c.rx} ${c.top} L ${-c.rx} ${c.top + c.h} A ${c.rx} ${c.ry} 0 0 0 ${c.rx} ${c.top + c.h} L ${c.rx} ${c.top} A ${c.rx} ${c.ry} 0 0 1 ${-c.rx} ${c.top} Z`;
  const light = warm ? '255,170,90' : '110,150,240';
  return (
    <g>
      <path d={side} fill="url(#fb-stone-side)" />
      <path d={side} fill="url(#fb-stone-light)" opacity="0.9" style={{ color: `rgb(${light})` }} />
      {c.flutes !== undefined
        ? Array.from({ length: c.flutes - 1 }, (_, k) => {
            const theta = -Math.PI / 2 + ((k + 1) / (c.flutes ?? 1)) * Math.PI;
            const x = c.rx * Math.sin(theta);
            const dy = c.ry * Math.cos(theta);
            return (
              <g key={k}>
                <path
                  d={`M ${x} ${c.top + dy} V ${c.top + c.h + dy}`}
                  stroke={`rgba(0,0,0,${0.25 + 0.35 * Math.cos(theta)})`}
                  strokeWidth={2.2 * Math.cos(theta) + 0.4}
                />
                <path
                  d={`M ${x + 2.5 * Math.cos(theta)} ${c.top + dy} V ${c.top + c.h + dy}`}
                  stroke={`rgba(${light},${0.05 + 0.1 * Math.cos(theta)})`}
                  strokeWidth="1"
                />
              </g>
            );
          })
        : null}
      <ellipse cx="0" cy={c.top} rx={c.rx} ry={c.ry} fill="url(#fb-stone-top)" />
      <path
        d={`M ${-c.rx * 0.99} ${c.top + 2} A ${c.rx} ${c.ry} 0 0 0 ${c.rx * 0.99} ${c.top + 2}`}
        fill="none"
        stroke={`rgba(${light},0.4)`}
        strokeWidth="1.2"
      />
      {c.gilt.map(y => (
        <path
          key={y}
          d={`M ${-c.rx} ${y} A ${c.rx} ${c.ry} 0 0 0 ${c.rx} ${y}`}
          fill="none"
          stroke="#c8a55a"
          strokeOpacity="0.7"
          strokeWidth="1.6"
        />
      ))}
    </g>
  );
};

type Props = {
  readonly layout: HallLayout;
  readonly warm: boolean;
  /** `false` under reduced motion: no fade-in, no breathing, and waking is instant. */
  readonly animate: boolean;
  readonly interactive?: boolean;
  readonly idleOutline?: boolean;
  /** The hall is still asleep: the flame burns low and the Age Line is dark, as in the 3D hall. */
  readonly asleep?: boolean;
  readonly onGobletClick?: () => void;
};

export const GobletFallback = memo(
  ({
    layout,
    warm,
    animate,
    interactive = false,
    idleOutline = false,
    asleep = false,
    onGobletClick,
  }: Props) => {
    const [hovered, setHovered] = useState(false);
    const hitRef = useRef<SVGGElement>(null);
    const { rimX, rimY, scale } = layout;
    const canClick = interactive && onGobletClick !== undefined;
    const showCupOutline = canClick && (hovered || idleOutline);
    // While asleep, hold the pulse's resting opacities (0.55 / 0.26) so waking swells immediately.
    const pulseOutline = showCupOutline && idleOutline && !hovered && animate && !asleep;
    const sleepDim = asleep && animate && !hovered;

    useEffect(() => {
      const target = hitRef.current;
      if (!canClick || target === null) {
        setHovered(false);
        return;
      }
      const onEnter = (event: PointerEvent) => {
        if (event.pointerType === 'mouse') {
          setHovered(true);
        }
      };
      const onLeave = () => setHovered(false);
      const onClick = () => {
        setHovered(false);
        onGobletClick();
      };
      target.addEventListener('pointerenter', onEnter);
      target.addEventListener('pointerleave', onLeave);
      target.addEventListener('click', onClick);
      return () => {
        target.removeEventListener('pointerenter', onEnter);
        target.removeEventListener('pointerleave', onLeave);
        target.removeEventListener('click', onClick);
      };
    }, [canClick, onGobletClick]);
    const style: CSSProperties = {
      position: 'absolute',
      left: 0,
      top: 0,
      width: VIEW.width,
      height: VIEW.height,
      transformOrigin: '0 0',
      transform: `translate(${rimX + VIEW.left * scale}px, ${rimY + VIEW.top * scale}px) scale(${scale})`,
      transition: animate ? 'transform 900ms cubic-bezier(.22,.7,.2,1)' : 'none',
      pointerEvents: 'none',
    };
    const ring = warm ? WARM.ring : COOL.ring;
    // Waking is a slow swell; under reduced motion it is an instant change of state.
    const wake = animate
      ? 'transform 1400ms cubic-bezier(.2,.7,.2,1), opacity 1200ms ease'
      : 'none';
    return (
      <div
        className={animate ? 'hall-stage hall-fade-in' : 'hall-stage'}
        style={{ zIndex: 1 }}
        aria-hidden="true"
      >
        <svg
          viewBox={`${VIEW.left} ${VIEW.top} ${VIEW.width} ${VIEW.height}`}
          style={style}
          aria-hidden="true"
          data-goblet-fallback=""
        >
          <defs>
            <linearGradient id="fb-cup-outline" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="#edcf85" />
              <stop offset="0.62" stopColor="#edcf85" />
              <stop offset="1" stopColor="#b0d8ff" />
            </linearGradient>
            <filter id="fb-outline-glow" x="-25%" y="-15%" width="150%" height="130%">
              <feGaussianBlur stdDeviation="5.5" />
            </filter>
            <filter id="fb-blur-soft" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="9" />
            </filter>
            <filter id="fb-blur-mid" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="5" />
            </filter>
            <filter id="fb-blur-core" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="2.5" />
            </filter>
            <filter id="fb-ring-glow" x="-20%" y="-50%" width="140%" height="200%">
              <feGaussianBlur stdDeviation="3" />
            </filter>
            <linearGradient id="fb-stone-side" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#050506" />
              <stop offset="0.2" stopColor="#141820" />
              <stop offset="0.45" stopColor="#2a2f3b" />
              <stop offset="0.58" stopColor="#2b303b" />
              <stop offset="0.8" stopColor="#131619" />
              <stop offset="1" stopColor="#040405" />
            </linearGradient>
            <linearGradient id="fb-stone-light" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="0.5" stopColor="currentColor" stopOpacity="0.04" />
              <stop offset="1" stopColor="#000" stopOpacity="0.35" />
            </linearGradient>
            <radialGradient id="fb-stone-top" cx="0.5" cy="0.35" r="0.6">
              <stop offset="0" stopColor="#343c52" />
              <stop offset="0.55" stopColor="#1d212c" />
              <stop offset="1" stopColor="#0c0d11" />
            </radialGradient>
            <linearGradient id="fb-wood" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#050302" />
              <stop offset="0.16" stopColor="#1a100a" />
              <stop offset="0.4" stopColor="#3a2516" />
              <stop offset="0.56" stopColor="#46301d" />
              <stop offset="0.74" stopColor="#24170d" />
              <stop offset="1" stopColor="#040302" />
            </linearGradient>
            <linearGradient id="fb-wood-glow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={warm ? '#ff9a3d' : '#4a8dff'} stopOpacity="0.32" />
              <stop offset="0.35" stopColor={warm ? '#ff9a3d' : '#4a8dff'} stopOpacity="0.06" />
              <stop offset="1" stopColor="#000" stopOpacity="0" />
            </linearGradient>
            <radialGradient id="fb-mouth" cx="0.5" cy="0.4" r="0.6">
              <stop offset="0" stopColor={warm ? '#ffe2a8' : '#dff3ff'} />
              <stop offset="0.6" stopColor={warm ? '#ff9a3d' : '#6aa8ff'} />
              <stop offset="1" stopColor={warm ? '#5a1a08' : '#0c1c4a'} />
            </radialGradient>
            <radialGradient id="fb-pool" cx="0.5" cy="0.5" r="0.5">
              <stop
                offset="0"
                stopColor={warm ? 'rgba(255,150,60,0.3)' : 'rgba(70,125,255,0.28)'}
              />
              <stop offset="1" stopColor="rgba(0,0,0,0)" />
            </radialGradient>
            <clipPath id="fb-body-clip">
              <path d={silhouette} />
            </clipPath>
          </defs>

          {/* Floor pool and the Age Line */}
          <ellipse cx="0" cy="600" rx="420" ry="90" fill="url(#fb-pool)" />
          <ellipse
            cx="0"
            cy="590"
            rx="240"
            ry="44"
            fill="rgba(0,0,0,0.6)"
            filter="url(#fb-blur-soft)"
          />
          <g style={{ opacity: asleep ? 0.12 : 1, transition: wake }}>
            <g className={animate ? 'fallback-age-line' : undefined}>
              <ellipse
                cx="0"
                cy="592"
                rx="255"
                ry="56"
                fill="none"
                stroke={ring}
                strokeOpacity="0.5"
                strokeWidth="5"
                filter="url(#fb-ring-glow)"
              />
              <ellipse
                cx="0"
                cy="592"
                rx="255"
                ry="56"
                fill="none"
                stroke={ring}
                strokeOpacity="0.75"
                strokeWidth="1.2"
              />
              <ellipse
                cx="0"
                cy="592"
                rx="241"
                ry="53"
                fill="none"
                stroke={ring}
                strokeOpacity="0.55"
                strokeWidth="2.4"
                strokeDasharray="1.2 9"
              />
              <ellipse
                cx="0"
                cy="592"
                rx="266"
                ry="58.5"
                fill="none"
                stroke={ring}
                strokeOpacity="0.4"
                strokeWidth="1.2"
                strokeDasharray="5 22"
              />
            </g>
          </g>

          {PEDESTAL.map(c => (
            <StoneCylinder key={c.top} c={c} warm={warm} />
          ))}
          <ellipse
            cx="0"
            cy="360"
            rx="130"
            ry="26"
            fill="rgba(0,0,0,0.55)"
            filter="url(#fb-blur-mid)"
          />

          {/* Cup-only luminous silhouette outline in arrival (matches 3D hover/idle glow) */}
          <g
            style={{
              opacity: showCupOutline ? 1 : 0,
              transition: animate ? 'opacity 220ms ease' : 'none',
              pointerEvents: 'none',
            }}
          >
            <path
              className={pulseOutline ? 'fallback-cup-halo-pulse' : undefined}
              style={sleepDim ? { opacity: 0.26 } : undefined}
              d={silhouette}
              fill="none"
              stroke="url(#fb-cup-outline)"
              strokeWidth={hovered ? 18 : 15}
              strokeOpacity={hovered ? 0.78 : 0.62}
              strokeLinejoin="round"
              filter="url(#fb-outline-glow)"
            />
            <path
              className={pulseOutline ? 'fallback-cup-pulse' : undefined}
              style={sleepDim ? { opacity: 0.55 } : undefined}
              d={silhouette}
              fill="none"
              stroke="url(#fb-cup-outline)"
              strokeWidth={hovered ? 6.6 : 5.8}
              strokeOpacity="0.96"
              strokeLinejoin="round"
            />
          </g>

          {/* The carved cup */}
          <path d={silhouette} fill="url(#fb-wood)" />
          <g clipPath="url(#fb-body-clip)">
            <path d={silhouette} fill="url(#fb-wood-glow)" />
            {facets.map((facet, i) => (
              <g key={i}>
                <path d={facet.d} fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth="1.2" />
                <path
                  d={facet.d}
                  transform="translate(1 0)"
                  fill="none"
                  stroke={`rgba(165,190,240,${0.05 + 0.08 * facet.light})`}
                  strokeWidth="0.8"
                />
              </g>
            ))}
            <path d={runeBand} fill="rgba(0,0,0,0.45)" />
            {[RUNE_BAND[0], RUNE_BAND[1], 186].map(depth => (
              <path
                key={depth}
                d={`M ${arcAround(depth)}`}
                fill="none"
                stroke="#be944a"
                strokeOpacity="0.8"
                strokeWidth="1.4"
              />
            ))}
            {runes.map((rune, i) => (
              <path
                key={i}
                d={rune.glyph}
                transform={`translate(${rune.x - 4 * rune.squash} ${rune.y - 7}) scale(${0.85 * rune.squash} 0.85)`}
                fill="none"
                stroke="#d2ad66"
                strokeOpacity={0.25 + 0.7 * rune.squash}
                strokeWidth="1.5"
              />
            ))}
            {[210, 270].map(depth => (
              <ellipse
                key={depth}
                cx="0"
                cy={depth}
                rx={radiusAt(depth) + 3}
                ry={(radiusAt(depth) + 3) * TILT}
                fill="none"
                stroke="#d2ad66"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="0.1 5"
              />
            ))}
          </g>

          {/* The mouth, the flame, then the near lip over the flame's base */}
          <ellipse cx="0" cy="0" rx="98" ry="21" fill="url(#fb-mouth)" />
          <g style={{ mixBlendMode: 'screen' }}>
            <g
              style={{
                transform: `scale(${asleep ? 0.62 : 1})`,
                transformOrigin: '0 0',
                opacity: asleep ? 0.8 : 1,
                transition: wake,
              }}
            >
              <g style={{ opacity: warm ? 0 : 1, transition: 'opacity 900ms ease' }}>
                <Flame palette={COOL} id="fb-cool" />
              </g>
              <g style={{ opacity: warm ? 1 : 0, transition: 'opacity 600ms ease' }}>
                <Flame palette={WARM} id="fb-warm" />
              </g>
            </g>
            {EMBERS.map((ember, i) => (
              <circle
                key={i}
                className={animate ? 'fallback-ember' : undefined}
                cx={ember.x}
                cy={ember.y}
                r={ember.r}
                fill={warm && i % 2 === 0 ? '#ffd98a' : '#dbe8ff'}
                style={{ animationDelay: ember.delay, visibility: asleep ? 'hidden' : 'visible' }}
              />
            ))}
          </g>
          <path d="M -100 0 A 100 22 0 0 0 100 0" fill="none" stroke="#3a2516" strokeWidth="5" />
          <path
            d="M -99 1.5 A 99 21 0 0 0 99 1.5"
            fill="none"
            stroke="#c8a55a"
            strokeOpacity="0.75"
            strokeWidth="1.6"
          />
          {/* Invisible hit area: the cup, and the body of the flame above it. */}
          {canClick ? (
            <g ref={hitRef} style={{ pointerEvents: 'auto', cursor: 'pointer' }}>
              <path d={silhouette} fill="transparent" stroke="transparent" strokeWidth="22" />
              <path d="M -88 0 Q -66 -95 0 -168 Q 66 -95 88 0 Z" fill="transparent" />
            </g>
          ) : null}
        </svg>
      </div>
    );
  },
);
