/**
 * Pure, deterministic 3D ballistic throw physics for the Paper-Toss stage.
 * Zero `three` imports so tests and the 2D static fallback share the exact same trajectories.
 *
 * Every throw is evaluated honestly against one fixed, fair rim geometry — there is no mercy lock
 * and no progressive rim widening across retries.
 */
import { DIRECTIONAL_TAGS, MISS_GRILL_TIERS } from '../copy';

export type Vec2 = { readonly x: number; readonly y: number };
export type Vec3 = { readonly x: number; readonly y: number; readonly z: number };

export type GestureSample = { readonly x: number; readonly y: number; readonly t: number };

export type FlingGesture = {
  /** Total pointer displacement from `pointerdown` to release (CSS px; upward is negative `y`). */
  readonly drag: Vec2;
  /** Extracted release velocity (CSS px / ms; upward is negative `y`). */
  readonly velocity: Vec2;
  /** Current viewport height in CSS px for resolution-independent power scaling. */
  readonly viewportHeight: number;
};

export type ThrowKind = 'hit' | 'miss-short' | 'miss-left' | 'miss-right' | 'miss-far';

export type BallisticSegment = {
  readonly p0: Vec3;
  readonly v0: Vec3;
  readonly tStart: number;
  readonly tEnd: number;
};

export type ThrowTrajectory3D = {
  readonly kind: ThrowKind;
  readonly grazed: boolean;
  /** Primary airborne arc from release until rim crossing, rim graze, obstacle bounce, or floor. */
  readonly flight: BallisticSegment;
  /** Optional secondary segment: inside-bowl plunge on hit, rim ricochet, or front deflection. */
  readonly after: BallisticSegment | undefined;
  /** Seconds from launch when a hit enters the bowl mouth (or graze strikes the lip). */
  readonly eventTime: number;
  /** Total animation duration before resetting or settling (seconds). */
  readonly totalDuration: number;
  /** Point where the descending arc crossed the `y = WORLD_RIM_Y` plane, if it rose above it. */
  readonly rimPlaneCrossing: Vec3 | undefined;
  /** Angular spin velocity during primary flight (rad/s). */
  readonly spin: Vec3;
  /** Angular spin velocity after impact/ricochet (rad/s). */
  readonly afterSpin: Vec3;
  /** Normalised power value used for launch (`1.0` = dead centre sweet spot). */
  readonly power: number;
  /**
   * Honest distance outside the Goblet mouth in world units (`0` on hit).
   * Measured radially on the descending `y = WORLD_RIM_Y` crossing, or as a scaled minimum
   * 3D distance to the rim disc when a weak arc never reached rim height.
   */
  readonly missDistance: number;
};

export type TrajectorySample = {
  readonly pos: Vec3;
  readonly vel: Vec3;
  readonly rot: Vec3;
  readonly opacity: number;
  readonly plunged: boolean;
};

/** Goblet rim plane height in world units (matches `gobletEngine.ts`, floor is `y = 0`). */
export const WORLD_RIM_Y = 5.82;
export const WORLD_FLOOR_Y = 0.06;
/** Single fixed, fair rim acceptance radius (world units; visual lip radius is `1.0`). */
export const RIM_ACCEPT_RADIUS = 1.08;
/** Outer lip radius where a near miss clips and ricochets off the carved wood rim. */
export const RIM_GRAZE_RADIUS = 1.44;
/** Constant downward gravity acceleration (world units / s²). */
export const THROW_GRAVITY = 34;
/** Nominal time for a dead-centre throw to descend through the Goblet mouth (seconds). */
export const SWEET_FLIGHT_S = 0.82;
/** Default canonical launch position when no camera unprojection is available (fallback/tests). */
export const DEFAULT_LAUNCH_POS: Vec3 = { x: 0, y: 3.6, z: 10.6 };

