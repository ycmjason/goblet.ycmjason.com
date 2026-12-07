/**
 * Procedural canvas textures for the hall: the Goblet's hand-hewn wood grain and gilt rune band,
 * the stone of the pedestal, walls and floor, and the rune-inlaid medallion the Goblet stands on.
 * Seeded so every visit carves the same cup. Colour canvases are sRGB albedo; the lighting that
 * reads them is linear HDR.
 */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { seeded } from './random';
import type { Track } from './sceneParts';

const makeCanvas = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  return context === null ? undefined : { canvas, context };
};

const finish = (canvas: HTMLCanvasElement, colour: boolean): CanvasTexture => {
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = 4;
  if (colour) {
    texture.colorSpace = SRGBColorSpace;
  }
  return texture;
};

export type WoodTextures = { readonly map: CanvasTexture; readonly bump: CanvasTexture };

export const createWoodTextures = (): WoodTextures | undefined => {
  const size = 512;
  const colour = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  if (colour === undefined || bump === undefined) {
    return undefined;
  }
  const random = seeded(77);
  const c = colour.context;
  const b = bump.context;
  c.fillStyle = '#6e4627';
  c.fillRect(0, 0, size, size);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, size, size);

  // Broad tonal streaks.
  for (let i = 0; i < 26; i += 1) {
    const x = random() * size;
    const width = 8 + random() * 40;
    c.fillStyle = random() < 0.5 ? 'rgba(24,12,5,0.26)' : 'rgba(176,120,66,0.16)';
    for (const offset of [-size, 0, size]) {
      c.fillRect(x + offset, 0, width, size);
    }
  }

  // Wavy grain lines, wrapped across the seam.
  for (let i = 0; i < 170; i += 1) {
    const x0 = random() * size;
    const frequency = 0.01 + random() * 0.03;
    const phase = random() * 10;
    const amplitude = 1 + random() * 5;
    const dark = random() < 0.75;
    const alpha = 0.08 + random() * 0.24;
    const lineWidth = 0.5 + random() * 1.4;
    for (const offset of [-size, 0, size]) {
      c.beginPath();
      b.beginPath();
      for (let y = 0; y <= size; y += 4) {
        const x = x0 + offset + Math.sin(y * frequency + phase) * amplitude;
        if (y === 0) {
          c.moveTo(x, y);
          b.moveTo(x, y);
        } else {
          c.lineTo(x, y);
          b.lineTo(x, y);
        }
      }
      c.strokeStyle = dark ? `rgba(22,10,4,${alpha})` : `rgba(198,142,84,${alpha * 0.6})`;
      c.lineWidth = lineWidth;
      c.stroke();
      b.strokeStyle = dark ? `rgba(30,30,30,${alpha * 1.6})` : `rgba(200,200,200,${alpha})`;
      b.lineWidth = lineWidth;
      b.stroke();
    }
  }

  // Adze marks: short scooped strokes from the carver's blade.
  for (let i = 0; i < 140; i += 1) {
    const x = random() * size;
    const y = random() * size;
    const w = 6 + random() * 14;
    c.beginPath();
    c.ellipse(x, y, w, 2 + random() * 2, 0, 0, Math.PI);
    c.strokeStyle = `rgba(12,6,2,${0.2 + random() * 0.22})`;
    c.lineWidth = 1;
    c.stroke();
    b.beginPath();
    b.ellipse(x, y, w, 2.5, 0, 0, Math.PI);
    b.strokeStyle = 'rgba(20,20,20,0.5)';
    b.lineWidth = 2;
    b.stroke();
  }

  // A couple of knots.
  for (let i = 0; i < 3; i += 1) {
    const x = random() * size;
    const y = random() * size;
    for (let ring = 6; ring > 0; ring -= 1) {
      c.beginPath();
      c.ellipse(x, y, ring * 3.2, ring * 5.5, 0, 0, Math.PI * 2);
      c.strokeStyle = `rgba(20,9,3,${0.14 + ring * 0.02})`;
      c.stroke();
    }
  }

  const map = finish(colour.canvas, true);
  map.repeat.set(3, 1);
  const bumpTexture = finish(bump.canvas, false);
  bumpTexture.repeat.set(3, 1);
  return { map, bump: bumpTexture };
};

