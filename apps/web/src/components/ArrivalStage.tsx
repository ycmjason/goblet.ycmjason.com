import { HALL } from '../copy';
import { gobletStore } from '../store/gobletStore';
import { Lockup, UtilityLinks, Whisper } from './HallChrome';

/** Stage 0 (mobile): the blazing Goblet, the gilt lockup, and an invitation to write. */
export const ArrivalStage = () => (
  <div className="fixed inset-0 z-10 flex flex-col items-center px-5 pt-[max(48px,7vh)] pb-3 text-center">
    <Lockup centred />
    <div className="flex-1" />
    <button
      type="button"
      className="press-dark"
      onClick={() => gobletStore.getState().setStage('form')}
    >
      {HALL.writeApplication}
    </button>
    <Whisper className="mt-5 text-[15px]" />
    <UtilityLinks className="mt-2 justify-center text-[10px]" />
  </div>
);