/** Gestures weaker than both thresholds are treated as a gentle tap/fumble, not a throw. */
export const MIN_FLING_DRAG_PX = 16;
export const MIN_FLING_SPEED_PX_MS = 0.22;

const CUP_BASE_Y = 2.24;
const CUP_BODY_RADIUS = 0.94;
const PEDESTAL_BODY_RADIUS = 1.38;
const PLUNGE_DURATION_S = 0.16;
const MAX_MISS_DURATION_S = 1.38;
const MAX_VELOCITY_PX_MS = 8;
const VELOCITY_WINDOW_MS = 110;
const PEAK_LOOKBACK_MS = 130;
const PEAK_STALE_MS = 65;
const TWO_SAMPLE_MAX_GAP_MS = 240;

const ZERO_2: Vec2 = { x: 0, y: 0 };

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const clampSpeed = (vx: number, vy: number): Vec2 => {
  const speed = Math.hypot(vx, vy);
  if (speed === 0 || !Number.isFinite(speed)) {
    return ZERO_2;
  }
  if (speed <= MAX_VELOCITY_PX_MS) {
    return { x: vx, y: vy };
  }
  const k = MAX_VELOCITY_PX_MS / speed;
  return { x: vx * k, y: vy * k };
};

/**
 * Extracts release velocity (`px/ms`) from recorded pointer samples.
 *
 * Designed for fast desktop mouse flicks as well as mobile thumb swipes:
 * - Supports rapid 2-sample flicks (even when `pointerup` fires far outside the paper element).
 * - Protects against last-frame release deceleration right as the button lifts by blending with
 *   the peak recent upward stroke segment (only if it happened within `PEAK_STALE_MS` of release).
 * - Decays cleanly to zero if the visitor paused motionless before releasing.
 */
export const extractFlingVelocity = (samples: readonly GestureSample[]): Vec2 => {
  const count = samples.length;
  if (count < 2) {
    return ZERO_2;
  }
  const last = samples[count - 1];
  const prev = samples[count - 2];
  if (last === undefined || prev === undefined) {
    return ZERO_2;
  }

  let first: GestureSample | undefined;
  for (let i = 0; i < count - 1; i += 1) {
    const candidate = samples[i];
    if (candidate !== undefined && last.t - candidate.t <= VELOCITY_WINDOW_MS) {
      first = candidate;
      break;
    }
  }
  if (first === undefined) {
    if (last.t - prev.t > TWO_SAMPLE_MAX_GAP_MS) {
      return ZERO_2;
    }
    first = prev;
  }

  const windowDt = Math.max(2, last.t - first.t);
  const avgX = (last.x - first.x) / windowDt;
  const avgY = (last.y - first.y) / windowDt;

  // Check peak recent upward segment so a brief lift-off hesitation does not kill a crisp fling.
  let peakX = avgX;
  let peakY = avgY;
  for (let i = count - 1; i >= 1; i -= 1) {
    const b = samples[i];
    const a = samples[i - 1];
    if (b === undefined || a === undefined) {
      continue;
    }
    if (last.t - a.t > PEAK_LOOKBACK_MS) {
      break;
    }
    if (last.t - b.t > PEAK_STALE_MS) {
      continue;
    }
    const segDt = b.t - a.t;
    if (segDt < 2) {
      continue;
    }
    const sx = (b.x - a.x) / segDt;
    const sy = (b.y - a.y) / segDt;
    if (sy < peakY) {
      peakX = sx;
      peakY = sy;
    }
  }

  if (peakY < -0.2 && peakY < avgY * 1.15) {
    return clampSpeed(avgX * 0.55 + peakX * 0.45, avgY * 0.55 + peakY * 0.45);
  }
  return clampSpeed(avgX, avgY);
};

