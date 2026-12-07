import { describe, expect, it } from 'vitest';
import {
  CANDLE_BACKDROP_HALF_ANGLE,
  CANDLE_LANE_HALF_ANGLE,
  CANDLE_MAX_HEIGHT,
  CANDLE_MAX_RADIUS,
  CANDLE_MIN_HEIGHT,
  CANDLE_MIN_RADIUS,
  CANDLE_MIN_SPACING,
  candleAzimuth,
  layoutCandles,
} from './candleField';

describe('layoutCandles', () => {
  const candles = layoutCandles(64);

  it('places every candle it was asked for', () => {
    expect(candles).toHaveLength(64);
    expect(layoutCandles(36)).toHaveLength(36);
  });

  it('is deterministic, so every visit lights the same hall', () => {
    expect(layoutCandles(64)).toEqual(candles);
    expect(layoutCandles(64, 9)).not.toEqual(candles);
  });

  it('keeps the air above the Goblet clear and stays inside the hall', () => {
    for (const candle of candles) {
      const radius = Math.hypot(candle.x, candle.z);
      expect(radius).toBeGreaterThanOrEqual(CANDLE_MIN_RADIUS);
      expect(radius).toBeLessThanOrEqual(CANDLE_MAX_RADIUS);
      expect(candle.y).toBeGreaterThanOrEqual(CANDLE_MIN_HEIGHT);
      expect(candle.y).toBeLessThanOrEqual(CANDLE_MAX_HEIGHT);
    }
  });

  it('never hangs a candle in the lane an application is thrown down', () => {
    for (const candle of candles) {
      expect(Math.abs(candleAzimuth(candle))).toBeGreaterThanOrEqual(CANDLE_LANE_HALF_ANGLE);
    }
  });

  it('keeps the backdrop behind the flame and the title clear on arrival', () => {
    for (const candle of candles) {
      expect(Math.abs(candleAzimuth(candle))).toBeLessThanOrEqual(
        Math.PI - CANDLE_BACKDROP_HALF_ANGLE,
      );
    }
  });

  it('never lets two candles touch', () => {
    candles.forEach((a, i) => {
      for (const b of candles.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThanOrEqual(
          CANDLE_MIN_SPACING,
        );
      }
    });
  });

  it('ranks candles by distance, so they wake outwards from the Goblet', () => {
    const byRank = [...candles].sort((a, b) => a.rank - b.rank);
    const byRadius = [...candles].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    expect(byRank).toEqual(byRadius);
    for (const candle of candles) {
      expect(candle.rank).toBeGreaterThanOrEqual(0);
      expect(candle.rank).toBeLessThanOrEqual(1);
    }
  });
});
