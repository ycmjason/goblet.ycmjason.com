/**
 * Keeps the hall smooth on slower GPUs: watches frame times and, when the hall cannot hold its
 * frame budget, steps down a quality tier (never back up, so it cannot oscillate). Pure, so the
 * stepping rules are tested without a GPU.
 */

export type QualityTier = {
  /** Upper bound on the device pixel ratio the hall renders at. */
  readonly maxPixelRatio: number;
  /**
   * Upper bound on the drawing buffer, in device pixels. The multisampled HDR buffers grow with
   * it, so this is what keeps a 4K or 5K display from costing several times a laptop's memory.
   * The last tiers set it low enough to render a large, coarse screen below its own resolution:
   * a pixel ratio cap alone would leave such a screen nothing to step down to.
   */
  readonly maxPixels: number;
  readonly bloom: boolean;
  /**
   * Edge samples for the scene buffer on a screen too coarse to hide aliasing by itself. Four
   * samples of a half-float buffer are the single dearest thing in the frame, so only the best
   * tier spends them, and only where they show.
   */
  readonly coarseScreenSamples: number;
};

/** Best first. Narrow (phone) viewports start from a slightly lower pixel ratio. */
export const qualityTiers = (compact: boolean): readonly QualityTier[] => [
  { maxPixelRatio: compact ? 1.75 : 2, maxPixels: 5_600_000, bloom: true, coarseScreenSamples: 4 },
  { maxPixelRatio: compact ? 1.3 : 1.5, maxPixels: 3_200_000, bloom: true, coarseScreenSamples: 2 },
  { maxPixelRatio: 1, maxPixels: 1_600_000, bloom: true, coarseScreenSamples: 2 },
  { maxPixelRatio: 1, maxPixels: 1_000_000, bloom: false, coarseScreenSamples: 2 },
];

/** At this pixel ratio and above, two edge samples are indistinguishable from four. */
const DENSE_SCREEN_PIXEL_RATIO = 1.5;

/** How many edge samples (MSAA) the scene buffer needs at the pixel ratio it is rendered at. */
export const edgeSamplesFor = (tier: QualityTier, pixelRatio: number): number =>
  pixelRatio >= DENSE_SCREEN_PIXEL_RATIO ? 2 : tier.coarseScreenSamples;

/** The pixel ratio to render a `width x height` (CSS px) viewport at within a tier's bounds. */
export const pixelRatioFor = (
  tier: QualityTier,
  width: number,
  height: number,
  devicePixelRatio: number,
): number =>
  Math.min(
    devicePixelRatio,
    tier.maxPixelRatio,
    Math.sqrt(tier.maxPixels / Math.max(1, width * height)),
  );

export type GovernorOptions = {
  readonly tierCount: number;
  /** Average frame time, in ms, above which a window counts as too slow. */
  readonly budgetMs?: number;
  /** Frames averaged per window. */
  readonly windowFrames?: number;
  /** Frames ignored at the start and after every step, while shaders compile and buffers resize. */
  readonly settleFrames?: number;
  /** Consecutive slow windows needed before stepping down. */
  readonly strikes?: number;
};

export type QualityGovernor = {
  /** Feeds one frame's duration; returns the tier index to render at. */
  readonly sample: (frameMs: number) => number;
};

/** Frames longer than this are a stall (a background tab, a debugger), not a slow GPU. */
const STALL_MS = 250;
/** A window this many times over budget is not a blip: step down without waiting for another. */
const FAR_OVER_BUDGET = 1.7;

export const createQualityGovernor = ({
  tierCount,
  budgetMs = 23,
  windowFrames = 60,
  settleFrames = 80,
  strikes = 2,
}: GovernorOptions): QualityGovernor => {
  let tier = 0;
  let settling = settleFrames;
  let frames = 0;
  let total = 0;
  let slowWindows = 0;

  return {
    sample: frameMs => {
      if (tier >= tierCount - 1 || frameMs > STALL_MS) {
        return tier;
      }
      if (settling > 0) {
        settling -= 1;
        return tier;
      }
      frames += 1;
      total += frameMs;
      if (frames < windowFrames) {
        return tier;
      }
      const average = total / frames;
      frames = 0;
      total = 0;
      if (average <= budgetMs) {
        slowWindows = 0;
        return tier;
      }
      slowWindows += average > budgetMs * FAR_OVER_BUDGET ? strikes : 1;
      if (slowWindows >= strikes) {
        tier += 1;
        slowWindows = 0;
        settling = settleFrames;
      }
      return tier;
    },
  };
};