/** Returns whether a released drag represents an intentional upward toss attempt. */
export const isThrowGesture = (drag: Vec2, velocity: Vec2): boolean => {
  const dragDist = Math.hypot(drag.x, drag.y);
  const speed = Math.hypot(velocity.x, velocity.y);
  if (dragDist < MIN_FLING_DRAG_PX && speed < MIN_FLING_SPEED_PX_MS) {
    return false;
  }
  // Ignore gestures that moved strictly downward (e.g. cancelling by sliding off the bottom).
  return -drag.y >= 10 || -velocity.y >= 0.12;
};

/** Evaluates position along a ballistic segment at absolute flight time `t`. */
const evalSegmentPos = (seg: BallisticSegment, t: number): Vec3 => {
  const dt = Math.max(0, t - seg.tStart);
  return {
    x: seg.p0.x + seg.v0.x * dt,
    y: seg.p0.y + seg.v0.y * dt - 0.5 * THROW_GRAVITY * dt * dt,
    z: seg.p0.z + seg.v0.z * dt,
  };
};

const evalSegmentVel = (seg: BallisticSegment, t: number): Vec3 => {
  const dt = Math.max(0, t - seg.tStart);
  return {
    x: seg.v0.x,
    y: seg.v0.y - THROW_GRAVITY * dt,
    z: seg.v0.z,
  };
};

/** Time (> 0) when a parabola starting at `p0.y` with `v0.y` descends to `targetY`. */
const descendingTimeToY = (p0y: number, v0y: number, targetY: number): number | undefined => {
  const a = 0.5 * THROW_GRAVITY;
  const c = targetY - p0y;
  const disc = v0y * v0y - 4 * a * c;
  if (disc < 0) {
    return undefined;
  }
  const t = (v0y + Math.sqrt(disc)) / (2 * a);
  return t > 0 ? t : undefined;
};

/** Calibrated world-space velocity that lands dead-centre inside the Goblet mouth. */
export const sweetSpotVelocity = (start: Vec3 = DEFAULT_LAUNCH_POS): Vec3 => {
  const dz = Math.max(2, start.z);
  const dy = WORLD_RIM_Y - start.y;
  return {
    x: -start.x / SWEET_FLIGHT_S,
    y: (dy + 0.5 * THROW_GRAVITY * SWEET_FLIGHT_S * SWEET_FLIGHT_S) / SWEET_FLIGHT_S,
    z: -dz / SWEET_FLIGHT_S,
  };
};

/** Converts a normalised screen-space fling gesture into a 3D launch velocity and power ratio. */
export const velocityFromGesture = (
  gesture: FlingGesture,
  start: Vec3 = DEFAULT_LAUNCH_POS,
): { readonly velocity: Vec3; readonly power: number } => {
  const vh = Math.max(320, gesture.viewportHeight);
  const upSpeedVh = Math.max(0, -gesture.velocity.y * 1000) / vh;
  const upDragVh = Math.max(0, -gesture.drag.y) / vh;
  const rawPower = upSpeedVh * 0.38 + upDragVh * 1.05;
  const power = clamp(rawPower, 0.25, 1.85);

  const sweet = sweetSpotVelocity(start);
  const vz = sweet.z * (0.36 + 0.64 * power);
  const vy = sweet.y * (0.64 + 0.36 * power);

  const latSpeedVh = (gesture.velocity.x * 1000) / vh;
  const latDragVh = gesture.drag.x / vh;
  const effX = latSpeedVh * 0.4 + latDragVh * 0.95;
  const effUp = Math.max(0.28, upSpeedVh * 0.4 + upDragVh * 0.95);
  const ratio = clamp(effX / effUp, -1.35, 1.35);
  const vx = sweet.x * 0.25 + ratio * Math.abs(vz) * 0.42;

  return { velocity: { x: vx, y: vy, z: vz }, power };
};

