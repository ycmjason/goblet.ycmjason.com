import { describe, expect, it } from 'vitest';
import { MISS_LINES } from '../copy';
import {
  DEFAULT_LAUNCH_POS,
  extractFlingVelocity,
  isThrowGesture,
  perfectThrow,
  pickMissLine,
  RIM_ACCEPT_RADIUS,
  RIM_GRAZE_RADIUS,
  resolveThrow,
  sampleTrajectory,
  simulateThrow3D,
  sweetSpotVelocity,
  WORLD_RIM_Y,
} from './resolveThrow';

/** Deterministic PRNG for reproducible sweeps. */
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

describe('resolveThrow (honest 3D ballistic physics)', () => {
  it('lands a calibrated dead-centre toss inside the mouth and plunges down', () => {
    const result = perfectThrow(DEFAULT_LAUNCH_POS);
    expect(result.kind).toBe('hit');
    expect(result.grazed).toBe(false);
    expect(result.rimPlaneCrossing).toBeDefined();
    expect(
      Math.hypot(result.rimPlaneCrossing?.x ?? 99, result.rimPlaneCrossing?.z ?? 99),
    ).toBeLessThan(0.01);
    const start = sampleTrajectory(result, 0);
    expect(start.pos).toEqual(DEFAULT_LAUNCH_POS);
    expect(start.opacity).toBe(1);
    const plunged = sampleTrajectory(result, result.totalDuration);
    expect(plunged.plunged).toBe(true);
    expect(plunged.pos.y).toBeLessThan(WORLD_RIM_Y);
    expect(plunged.opacity).toBe(0);
  });

  it('lands a natural medium-firm upward desktop flick inside the rim', () => {
    const result = resolveThrow({
      drag: { x: 0, y: -220 },
      velocity: { x: 0, y: -1.75 },
      viewportHeight: 900,
    });
    expect(result.kind).toBe('hit');
  });

  it('falls short on a weak flick', () => {
    const result = resolveThrow({
      drag: { x: 0, y: -60 },
      velocity: { x: 0, y: -0.45 },
      viewportHeight: 900,
    });
    expect(result.kind).toBe('miss-short');
  });

  it('sails over and behind the flame on a hard fling', () => {
    const result = resolveThrow({
      drag: { x: 0, y: -620 },
      velocity: { x: 0, y: -4.2 },
      viewportHeight: 900,
    });
    expect(result.kind).toBe('miss-far');
    expect((result.rimPlaneCrossing?.z ?? 0) < -RIM_ACCEPT_RADIUS).toBe(true);
  });

  it('flies wide left and right matching the swipe angle', () => {
    const left = resolveThrow({
      drag: { x: -240, y: -220 },
      velocity: { x: -1.8, y: -1.7 },
      viewportHeight: 900,
    });
    const right = resolveThrow({
      drag: { x: 240, y: -220 },
      velocity: { x: 1.8, y: -1.7 },
      viewportHeight: 900,
    });
    expect(left.kind).toBe('miss-left');
    expect(right.kind).toBe('miss-right');
  });

  it('ricochets when grazing the rim edge between accept and graze radius', () => {
    const sweet = sweetSpotVelocity(DEFAULT_LAUNCH_POS);
    const grazeX = (RIM_ACCEPT_RADIUS + RIM_GRAZE_RADIUS) / 2 / 0.82;
    const grazed = simulateThrow3D(DEFAULT_LAUNCH_POS, { ...sweet, x: grazeX });
    expect(grazed.kind).toBe('miss-right');
    expect(grazed.grazed).toBe(true);
    expect(grazed.after).toBeDefined();
    expect((grazed.after?.v0.y ?? 0) > 0).toBe(true);
    expect((grazed.after?.v0.x ?? 0) > 0).toBe(true);
  });

  it('never forces a mercy hit or widens the rim across 20 consecutive misses', () => {
    const weak = { drag: { x: 0, y: -90 }, velocity: { x: 0, y: -0.7 }, viewportHeight: 900 };
    const wide = { drag: { x: 200, y: -220 }, velocity: { x: 1.5, y: -1.75 }, viewportHeight: 900 };
    const hard = { drag: { x: 0, y: -500 }, velocity: { x: 0, y: -3.5 }, viewportHeight: 900 };
    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect(resolveThrow(weak).kind).toBe('miss-short');
      expect(resolveThrow(wide).kind).toBe('miss-right');
      expect(resolveThrow(hard).kind).toBe('miss-far');
    }
  });

  it('matches the fixed rim acceptance radius across a deterministic sweep', () => {
    const random = mulberry32(99);
    const sweet = sweetSpotVelocity(DEFAULT_LAUNCH_POS);
    for (let i = 0; i < 1_000; i += 1) {
      const v0 = {
        x: (random() - 0.5) * 6,
        y: sweet.y * (0.65 + random() * 0.6),
        z: sweet.z * (0.45 + random() * 1.1),
      };
      const outcome = simulateThrow3D(DEFAULT_LAUNCH_POS, v0);
      const crossing = outcome.rimPlaneCrossing;
      const dist =
        crossing === undefined ? Number.POSITIVE_INFINITY : Math.hypot(crossing.x, crossing.z);
      expect(outcome.kind === 'hit').toBe(dist <= RIM_ACCEPT_RADIUS);
      expect(outcome.grazed).toBe(dist > RIM_ACCEPT_RADIUS && dist <= RIM_GRAZE_RADIUS);
    }
  });
});

