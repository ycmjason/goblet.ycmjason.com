/**
 * Verbatim public microcopy (British English, zero emoji). Always "application", never any other
 * noun for the paper form. Never add a salary threshold figure here.
 */

export const LINKS = {
  diary: 'https://diary.ycmjason.com/',
  homepage: 'https://ycmjason.com/',
  github: 'https://github.com/ycmjason/goblet.ycmjason.com',
} as const;

export const HALL = {
  title: 'The Goblet of Fire',
  subtitle: 'Apply to hire Jason Yu',
  whisperLead: 'Unsure if you’re a match? ',
  whisperLink: 'Ask the diary about Jason first.',
  openApplication: 'Open application',
  justThrow: 'I just want to throw',
  closeApplication: 'Close application',
  utilityDiary: 'Ask the diary',
  utilityHomepage: 'Homepage',
  utilityGithub: 'GitHub',
} as const;

export const SPONSORS = {
  label: 'Sponsors:',
  navLabel: 'Sponsors',
  ctaLabel: 'Advertise',
  ctaSpots: (left: number, total: number) =>
    left > 0 ? `${left}/${total} spots left` : 'Waitlist',
  ctaAriaLabel: (left: number, total: number) =>
    left > 0
      ? `Advertise on both the Goblet and the Diary — ${left} of ${total} spots left`
      : 'Join the sponsor waitlist for the Goblet and the Diary',
  modal: {
    stamp: 'Advertise',
    formStamp: 'Sponsorship',
    sentStamp: 'Sent',
    close: 'Close sponsor modal',
    back: 'Back',
    overview: {
      heading: 'Advertise on both sites',
      lead: 'Reach founders, recruiters, and engineers exploring the Goblet and the Diary.',
      stats: {
        sitesValue: '2 sites',
        sitesLabel: 'Goblet & Diary',
        rotationValue: 'Shuffled',
        rotationLabel: 'Fair rotation',
        spotsValue: (left: number, total: number) => `${left}/${total}`,
        spotsLabel: 'Spots left',
      },
      howHeading: 'How it works',
      howBody:
        'Your icon and link appear in the scrolling top banner on both the Goblet and the Diary. Order is shuffled on every visit for fair visibility, with UTM click attribution included.',
      previewPlaceholder: 'Your product',
      pricingHeading: 'Pricing',
      rateLabel: 'Monthly rate:',
      rateValue: '£200/month',
      rateScope: 'both sites',
      availability: (left: number) => {
        if (left <= 0) {
          return 'All spots are currently filled. Send your details to join the waitlist.';
        }
        const noun = left === 1 ? 'spot' : 'spots';
        return `${left} ${noun} available now. Cancel anytime.`;
      },
      cta: (left: number) => (left > 0 ? 'Get started (£200/mo)' : 'Join waitlist (£200/mo)'),
      footHint: 'Founding rate · No payment today · Reply by email.',
    },
    heading: 'Reserve your spot',
    lead: 'Share your link and optional icon. No payment now — Jason will reply by email to confirm your start date.',
    email: {
      label: 'Your email',
      placeholder: 'you@company.com',
    },
    brandName: {
      label: 'Product or company',
      placeholder: 'Acme Ltd',
    },
    websiteUrl: {
      label: 'Website link',
      placeholder: 'https://yourproduct.com',
    },
    iconUrl: {
      label: 'Icon link',
      optional: 'Optional',
      ariaLabel: 'Icon link (optional)',
      placeholder: 'https://yourproduct.com/icon.svg',
      helpLead: 'Square SVG, PNG or WebP. Nowhere to upload? Try ',
      helpLink: 'dynm.link',
      helpTrail: '.',
    },
    note: {
      label: 'Note',
      optional: 'Optional',
      ariaLabel: 'Note (optional)',
      placeholder: 'Short description or preferred start month',
    },
    submit: 'Send enquiry',
    submitting: 'Sending…',
    footHint: '£200 / month · Covers both sites · No payment today.',
    sentHeading: 'Enquiry received',
    sentBody: (brandName: string, email: string) =>
      `Jason has your enquiry for ${brandName} (£200/month, both sites) and will reply to ${email} soon.`,
    done: 'Done',
    humanCheckFirst: 'Complete the quick check below, then send your enquiry.',
    retryCheck: 'Retry check',
    errors: {
      email: 'Enter a valid email address.',
      brandName: 'Enter your product or company name.',
      websiteUrl: 'Enter a website link starting with https:// or http://.',
      iconUrl: 'Enter an icon link starting with https:// or http://.',
      turnstile: 'The human check did not finish. Try again in a moment.',
      rateLimit: 'Too many enquiries just now. Wait a minute, then try again.',
      offline: 'You appear to be offline. Check your connection and try again.',
      timeout: 'The request timed out. Please try again in a moment.',
      server: 'Something went wrong while sending your enquiry. Try again in a moment.',
    },
  },
} as const;