/** Angular rune strokes in a 10 x 16 cell (polylines of [x, y] pairs). */
const RUNES: readonly (readonly (readonly [number, number])[])[][] = [
  [
    [
      [2, 0],
      [2, 16],
    ],
    [
      [2, 2],
      [8, 6],
    ],
    [
      [2, 7],
      [8, 11],
    ],
  ],
  [
    [
      [2, 16],
      [2, 0],
      [8, 5],
      [8, 16],
    ],
  ],
  [
    [
      [5, 0],
      [5, 16],
    ],
    [
      [1, 4],
      [5, 8],
      [9, 4],
    ],
  ],
  [
    [
      [1, 2],
      [9, 14],
    ],
    [
      [9, 2],
      [1, 14],
    ],
  ],
  [
    [
      [5, 0],
      [9, 6],
      [5, 12],
      [1, 6],
      [5, 0],
    ],
    [
      [1, 16],
      [5, 12],
      [9, 16],
    ],
  ],
  [
    [
      [2, 0],
      [2, 16],
    ],
    [
      [2, 0],
      [8, 4],
      [2, 8],
      [8, 16],
    ],
  ],
  [
    [
      [8, 2],
      [2, 8],
      [8, 14],
    ],
  ],
  [
    [
      [2, 16],
      [2, 0],
      [8, 4],
      [2, 8],
    ],
  ],
];

type Glyph = (typeof RUNES)[number];

const strokeGlyph = (
  c: CanvasRenderingContext2D,
  glyph: Glyph,
  x: number,
  y: number,
  scale: number,
): void => {
  for (const stroke of glyph) {
    c.beginPath();
    stroke.forEach(([px, py], i) => {
      if (i === 0) {
        c.moveTo(x + px * scale, y + py * scale);
      } else {
        c.lineTo(x + px * scale, y + py * scale);
      }
    });
    c.stroke();
  }
};

export type RuneTextures = {
  /** The gilt-painted band as it looks unlit. */
  readonly map: CanvasTexture;
  /** A soft mask of the same strokes, for the light that wakes inside them. */
  readonly glow: CanvasTexture;
};

export const createRuneTextures = (): RuneTextures | undefined => {
  const width = 2048;
  const height = 128;
  const band = makeCanvas(width, height);
  const glow = makeCanvas(width / 2, height / 2);
  if (band === undefined || glow === undefined) {
    return undefined;
  }
  const c = band.context;
  const g = glow.context;
  const gradient = c.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#1a110a');
  gradient.addColorStop(0.5, '#0d0805');
  gradient.addColorStop(1, '#1a110a');
  c.fillStyle = gradient;
  c.fillRect(0, 0, width, height);
  g.fillStyle = '#000';
  g.fillRect(0, 0, width / 2, height / 2);

  // Gilt rules at the top and bottom of the carved band.
  c.fillStyle = '#c8a55a';
  c.fillRect(0, 6, width, 7);
  c.fillRect(0, height - 13, width, 7);
  c.fillStyle = 'rgba(255,230,170,0.5)';
  c.fillRect(0, 6, width, 2);
  c.fillRect(0, height - 13, width, 2);

  const random = seeded(31);
  const cellWidth = 64;
  const scale = 4.6;
  const top = (height - 16 * scale) / 2;
  c.lineCap = 'square';
  c.lineJoin = 'miter';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.scale(0.5, 0.5);
  for (let x = 12, index = 0; x < width - cellWidth / 2; x += cellWidth, index += 1) {
    const glyph = RUNES[(index * 5 + Math.floor(random() * 3)) % RUNES.length] ?? [];
    const worn = 0.6 + random() * 0.4;
    c.strokeStyle = `rgba(214,178,104,${worn})`;
    c.lineWidth = 6;
    strokeGlyph(c, glyph, x, top, scale);
    c.strokeStyle = `rgba(255,236,186,${worn * 0.35})`;
    c.lineWidth = 2;
    strokeGlyph(c, glyph, x, top, scale);

    // The glow: a wide soft halo under a thin hot filament, both wrapped across the seam.
    for (const offset of [0, -width, width]) {
      g.shadowColor = 'rgba(255,255,255,0.9)';
      g.shadowBlur = 14;
      g.strokeStyle = 'rgba(255,255,255,0.5)';
      g.lineWidth = 8;
      strokeGlyph(g, glyph, x + offset, top, scale);
      g.shadowBlur = 0;
      g.strokeStyle = 'rgba(255,255,255,0.95)';
      g.lineWidth = 2.6;
      strokeGlyph(g, glyph, x + offset, top, scale);
    }
  }
  // Rubbed wear.
  for (let i = 0; i < 900; i += 1) {
    c.fillStyle = `rgba(13,8,5,${0.2 + random() * 0.5})`;
    c.fillRect(random() * width, random() * height, 1 + random() * 5, 1 + random() * 3);
  }
  return { map: finish(band.canvas, true), glow: finish(glow.canvas, false) };
};