describe('extractFlingVelocity & fast desktop mouse releases', () => {
  it('handles a rapid 2-sample flick ending far above the paper (including negative clientY)', () => {
    const velocity = extractFlingVelocity([
      { x: 720, y: 760, t: 100 },
      { x: 728, y: -40, t: 220 },
    ]);
    expect(velocity.y).toBeLessThan(-5);
    expect(isThrowGesture({ x: 8, y: -800 }, velocity)).toBe(true);
    const outcome = resolveThrow({ drag: { x: 8, y: -800 }, velocity, viewportHeight: 900 });
    expect(outcome.kind).toBe('miss-far');
  });

  it('handles ultra-fast 2-sample flicks under 8ms without zeroing out', () => {
    const velocity = extractFlingVelocity([
      { x: 720, y: 760, t: 100 },
      { x: 720, y: 740, t: 105 },
    ]);
    expect(velocity.y).toBe(-4);
    expect(isThrowGesture({ x: 0, y: -20 }, velocity)).toBe(true);
  });

  it('preserves flick momentum when the mouse briefly pauses at the exact lift-off frame', () => {
    const velocity = extractFlingVelocity([
      { x: 720, y: 760, t: 100 },
      { x: 720, y: 690, t: 120 },
      { x: 720, y: 590, t: 145 },
      { x: 720, y: 590, t: 160 },
    ]);
    // Peak segment was -4.0 px/ms, window avg was -2.83 px/ms; blended stays strong upward.
    expect(velocity.y).toBeLessThan(-3.1);
  });

  it('decays to zero after an intentional long hold before release', () => {
    const velocity = extractFlingVelocity([
      { x: 720, y: 760, t: 100 },
      { x: 720, y: 600, t: 160 },
      { x: 720, y: 600, t: 500 },
    ]);
    expect(velocity).toEqual({ x: 0, y: 0 });
  });

  it('ignores tiny taps and strictly downward drags', () => {
    expect(isThrowGesture({ x: 3, y: -4 }, { x: 0, y: -0.02 })).toBe(false);
    expect(isThrowGesture({ x: 4, y: 120 }, { x: 0, y: 1.2 })).toBe(false);
  });
});

describe('pickMissLine', () => {
  it('never repeats the previous line back to back', () => {
    const random = mulberry32(7);
    let previous: number | undefined;
    for (let missCount = 1; missCount < 400; missCount += 1) {
      const outcome = resolveThrow({
        drag: { x: (random() - 0.5) * 400, y: -random() * 500 },
        velocity: { x: (random() - 0.5) * 3, y: -random() * 4 },
        viewportHeight: 900,
      });
      const picked = pickMissLine(missCount, previous, outcome);
      expect(picked.index).not.toBe(previous);
      expect(picked.line).toBe(MISS_LINES[picked.index]);
      previous = picked.index;
    }
  });

  it('matches the trajectory where it can', () => {
    const short = resolveThrow({
      drag: { x: 0, y: -50 },
      velocity: { x: 0, y: -0.4 },
      viewportHeight: 900,
    });
    const over = resolveThrow({
      drag: { x: 0, y: -600 },
      velocity: { x: 0, y: -4.5 },
      viewportHeight: 900,
    });
    const sweet = sweetSpotVelocity(DEFAULT_LAUNCH_POS);
    const graze = simulateThrow3D(DEFAULT_LAUNCH_POS, {
      ...sweet,
      x: (RIM_ACCEPT_RADIUS + RIM_GRAZE_RADIUS) / 2 / 0.82,
    });
    expect(pickMissLine(1, undefined, short).index).toBe(0);
    expect(pickMissLine(1, undefined, over).index).toBe(1);
    expect(pickMissLine(1, undefined, graze).index).toBe(3);
  });
});
