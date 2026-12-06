/**
 * Procedural canvas textures for the carved Goblet: hand-hewn wood grain, the worn gilt rune band,
 * and speckled blue-grey stone. Seeded so every visit carves the same cup.
 */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';

export const seeded = (seed: number) => {
  let state = seed | 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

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
  c.fillStyle = '#3b2717';
  c.fillRect(0, 0, size, size);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, size, size);

  // Broad tonal streaks.
  for (let i = 0; i < 26; i += 1) {
    const x = random() * size;
    const width = 8 + random() * 40;
    c.fillStyle = random() < 0.5 ? 'rgba(10,6,3,0.22)' : 'rgba(120,84,48,0.12)';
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
      c.strokeStyle = dark ? `rgba(8,4,2,${alpha})` : `rgba(150,110,70,${alpha * 0.6})`;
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
    c.strokeStyle = `rgba(0,0,0,${0.18 + random() * 0.2})`;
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
      c.strokeStyle = `rgba(10,5,2,${0.12 + ring * 0.02})`;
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

export const createRuneTexture = (): CanvasTexture | undefined => {
  const width = 2048;
  const height = 128;
  const canvas = makeCanvas(width, height);
  if (canvas === undefined) {
    return undefined;
  }
  const c = canvas.context;
  const gradient = c.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#1a110a');
  gradient.addColorStop(0.5, '#0d0805');
  gradient.addColorStop(1, '#1a110a');
  c.fillStyle = gradient;
  c.fillRect(0, 0, width, height);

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
  const glyphHeight = 16 * scale;
  const top = (height - glyphHeight) / 2;
  c.lineCap = 'square';
  c.lineJoin = 'miter';
  for (let x = 12, index = 0; x < width - cellWidth / 2; x += cellWidth, index += 1) {
    const glyph = RUNES[(index * 5 + Math.floor(random() * 3)) % RUNES.length] ?? [];
    const worn = 0.6 + random() * 0.4;
    for (const stroke of glyph) {
      c.beginPath();
      stroke.forEach(([px, py], i) => {
        const sx = x + px * scale;
        const sy = top + py * scale;
        if (i === 0) {
          c.moveTo(sx, sy);
        } else {
          c.lineTo(sx, sy);
        }
      });
      c.strokeStyle = `rgba(214,178,104,${worn})`;
      c.lineWidth = 6;
      c.stroke();
      c.strokeStyle = `rgba(255,236,186,${worn * 0.35})`;
      c.lineWidth = 2;
      c.stroke();
    }
  }
  // Rubbed wear.
  for (let i = 0; i < 900; i += 1) {
    c.fillStyle = `rgba(13,8,5,${0.2 + random() * 0.5})`;
    c.fillRect(random() * width, random() * height, 1 + random() * 5, 1 + random() * 3);
  }
  return finish(canvas.canvas, true);
};

export const createStoneTexture = (): CanvasTexture | undefined => {
  const size = 256;
  const canvas = makeCanvas(size, size);
  if (canvas === undefined) {
    return undefined;
  }
  const c = canvas.context;
  const random = seeded(11);
  c.fillStyle = '#7d8597';
  c.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i += 1) {
    const dark = random() < 0.55;
    c.fillStyle = dark
      ? `rgba(10,12,18,${0.15 + random() * 0.35})`
      : `rgba(200,210,235,${0.05 + random() * 0.12})`;
    c.fillRect(random() * size, random() * size, 1 + random() * 2, 1 + random() * 2);
  }
  const texture = finish(canvas.canvas, true);
  texture.repeat.set(4, 2);
  return texture;
};