const findFrontBodyImpact = (
  seg: BallisticSegment,
  maxT: number,
): { readonly t: number; readonly pos: Vec3; readonly normal: Vec2 } | undefined => {
  const steps = 48;
  for (let i = 1; i <= steps; i += 1) {
    const t = (maxT * i) / steps;
    const pos = evalSegmentPos(seg, t);
    if (pos.z <= 0 || pos.y >= WORLD_RIM_Y - 0.04 || pos.y <= WORLD_FLOOR_Y) {
      continue;
    }
    const radius = pos.y >= CUP_BASE_Y ? CUP_BODY_RADIUS : PEDESTAL_BODY_RADIUS;
    const dist = Math.hypot(pos.x, pos.z);
    if (dist <= radius) {
      const inv = dist > 1e-4 ? 1 / dist : 1;
      return {
        t,
        pos: { x: pos.x * inv * (radius + 0.06), y: pos.y, z: pos.z * inv * (radius + 0.06) },
        normal: { x: pos.x * inv, y: pos.z * inv },
      };
    }
  }
  return undefined;
};

const SUB_RIM_DISTANCE_SCALE = 1.32;

const minDistToRimDisc = (seg: BallisticSegment): number => {
  const steps = 48;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= steps; i += 1) {
    const t = seg.tStart + ((seg.tEnd - seg.tStart) * i) / steps;
    const pos = evalSegmentPos(seg, t);
    const radialExcess = Math.max(0, Math.hypot(pos.x, pos.z) - RIM_ACCEPT_RADIUS);
    const dist = Math.hypot(radialExcess, pos.y - WORLD_RIM_Y);
    if (dist < best) {
      best = dist;
    }
  }
  return Math.max(0.01, best * SUB_RIM_DISTANCE_SCALE);
};

const classifyMiss3D = (crossing: Vec3 | undefined, peakOrFloor: Vec3): ThrowKind => {
  const probe = crossing ?? peakOrFloor;
  if (Math.abs(probe.x) > Math.abs(probe.z) * 0.9 && Math.abs(probe.x) > RIM_ACCEPT_RADIUS * 0.72) {
    return probe.x < 0 ? 'miss-left' : 'miss-right';
  }
  return probe.z >= 0 ? 'miss-short' : 'miss-far';
};

/**
 * Simulates an honest 3D ballistic throw from `start` with initial world velocity `v0`.
 * Uses one fixed rim radius (`RIM_ACCEPT_RADIUS`) with zero retry-based assistance.
 */