export const AUDIO = {
  promptHeading: 'Sound on?',
  promptNote: 'A cappella music and fire ambience',
  promptIosSilentHint: 'If you hear no sound, turn the volume up and Silent Mode off.',
  promptYes: 'Yes',
  promptNo: 'No',
  controlsGroup: 'Sound controls',
  bgmShort: 'BGM',
  sfxShort: 'SFX',
  bgmLabel: 'Background music (BGM)',
  sfxLabel: 'Sound effects (SFX)',
  muteBgm: 'Mute background music',
  unmuteBgm: 'Unmute background music',
  muteSfx: 'Mute sound effects',
  unmuteSfx: 'Unmute sound effects',
  bgmOnAnnouncement: 'Background music on.',
  bgmOffAnnouncement: 'Background music muted.',
  sfxOnAnnouncement: 'Sound effects on.',
  sfxOffAnnouncement: 'Sound effects muted.',
} as const;

export const SENDER_ROLE_OPTIONS = [
  'Founder / co-founder',
  'CEO',
  'CTO / VP of engineering',
  'Hiring manager',
  'Engineering manager',
  'Internal recruiter',
  'Agency recruiter',
  'Head of talent / people',
  'Engineer / team member',
] as const;

export const FORM = {
  heading: 'Application',
  email: {
    label: 'Your email',
    placeholder: 'you@company.com',
    help: 'Your outcome is sent here.',
  },
  company: { label: 'Company', placeholder: 'Acme Ltd' },
  senderRole: {
    label: 'Your role',
    placeholder: 'Founder, recruiter, CTO…',
    toggleLabel: 'Show role suggestions',
    listLabel: 'Suggested roles',
  },
  role: {
    label: 'Role offered',
    placeholder: 'Staff engineer, ramen taster, dark lord',
    help: 'Any role is welcome — real or fictional.',
  },
  salary: {
    label: 'Annual salary (£)',
    placeholder: '95000',
    help: 'Exact yearly figure in GBP, whole pounds only.',
    prefix: '£',
    suffix: '/ year',
  },
  arrangement: { legend: 'Arrangement' },
  jobSpecUrl: {
    label: 'Job spec link',
    optional: 'Optional',
    ariaLabel: 'Job spec link (optional)',
    placeholder: 'https://company.com/careers/role',
  },
  pitch: {
    label: 'Why should Jason pick this job?',
    placeholder: 'Make your case in a few lines.',
  },
  realJob: {
    label: 'This is a real job',
    disclosure:
      'You can still submit with this unticked. Jason will still see your application, though it will be automatically rejected.',
  },
  fold: 'Fold application',
  footHint: 'Throw it into the flame to submit',
  humanCheckFirst: 'Complete the human check before folding your application.',
} as const;