export const createStoneTexture = (): CanvasTexture | undefined => {
  const size = 256;
  const canvas = makeCanvas(size, size);
  if (canvas === undefined) {
    return undefined;
  }
  const c = canvas.context;
  const random = seeded(11);
  c.fillStyle = '#8a8f9c';
  c.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i += 1) {
    const dark = random() < 0.55;
    c.fillStyle = dark
      ? `rgba(18,20,26,${0.15 + random() * 0.35})`
      : `rgba(214,218,232,${0.05 + random() * 0.12})`;
    c.fillRect(random() * size, random() * size, 1 + random() * 2, 1 + random() * 2);
  }
  const texture = finish(canvas.canvas, true);
  texture.repeat.set(4, 2);
  return texture;
};

export type StoneSurfaceTextures = {
  readonly map: CanvasTexture;
  readonly bump: CanvasTexture;
  /** Roughness in the green channel: worn slabs polish, mortar stays matt. */
  readonly rough: CanvasTexture;
};

/** A slab's grey, nudged warm or cool so neighbouring stones never match. */
const slabColour = (tone: number, warmth: number): string =>
  `rgb(${Math.round(tone + warmth * 9)},${Math.round(tone + 2)},${Math.round(tone + 9 - warmth * 11)})`;

const grey = (value: number): string => {
  const v = Math.round(Math.min(255, Math.max(0, value)));
  return `rgb(${v},${v},${v})`;
};