export const simulateThrow3D = (start: Vec3, v0: Vec3, power = 1): ThrowTrajectory3D => {
  const rawFloorT = descendingTimeToY(start.y, v0.y, WORLD_FLOOR_Y) ?? 1.1;
  const tDesc = descendingTimeToY(start.y, v0.y, WORLD_RIM_Y);
  const fullFlight: BallisticSegment = { p0: start, v0, tStart: 0, tEnd: rawFloorT };
  const spin: Vec3 = {
    x: -7.5 - power * 3.2,
    y: clamp(v0.x * 0.7, -3.5, 3.5),
    z: clamp(-v0.x * 0.45, -2.5, 2.5),
  };

  if (tDesc !== undefined) {
    const crossing = evalSegmentPos(fullFlight, tDesc);
    const rimDist = Math.hypot(crossing.x, crossing.z);

    // 1. Clean hit inside the fixed mouth opening — plunge straight behind the front wooden rim!
    if (rimDist <= RIM_ACCEPT_RADIUS) {
      const vAtRim = evalSegmentVel(fullFlight, tDesc);
      const plungeVel: Vec3 = {
        x: vAtRim.x * 0.25 - crossing.x * 1.4,
        y: Math.min(-4.8, vAtRim.y * 0.55),
        z: vAtRim.z * 0.25 - crossing.z * 1.4,
      };
      const flight: BallisticSegment = { p0: start, v0, tStart: 0, tEnd: tDesc };
      const after: BallisticSegment = {
        p0: crossing,
        v0: plungeVel,
        tStart: tDesc,
        tEnd: tDesc + PLUNGE_DURATION_S,
      };
      return {
        kind: 'hit',
        grazed: false,
        flight,
        after,
        eventTime: tDesc,
        totalDuration: tDesc + PLUNGE_DURATION_S,
        rimPlaneCrossing: crossing,
        spin,
        afterSpin: { x: -4.5, y: 1.8, z: 1.2 },
        power,
        missDistance: 0,
      };
    }

    const crossingMissDistance = Math.max(0.01, rimDist - RIM_ACCEPT_RADIUS);

    // 2. Near miss grazing the carved rim lip — realistic outward ricochet bounce!
    if (rimDist <= RIM_GRAZE_RADIUS) {
      const nx = rimDist > 1e-4 ? crossing.x / rimDist : 0;
      const nz = rimDist > 1e-4 ? crossing.z / rimDist : 1;
      const bounceVel: Vec3 = {
        x: nx * 3.6 + v0.x * 0.22,
        y: 4.4,
        z: nz * 3.6 + v0.z * 0.12,
      };
      const bounceFloor = descendingTimeToY(crossing.y, bounceVel.y, WORLD_FLOOR_Y) ?? 0.65;
      const total = Math.min(tDesc + bounceFloor, tDesc + 0.58);
      return {
        kind: classifyMiss3D(crossing, crossing),
        grazed: true,
        flight: { p0: start, v0, tStart: 0, tEnd: tDesc },
        after: { p0: crossing, v0: bounceVel, tStart: tDesc, tEnd: total },
        eventTime: tDesc,
        totalDuration: total,
        rimPlaneCrossing: crossing,
        spin,
        afterSpin: { x: 11.5, y: nx * 8.2, z: -nz * 6.4 },
        power,
        missDistance: crossingMissDistance,
      };
    }

    // 3. Check if a short miss hits the front of the carved cup or stone pedestal.
    const frontHit = findFrontBodyImpact(fullFlight, Math.min(rawFloorT, MAX_MISS_DURATION_S));
    if (frontHit !== undefined) {
      const vImpact = evalSegmentVel(fullFlight, frontHit.t);
      const deflectVel: Vec3 = {
        x: frontHit.normal.x * 2.8 + vImpact.x * 0.18,
        y: Math.max(1.8, -vImpact.y * 0.18),
        z: frontHit.normal.y * 2.9,
      };
      const drop = descendingTimeToY(frontHit.pos.y, deflectVel.y, WORLD_FLOOR_Y) ?? 0.45;
      const total = Math.min(frontHit.t + drop, MAX_MISS_DURATION_S);
      return {
        kind: classifyMiss3D(crossing, frontHit.pos),
        grazed: false,
        flight: { p0: start, v0, tStart: 0, tEnd: frontHit.t },
        after: { p0: frontHit.pos, v0: deflectVel, tStart: frontHit.t, tEnd: total },
        eventTime: frontHit.t,
        totalDuration: total,
        rimPlaneCrossing: crossing,
        spin,
        afterSpin: { x: 9.2, y: 5.5, z: -4.8 },
        power,
        missDistance: crossingMissDistance,
      };
    }

    // 4. Clean wide or overshoot miss flying unimpeded to the stone floor.
    const total = Math.min(rawFloorT, MAX_MISS_DURATION_S);
    return {
      kind: classifyMiss3D(crossing, evalSegmentPos(fullFlight, total)),
      grazed: false,
      flight: { p0: start, v0, tStart: 0, tEnd: total },
      after: undefined,
      eventTime: tDesc,
      totalDuration: total,
      rimPlaneCrossing: crossing,
      spin,
      afterSpin: spin,
      power,
      missDistance: crossingMissDistance,
    };
  }

  const subRimMissDistance = minDistToRimDisc(fullFlight);

  // Never rose to rim height — weak short throw. Still check front cup/pedestal deflection.
  const frontHit = findFrontBodyImpact(fullFlight, Math.min(rawFloorT, MAX_MISS_DURATION_S));
  if (frontHit !== undefined) {
    const deflectVel: Vec3 = {
      x: frontHit.normal.x * 2.2 + v0.x * 0.15,
      y: 1.6,
      z: frontHit.normal.y * 2.4,
    };
    const drop = descendingTimeToY(frontHit.pos.y, deflectVel.y, WORLD_FLOOR_Y) ?? 0.42;
    const total = Math.min(frontHit.t + drop, MAX_MISS_DURATION_S);
    return {
      kind: classifyMiss3D(undefined, frontHit.pos),
      grazed: false,
      flight: { p0: start, v0, tStart: 0, tEnd: frontHit.t },
      after: { p0: frontHit.pos, v0: deflectVel, tStart: frontHit.t, tEnd: total },
      eventTime: frontHit.t,
      totalDuration: total,
      rimPlaneCrossing: undefined,
      spin,
      afterSpin: { x: 8.4, y: 4.1, z: -3.2 },
      power,
      missDistance: subRimMissDistance,
    };
  }

  const total = Math.min(rawFloorT, MAX_MISS_DURATION_S);
  const landed = evalSegmentPos(fullFlight, total);
  return {
    kind: classifyMiss3D(undefined, landed),
    grazed: false,
    flight: { p0: start, v0, tStart: 0, tEnd: total },
    after: undefined,
    eventTime: total,
    totalDuration: total,
    rimPlaneCrossing: undefined,
    spin,
    afterSpin: spin,
    power,
    missDistance: subRimMissDistance,
  };
};