export const ERRORS = {
  emailEmpty: 'Enter your email address.',
  emailMalformed: 'Enter an email address like name@company.com.',
  emailTooLong: 'Use an email address of 254 characters or fewer.',
  companyEmpty: 'Enter a company or organisation name.',
  companyTooLong: 'Keep the company name to 120 characters or fewer.',
  senderRoleEmpty: 'Choose or enter your role.',
  senderRoleTooLong: 'Keep your role to 80 characters or fewer.',
  roleEmpty: 'Enter the role you are offering.',
  roleTooLong: 'Keep the role name to 120 characters or fewer.',
  salaryEmpty: 'Enter an annual salary in pounds.',
  salaryNotNumber:
    'Enter a single whole number in pounds, such as 95000. Text and ranges are not accepted.',
  salaryDecimals: 'Enter whole pounds only, without pence.',
  salaryNegative: 'Enter £1 or more.',
  salaryTooLarge: (formattedMax: string) => `Enter an amount of ${formattedMax} or less.`,
  arrangementEmpty: 'Choose a working arrangement.',
  jobSpecUrlInvalid: 'Enter a link starting with https:// or http://.',
  jobSpecUrlTooLong: 'Keep the job spec link to 512 characters or fewer.',
  pitchEmpty: 'Write a short note on why Jason should pick this job.',
  pitchTooLong: (over: number) =>
    over === 1 ? 'Shorten by 1 character.' : `Shorten by ${over} characters.`,
  summary: (count: number) =>
    count === 1
      ? '1 field needs attention before folding.'
      : `${count} fields need attention before folding.`,
} as const;

/** Screen-reader milestones for the pitch counter (never announced per keystroke). */
export const pitchMilestone = (count: number, max: number): string | undefined => {
  if (count > max) {
    const over = count - max;
    return over === 1
      ? '1 character over the 400-character limit.'
      : `${over} characters over the 400-character limit.`;
  }
  if (count === max) {
    return 'Character limit reached.';
  }
  if (count >= 390) {
    return '10 characters remaining.';
  }
  if (count >= 360) {
    return '40 characters remaining.';
  }
  return undefined;
};

const spokenMetres = (distanceLabel: string): string => {
  const numeric = distanceLabel.endsWith('m') ? distanceLabel.slice(0, -1) : distanceLabel;
  return numeric === '1.0' ? '1.0 metre' : `${numeric} metres`;
};

const spokenMissPhrase = (
  rank: string,
  directionTag: string,
  distanceLabel: string,
  tier: number,
): string => {
  const dist = spokenMetres(distanceLabel);
  const delta =
    directionTag === DIRECTIONAL_TAGS.grazed
      ? `${directionTag.toLowerCase()}, ${dist} off`
      : `${directionTag.toLowerCase()} by ${dist}`;
  return `${rank}, ${delta}, tier ${tier} of 12.`;
};

export const THROW = {
  parcelLabel: 'Folded application',
  hintStatic: 'Cast your application into the Goblet to submit',
  unfold: 'Unfold to edit',
  cast: 'Cast into the flame',
  castAria: 'Cast into the flame — submit application directly',
  foldedAnnouncement:
    'Application folded. Flick it into the Goblet, or activate “Cast into the flame” to submit.',
  missAnnouncement: (
    rank: string,
    directionTag: string,
    distanceLabel: string,
    tier: number,
    line: string,
  ) =>
    `${spokenMissPhrase(rank, directionTag, distanceLabel, tier)} ${line} Application returned and ready to throw again.`,
} as const;

export const DIRECTIONAL_TAGS = {
  grazed: 'Lip graze',
  'miss-short': 'Short',
  'miss-far': 'Over',
  'miss-left': 'Wide left',
  'miss-right': 'Wide right',
} as const;

export type MissGrillTier = {
  readonly tier: number;
  readonly rank: string;
  readonly lines: readonly [string, string];
};

/**
 * Twelve graduated distance-based grill tiers (Tier 1 gentlest near-miss -> Tier 12 wildest shank).
 * Ranks are stored in sentence case for screen readers and rendered uppercase via CSS.
 * Each tier has two lines so consecutive misses at the same distance never repeat verbatim.
 */