/** Seamless Gothic flagstone paving, with bump and roughness, for the Great Hall floor. */
export const createFlagstoneTextures = (): StoneSurfaceTextures | undefined => {
  const size = 512;
  const colour = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  const rough = makeCanvas(size, size);
  if (colour === undefined || bump === undefined || rough === undefined) {
    return undefined;
  }
  const c = colour.context;
  const b = bump.context;
  const r = rough.context;
  const random = seeded(211);

  // Mortar bed, only a little darker than the stone so the paving never reads as a grid.
  c.fillStyle = '#5c5e67';
  c.fillRect(0, 0, size, size);
  b.fillStyle = '#181818';
  b.fillRect(0, 0, size, size);
  r.fillStyle = grey(244);
  r.fillRect(0, 0, size, size);

  const rows = 4;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const gap = 3;

  for (let row = 0; row < rows; row += 1) {
    const stagger = (row % 2) * (colW * 0.5);
    for (let col = -1; col <= cols; col += 1) {
      const x = col * colW + stagger + gap * 0.5;
      const y = row * rowH + gap * 0.5;
      const w = colW - gap;
      const h = rowH - gap;
      c.fillStyle = slabColour(108 + random() * 12, random() - 0.35);
      c.fillRect(x, y, w, h);

      // A worn lip along each slab so grazing firelight reads the joints.
      c.strokeStyle = 'rgba(214,224,246,0.1)';
      c.lineWidth = 1.5;
      c.strokeRect(x + 1, y + 1, w - 2, h - 2);
      c.strokeStyle = 'rgba(8,9,12,0.12)';
      c.lineWidth = 2;
      c.strokeRect(x, y, w, h);

      const height = 152 + Math.floor(random() * 44);
      b.fillStyle = grey(height);
      b.fillRect(x + 2, y + 2, w - 4, h - 4);
      b.strokeStyle = 'rgb(90,90,90)';
      b.lineWidth = 3;
      b.strokeRect(x + 1, y + 1, w - 2, h - 2);

      r.fillStyle = grey(84 + random() * 16);
      r.fillRect(x, y, w, h);
    }
  }

  // Mineral speckle, hairline wear, and a few polished patches where centuries of feet passed.
  for (let i = 0; i < 4200; i += 1) {
    const px = random() * size;
    const py = random() * size;
    const dark = random() < 0.58;
    c.fillStyle = dark
      ? `rgba(10,11,16,${0.12 + random() * 0.25})`
      : `rgba(206,216,238,${0.03 + random() * 0.08})`;
    c.fillRect(px, py, 1 + random() * 3, 1 + random() * 2);
    b.fillStyle = dark ? 'rgba(60,60,60,0.22)' : 'rgba(220,220,220,0.14)';
    b.fillRect(px, py, 1 + random() * 2, 1 + random() * 2);
  }
  for (let i = 0; i < 26; i += 1) {
    const px = random() * size;
    const py = random() * size;
    const radius = 18 + random() * 46;
    for (const [ox, oy] of [
      [0, 0],
      [size, 0],
      [-size, 0],
      [0, size],
      [0, -size],
    ] as const) {
      const polish = r.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, radius);
      polish.addColorStop(0, 'rgba(66,66,66,0.4)');
      polish.addColorStop(1, 'rgba(66,66,66,0)');
      r.fillStyle = polish;
      r.fillRect(px + ox - radius, py + oy - radius, radius * 2, radius * 2);
    }
  }

  const textures = {
    map: finish(colour.canvas, true),
    bump: finish(bump.canvas, false),
    rough: finish(rough.canvas, false),
  };
  for (const texture of Object.values(textures)) {
    texture.repeat.set(17, 17);
  }
  return textures;
};

export type WallTextures = { readonly map: CanvasTexture; readonly bump: CanvasTexture };

/** Seamless ashlar courses, with a bump map, for the Gothic chamber walls. */
export const createAshlarTextures = (): WallTextures | undefined => {
  const size = 512;
  const colour = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  if (colour === undefined || bump === undefined) {
    return undefined;
  }
  const c = colour.context;
  const b = bump.context;
  const random = seeded(313);

  c.fillStyle = '#16171b';
  c.fillRect(0, 0, size, size);
  b.fillStyle = '#1e1e1e';
  b.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const gap = 3.5;

  for (let row = 0; row < rows; row += 1) {
    const stagger = (row % 2) * (colW * 0.5);
    for (let col = -1; col <= cols; col += 1) {
      const x = col * colW + stagger + gap * 0.5;
      const y = row * rowH + gap * 0.5;
      const w = colW - gap;
      const h = rowH - gap;
      c.fillStyle = slabColour(92 + random() * 38, random() - 0.2);
      c.fillRect(x, y, w, h);

      c.strokeStyle = 'rgba(214,222,242,0.13)';
      c.lineWidth = 1;
      c.strokeRect(x + 1, y + 1, w - 2, h - 2);

      b.fillStyle = grey(158 + random() * 42);
      b.fillRect(x + 1, y + 1, w - 2, h - 2);
    }
  }

  for (let i = 0; i < 3200; i += 1) {
    const px = random() * size;
    const py = random() * size;
    const dark = random() < 0.6;
    c.fillStyle = dark
      ? `rgba(9,10,14,${0.14 + random() * 0.28})`
      : `rgba(210,218,238,${0.03 + random() * 0.08})`;
    c.fillRect(px, py, 1 + random() * 2.5, 1 + random() * 2);
  }

  const map = finish(colour.canvas, true);
  map.repeat.set(0.22, 0.22);
  const bumpTexture = finish(bump.canvas, false);
  bumpTexture.repeat.set(0.22, 0.22);
  return { map, bump: bumpTexture };
};