/** Resolves a screen-space fling gesture into a 3D trajectory with zero retry manipulation. */
export const resolveThrow = (
  gesture: FlingGesture,
  start: Vec3 = DEFAULT_LAUNCH_POS,
): ThrowTrajectory3D => {
  const { velocity, power } = velocityFromGesture(gesture, start);
  return simulateThrow3D(start, velocity, power);
};

/** Calibrated dead-centre toss used solely when the visitor clicks `Cast into the flame`. */
export const perfectThrow = (start: Vec3 = DEFAULT_LAUNCH_POS): ThrowTrajectory3D =>
  simulateThrow3D(start, sweetSpotVelocity(start), 1);

/** Samples world position, velocity, flutter rotation, and fade opacity at time `t` (seconds). */
export const sampleTrajectory = (trajectory: ThrowTrajectory3D, t: number): TrajectorySample => {
  const clamped = clamp(t, 0, trajectory.totalDuration);
  const inAfter = trajectory.after !== undefined && clamped > trajectory.flight.tEnd;
  const seg = inAfter && trajectory.after !== undefined ? trajectory.after : trajectory.flight;
  const pos = evalSegmentPos(seg, clamped);
  const vel = evalSegmentVel(seg, clamped);

  const primaryT = Math.min(clamped, trajectory.flight.tEnd);
  const afterT = Math.max(0, clamped - trajectory.flight.tEnd);
  // Subtle aerodynamic paper flutter overlaid on smooth tumble.
  const flutter = Math.sin(clamped * 18) * 0.14;
  const rot: Vec3 = {
    x: 0.28 + trajectory.spin.x * primaryT + trajectory.afterSpin.x * afterT + flutter,
    y:
      trajectory.spin.y * primaryT + trajectory.afterSpin.y * afterT + Math.cos(clamped * 13) * 0.1,
    z: -0.044 + trajectory.spin.z * primaryT + trajectory.afterSpin.z * afterT,
  };

  let opacity = 1;
  if (trajectory.kind === 'hit' && inAfter) {
    const p = clamp(afterT / PLUNGE_DURATION_S, 0, 1);
    opacity = p > 0.35 ? 1 - (p - 0.35) / 0.65 : 1;
  } else if (trajectory.kind !== 'hit') {
    const fadeStart = Math.max(0.2, trajectory.totalDuration - 0.26);
    if (clamped > fadeStart) {
      opacity = 1 - clamp((clamped - fadeStart) / 0.26, 0, 1);
    }
  }

  return {
    pos: { x: pos.x, y: Math.max(WORLD_FLOOR_Y, pos.y), z: pos.z },
    vel,
    rot,
    opacity,
    plunged: trajectory.kind === 'hit' && inAfter,
  };
};

