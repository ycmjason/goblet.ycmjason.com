/**
 * The hall shell in `index.html` paints the Goblet's ember before any script runs, so its position
 * is plain CSS. These tests evaluate that CSS against `computeHallLayout` so the two cannot drift.
 */
import { describe, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import { computeHallLayout, DESKTOP_MIN_WIDTH } from './scene/layout';

type Viewport = { readonly width: number; readonly height: number };

const shellCss = (() => {
  const match = /<style>([\s\S]*?)<\/style>/.exec(indexHtml);
  if (match?.[1] === undefined) {
    throw new Error('index.html has no inline <style> for the hall shell');
  }
  return match[1];
})();

/** The body of the first `prelude { ... }` block at or after `from`, braces balanced. */
const ruleBody = (css: string, prelude: string, from = 0): string => {
  const at = css.indexOf(`${prelude} {`, from);
  if (at < 0) {
    throw new Error(`index.html has no "${prelude}" block`);
  }
  const open = at + prelude.length + 1;
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    depth += css[i] === '{' ? 1 : 0;
    depth -= css[i] === '}' ? 1 : 0;
    if (depth === 0) {
      return css.slice(open + 1, i);
    }
  }
  throw new Error(`"${prelude}" is never closed`);
};

/** The `#hall-shell { ... }` declarations at the top level, and inside the desktop media query. */
const shellBlocks = {
  base: ruleBody(shellCss, '#hall-shell'),
  desktop: ruleBody(
    ruleBody(shellCss, `@media (min-width: ${DESKTOP_MIN_WIDTH}px)`),
    '#hall-shell',
  ),
};

const declaration = (block: string, name: string): string | undefined =>
  new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim();

/** Evaluates the tiny CSS length grammar the shell uses: `px`, `vw`, `dvh`, `min()` and `clamp()`. */
const evaluate = (expression: string, { width, height }: Viewport): number => {
  const value = expression.trim();
  const unit = /^(-?[\d.]+)(px|vw|dvh)$/.exec(value);
  if (unit?.[1] !== undefined) {
    const n = Number(unit[1]);
    if (unit[2] === 'vw') {
      return (n * width) / 100;
    }
    if (unit[2] === 'dvh') {
      return (n * height) / 100;
    }
    return n;
  }
  const call = /^(min|clamp)\((.*)\)$/.exec(value);
  if (call?.[2] === undefined) {
    throw new Error(`Unsupported CSS length in the hall shell: ${value}`);
  }
  const args: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of call[2]) {
    if (char === ',' && depth === 0) {
      args.push(current);
      current = '';
      continue;
    }
    depth += char === '(' ? 1 : 0;
    depth -= char === ')' ? 1 : 0;
    current += char;
  }
  args.push(current);
  const values = args.map(arg => evaluate(arg, { width, height }));
  if (call[1] === 'min') {
    return Math.min(...values);
  }
  const [min = 0, preferred = 0, max = 0] = values;
  return Math.min(max, Math.max(min, preferred));
};

const shellFor = (viewport: Viewport) => {
  const desktop = viewport.width >= DESKTOP_MIN_WIDTH;
  const read = (name: string): number => {
    const value =
      (desktop ? declaration(shellBlocks.desktop, name) : undefined) ??
      declaration(shellBlocks.base, name);
    if (value === undefined) {
      throw new Error(`#hall-shell sets no ${name}`);
    }
    return evaluate(value, viewport);
  };
  return { rimX: read('--shell-x'), rimY: read('--shell-y'), unit: read('--shell-u') };
};

const VIEWPORTS: readonly Viewport[] = [
  // Desktop: common laptops and monitors, a short wide window, a tall narrow one, and the clamps.
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
  { width: 1600, height: 560 },
  { width: 900, height: 1200 },
  { width: 1024, height: 640 },
  // Mobile: phones in portrait and landscape, a small tablet, and the clamps.
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
  { width: 430, height: 932 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
  { width: 899, height: 1400 },
  { width: 600, height: 300 },
];

describe('the hall shell in index.html', () => {
  it.each(VIEWPORTS)('puts the ember where the Goblet arrives at $width x $height', viewport => {
    const layout = computeHallLayout(viewport.width, viewport.height, 'arrival');
    const shell = shellFor(viewport);
    expect(shell.rimX).toBeCloseTo(layout.rimX, 1);
    expect(shell.rimY).toBeCloseTo(layout.rimY, 1);
    // The rim's half-width is `100 * scale` px.
    expect(shell.unit).toBeCloseTo(100 * layout.scale, 1);
  });

  it('precedes #root in the document and sits at z-index 0', () => {
    const shellAt = indexHtml.indexOf('<div id="hall-shell" aria-hidden="true">');
    expect(indexHtml.indexOf('<div id="root">')).toBeGreaterThan(-1);
    expect(shellAt).toBeGreaterThan(-1);
    expect(shellAt).toBeLessThan(indexHtml.indexOf('<div id="root">'));
    expect(declaration(shellBlocks.base, 'z-index')).toBe('0');
  });

  it('centres the 9u ember 0.6u above the arrival rim with immediate reveal visibility', () => {
    const glow = ruleBody(shellCss, '#hall-shell .shell-glow');
    const ember = ruleBody(shellCss, '#hall-shell .shell-ember');
    expect(declaration(glow, 'left')).toBe('var(--shell-x)');
    expect(declaration(glow, 'top')).toBe('calc(var(--shell-y) - 0.6 * var(--shell-u))');
    expect(declaration(glow, 'transition')).toContain('visibility 0s linear 0s');
    expect(declaration(ember, 'width')).toBe('calc(9 * var(--shell-u))');
    expect(declaration(ember, 'height')).toBe('calc(9 * var(--shell-u))');
  });

  it('only animates opacity and transform', () => {
    const keyframes = ruleBody(shellCss, '@keyframes shell-breathe');
    const properties = [...keyframes.matchAll(/([a-z-]+):/g)].map(match => match[1]);
    expect(properties.length).toBeGreaterThan(0);
    expect(new Set(properties)).toEqual(new Set(['opacity', 'transform']));
  });

  it('fades and pauses the ember once settled or outside arrival', () => {
    const hiddenGlow = ruleBody(
      shellCss,
      'html[data-renderer="webgl"] #hall-shell .shell-glow,\n    html[data-renderer="fallback"] #hall-shell .shell-glow,\n    html[data-stage]:not([data-stage="arrival"]) #hall-shell .shell-glow',
    );
    expect(declaration(hiddenGlow, 'opacity')).toBe('0');
    expect(declaration(hiddenGlow, 'visibility')).toBe('hidden');
    expect(declaration(hiddenGlow, 'transition')).toContain('visibility 0s linear 550ms');

    const pausedEmber = ruleBody(
      shellCss,
      'html[data-renderer="webgl"] #hall-shell .shell-ember,\n    html[data-renderer="fallback"] #hall-shell .shell-ember,\n    html[data-stage]:not([data-stage="arrival"]) #hall-shell .shell-ember',
    );
    expect(declaration(pausedEmber, 'animation-play-state')).toBe('paused');
  });

  it('hides the ember under reduced motion', () => {
    const ember = ruleBody(
      ruleBody(shellCss, '@media (prefers-reduced-motion: reduce)'),
      '#hall-shell .shell-ember',
    );
    expect(declaration(ember, 'animation')).toBe('none');
    expect(declaration(ember, 'opacity')).toBe('0');
  });
});