export const MISS_GRILL_TIERS: readonly [
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
  MissGrillTier,
] = [
  {
    tier: 1,
    rank: 'Whisker close',
    lines: [
      'The flames practically leant out to catch that one.',
      'One more breath of wind and the Goblet would have kept it.',
    ],
  },
  {
    tier: 2,
    rank: 'So near',
    lines: [
      'Close enough to singe the corners, not close enough to count.',
      'Tidy effort, though the Goblet only grades on entry.',
    ],
  },
  {
    tier: 3,
    rank: 'Warming up',
    lines: [
      'You have the general neighbourhood, if not the actual cup.',
      'Promising arc, slightly optimistic relationship with gravity.',
    ],
  },
  {
    tier: 4,
    rank: 'Bit wayward',
    lines: [
      'Impeccable posture, undone entirely at the moment of release.',
      'A bold choice, assuming the Goblet were somewhere else entirely.',
    ],
  },
  {
    tier: 5,
    rank: 'Off the mark',
    lines: [
      'The Goblet is glowing patiently in the centre, for reference.',
      'That throw showed plenty of confidence and very little geometry.',
    ],
  },
  {
    tier: 6,
    rank: 'Concerning',
    lines: [
      'Two floating candles just exchanged a very judgemental look.',
      'Even the portraits along the hall have quietly turned away.',
    ],
  },
  {
    tier: 7,
    rank: 'Questionable',
    lines: [
      'A brave attempt to solve a straight line with abstract art.',
      'The sorting committee would have several follow-up questions.',
    ],
  },
  {
    tier: 8,
    rank: 'Unorthodox',
    lines: [
      'That paper has filed for independence from your original plan.',
      'The flames did not even dignify that trajectory with a flicker.',
    ],
  },
  {
    tier: 9,
    rank: 'Hall hazard',
    lines: [
      'Kindly avoid aiming for the owls; they unionised last term.',
      'At this distance, we are legally obliged to issue a hard hat.',
    ],
  },
  {
    tier: 10,
    rank: 'Total shank',
    lines: [
      'Rumour has it the paper is still looking for the Great Hall.',
      'Not so much a throw as an unannounced act of littering.',
    ],
  },
  {
    tier: 11,
    rank: 'Wrong parish',
    lines: [
      'That paper now requires a separate postcode and forwarding address.',
      'The Goblet has formally declined to recognise that as an attempt.',
    ],
  },
  {
    tier: 12,
    rank: 'Into Hogsmeade',
    lines: [
      'Congratulations: you have posted that paper to another county.',
      'The Goblet has requested a restraining order of at least ten metres.',
    ],
  },
] as const;

export const PRACTICE_HIT_STAMPS = ['Landed', 'Double', 'On fire', 'Chosen one'] as const;

const practiceHitStamp = (streak: number): (typeof PRACTICE_HIT_STAMPS)[number] => {
  if (streak >= 5) {
    return PRACTICE_HIT_STAMPS[3];
  }
  if (streak >= 3) {
    return PRACTICE_HIT_STAMPS[2];
  }
  if (streak === 2) {
    return PRACTICE_HIT_STAMPS[1];
  }
  return PRACTICE_HIT_STAMPS[0];
};

export const PRACTICE = {
  parcelLabel: 'Practice folded paper',
  back: 'Back',
  writeApplication: 'Write an application',
  entryAnnouncement:
    'Practice throw mode. Flick the folded paper into the Goblet. Nothing will be sent.',
  hitLines: [
    'Clean drop. Nothing sent.',
    'Straight in. The Goblet burns blank paper just as happily.',
    'Dead centre. Still no job attached.',
    'The flame approves of the aim, if not the lack of a salary.',
  ] as const,
  hitStamp: practiceHitStamp,
  hitTag: (streak: number) => (streak >= 2 ? `${streak}× streak` : 'Direct hit'),
  counter: (hits: number, streak: number) =>
    streak >= 2 ? `${hits} landed · ${streak}× streak` : `${hits} landed`,
  hitAnnouncement: (line: string, hits: number, streak: number) =>
    streak >= 2
      ? `${practiceHitStamp(streak)}. ${line} ${hits} landed, ${streak} in a row. Fresh paper ready.`
      : `${practiceHitStamp(streak)}. ${line} Total: ${hits}. Fresh paper ready.`,
  missAnnouncement: (
    rank: string,
    directionTag: string,
    distanceLabel: string,
    tier: number,
    line: string,
  ) =>
    `${spokenMissPhrase(rank, directionTag, distanceLabel, tier)} ${line} Paper returned and ready to throw again.`,
} as const;

