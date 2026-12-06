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

export type StoneSurfaceTextures = { readonly map: CanvasTexture; readonly bump: CanvasTexture };

/** Seamless dark Gothic flagstone paving slabs + bump map for the 3D Great Hall floor. */
export const createFlagstoneTextures = (): StoneSurfaceTextures | undefined => {
  const size = 512;
  const colour = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  if (colour === undefined || bump === undefined) {
    return undefined;
  }
  const c = colour.context;
  const b = bump.context;
  const random = seeded(211);

  // Dark mortar bed.
  c.fillStyle = '#090b12';
  c.fillRect(0, 0, size, size);
  b.fillStyle = '#181818';
  b.fillRect(0, 0, size, size);

  const rows = 4;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const gap = 5;

  for (let row = 0; row < rows; row += 1) {
    const stagger = (row % 2) * (colW * 0.5);
    for (let col = -1; col <= cols; col += 1) {
      const x = col * colW + stagger + gap * 0.5;
      const y = row * rowH + gap * 0.5;
      const w = colW - gap;
      const h = rowH - gap;
      const shade = 48 + Math.floor(random() * 24);
      const blue = shade + 16 + Math.floor(random() * 10);
      c.fillStyle = `rgb(${shade},${shade + 6},${blue})`;
      c.fillRect(x, y, w, h);

      // Subtle bevel catch along top/left slab lips so grazing flame light reads distance.
      c.strokeStyle = 'rgba(175,198,242,0.14)';
      c.lineWidth = 1.5;
      c.strokeRect(x + 1, y + 1, w - 2, h - 2);

      // Soft darker border right next to the mortar.
      c.strokeStyle = 'rgba(5,7,12,0.45)';
      c.lineWidth = 2;
      c.strokeRect(x, y, w, h);

      const bVal = 152 + Math.floor(random() * 44);
      b.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      b.fillRect(x + 2, y + 2, w - 4, h - 4);
      b.strokeStyle = 'rgb(90,90,90)';
      b.lineWidth = 3;
      b.strokeRect(x + 1, y + 1, w - 2, h - 2);
    }
  }

  // Worn mineral speckles & hairline cracks.
  for (let i = 0; i < 4200; i += 1) {
    const px = random() * size;
    const py = random() * size;
    const dark = random() < 0.58;
    c.fillStyle = dark
      ? `rgba(6,8,14,${0.12 + random() * 0.25})`
      : `rgba(170,192,232,${0.03 + random() * 0.08})`;
    c.fillRect(px, py, 1 + random() * 3, 1 + random() * 2);
    b.fillStyle = dark ? 'rgba(60,60,60,0.22)' : 'rgba(220,220,220,0.14)';
    b.fillRect(px, py, 1 + random() * 2, 1 + random() * 2);
  }

  const map = finish(colour.canvas, true);
  map.repeat.set(17, 17);
  const bumpTexture = finish(bump.canvas, false);
  bumpTexture.repeat.set(17, 17);
  return { map, bump: bumpTexture };
};

/** Seamless dark ashlar stone courses + bump map for the Gothic chamber walls and piers. */
export const createAshlarTextures = (): StoneSurfaceTextures | undefined => {
  const size = 512;
  const colour = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  if (colour === undefined || bump === undefined) {
    return undefined;
  }
  const c = colour.context;
  const b = bump.context;
  const random = seeded(313);

  c.fillStyle = '#090b11';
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
      const tone = 56 + Math.floor(random() * 26);
      c.fillStyle = `rgb(${tone},${tone + 7},${tone + 20})`;
      c.fillRect(x, y, w, h);

      c.strokeStyle = 'rgba(170,192,236,0.12)';
      c.lineWidth = 1;
      c.strokeRect(x + 1, y + 1, w - 2, h - 2);

      const bVal = 158 + Math.floor(random() * 42);
      b.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      b.fillRect(x + 1, y + 1, w - 2, h - 2);
    }
  }

  for (let i = 0; i < 3200; i += 1) {
    const px = random() * size;
    const py = random() * size;
    const dark = random() < 0.6;
    c.fillStyle = dark
      ? `rgba(5,7,12,${0.14 + random() * 0.28})`
      : `rgba(175,196,238,${0.03 + random() * 0.08})`;
    c.fillRect(px, py, 1 + random() * 2.5, 1 + random() * 2);
  }

  const map = finish(colour.canvas, true);
  map.repeat.set(0.22, 0.22);
  const bumpTexture = finish(bump.canvas, false);
  bumpTexture.repeat.set(0.22, 0.22);
  return { map, bump: bumpTexture };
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
