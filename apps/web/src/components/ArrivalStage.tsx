import { HALL } from '../copy';
import { gobletStore } from '../store/gobletStore';
import { Lockup, UtilityLinks } from './HallChrome';

/**
 * Stage 0 (desktop and mobile): the lone blazing 3D Goblet commanding the Great Hall.
 * Wrappers stay `pointer-events-none` so orbiting, zooming, hovering, and clicking the Goblet
 * work seamlessly across the entire screen.
 */
export const ArrivalStage = () => (
  <div className="pointer-events-none fixed inset-0 z-10 flex flex-col items-center justify-between px-5 pt-[max(26px,3.6vh)] pb-2.5 text-center min-[900px]:pt-[max(28px,3.4vh)] min-[900px]:pb-3">
    <div className="flex flex-col items-center">
      <Lockup centred />
      {/* Keyboard & screen-reader entry control (visible on keyboard focus). */}
      <button
        type="button"
        className="press-dark sr-only pointer-events-auto mt-4 focus:not-sr-only focus:relative focus:h-auto focus:w-auto focus:overflow-visible focus:whitespace-normal focus:[clip:auto]"
        onClick={() => gobletStore.getState().setStage('form')}
      >
        {HALL.openApplication}
      </button>
    </div>

    <UtilityLinks className="justify-center text-[10px] opacity-80 min-[900px]:text-[10.5px]" />
  </div>
);