/** World radius of the inlaid medallion the pedestal stands on. */
export const MEDALLION_RADIUS = 8.4;

/** Concentric stone rings, inner to outer: `[inner radius, outer radius, slab count]`. */
const MEDALLION_RINGS: readonly (readonly [number, number, number])[] = [
  [0, 2.05, 1],
  [2.05, 3.1, 12],
  [3.17, 4.5, 1],
  [4.57, 6.5, 24],
  [6.56, 7.9, 36],
  [7.9, MEDALLION_RADIUS, 1],
];
/** Brass inlay bands between the rings: `[centre radius, width]`. */
const MEDALLION_BRASS: readonly (readonly [number, number])[] = [
  [3.135, 0.07],
  [4.535, 0.07],
  [6.53, 0.06],
];
const MEDALLION_RUNE_RADIUS = 3.835;
const MEDALLION_RUNE_COUNT = 24;

type MedallionInk = {
  readonly joint: string;
  readonly stone: (ring: number, random: () => number) => string;
  /** The inlay bands between the rings. */
  readonly brass: string;
  /** The inscription itself. */
  readonly runes: string;
};

/** Paints the medallion once per map, so colour, roughness/metalness and bump always agree. */
const paintMedallion = (c: CanvasRenderingContext2D, size: number, ink: MedallionInk): void => {
  const random = seeded(977);
  const centre = size / 2;
  const px = size / (2 * MEDALLION_RADIUS);
  c.fillStyle = ink.joint;
  c.fillRect(0, 0, size, size);

  MEDALLION_RINGS.forEach(([inner, outer, slabs], ring) => {
    const joint = slabs > 1 ? 0.034 / ((inner + outer) / 2) : 0;
    const offset = ring * 0.37;
    for (let slab = 0; slab < slabs; slab += 1) {
      const a0 = offset + (slab / slabs) * Math.PI * 2 + joint / 2;
      const a1 = offset + ((slab + 1) / slabs) * Math.PI * 2 - joint / 2;
      c.beginPath();
      c.arc(centre, centre, (outer - 0.017) * px, a0, a1);
      c.arc(centre, centre, Math.max(0, inner + 0.017) * px, a1, a0, true);
      c.closePath();
      c.fillStyle = ink.stone(ring, random);
      c.fill();
    }
  });

  c.strokeStyle = ink.brass;
  for (const [radius, width] of MEDALLION_BRASS) {
    c.lineWidth = width * px;
    c.beginPath();
    c.arc(centre, centre, radius * px, 0, Math.PI * 2);
    c.stroke();
  }

  // The inscription: brass runes set into the dark band, read facing the Goblet.
  const scale = (0.66 * px) / 16;
  c.strokeStyle = ink.runes;
  c.lineWidth = Math.max(1.4, 0.052 * px);
  c.lineCap = 'square';
  c.lineJoin = 'miter';
  for (let i = 0; i < MEDALLION_RUNE_COUNT; i += 1) {
    const glyph = RUNES[(i * 3 + 1) % RUNES.length] ?? [];
    c.save();
    c.translate(centre, centre);
    c.rotate((i / MEDALLION_RUNE_COUNT) * Math.PI * 2);
    c.translate(0, -MEDALLION_RUNE_RADIUS * px);
    strokeGlyph(c, glyph, -5 * scale, -8 * scale, scale);
    c.restore();
  }
};

