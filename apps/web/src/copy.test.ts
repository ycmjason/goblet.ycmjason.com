import { describe, expect, it } from 'vitest';
import {
  AUDIO,
  BURNING,
  DIRECTIONAL_TAGS,
  FORM,
  HALL,
  HUMAN_CHECK,
  MISS_GRILL_TIERS,
  PRACTICE,
  PRACTICE_HIT_STAMPS,
  RECEIPT,
  SENDER_ROLE_OPTIONS,
  SPONSORS,
  STAGE_LOAD_ERROR,
  SUBMIT_ERRORS,
  THROW,
} from './copy';

const collectStrings = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
};

describe('rate-limit copy', () => {
  it('states the real per-address limits', () => {
    expect(SUBMIT_ERRORS['rate-email'].reason).toContain(
      'ten applications per hour, or thirty per day',
    );
  });

  it('never promises a one-minute wait for the connection limit', () => {
    expect(SUBMIT_ERRORS['rate-ip'].reason).not.toMatch(/minute/i);
    expect(SUBMIT_ERRORS['rate-ip'].reason).toContain('try again in a little while');
  });
});

describe('public web copy invariants', () => {
  it('defines 12 sequential miss grill tiers with two distinct lines each', () => {
    expect(MISS_GRILL_TIERS).toHaveLength(12);
    MISS_GRILL_TIERS.forEach((entry, index) => {
      expect(entry.tier).toBe(index + 1);
      expect(entry.rank.length).toBeGreaterThan(0);
      expect(entry.lines).toHaveLength(2);
      expect(entry.lines[0]).not.toBe(entry.lines[1]);
    });
  });

  it('formats screen-reader throw announcements naturally in sentence case with metres', () => {
    expect(
      THROW.missAnnouncement(
        'Whisker close',
        DIRECTIONAL_TAGS.grazed,
        '0.1m',
        1,
        MISS_GRILL_TIERS[0].lines[0],
      ),
    ).toBe(
      `Whisker close, lip graze, 0.1 metres off, tier 1 of 12. ${MISS_GRILL_TIERS[0].lines[0]} Application returned and ready to throw again.`,
    );
    expect(
      PRACTICE.missAnnouncement(
        'Into Hogsmeade',
        DIRECTIONAL_TAGS['miss-far'],
        '1.0m',
        12,
        MISS_GRILL_TIERS[11].lines[0],
      ),
    ).toBe(
      `Into Hogsmeade, over by 1.0 metre, tier 12 of 12. ${MISS_GRILL_TIERS[11].lines[0]} Paper returned and ready to throw again.`,
    );
    expect(PRACTICE.hitAnnouncement(PRACTICE.hitLines[0], 1, 1)).toBe(
      `Landed. ${PRACTICE.hitLines[0]} Total: 1. Fresh paper ready.`,
    );
    expect(PRACTICE.hitAnnouncement(PRACTICE.hitLines[1], 2, 2)).toBe(
      `Double. ${PRACTICE.hitLines[1]} 2 landed, 2 in a row. Fresh paper ready.`,
    );
  });

  it('stays emoji-free, never says "slip", capitalises Goblet, and omits arrival text hints', () => {
    const all = collectStrings([
      HALL,
      SPONSORS,
      AUDIO,
      FORM,
      SENDER_ROLE_OPTIONS,
      THROW,
      DIRECTIONAL_TAGS,
      MISS_GRILL_TIERS,
      PRACTICE,
      PRACTICE_HIT_STAMPS,
      PRACTICE.hitTag(1),
      PRACTICE.hitTag(3),
      PRACTICE.counter(1, 1),
      PRACTICE.counter(3, 3),
      SPONSORS.modal.sentBody('Acme Ltd', 'founder@acme.example'),
      THROW.missAnnouncement('SO NEAR', 'SHORT', '0.2m', 2, MISS_GRILL_TIERS[1].lines[0]),
      PRACTICE.missAnnouncement('SO NEAR', 'SHORT', '0.2m', 2, MISS_GRILL_TIERS[1].lines[0]),
      BURNING,
      HUMAN_CHECK,
      RECEIPT,
      STAGE_LOAD_ERROR,
      SUBMIT_ERRORS,
    ]).join('\n');
    expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(all).not.toMatch(/\bslip\b/i);
    expect(all).not.toMatch(/\bgoblet\b/);
    expect(all.toLowerCase()).not.toContain('click the goblet');
  });
});
