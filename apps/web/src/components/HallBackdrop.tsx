import type { CSSProperties } from 'react';
import type { HallLayout } from '../scene/layout';

type Props = {
  readonly layout: HallLayout;
  readonly warm: boolean;
  readonly width: number;
  readonly height: number;
  /**
   * `true` while the 3D hall loads or runs: draw only the soft outer vignette, over the permanent
   * dark base (`#hall-shell` in `index.html`), so orbiting moves a genuine 3D room.
   */
  readonly minimal?: boolean;
  /** `false` under reduced motion: the layers appear without fading in. */
  readonly animate?: boolean;
};

/** One pointed Gothic window, barely lit, in sketch units around the rim centre. */
const Arch = ({
  x,
  s,
  warm,
}: {
  readonly x: number;
  readonly s: number;
  readonly warm: boolean;
}) => {
  const half = 70 * s + 20;
  const top = -280 * s;
  const bottom = 300 * s;
  const d = `M ${x - half} ${bottom} L ${x - half} ${top + half} Q ${x - half} ${top} ${x} ${top - half * 0.9} Q ${x + half} ${top} ${x + half} ${top + half} L ${x + half} ${bottom} Z`;
  return (
    <path
      d={d}
      fill="rgba(4,5,9,0.42)"
      stroke={warm ? 'rgba(240,190,140,0.09)' : 'rgba(160,185,235,0.09)'}
      strokeWidth="1.2"
    />
  );
};

/**
 * The unlit Great Hall backdrop. While the 3D hall loads or runs (`minimal`), this draws only the
 * soft outer vignette: the deep base gradient is `#hall-shell` in `index.html`, painted before any
 * script, so nothing here may cover it. For the static SVG fallback / reduced-motion view, it draws
 * the ashlar courses and pointed arches, opaque over the shell, fading in as it takes over.
 */
export const HallBackdrop = ({
  layout,
  warm,
  width,
  height,
  minimal = false,
  animate = true,
}: Props) => {
  const { rimX, rimY, scale: s } = layout;
  const fadeIn = animate ? 'hall-stage hall-fade-in' : 'hall-stage';

  if (minimal) {
    return (
      <div
        key="vignette"
        className={fadeIn}
        aria-hidden="true"
        style={{
          zIndex: 2,
          background: `radial-gradient(ellipse at ${rimX}px ${rimY}px, transparent 42%, rgba(3,4,7,0.62) 100%)`,
        }}
      />
    );
  }

  const floorY = rimY + 582 * s;
  const glide: CSSProperties = { transition: 'transform 900ms cubic-bezier(.22,.7,.2,1)' };
  const anchor: CSSProperties = { ...glide, transform: `translate(${rimX}px, ${rimY}px)` };
  const block = 54 * s + 14;
  const course = 132 * s + 30;
  const maskSize = Math.max(width, height) * 1.25;
  const maskStyle: CSSProperties = {
    maskImage: 'radial-gradient(circle at center, #000 0%, rgba(0,0,0,0.45) 32%, transparent 62%)',
    WebkitMaskImage:
      'radial-gradient(circle at center, #000 0%, rgba(0,0,0,0.45) 32%, transparent 62%)',
    maskSize: `${maskSize}px ${maskSize}px`,
    WebkitMaskSize: `${maskSize}px ${maskSize}px`,
    maskRepeat: 'no-repeat',
    WebkitMaskRepeat: 'no-repeat',
    maskPosition: `${rimX - maskSize / 2}px ${rimY - 120 * s - maskSize / 2}px`,
    WebkitMaskPosition: `${rimX - maskSize / 2}px ${rimY - 120 * s - maskSize / 2}px`,
    transition: 'mask-position 900ms cubic-bezier(.22,.7,.2,1)',
  };
  const air = warm
    ? 'radial-gradient(closest-side, rgba(255,150,60,0.30), rgba(217,56,30,0.10) 40%, transparent 100%)'
    : 'radial-gradient(closest-side, rgba(70,125,255,0.28), rgba(70,125,255,0.09) 38%, transparent 100%)';
  const pool = warm
    ? 'radial-gradient(closest-side, rgba(255,150,60,0.30), transparent)'
    : 'radial-gradient(closest-side, rgba(70,125,255,0.26), transparent)';
  const airSize = 760 * s + 260;
  const poolWidth = (560 * s + 80) * 2;

  return (
    <div key="poster" className={fadeIn} aria-hidden="true" style={{ zIndex: 0 }}>
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(180deg, #0d1018 0%, #08090d 70%, #060609 100%)' }}
      />
      <div className="absolute top-0 left-0" style={anchor}>
        <div
          className="absolute"
          style={{
            width: airSize * 2,
            height: airSize * 2,
            left: -airSize,
            top: -120 * s - airSize,
            background: air,
            transition: 'background 1.2s ease',
          }}
        />
      </div>
      <svg
        className="absolute inset-0"
        width={width}
        height={height}
        style={maskStyle}
        aria-hidden="true"
      >
        <defs>
          <pattern
            id="hall-ashlar"
            patternUnits="userSpaceOnUse"
            width={course}
            height={block * 2}
            y={floorY % (block * 2)}
          >
            <path
              d={`M0 0.5 H${course} M0 ${block + 0.5} H${course} M0.5 0 V${block} M${course / 2 + 0.5} ${block} V${block * 2}`}
              fill="none"
              stroke={warm ? 'rgba(235,190,150,0.10)' : 'rgba(160,185,235,0.11)'}
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width={width} height={Math.max(0, floorY)} fill="url(#hall-ashlar)" />
        <g style={{ ...glide, transform: `translate(${rimX}px, ${rimY}px)` }}>
          <Arch x={-330 * s - 60} s={s} warm={warm} />
          <Arch x={330 * s + 60} s={s} warm={warm} />
        </g>
      </svg>
      <div
        className="absolute right-0 left-0"
        style={{
          top: floorY,
          bottom: 0,
          background: 'rgba(4,4,6,0.55)',
          transition: 'top 900ms cubic-bezier(.22,.7,.2,1)',
        }}
      />
      <div className="absolute top-0 left-0" style={anchor}>
        <div
          className="absolute"
          style={{
            width: poolWidth,
            height: poolWidth * 0.2,
            left: -poolWidth / 2,
            top: 582 * s + 18 * s - poolWidth * 0.1,
            background: pool,
            transition: 'background 1.2s ease',
          }}
        />
      </div>
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(ellipse at ${rimX}px ${rimY}px, transparent 35%, rgba(3,3,3,0.78) 100%)`,
        }}
      />
    </div>
  );
};
