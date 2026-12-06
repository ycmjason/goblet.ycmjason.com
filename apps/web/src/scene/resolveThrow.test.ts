import { describe, expect, it } from 'vitest';
import { MISS_LINES } from '../copy';
import {
  aimFromGesture,
  computeAimArc,
  GUARANTEED_HIT_AFTER,
  isInsideRim,
  perfectAim,
  pickMissLine,
  pointOnArc,
  type RimTarget,
  resolveThrow,
  rimTolerance,
  type Vec2,
} from './resolveThrow';

const start: Vec2 = { x: 470, y: 612 };
const target: RimTarget = { x: 840, y: 346, halfWidth: 84, halfDepth: 60 };
const perfect = perfectAim(start, target);
const scaled = (k: number): Vec2 => ({ x: perfect.x * k, y: perfect.y * k });

/** Deterministic PRNG so the parity sweep is reproducible. */
const mulberry32 = (seed: number) => {
  let state = seed;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

describe('resolveThrow', () => {
  it('lands a dead-centre throw', () => {
    const outcome = resolveThrow({ start, aim: perfect, target }, 0);
    expect(outcome.kind).toBe('hit');
    expect(outcome.arc.end).toEqual({ x: target.x, y: target.y });
    expect(pointOnArc(outcome.arc, 0)).toEqual(start);
  });

  it('falls short of a weak throw', () => {
    expect(resolveThrow({ start, aim: scaled(0.45), target }, 0).kind).toBe('miss-short');
  });

  it('sails over the top of a hard throw', () => {
    expect(resolveThrow({ start, aim: scaled(1.7), target }, 0).kind).toBe('miss-far');
  });

  it('goes wide to the left and right', () => {
    const left = resolveThrow({ start, aim: { x: perfect.x - 70, y: perfect.y - 40 }, target }, 0);
    const right = resolveThrow({ start, aim: { x: perfect.x + 70, y: perfect.y + 40 }, target }, 0);
    expect(left.kind).toBe('miss-left');
    expect(right.kind).toBe('miss-right');
  });

  it('keeps the projected arc endpoint in parity with the hit test', () => {
    const random = mulberry32(42);
    for (let i = 0; i < 2_000; i += 1) {
      const aim = { x: (random() - 0.3) * 320, y: (random() - 0.8) * 260 };
      const missCount = Math.floor(random() * 5);
      const arc = computeAimArc(start, aim, target, missCount);
      const outcome = resolveThrow({ start, aim, target }, missCount);
      expect(outcome.arc).toEqual(arc);
      expect(outcome.kind === 'hit').toBe(isInsideRim(arc.end, target, rimTolerance(missCount)));
    }
  });

  it('widens the rim tolerance on consecutive misses', () => {
    const aim = scaled(0.78);
    expect(resolveThrow({ start, aim, target }, 0).kind).not.toBe('hit');
    expect(rimTolerance(2)).toBeGreaterThan(rimTolerance(1));
    expect(rimTolerance(1)).toBeGreaterThan(rimTolerance(0));
  });

  it(`guarantees a hit for any forward cast from miss ${GUARANTEED_HIT_AFTER}`, () => {
    for (const k of [0.25, 0.5, 1.5, 2.1]) {
      expect(resolveThrow({ start, aim: scaled(k), target }, GUARANTEED_HIT_AFTER).kind).toBe(
        'hit',
      );
    }
    const wild = { x: perfect.x + 90, y: perfect.y + 30 };
    expect(resolveThrow({ start, aim: wild, target }, GUARANTEED_HIT_AFTER + 2).kind).toBe('hit');
  });

  it('still refuses a backwards fling, even after the mercy kicks in', () => {
    const backwards = scaled(-0.8);
    expect(resolveThrow({ start, aim: backwards, target }, GUARANTEED_HIT_AFTER).kind).not.toBe(
      'hit',
    );
  });

  it('clamps over-eager flicks', () => {
    const aim = aimFromGesture({ x: 10, y: -10 }, { x: 40, y: -40 }, start, target);
    const limit = Math.hypot(perfect.x, perfect.y) * 2.2;
    expect(Math.hypot(aim.x, aim.y)).toBeLessThanOrEqual(limit + 1e-9);
  });
});

describe('pickMissLine', () => {
  it('never repeats the previous line back to back', () => {
    const random = mulberry32(7);
    let previous: number | undefined;
    for (let missCount = 1; missCount < 400; missCount += 1) {
      const aim = { x: (random() - 0.3) * 320, y: (random() - 0.8) * 260 };
      const outcome = resolveThrow({ start, aim, target }, 0);
      const picked = pickMissLine(missCount, previous, outcome);
      expect(picked.index).not.toBe(previous);
      expect(picked.line).toBe(MISS_LINES[picked.index]);
      previous = picked.index;
    }
  });

  it('matches the trajectory where it can', () => {
    const short = resolveThrow({ start, aim: scaled(0.3), target }, 0);
    const over = resolveThrow({ start, aim: scaled(2), target }, 0);
    expect(pickMissLine(1, undefined, short).index).toBe(0);
    expect(pickMissLine(1, undefined, over).index).toBe(1);
  });

  it('rotates through the general lines without an outcome', () => {
    const first = pickMissLine(1, undefined);
    const second = pickMissLine(2, first.index);
    expect(first.index).not.toBe(second.index);
  });
});
