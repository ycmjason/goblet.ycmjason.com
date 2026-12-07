import { describe, expect, it } from 'vitest';
import {
  resolveSponsorHref,
  SPONSOR_LIST,
  SPONSOR_SOURCE_GOBLET,
  shuffleSponsors,
  withSponsorAttribution,
} from './sponsors';

describe('sponsors catalog', () => {
  it('lists all seven unique HTTPS sponsor entries', () => {
    expect(SPONSOR_LIST).toHaveLength(7);
    const ids = new Set(SPONSOR_LIST.map(entry => entry.id));
    expect(ids.size).toBe(SPONSOR_LIST.length);
    for (const entry of SPONSOR_LIST) {
      expect(entry.href).toMatch(/^https:\/\//);
      expect(entry.name.length).toBeGreaterThan(0);
      if (entry.iosHref !== undefined) {
        expect(entry.iosHref).toMatch(/^https:\/\/apps\.apple\.com\//);
      }
      if (entry.androidHref !== undefined) {
        expect(entry.androidHref).toMatch(/^https:\/\/play\.google\.com\//);
      }
    }
  });

  it('routes mobile app sponsors to the matching store with attribution params intact', () => {
    const aceIt = SPONSOR_LIST.find(entry => entry.id === 'ace-it-liuk');
    expect(aceIt).toBeDefined();
    if (aceIt === undefined) {
      return;
    }

    const ios = new URL(
      resolveSponsorHref(aceIt, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'),
    );
    expect(ios.origin + ios.pathname).toBe('https://apps.apple.com/app/id6743565099');
    expect(ios.searchParams.get('utm_source')).toBe(SPONSOR_SOURCE_GOBLET);
    expect(ios.searchParams.get('utm_medium')).toBe('sponsor_banner');
    expect(ios.searchParams.get('utm_campaign')).toBe('sponsors');

    const android = new URL(
      resolveSponsorHref(aceIt, 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36'),
    );
    expect(android.hostname).toBe('play.google.com');
    expect(android.searchParams.get('id')).toBe('app.fishball.ace_it.liuk');
    expect(android.searchParams.get('utm_source')).toBe(SPONSOR_SOURCE_GOBLET);
    expect(android.searchParams.get('referrer')).toContain(`utm_source=${SPONSOR_SOURCE_GOBLET}`);

    const desktop = new URL(
      resolveSponsorHref(aceIt, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/537.36'),
    );
    expect(desktop.origin + desktop.pathname).toBe('https://liuk.fsh.ba/');
    expect(desktop.searchParams.get('utm_source')).toBe(SPONSOR_SOURCE_GOBLET);

    const taskShuffle = SPONSOR_LIST.find(entry => entry.id === 'taskshuffle');
    expect(taskShuffle).toBeDefined();
    if (taskShuffle !== undefined) {
      const taskDesktop = new URL(
        resolveSponsorHref(
          taskShuffle,
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/537.36',
        ),
      );
      expect(taskDesktop.origin + taskDesktop.pathname).toBe('https://taskshuffle.fsh.ba/');
      expect(taskDesktop.searchParams.get('utm_source')).toBe(SPONSOR_SOURCE_GOBLET);
    }
  });

  it('keeps single-destination web sponsors consistent across platforms', () => {
    const dynm = SPONSOR_LIST.find(entry => entry.id === 'dynm-link');
    expect(dynm).toBeDefined();
    if (dynm === undefined) {
      return;
    }
    const expected = withSponsorAttribution('https://www.dynm.link/', SPONSOR_SOURCE_GOBLET);
    expect(resolveSponsorHref(dynm, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(
      expected,
    );
    expect(resolveSponsorHref(dynm, 'Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe(expected);
  });

  it('shuffles sponsors without mutating the source catalog', () => {
    const originalIds = SPONSOR_LIST.map(entry => entry.id);
    const makeRng = (seed: number) => {
      let state = seed >>> 0;
      return () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        return state / 4_294_967_296;
      };
    };

    const a = shuffleSponsors(SPONSOR_LIST, makeRng(1)).map(entry => entry.id);
    const b = shuffleSponsors(SPONSOR_LIST, makeRng(42)).map(entry => entry.id);

    expect(SPONSOR_LIST.map(entry => entry.id)).toEqual(originalIds);
    expect([...a].sort()).toEqual([...originalIds].sort());
    expect([...b].sort()).toEqual([...originalIds].sort());
    expect(a).not.toEqual(b);
  });
});
