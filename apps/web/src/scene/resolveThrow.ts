/**
 * Pure, scripted throw physics for Stage 2. Everything works in screen-space CSS pixels.
 *
 * The same `computeAimArc` drives the dotted gold aiming preview, the flight path, and the hit
 * test, so the arc the visitor sees never lies: if the preview ends in the Goblet's mouth, the
 * throw lands.
 */
import { MISS_LINES } from '../copy';

export type Vec2 = { readonly x: number; readonly y: number };

export type RimTarget = {
  /** Rim centre. */
  readonly x: number;
  readonly y: number;
  /** Horizontal acceptance radius (the rim's visible half-width). */
  readonly halfWidth: number;
  /** Vertical acceptance radius (how far above/below the rim a falling parcel still drops in). */
  readonly halfDepth: number;
};

export type ThrowVector = {
  /** Where the parcel leaves from (its resting centre). */
  readonly start: Vec2;
  /** Pointer displacement since the grab, plus any flick momentum (see `aimFromGesture`). */
  readonly aim: Vec2;
  readonly target: RimTarget;
};

export type ThrowKind = 'hit' | 'miss-short' | 'miss-left' | 'miss-right' | 'miss-far';

export type AimArc = {
  readonly start: Vec2;
  /** Quadratic Bézier control point. */
  readonly control: Vec2;
  readonly end: Vec2;
  /** True when the end point was drawn into the mouth (normal hit or mercy lock). */
  readonly locked: boolean;
};

export type ThrowOutcome = {
  readonly kind: ThrowKind;
  readonly arc: AimArc;
  /** A near miss that clipped the stone lip. */
  readonly grazed: boolean;
};

/** Each pixel of aim carries the parcel this many pixels along the floor of the hall. */
export const THROW_POWER = 2.8;
/** How many milliseconds of release velocity count towards the aim (the flick). */
export const FLICK_MS = 70;
/** Gestures shorter than this are treated as a fumble, not a throw. */
export const MIN_AIM_PX = 14;
/** From this many consecutive misses, any reasonable forward cast drops in. */
export const GUARANTEED_HIT_AFTER = 3;

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const length = (a: Vec2): number => Math.hypot(a.x, a.y);

/** Rim tolerance multiplier: generous, and widening with every consecutive miss. */
export const rimTolerance = (missCount: number): number =>
  1 + 0.3 * Math.min(Math.max(missCount, 0), GUARANTEED_HIT_AFTER - 1);

/** Normalised elliptical distance from the rim centre (`<= 1` is inside the mouth). */
export const rimDistance = (point: Vec2, target: RimTarget, tolerance: number): number => {
  const nx = (point.x - target.x) / (target.halfWidth * tolerance);
  const ny = (point.y - target.y) / (target.halfDepth * tolerance);
  return Math.hypot(nx, ny);
};

export const isInsideRim = (point: Vec2, target: RimTarget, tolerance: number): boolean =>
  rimDistance(point, target, tolerance) <= 1;

/** The aim that lands dead centre: used for the resting preview and `Cast into the flame`. */
export const perfectAim = (start: Vec2, target: Vec2): Vec2 =>
  scale(sub(target, start), 1 / THROW_POWER);

/** Combines drag displacement and release velocity (px/ms) into one clamped aim vector. */
export const aimFromGesture = (drag: Vec2, velocity: Vec2, start: Vec2, target: Vec2): Vec2 => {
  const raw = add(drag, scale(velocity, FLICK_MS));
  const limit = (2.2 * length(sub(target, start))) / THROW_POWER;
  const size = length(raw);
  return size > limit && size > 0 ? scale(raw, limit / size) : raw;
};

/** A forward cast covers at least a fifth of the way towards the Goblet. */
export const isReasonableForwardCast = (start: Vec2, aim: Vec2, target: Vec2): boolean => {
  const toTarget = sub(target, start);
  const distance = length(toTarget);
  if (distance === 0) {
    return true;
  }
  const along = dot(scale(aim, THROW_POWER), scale(toTarget, 1 / distance));
  return along >= 0.2 * distance;
};

const controlFor = (start: Vec2, end: Vec2): Vec2 => {
  const span = length(sub(end, start));
  const lift = Math.min(420, Math.max(90, span * 0.42 + 60));
  const dx = end.x - start.x;
  // A near-vertical lob bows out sideways so it reads as a throw, not a lift.
  const bow = Math.abs(dx) < 140 ? (140 - Math.abs(dx)) * 0.7 * (dx >= 0 ? -1 : 1) : 0;
  return { x: start.x + dx * 0.42 + bow, y: Math.min(start.y, end.y) - lift };
};

