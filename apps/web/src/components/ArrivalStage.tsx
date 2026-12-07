import { motion } from 'motion/react';
import { HALL } from '../copy';
import { gobletStore } from '../store/gobletStore';
import { Lockup } from './HallChrome';

const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

/**
 * Stage 0 (desktop and mobile): the lone blazing 3D Goblet commanding the Great Hall.
 * Wrappers stay `pointer-events-none` so orbiting, zooming, hovering, and clicking the Goblet
 * work seamlessly across the entire screen.
 */
export const ArrivalStage = ({ reducedMotion = false }: { readonly reducedMotion?: boolean }) => (
  <motion.div
    className="pointer-events-none fixed inset-0 z-10 flex flex-col items-center px-5 pt-[calc(var(--sponsor-bar-h)+max(14px,2vh))] text-center min-[900px]:pt-[calc(var(--sponsor-bar-h)+max(16px,2vh))]"
    initial={reducedMotion ? false : { opacity: 0 }}
    animate={{ opacity: 1, transition: { duration: reducedMotion ? 0 : 0.36, ease: ENTER_EASE } }}
    exit={
      reducedMotion
        ? { opacity: 0, transition: { duration: 0 } }
        : { opacity: 0, transition: { duration: 0.26, ease: EXIT_EASE } }
    }
  >
    <motion.div
      className="flex flex-col items-center"
      initial={reducedMotion ? false : { opacity: 0, y: -22 }}
      animate={{
        opacity: 1,
        y: 0,
        transition: { duration: reducedMotion ? 0 : 0.48, ease: ENTER_EASE },
      }}
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : { opacity: 0, y: -20, transition: { duration: 0.26, ease: EXIT_EASE } }
      }
    >
      <Lockup centred />
      {/* Keyboard & screen-reader entry control (visible on keyboard focus). */}
      <button
        type="button"
        className="press-dark sr-only pointer-events-auto mt-4 focus:not-sr-only focus:relative focus:h-auto focus:w-auto focus:overflow-visible focus:whitespace-normal focus:[clip:auto]"
        onClick={() => {
          if (gobletStore.getState().stage === 'arrival') {
            gobletStore.getState().setStage('form');
          }
        }}
      >
        {HALL.openApplication}
      </button>
    </motion.div>
  </motion.div>
);
