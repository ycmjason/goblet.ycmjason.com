import { describe, expect, it } from 'vitest';
import { createQualityGovernor, edgeSamplesFor, pixelRatioFor, qualityTiers } from './quality';

const feed = (
  governor: ReturnType<typeof createQualityGovernor>,
  frameMs: number,
  frames: number,
): number => {
  let tier = 0;
  for (let i = 0; i < frames; i += 1) {
    tier = governor.sample(frameMs);
  }
  return tier;
};

const options = { tierCount: 4, budgetMs: 20, windowFrames: 10, settleFrames: 5, strikes: 2 };

describe('qualityTiers', () => {
  it('never raises the resolution or restores bloom on the way down', () => {
    for (const compact of [false, true]) {
      const tiers = qualityTiers(compact);
      tiers.slice(1).forEach((tier, i) => {
        const better = tiers[i];
        expect(better).toBeDefined();
        expect(tier.maxPixelRatio).toBeLessThanOrEqual(better?.maxPixelRatio ?? 0);
        expect(tier.maxPixels).toBeLessThanOrEqual(better?.maxPixels ?? 0);
        expect(tier.coarseScreenSamples).toBeLessThanOrEqual(better?.coarseScreenSamples ?? 0);
        expect(Number(tier.bloom)).toBeLessThanOrEqual(Number(better?.bloom ?? false));
      });
    }
  });
});

describe('pixelRatioFor', () => {
  const [best] = qualityTiers(false);
  if (best === undefined) {
    throw new Error('expected at least one quality tier');
  }

  it('renders a laptop viewport at the full device pixel ratio', () => {
    expect(pixelRatioFor(best, 1440, 900, 2)).toBe(2);
    expect(pixelRatioFor(best, 1440, 900, 1)).toBe(1);
  });

  it('never exceeds the tier pixel ratio, however dense the screen', () => {
    expect(pixelRatioFor(best, 390, 844, 3)).toBe(best.maxPixelRatio);
  });

  it('holds the drawing buffer within the tier pixel budget on very large displays', () => {
    for (const [width, height] of [
      [1920, 1080],
      [2560, 1440],
      [3840, 2160],
    ] as const) {
      const ratio = pixelRatioFor(best, width, height, 2);
      expect(ratio).toBeLessThan(2);
      expect(width * height * ratio * ratio).toBeLessThanOrEqual(best.maxPixels * 1.0001);
    }
  });
});

describe('the step-down ladder', () => {
  const megapixels = (compact: boolean, width: number, height: number, devicePixelRatio: number) =>
    qualityTiers(compact).map(tier => {
      const ratio = pixelRatioFor(tier, width, height, devicePixelRatio);
      return (width * height * ratio * ratio) / 1_000_000;
    });

  it('sheds pixels on a dense laptop screen and on a phone', () => {
    for (const pixels of [megapixels(false, 1440, 900, 2), megapixels(true, 390, 844, 3)]) {
      const [best, , , last] = pixels;
      expect(last).toBeLessThan((best ?? 0) * 0.4);
    }
  });

  it('renders a large coarse screen below its own resolution rather than leave it no way down', () => {
    const [best, , , last] = megapixels(false, 1920, 1080, 1);
    expect(best).toBeCloseTo(2.0736);
    expect(last).toBeLessThan((best ?? 0) * 0.5);
  });
});

describe('edgeSamplesFor', () => {
  const [best, next] = qualityTiers(false);
  if (best === undefined || next === undefined) {
    throw new Error('expected at least two quality tiers');
  }

  it('spends four samples only on a coarse screen at the best tier', () => {
    expect(edgeSamplesFor(best, 1)).toBe(4);
    expect(edgeSamplesFor(next, 1)).toBe(2);
  });

  it('drops to two samples once the screen is dense enough to hide the difference', () => {
    expect(edgeSamplesFor(best, 1.5)).toBe(2);
    expect(edgeSamplesFor(best, 2)).toBe(2);
  });
});

describe('createQualityGovernor', () => {
  it('holds the best tier while frames fit the budget', () => {
    expect(feed(createQualityGovernor(options), 16, 500)).toBe(0);
  });

  it('ignores the settling frames while shaders compile', () => {
    expect(feed(createQualityGovernor(options), 200, 5)).toBe(0);
  });

  it('steps down only after consecutive slow windows', () => {
    const governor = createQualityGovernor(options);
    expect(feed(governor, 30, 5 + 10)).toBe(0);
    expect(feed(governor, 30, 10)).toBe(1);
  });

  it('forgives a single slow window', () => {
    const governor = createQualityGovernor(options);
    feed(governor, 30, 5 + 10);
    feed(governor, 16, 10);
    expect(feed(governor, 30, 10)).toBe(0);
  });

  it('steps down at once when a window is far over budget', () => {
    expect(feed(createQualityGovernor(options), 60, 5 + 10)).toBe(1);
  });

  it('settles again after each step, and stops at the last tier', () => {
    const governor = createQualityGovernor(options);
    expect(feed(governor, 30, 5 + 20)).toBe(1);
    expect(feed(governor, 30, 5 + 19)).toBe(1);
    expect(feed(governor, 30, 1)).toBe(2);
    expect(feed(governor, 30, 1000)).toBe(3);
  });

  it('treats a stalled frame as a background tab, not a slow GPU', () => {
    const governor = createQualityGovernor(options);
    expect(feed(governor, 5000, 500)).toBe(0);
  });
});