export type MedallionTextures = {
  readonly map: CanvasTexture;
  /** Roughness in green, metalness in blue. */
  readonly surface: CanvasTexture;
  readonly bump: CanvasTexture;
  /** The inscription alone (and a ghost of the inlay bands), for when it answers the fire. */
  readonly glow: CanvasTexture;
};

/** The circular inlaid floor the Goblet stands on: stone rings, brass bands, a rune inscription. */
export const createMedallionTextures = (): MedallionTextures | undefined => {
  const size = 1024;
  const colour = makeCanvas(size, size);
  const surface = makeCanvas(size / 2, size / 2);
  const bump = makeCanvas(size / 2, size / 2);
  const glow = makeCanvas(size / 2, size / 2);
  if (colour === undefined || surface === undefined || bump === undefined || glow === undefined) {
    return undefined;
  }

  /** Ring 2 is the dark inscription band; the outer border is darker again. */
  const tone = (ring: number, random: () => number): number => {
    if (ring === 2) {
      return 52 + random() * 8;
    }
    if (ring === 5) {
      return 70 + random() * 10;
    }
    return 106 + random() * 22;
  };
  paintMedallion(colour.context, size, {
    joint: '#15161a',
    stone: (ring, random) => slabColour(tone(ring, random), random() - 0.3),
    brass: '#b8924a',
    runes: '#b8924a',
  });
  // Roughness (green) and metalness (blue): polished stone, matt joints, bright brass.
  paintMedallion(surface.context, size / 2, {
    joint: 'rgb(0,244,0)',
    stone: (ring, random) => `rgb(0,${Math.round(ring === 2 ? 74 : 84 + random() * 18)},0)`,
    brass: 'rgb(0,76,255)',
    runes: 'rgb(0,76,255)',
  });
  paintMedallion(bump.context, size / 2, {
    joint: grey(40),
    stone: (_ring, random) => grey(150 + random() * 40),
    brass: grey(214),
    runes: grey(214),
  });
  paintMedallion(glow.context, size / 2, {
    joint: '#000',
    stone: () => '#000',
    brass: grey(46),
    runes: '#fff',
  });

  const random = seeded(733);
  const c = colour.context;
  for (let i = 0; i < 9000; i += 1) {
    const dark = random() < 0.6;
    c.fillStyle = dark
      ? `rgba(10,11,16,${0.1 + random() * 0.2})`
      : `rgba(210,218,238,${0.03 + random() * 0.07})`;
    c.fillRect(random() * size, random() * size, 1 + random() * 3, 1 + random() * 2);
  }

  return {
    map: finish(colour.canvas, true),
    surface: finish(surface.canvas, false),
    bump: finish(bump.canvas, false),
    glow: finish(glow.canvas, false),
  };
};

/**
 * Tactile cream cotton-rag texture for the 3D quarter-folded paper mesh. Immediately paints fibre
 * shading and crisp fold creases, then composites `paper.webp` once loaded.
 */
