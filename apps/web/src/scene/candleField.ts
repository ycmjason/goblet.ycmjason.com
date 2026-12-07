/**
 * Where the floating candles hang: pure and deterministic, so every visit lights the same hall
 * and the constraints below can be tested without a GPU.
 *
 * The candles gather in three loose clusters high in the hall, each cluster the motive for one
 * warm light. They keep clear of the column of air above the Goblet (the flame, and the arc of a
 * thrown application), of the wedge the visitor aims down, and of the wedge straight behind the
 * Goblet, so that on arrival nothing hangs between the eye and the cup or behind the flame and
 * the title above it.
 */
import { seeded } from './random';

export type Candle = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Size multiplier, `0.8..1.3`. */
  readonly scale: number;
  /** Per-candle phase for bob and flicker, `0..1`. */
  readonly phase: number;
  /** `0` for the candle nearest the Goblet, `1` for the farthest: the order they wake in. */
  readonly rank: number;
};

export type CandleCluster = {
  /** Radians from the visitor's side of the hall (`+z`), positive towards `+x`. */
  readonly azimuth: number;
  readonly radius: number;
  readonly height: number;
};

export const CANDLE_CLUSTERS: readonly CandleCluster[] = [
  { azimuth: (154 * Math.PI) / 180, radius: 12.4, height: 9.8 },
  { azimuth: (-150 * Math.PI) / 180, radius: 13.0, height: 10.4 },
  { azimuth: (56 * Math.PI) / 180, radius: 12.6, height: 10.0 },
];

export const CANDLE_MIN_RADIUS = 8;
export const CANDLE_MAX_RADIUS = 17.5;
export const CANDLE_MIN_HEIGHT = 7.6;
export const CANDLE_MAX_HEIGHT = 13.2;
/** Half-angle of the clear wedge in front of the Goblet, down which applications are thrown. */
export const CANDLE_LANE_HALF_ANGLE = (30 * Math.PI) / 180;
/** Half-angle of the clear wedge directly behind the Goblet, as seen on arrival. */
export const CANDLE_BACKDROP_HALF_ANGLE = (11 * Math.PI) / 180;
export const CANDLE_MIN_SPACING = 0.85;

const CLUSTERED_SHARE = 0.72;
const MAX_ATTEMPTS_PER_CANDLE = 60;

/** A cheap, roughly normal variate in about `-1..1` (the mean of three uniforms). */
const bell = (random: () => number): number => (random() + random() + random()) / 1.5 - 1;

export const candleAzimuth = (candle: { readonly x: number; readonly z: number }): number =>
  Math.atan2(candle.x, candle.z);

const isClear = (x: number, y: number, z: number, placed: readonly Candle[]): boolean => {
  const radius = Math.hypot(x, z);
  if (radius < CANDLE_MIN_RADIUS || radius > CANDLE_MAX_RADIUS) {
    return false;
  }
  if (y < CANDLE_MIN_HEIGHT || y > CANDLE_MAX_HEIGHT) {
    return false;
  }
  const azimuth = Math.abs(Math.atan2(x, z));
  if (azimuth < CANDLE_LANE_HALF_ANGLE || azimuth > Math.PI - CANDLE_BACKDROP_HALF_ANGLE) {
    return false;
  }
  return placed.every(
    other => Math.hypot(other.x - x, other.y - y, other.z - z) >= CANDLE_MIN_SPACING,
  );
};

/** Lays out up to `count` candles (fewer only if the hall is too crowded to place them all). */
export const layoutCandles = (count: number, seed = 4107): readonly Candle[] => {
  const random = seeded(seed);
  const placed: Candle[] = [];
  for (let i = 0; i < count; i += 1) {
    const cluster =
      random() < CLUSTERED_SHARE ? CANDLE_CLUSTERS[i % CANDLE_CLUSTERS.length] : undefined;
    for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_CANDLE; attempt += 1) {
      const azimuth =
        cluster === undefined ? random() * Math.PI * 2 : cluster.azimuth + bell(random) * 0.62;
      const radius =
        cluster === undefined
          ? CANDLE_MIN_RADIUS + random() * (CANDLE_MAX_RADIUS - CANDLE_MIN_RADIUS)
          : cluster.radius + bell(random) * 4.2;
      const y =
        cluster === undefined
          ? CANDLE_MIN_HEIGHT + random() * (CANDLE_MAX_HEIGHT - CANDLE_MIN_HEIGHT)
          : cluster.height + bell(random) * 2.3;
      const x = Math.sin(azimuth) * radius;
      const z = Math.cos(azimuth) * radius;
      if (isClear(x, y, z, placed)) {
        placed.push({ x, y, z, scale: 0.8 + random() * 0.5, phase: random(), rank: 0 });
        break;
      }
    }
  }
  const span = CANDLE_MAX_RADIUS - CANDLE_MIN_RADIUS;
  return placed.map(candle => ({
    ...candle,
    rank: Math.min(1, Math.max(0, (Math.hypot(candle.x, candle.z) - CANDLE_MIN_RADIUS) / span)),
  }));
};
