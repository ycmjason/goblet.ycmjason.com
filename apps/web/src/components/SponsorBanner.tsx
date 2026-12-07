import { motion, useIsPresent } from 'motion/react';
import { Fragment } from 'react';
import { SPONSORS } from '../copy';
import { analytics } from '../lib/analytics';
import {
  resolveSponsorHref,
  SPONSOR_LIST,
  SPONSOR_MAX_SLOTS,
  SPONSOR_SPOTS_LEFT,
  type Sponsor,
  type SponsorId,
  shuffleSponsors,
} from '../lib/sponsors';

/** Shuffled once per visit so every visitor gets a fresh order without jumping between stages. */
const VISIT_SPONSORS: readonly Sponsor[] = shuffleSponsors(SPONSOR_LIST);

const ENTER_EASE = [0.2, 0.88, 0.24, 1] as const;
const EXIT_EASE = [0.4, 0, 0.7, 1] as const;

const MegaphoneGlyph = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true">
    <path d="M12.75 2.5a.6.6 0 0 0-.35.11L7.3 5.5H3.6A1.6 1.6 0 0 0 2 7.1v1.8a1.6 1.6 0 0 0 1.6 1.6h.5l.65 2.4a.65.65 0 0 0 .63.48h.92a.55.55 0 0 0 .53-.7L6.2 10.5h1.1l5.1 2.89a.6.6 0 0 0 .9-.52V3.13a.6.6 0 0 0-.55-.63Z" />
    <rect x="14" y="6.1" width="1.15" height="3.8" rx="0.55" />
  </svg>
);

const SponsorRun = ({
  duplicate,
  userAgent,
  onSelect,
  onOpenEnquiry,
}: {
  readonly duplicate: boolean;
  readonly userAgent: string;
  readonly onSelect: (id: SponsorId) => void;
  readonly onOpenEnquiry: () => void;
}) => (
  <ul
    className={`sponsor-run${duplicate ? ' sponsor-dup' : ''}`}
    aria-hidden={duplicate ? true : undefined}
  >
    {VISIT_SPONSORS.map(sponsor => (
      <Fragment key={sponsor.id}>
        <li>
          <a
            href={resolveSponsorHref(sponsor, userAgent)}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={duplicate ? -1 : undefined}
            className="sponsor-link"
            onClick={() => onSelect(sponsor.id)}
          >
            <img
              src={sponsor.icon}
              alt=""
              width={18}
              height={18}
              decoding="async"
              className={`sponsor-icon sponsor-icon--${sponsor.iconKind}`}
            />
            <span className="sponsor-name">{sponsor.name}</span>
          </a>
        </li>
        <li aria-hidden="true" className="sponsor-sep" />
      </Fragment>
    ))}
    <li>
      <button
        type="button"
        tabIndex={duplicate ? -1 : undefined}
        aria-label={SPONSORS.ctaAriaLabel(SPONSOR_SPOTS_LEFT, SPONSOR_MAX_SLOTS)}
        data-sponsor-cta={duplicate ? undefined : 'primary'}
        className="sponsor-cta"
        onClick={onOpenEnquiry}
      >
        <span className="sponsor-cta-icon" aria-hidden="true">
          <MegaphoneGlyph />
        </span>
        <span className="sponsor-cta-label">{SPONSORS.ctaLabel}</span>
        <span className="sponsor-cta-spots">
          {SPONSORS.ctaSpots(SPONSOR_SPOTS_LEFT, SPONSOR_MAX_SLOTS)}
        </span>
      </button>
    </li>
    <li aria-hidden="true" className="sponsor-sep" />
  </ul>
);

/**
 * Slim continuous marquee strip pinned to the top edge (`Sponsors:`), including an open
 * `Advertise` slot showing remaining spot availability (pricing stays inside the modal).
 *
 * Renders two identical halves (two full runs per half so ultra-wide screens never show a gap).
 * Only the first run participates in the accessibility tree and keyboard Tab order. Motion opts in
 * via `@media (prefers-reduced-motion: no-preference)`, pauses on hover, and flattens into a
 * scrollable primary run during keyboard `:focus-visible` navigation.
 */
export const SponsorBanner = ({
  reducedMotion = false,
  onOpenEnquiry,
}: {
  readonly reducedMotion?: boolean;
  readonly onOpenEnquiry: () => void;
}) => {
  const isPresent = useIsPresent();
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent;

  const handleSelect = (sponsor: SponsorId) => {
    analytics.track({ name: 'sponsor_clicked', props: { sponsor } });
  };

  const handleOpenEnquiry = () => {
    if (!isPresent) {
      return;
    }
    analytics.track({ name: 'sponsor_enquiry_opened', props: {} });
    onOpenEnquiry();
  };

  return (
    <motion.aside
      aria-label={SPONSORS.navLabel}
      inert={!isPresent}
      data-sponsor-banner=""
      className={`sponsor-bar ${isPresent ? 'pointer-events-auto' : 'pointer-events-none'}`}
      initial={reducedMotion ? false : { opacity: 0, y: -12 }}
      animate={{
        opacity: 1,
        y: 0,
        transition: { duration: reducedMotion ? 0 : 0.36, ease: ENTER_EASE },
      }}
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0 } }
          : { opacity: 0, y: -12, transition: { duration: 0.22, ease: EXIT_EASE } }
      }
    >
      <div className="sponsor-bar-inner">
        <span className="sponsor-label">{SPONSORS.label}</span>
        <div className="sponsor-viewport">
          <div className="sponsor-track">
            <div className="sponsor-half">
              <SponsorRun
                duplicate={false}
                userAgent={userAgent}
                onSelect={handleSelect}
                onOpenEnquiry={handleOpenEnquiry}
              />
              <SponsorRun
                duplicate
                userAgent={userAgent}
                onSelect={handleSelect}
                onOpenEnquiry={handleOpenEnquiry}
              />
            </div>
            <div className="sponsor-half sponsor-dup" aria-hidden="true">
              <SponsorRun
                duplicate
                userAgent={userAgent}
                onSelect={handleSelect}
                onOpenEnquiry={handleOpenEnquiry}
              />
              <SponsorRun
                duplicate
                userAgent={userAgent}
                onSelect={handleSelect}
                onOpenEnquiry={handleOpenEnquiry}
              />
            </div>
          </div>
        </div>
      </div>
    </motion.aside>
  );
};
