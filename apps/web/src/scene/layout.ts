/**
 * Shared Great Hall framing, in CSS pixels. Both renderers (the lazy Three.js engine and the static
 * SVG fallback) place the Goblet's rim exactly where this says, so the folded paper, the 3D lane,
 * and the visible mouth of the Goblet always agree.
 */

export type HallStage = 'arrival' | 'form' | 'folding' | 'throw' | 'burning' | 'receipt';

export type HallLayout = {
  /** Rim centre, CSS px from the viewport's top-left. */
  readonly rimX: number;
  readonly rimY: number;
  /** Pixels per sketch unit (the rim's half-width is `100 * scale` px). */
  readonly scale: number;
};

/** Below this width the hall stacks into the single-column mobile layout. */
export const DESKTOP_MIN_WIDTH = 900;

/** Sketch units from the rim centre down to the floor line under the pedestal. */
export const RIM_TO_FLOOR_UNITS = 582;

/** The rim's half-width and the half-height of its visible ellipse, in sketch units. */
export const RIM_HALF_WIDTH_UNITS = 100;
export const RIM_HALF_DEPTH_UNITS = 22;

/** Aspect ratio (height / width) of the quarter-folded parchment note (`180 x 214`). */
export const FOLDED_PAPER_RATIO = 214 / 180;

/** Resting CSS width of the quarter-folded application paper. */
export const foldedPaperWidth = (width: number, height: number): number => {
  if (width >= DESKTOP_MIN_WIDTH) {
    return Math.round(clamp(Math.min(height * 0.165, width * 0.12), 116, 150));
  }
  return Math.round(clamp(Math.min(118, height * 0.142, width * 0.31), 88, 118));
};

/** The desktop lockup and whisper line occupy roughly this top-left box (CSS px). */
const LOCKUP_RIGHT = 410;
const LOCKUP_BOTTOM = 175;
/** Flame and pedestal extents in sketch units, for keeping the Goblet clear of other chrome. */
const FLAME_HALF_WIDTH_UNITS = 110;
const FLAME_HEIGHT_UNITS = 290;
const PEDESTAL_HALF_WIDTH_UNITS = 196;

/** Gap between the open sheet and the right edge of the viewport on desktop. */
export const SHEET_MARGIN = 32;

/** The open application's width on desktop: 616px in the reference, narrower on small laptops. */
export const desktopSheetWidth = (width: number): number => clamp(width - 560, 480, 616);

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const isTossLane = (stage: HallStage): boolean =>
  stage === 'folding' || stage === 'throw' || stage === 'burning';

export const computeHallLayout = (width: number, height: number, stage: HallStage): HallLayout => {
  if (width >= DESKTOP_MIN_WIDTH) {
    if (stage === 'arrival') {
      const scale = clamp(Math.min(height / 900, width / 1440) * 0.7, 0.46, 0.9);
      return { rimX: width / 2, rimY: height * 0.37, scale };
    }
    if (isTossLane(stage)) {
      const scale = clamp(Math.min(height / 900, width / 1440) * 0.56, 0.38, 0.72);
      return { rimX: width / 2, rimY: height * 0.32, scale };
    }
    const scale = clamp(Math.min(height / 900, width / 1440) * 0.84, 0.5, 1.05);
    // Anchor the Goblet in the left column beside the open sheet, clear of the lockup.
    const column = width - desktopSheetWidth(width) - SHEET_MARGIN;
    const rightmost = column - PEDESTAL_HALF_WIDTH_UNITS * scale - 12;
    const rimX = Math.min(
      Math.max(column * 0.59, LOCKUP_RIGHT + FLAME_HALF_WIDTH_UNITS * scale),
      rightmost,
    );
    if (rimX - FLAME_HALF_WIDTH_UNITS * scale >= LOCKUP_RIGHT) {
      return { rimX, rimY: height * 0.367, scale };
    }
    // Too narrow to sit beside the lockup: drop the flame's tip below it instead.
    const lowered = Math.min(
      scale,
      (height - 30 - LOCKUP_BOTTOM) / (RIM_TO_FLOOR_UNITS + FLAME_HEIGHT_UNITS),
    );
    return {
      rimX,
      rimY: Math.max(height * 0.367, LOCKUP_BOTTOM + FLAME_HEIGHT_UNITS * lowered),
      scale: lowered,
    };
  }
  if (isTossLane(stage)) {
    const scale = clamp(Math.min(width / 375, height / 812) * 0.42, 0.28, 0.56);
    return { rimX: width / 2, rimY: height * 0.305, scale };
  }
  const scale = clamp(Math.min(width / 375, height / 812) * 0.5, 0.35, 0.7);
  return { rimX: width / 2, rimY: height * 0.425, scale };
};

/** Where the folded application rests dead-centre at the bottom of the toss lane (CSS px). */
export const computeRestPoint = (width: number, height: number): { x: number; y: number } => {
  const paperH = foldedPaperWidth(width, height) * FOLDED_PAPER_RATIO;
  if (width >= DESKTOP_MIN_WIDTH) {
    return { x: width / 2, y: height - Math.max(122, paperH * 0.5 + 56) };
  }
  return { x: width / 2, y: height - Math.max(152, paperH * 0.5 + 98) };
};