export const createFoldedPaperTexture = (paperUrl: string): CanvasTexture | undefined => {
  const width = 256;
  const height = 304;
  const result = makeCanvas(width, height);
  if (result === undefined) {
    return undefined;
  }
  const { canvas, context: c } = result;

  const paint = (grain?: HTMLImageElement) => {
    const grad = c.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#f7f1e3');
    grad.addColorStop(0.55, '#ede3ce');
    grad.addColorStop(1, '#dfd2b8');
    c.fillStyle = grad;
    c.fillRect(0, 0, width, height);

    if (grain !== undefined) {
      c.save();
      c.globalCompositeOperation = 'multiply';
      c.globalAlpha = 0.42;
      c.drawImage(grain, 0, 0, width, height);
      c.restore();
    } else {
      const random = seeded(91);
      for (let i = 0; i < 1600; i += 1) {
        c.fillStyle = random() < 0.5 ? 'rgba(90,72,50,0.045)' : 'rgba(255,252,245,0.06)';
        c.fillRect(random() * width, random() * height, 1 + random() * 2, 1 + random() * 2);
      }
    }

    // Subtle reversed ink-rule bleed-through from the folded interior.
    c.strokeStyle = 'rgba(31,25,20,0.065)';
    c.lineWidth = 1.2;
    for (const y of [74, 118, 198, 226, 254]) {
      c.beginPath();
      c.moveTo(28, y);
      c.lineTo(width - 34, y);
      c.stroke();
    }

    // Quarter-fold spine shading along the left and top edges.
    const leftSpine = c.createLinearGradient(0, 0, 20, 0);
    leftSpine.addColorStop(0, 'rgba(65,48,30,0.18)');
    leftSpine.addColorStop(0.28, 'rgba(255,252,245,0.28)');
    leftSpine.addColorStop(1, 'rgba(255,252,245,0)');
    c.fillStyle = leftSpine;
    c.fillRect(0, 0, 20, height);

    const topSpine = c.createLinearGradient(0, 0, 0, 18);
    topSpine.addColorStop(0, 'rgba(65,48,30,0.15)');
    topSpine.addColorStop(0.32, 'rgba(255,252,245,0.25)');
    topSpine.addColorStop(1, 'rgba(255,252,245,0)');
    c.fillStyle = topSpine;
    c.fillRect(0, 0, width, 18);

    // Crisp horizontal and vertical quarter-fold memory crease ridges across the face.
    const hCrease = c.createLinearGradient(0, height * 0.5 - 10, 0, height * 0.5 + 10);
    hCrease.addColorStop(0, 'rgba(31,25,20,0)');
    hCrease.addColorStop(0.45, 'rgba(31,25,20,0.22)');
    hCrease.addColorStop(0.55, 'rgba(255,255,255,0.52)');
    hCrease.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = hCrease;
    c.fillRect(0, height * 0.5 - 10, width, 20);

    const vCrease = c.createLinearGradient(width * 0.5 - 9, 0, width * 0.5 + 9, 0);
    vCrease.addColorStop(0, 'rgba(31,25,20,0)');
    vCrease.addColorStop(0.45, 'rgba(31,25,20,0.19)');
    vCrease.addColorStop(0.55, 'rgba(255,255,255,0.46)');
    vCrease.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = vCrease;
    c.fillRect(width * 0.5 - 9, 0, 18, height);

    // Crisp outer edge shade.
    c.strokeStyle = 'rgba(72,56,38,0.22)';
    c.lineWidth = 2;
    c.strokeRect(1, 1, width - 2, height - 2);
  };

  paint();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;

  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    paint(img);
    texture.needsUpdate = true;
  };
  img.src = paperUrl;

  return texture;
};

/** Every procedural texture in the hall, painted once and shared between the parts that use it. */
export type HallTextures = {
  readonly wood: WoodTextures | undefined;
  readonly runes: RuneTextures | undefined;
  readonly stone: CanvasTexture | undefined;
  readonly flagstones: StoneSurfaceTextures | undefined;
  readonly ashlar: WallTextures | undefined;
  readonly medallion: MedallionTextures | undefined;
  readonly paper: CanvasTexture | undefined;
};

export const createHallTextures = (
  track: Track,
  maxAnisotropy: number,
  paperUrl: string,
): HallTextures => {
  const textures: HallTextures = {
    wood: createWoodTextures(),
    runes: createRuneTextures(),
    stone: createStoneTexture(),
    flagstones: createFlagstoneTextures(),
    ashlar: createAshlarTextures(),
    medallion: createMedallionTextures(),
    paper: createFoldedPaperTexture(paperUrl),
  };
  const all = Object.values(textures).flatMap(entry => {
    if (entry === undefined) {
      return [];
    }
    return entry instanceof CanvasTexture ? [entry] : Object.values(entry);
  });
  for (const texture of all) {
    texture.anisotropy = maxAnisotropy;
    track(texture);
  }
  return textures;
};