/** Projects the parabolic flight for an aim; the single source of truth for preview and hit. */
export const computeAimArc = (start: Vec2, aim: Vec2, target: RimTarget, missCount = 0): AimArc => {
  const rawEnd = add(start, scale(aim, THROW_POWER));
  const shouldLock =
    isInsideRim(rawEnd, target, rimTolerance(missCount)) ||
    (missCount >= GUARANTEED_HIT_AFTER && isReasonableForwardCast(start, aim, target));
  const end = shouldLock ? { x: target.x, y: target.y } : rawEnd;
  return { start, control: controlFor(start, end), end, locked: shouldLock };
};

/** Point on the arc at `t` in `[0, 1]`. */
export const pointOnArc = (arc: AimArc, t: number): Vec2 => {
  const u = 1 - t;
  return {
    x: u * u * arc.start.x + 2 * u * t * arc.control.x + t * t * arc.end.x,
    y: u * u * arc.start.y + 2 * u * t * arc.control.y + t * t * arc.end.y,
  };
};

/** Unnormalised tangent of the arc at `t`. */
export const tangentOnArc = (arc: AimArc, t: number): Vec2 => ({
  x: 2 * (1 - t) * (arc.control.x - arc.start.x) + 2 * t * (arc.end.x - arc.control.x),
  y: 2 * (1 - t) * (arc.control.y - arc.start.y) + 2 * t * (arc.end.y - arc.control.y),
});

const classifyMiss = (arc: AimArc, target: RimTarget, tolerance: number): ThrowKind => {
  const toTarget = sub(target, arc.start);
  const distance = Math.max(length(toTarget), 1);
  const axis = scale(toTarget, 1 / distance);
  const travel = sub(arc.end, arc.start);
  const alongError = dot(travel, axis) - distance;
  const acrossError = travel.x * -axis.y + travel.y * axis.x;
  const reach = target.halfWidth * tolerance;
  if (Math.abs(alongError) / reach >= Math.abs(acrossError) / reach) {
    return alongError < 0 ? 'miss-short' : 'miss-far';
  }
  return arc.end.x < target.x ? 'miss-left' : 'miss-right';
};

export const resolveThrow = (input: ThrowVector, missCount: number): ThrowOutcome => {
  const arc = computeAimArc(input.start, input.aim, input.target, missCount);
  const tolerance = rimTolerance(missCount);
  if (arc.locked && isInsideRim(arc.end, input.target, tolerance)) {
    return { kind: 'hit', arc, grazed: false };
  }
  return {
    kind: classifyMiss(arc, input.target, tolerance),
    arc,
    grazed: rimDistance(arc.end, input.target, tolerance) < 1.45,
  };
};

export type MissLine = { readonly index: number; readonly line: string };

const SHORT_LINE = 0;
const OVER_LINE = 1;
const WIDE_LINE = 2;
const RIM_LINE = 3;
const GENERAL_LINES = [4, 5] as const;

const preferredLine = (outcome: ThrowOutcome | undefined): number | undefined => {
  if (outcome === undefined || outcome.kind === 'hit') {
    return undefined;
  }
  if (outcome.grazed) {
    return RIM_LINE;
  }
  switch (outcome.kind) {
    case 'miss-short':
      return SHORT_LINE;
    case 'miss-far':
      return OVER_LINE;
    case 'miss-left':
    case 'miss-right':
      return WIDE_LINE;
  }
};

/**
 * Picks one of the six dry miss lines: matched to the trajectory where known, and never the same
 * line twice in a row.
 */
export const pickMissLine = (
  missCount: number,
  previousIndex: number | undefined,
  outcome?: ThrowOutcome,
): MissLine => {
  const general = GENERAL_LINES[Math.abs(missCount) % GENERAL_LINES.length] ?? GENERAL_LINES[0];
  const candidates = [
    preferredLine(outcome),
    general,
    ...GENERAL_LINES,
    ...MISS_LINES.map((_, index) => index),
  ];
  const index =
    candidates.find(
      (candidate): candidate is number => candidate !== undefined && candidate !== previousIndex,
    ) ?? 0;
  return { index, line: MISS_LINES[index] ?? MISS_LINES[0] };
};
