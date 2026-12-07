/**
 * The colour of the Goblet's light, in linear RGB: cobalt at rest, through white-gold, to
 * crimson-gold while an application burns. Lights and materials that cannot run the shader ramp
 * in `glsl.ts` take their colour from here, so the whole hall turns together.
 */
import { Color } from 'three';

const COOL = new Color(0.16, 0.42, 1.0);
const MID = new Color(1.0, 0.88, 0.72);
const WARM = new Color(1.0, 0.36, 0.07);

/** Blends `a → b → c` as `t` runs `0 → 1`, writing into `out`. */
const rampColour = (out: Color, a: Color, b: Color, c: Color, t: number): Color =>
  t < 0.5 ? out.copy(a).lerp(b, t * 2) : out.copy(b).lerp(c, t * 2 - 1);

export const firelightColour = (out: Color, burn: number): Color =>
  rampColour(out, COOL, MID, WARM, burn);