export const BURNING = {
  status: 'The flame has your application',
  statusSlow: 'Still sending — hold a moment',
  srEntry: 'Submitting your application. Please wait.',
  srSlow: 'Still sending your application. Please keep this page open.',
} as const;

export const HUMAN_CHECK = {
  stamp: 'Human check',
  heading: 'Confirm you are human to cast this application.',
  body: 'Complete the quick check below so the Goblet can record your application. Your draft is safe.',
  loading: 'Checking you are human…',
  expired: 'Verification expired. Confirm you are human to continue.',
  failed: 'The human check could not load. Check your connection or ad blocker, then try again.',
  retry: 'Retry check',
  returnToAim: 'Return to aim',
} as const;

export const RECEIPT = {
  stamp: 'Application received',
  heading: 'Thank you for your interest in Jason Yu.',
  bodyLead: 'Your application has been received by the Goblet and logged for review. Check ',
  bodyTail: ' shortly for an update on the status of your candidacy.',
  spam: 'If nothing arrives within a few minutes, check your spam or junk folder.',
  proseLead: 'While you wait, ',
  proseLink: 'ask the diary about Jason',
  again: 'Write another application',
  announcement: (email: string) => `Application received. Check ${email} shortly for an update.`,
} as const;

export type SubmitErrorKind =
  | 'rate-ip'
  | 'rate-email'
  | 'capacity'
  | 'turnstile'
  | 'invalid'
  | 'server'
  | 'timeout'
  | 'offline';

export type SubmitErrorCopy = {
  readonly line: string;
  readonly reason: string;
  /** Whether `Throw again` is offered (otherwise only `Unfold to edit`). */
  readonly canThrowAgain: boolean;
};

export const SUBMIT_ERRORS: Readonly<Record<SubmitErrorKind, SubmitErrorCopy>> = {
  'rate-ip': {
    line: 'The Goblet is cooling.',
    reason:
      'Too many applications have come from this connection recently. Your application is intact — try again in a little while.',
    canThrowAgain: true,
  },
  'rate-email': {
    line: 'Enough paper for one address.',
    reason:
      'This email address has reached its limit of ten applications per hour, or thirty per day. Your application is intact — try again later, or use a different address.',
    canThrowAgain: false,
  },
  capacity: {
    line: 'The Goblet is burning rather hot today.',
    reason:
      'Today’s application limit has been reached. Your application is intact — try throwing again tomorrow.',
    canThrowAgain: false,
  },
  turnstile: {
    line: 'The flame rejected the seal.',
    reason:
      'The human check expired or did not pass. Your application is intact — confirm the check and throw again.',
    canThrowAgain: true,
  },
  invalid: {
    line: 'The Goblet could not read this application.',
    reason: 'Check the highlighted fields below, then fold and throw again. Nothing was lost.',
    canThrowAgain: false,
  },
  server: {
    line: 'The flame guttered out.',
    reason:
      'Something went wrong on our side while recording your application. Your application is intact — try throwing again in a moment.',
    canThrowAgain: true,
  },
  timeout: {
    line: 'The flame gave no reply.',
    reason:
      'The connection dropped before receipt was confirmed. Check your inbox in a minute before throwing again — your application is still here.',
    canThrowAgain: true,
  },
  offline: {
    line: 'The flame could not be reached.',
    reason:
      'Your connection appears to be offline. Your application is intact — reconnect and throw again.',
    canThrowAgain: true,
  },
};

export const THROW_AGAIN = 'Throw again';

export const STAGE_LOAD_ERROR = {
  heading: 'Could not open this step',
  body: 'A connection drop or recent update interrupted loading. Your application is still here.',
  retry: 'Try again',
  reload: 'Reload page',
  back: 'Go back',
} as const;
