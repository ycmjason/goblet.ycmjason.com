/**
 * The thrown application: a depth-occluded, quarter-folded sheet of cotton-rag paper that flies
 * the pre-solved ballistic path from `resolveThrow.ts` and catches the firelight as it nears the
 * Goblet's mouth.
 */
import { BoxGeometry, Color, Group, Mesh, MeshStandardMaterial } from 'three';
import { FOLDED_PAPER_RATIO } from './layout';
import { sampleTrajectory, type ThrowTrajectory3D, WORLD_RIM_Y } from './resolveThrow';
import type { BuildContext } from './sceneParts';

export const PAPER_WORLD_WIDTH = 0.88;
const PAPER_WORLD_HEIGHT = PAPER_WORLD_WIDTH * FOLDED_PAPER_RATIO;

const REST_GLOW = new Color(0.27, 0.22, 0.15);
const COLD_FIRE_GLOW = new Color(0.3, 0.5, 0.82);
const WARM_FIRE_GLOW = new Color(0.82, 0.5, 0.22);

type ActiveFlight = {
  readonly trajectory: ThrowTrajectory3D;
  readonly startedAt: number;
  readonly onHitRim: (() => void) | undefined;
  readonly onComplete: () => void;
  hitRimFired: boolean;
};

export type PaperFlightCallbacks = {
  readonly onHitRim?: () => void;
  readonly onComplete: () => void;
};

export type Paper = {
  readonly group: Group;
  readonly launch: (trajectory: ThrowTrajectory3D, callbacks: PaperFlightCallbacks) => void;
  readonly cancel: () => void;
  /** Advances the flight to `now` (a `performance.now()` timestamp). */
  readonly update: (now: number, burn: number) => void;
};

export const createPaper = ({ track, textures }: BuildContext): Paper => {
  const group = new Group();
  group.visible = false;
  // The paper carries a little light of its own, so it never vanishes against the dark hall.
  const face = track(
    new MeshStandardMaterial({
      color: 0xf4ece0,
      map: textures.paper ?? null,
      roughness: 0.94,
      metalness: 0.0,
      emissive: REST_GLOW.clone(),
      emissiveIntensity: 1,
      transparent: true,
      opacity: 1,
    }),
  );
  const edge = track(
    new MeshStandardMaterial({
      color: 0xd0c3a8,
      roughness: 0.96,
      metalness: 0.0,
      emissive: new Color(0.12, 0.1, 0.07),
      emissiveIntensity: 1,
      transparent: true,
      opacity: 1,
    }),
  );
  const materials = [edge, edge, edge, edge, face, face];
  // A quarter-folded slab: two slightly staggered plies of thick cotton rag.
  const main = new Mesh(
    track(new BoxGeometry(PAPER_WORLD_WIDTH, PAPER_WORLD_HEIGHT, 0.022)),
    materials,
  );
  const under = new Mesh(
    track(new BoxGeometry(PAPER_WORLD_WIDTH * 0.99, PAPER_WORLD_HEIGHT * 0.99, 0.018)),
    materials,
  );
  under.position.set(0.018, -0.016, -0.02);
  under.rotation.z = -0.014;
  group.add(main, under);

  let flight: ActiveFlight | undefined;

  const place = (trajectory: ThrowTrajectory3D, elapsedS: number, burn: number) => {
    const sample = sampleTrajectory(trajectory, elapsedS);
    group.visible = sample.opacity > 0.01;
    group.position.set(sample.pos.x, sample.pos.y, sample.pos.z);
    group.rotation.set(sample.rot.x, sample.rot.y, sample.rot.z);
    face.opacity = sample.opacity;
    edge.opacity = sample.opacity;

    // Catch the firelight as the paper nears the burning mouth, without blowing out.
    const toFlame = Math.hypot(sample.pos.x, sample.pos.y - (WORLD_RIM_Y + 0.6), sample.pos.z);
    const near = Math.max(0, 1 - toFlame / 3.8);
    face.emissive.copy(REST_GLOW).lerp(burn > 0.35 ? WARM_FIRE_GLOW : COLD_FIRE_GLOW, near * 0.6);
    face.emissiveIntensity = 1 + near * 0.6 + (sample.plunged ? 0.9 : 0);
  };

  return {
    group,
    launch: (trajectory, callbacks) => {
      flight = {
        trajectory,
        startedAt: performance.now(),
        onHitRim: callbacks.onHitRim,
        onComplete: callbacks.onComplete,
        hitRimFired: false,
      };
      place(trajectory, 0, 0);
      face.opacity = 1;
      edge.opacity = 1;
      group.visible = true;
    },
    cancel: () => {
      flight = undefined;
      group.visible = false;
    },
    update: (now, burn) => {
      if (flight === undefined) {
        return;
      }
      const active = flight;
      const elapsedS = (now - active.startedAt) / 1000;
      place(active.trajectory, elapsedS, burn);

      if (
        active.trajectory.kind === 'hit' &&
        !active.hitRimFired &&
        elapsedS >= active.trajectory.eventTime
      ) {
        active.hitRimFired = true;
        active.onHitRim?.();
      }
      if (elapsedS >= active.trajectory.totalDuration) {
        flight = undefined;
        group.visible = false;
        active.onComplete();
      }
    },
  };
};
