/**
 * The carved Goblet's silhouette, shared by the Three.js lathe and the static SVG poster so both
 * renderers draw the same cup.
 */

/** Goblet profile in sketch units: [depth below the rim, half-width]. */
export const PROFILE: readonly (readonly [number, number])[] = [
  [0, 100],
  [8, 99],
  [22, 97],
  [60, 92],
  [110, 82],
  [150, 68],
  [180, 50],
  [198, 33],
  [206, 25],
  [214, 31],
  [222, 36],
  [230, 31],
  [238, 21],
  [258, 17],
  [266, 25],
  [274, 25],
  [282, 17],
  [298, 19],
  [316, 31],
  [332, 58],
  [344, 86],
  [350, 94],
  [358, 94],
];
export const RUNE_BAND: readonly [number, number] = [34, 60];

export const catmullRom = (
  points: readonly (readonly [number, number])[],
  steps: number,
): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    if (p0 === undefined || p1 === undefined || p2 === undefined || p3 === undefined) {
      continue;
    }
    for (let k = 0; k < steps; k += 1) {
      const t = k / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 *
        (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  const last = points[points.length - 1];
  if (last !== undefined) {
    out.push([last[0], last[1]]);
  }
  return out;
};

export const DENSE = catmullRom(PROFILE, 6);

export const radiusAt = (depth: number): number => {
  for (let i = 0; i < DENSE.length - 1; i += 1) {
    const a = DENSE[i];
    const b = DENSE[i + 1];
    if (a !== undefined && b !== undefined && depth >= a[0] && depth <= b[0]) {
      return a[1] + (b[1] - a[1]) * ((depth - a[0]) / (b[0] - a[0] || 1));
    }
  }
  return DENSE[DENSE.length - 1]?.[1] ?? 94;
};
