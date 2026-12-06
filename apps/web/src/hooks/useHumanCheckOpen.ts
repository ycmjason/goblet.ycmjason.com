import { useEffect, useState } from 'react';
import { isHumanCheckOpen } from '../lib/humanCheck';
import { useGoblet } from '../store/gobletStore';
import { useTurnstile } from './useTurnstile';

/** Single source of truth for the overlay, so the App can make the rest of the page inert. */
export const useHumanCheckOpen = (): boolean => {
  const stage = useGoblet(state => state.stage);
  const { status } = useTurnstile();
  const [wasOpen, setWasOpen] = useState(false);
  const open = isHumanCheckOpen(stage, status, wasOpen);
  useEffect(() => {
    setWasOpen(open);
  }, [open]);
  return open;
};
