import { Fragment } from 'react';
import { HALL, LINKS } from '../copy';

export const Lockup = ({
  centred = false,
  compact = false,
}: {
  readonly centred?: boolean;
  readonly compact?: boolean;
}) => (
  <header className={centred ? 'text-center' : undefined}>
    <h1
      className={`lockup-title ${compact ? 'text-[21px]' : 'text-[36px] min-[900px]:text-[44px]'}`}
    >
      {HALL.title}
    </h1>
    {compact ? null : (
      <p
        className={`lockup-sub mt-3 mb-0 flex items-center gap-3 ${centred ? 'justify-center text-[10.5px] tracking-[0.36em]' : ''}`}
      >
        {centred ? null : (
          <span aria-hidden="true" className="inline-block h-px w-[26px] bg-gilt opacity-80" />
        )}
        {HALL.subtitle}
      </p>
    )}
  </header>
);

export const Whisper = ({ className }: { readonly className?: string }) => (
  <p className={`whisper m-0 ${className ?? ''}`}>
    {HALL.whisperLead}
    <a href={LINKS.diary} target="_blank" rel="noopener noreferrer">
      {HALL.whisperLink}
    </a>
  </p>
);

const UTILITY = [
  { href: LINKS.diary, label: HALL.utilityDiary },
  { href: LINKS.homepage, label: HALL.utilityHomepage },
  { href: LINKS.github, label: HALL.utilityGithub },
] as const;

export const UtilityLinks = ({ className }: { readonly className?: string }) => (
  <nav
    aria-label="Elsewhere"
    className={`utility flex items-center gap-3 min-[400px]:gap-[18px] ${className ?? ''}`}
  >
    {UTILITY.map((link, index) => (
      <Fragment key={link.href}>
        {index > 0 ? (
          <span aria-hidden="true" className="opacity-45">
            ·
          </span>
        ) : null}
        <a href={link.href} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap">
          {link.label}
        </a>
      </Fragment>
    ))}
  </nav>
);