/**
 * Eleven upper distance bounds (world units) splitting reachable misses into 12 grill tiers.
 * Values above the final bound (`11.8`) map to Tier 12 (`INTO HOGSMEADE`).
 */
export const MISS_TIER_MAX_DIST = [
  0.25, 0.6, 1.15, 1.85, 2.65, 3.6, 4.7, 5.95, 7.4, 9.2, 11.8,
] as const;

/** Visual world-unit-to-metre scale for the HUD miss distance badge (`0.1m` graze -> `6.0m` shank). */
export const WORLD_TO_METRES = 0.35;

export type MissSeverity = 'close' | 'mid' | 'harsh' | 'brutal';

export type MissFeedback = {
  readonly key: string;
  readonly tier: number;
  readonly severity: MissSeverity;
  readonly rank: string;
  readonly directionTag: string;
  readonly distanceLabel: string;
  readonly line: string;
};

/** Maps a world-unit miss distance to its 1-based grill tier (`1..12`). */
export const tierForMissDistance = (distance: number): number => {
  if (!Number.isFinite(distance) || distance <= 0) {
    return 1;
  }
  for (let i = 0; i < MISS_TIER_MAX_DIST.length; i += 1) {
    const bound = MISS_TIER_MAX_DIST[i];
    if (bound !== undefined && distance <= bound) {
      return i + 1;
    }
  }
  return MISS_GRILL_TIERS.length;
};

export const severityForTier = (tier: number): MissSeverity => {
  if (tier <= 3) {
    return 'close';
  }
  if (tier <= 6) {
    return 'mid';
  }
  if (tier <= 9) {
    return 'harsh';
  }
  return 'brutal';
};

export const formatMissMetres = (distance: number): string => {
  const safe = Number.isFinite(distance) && distance > 0 ? distance : 0;
  const rounded = Math.max(0.1, Math.round(safe * WORLD_TO_METRES * 10) / 10);
  return `${rounded.toFixed(1)}m`;
};

const directionTagForOutcome = (outcome: ThrowTrajectory3D): string => {
  if (outcome.grazed) {
    return DIRECTIONAL_TAGS.grazed;
  }
  switch (outcome.kind) {
    case 'miss-short':
      return DIRECTIONAL_TAGS['miss-short'];
    case 'miss-far':
      return DIRECTIONAL_TAGS['miss-far'];
    case 'miss-left':
      return DIRECTIONAL_TAGS['miss-left'];
    case 'miss-right':
      return DIRECTIONAL_TAGS['miss-right'];
    case 'hit':
      return DIRECTIONAL_TAGS['miss-short'];
  }
};

/**
 * Picks the distance-calibrated grill tier, telemetry tag, and roast line for a missed throw,
 * alternating variants so two consecutive misses at the same tier never repeat verbatim.
 */
export const pickMissFeedback = (
  missCount: number,
  previousKey: string | undefined,
  outcome: ThrowTrajectory3D,
): MissFeedback => {
  const tier = tierForMissDistance(outcome.missDistance);
  const tierCopy = MISS_GRILL_TIERS[tier - 1] ?? MISS_GRILL_TIERS[0];
  const preferred = Math.abs(missCount) % tierCopy.lines.length;
  const variant =
    `${tier}-${preferred}` === previousKey ? (preferred + 1) % tierCopy.lines.length : preferred;
  const line = tierCopy.lines[variant] ?? tierCopy.lines[0];
  return {
    key: `${tier}-${variant}`,
    tier,
    severity: severityForTier(tier),
    rank: tierCopy.rank,
    directionTag: directionTagForOutcome(outcome),
    distanceLabel: formatMissMetres(outcome.missDistance),
    line,
  };
};
