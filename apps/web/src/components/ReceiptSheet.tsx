import { useEffect, useRef, useState } from 'react';
import { LINKS, RECEIPT } from '../copy';
import { gobletStore, useGoblet } from '../store/gobletStore';
import { Deckle } from './Deckle';
import { GobletSeal } from './GobletSeal';

const todayLabel = (): string =>
  Temporal.Now.plainDateISO().toLocaleString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/**
 * Stage 4: the same serene, spoiler-free receipt for every accepted application. Never shows an
 * outcome, a reference, the salary, or any arrangement feedback.
 */
export const ReceiptSheet = ({ isDesktop }: { readonly isDesktop: boolean }) => {
  const email = useGoblet(state => state.receiptEmail) ?? '';
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [date] = useState(todayLabel);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    headingRef.current?.focus();
    setAnnouncement(RECEIPT.announcement(email));
  }, [email]);

  return (
    <section
      aria-labelledby="receipt-heading"
      className={
        isDesktop
          ? 'paper-shadow fixed top-1/2 z-10 w-[500px] max-w-[42vw] -translate-y-1/2 rotate-[0.5deg]'
          : 'paper-shadow relative z-10 mx-auto w-[calc(100%-24px)] max-w-[500px]'
      }
      style={isDesktop ? { right: 'max(32px, calc(25vw - 250px))' } : undefined}
    >
      <Deckle
        seed={63}
        amp={1.6}
        className={isDesktop ? 'px-12 pt-10 pb-9 text-center' : 'px-6 pt-8 pb-7 text-center'}
      >
        <div className="mb-[18px]">
          <GobletSeal />
        </div>
        <div className="stamp">{RECEIPT.stamp}</div>
        <div className="smallcaps mt-2">{date}</div>
        <h2
          id="receipt-heading"
          ref={headingRef}
          tabIndex={-1}
          className="receipt-heading my-[18px] text-[28px] min-[900px]:text-[33px]"
        >
          {RECEIPT.heading}
        </h2>
        <p className="m-0 mb-3.5 text-left text-[17px] leading-[1.55] min-[900px]:text-[18px]">
          {RECEIPT.bodyLead}
          <span className="receipt-addr">{email}</span>
          {RECEIPT.bodyTail}
        </p>
        <p className="m-0 text-left text-[16px] text-ink-faded italic">{RECEIPT.spam}</p>
        <div className="mt-[22px] flex flex-col items-center gap-2 border-t border-[rgba(31,25,20,0.16)] pt-5">
          <p className="m-0 text-[16px] text-ink-faded italic">
            {RECEIPT.proseLead}
            <a className="paper-link" href={LINKS.diary} target="_blank" rel="noopener noreferrer">
              {RECEIPT.proseLink}
            </a>
          </p>
          <button
            type="button"
            className="paper-ctl"
            onClick={() => gobletStore.getState().writeAnother()}
          >
            <span>{RECEIPT.again}</span>
          </button>
        </div>
      </Deckle>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </section>
  );
};
