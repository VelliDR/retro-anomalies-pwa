import { rgbToOklab, type OKLab, type RGB } from '../../core/ColorSpace.ts';
import { createSeededRng } from '../../core/Noise.ts';

export type BlockId =
  | 'dirt'
  | 'coarse_dirt'
  | 'grass_top'
  | 'grass_side'
  | 'stone'
  | 'cobblestone'
  | 'stone_bricks'
  | 'deepslate'
  | 'bedrock'
  | 'sand'
  | 'sandstone'
  | 'snow'
  | 'ice'
  | 'water'
  | 'oak_planks'
  | 'spruce_planks'
  | 'birch_planks'
  | 'oak_log_top'
  | 'oak_log_side'
  | 'oak_leaves'
  | 'cherry_leaves'
  | 'moss_block'
  | 'bricks'
  | 'terracotta'
  | 'tnt_top'
  | 'tnt_side'
  | 'obsidian'
  | 'netherrack'
  | 'glowstone'
  | 'sea_lantern'
  | 'lava'
  | 'coal_ore'
  | 'iron_ore'
  | 'gold_ore'
  | 'diamond_ore'
  | 'emerald_ore'
  | 'redstone_ore'
  | 'lapis_ore'
  | 'gold_block'
  | 'emerald_block'
  | 'lapis_block'
  | 'amethyst_block'
  | 'copper_block'
  | 'white_concrete'
  | 'light_gray_concrete'
  | 'gray_concrete'
  | 'black_concrete'
  | 'red_concrete'
  | 'orange_concrete'
  | 'yellow_concrete'
  | 'lime_concrete'
  | 'green_concrete'
  | 'cyan_concrete'
  | 'light_blue_concrete'
  | 'blue_concrete'
  | 'purple_concrete'
  | 'magenta_concrete'
  | 'pink_concrete'
  | 'brown_concrete'
  | 'smooth_quartz'
  | 'white_terracotta'
  | 'light_gray_terracotta'
  | 'gray_terracotta'
  | 'brown_terracotta'
  | 'yellow_terracotta'
  | 'light_gray_wool'
  | 'dark_oak_planks'
  | 'mud'
  | 'shroomlight';

export interface BlockMetadata {
  readonly id: BlockId;
  readonly index: number;
  readonly sideIndex: number;
  readonly matchable: boolean;
  readonly emissive: number;
  readonly emissiveRgb: RGB;
  readonly reflectivity: number;
  readonly isWater: boolean;
  readonly saturation: number;
  readonly lab: OKLab;
  readonly avgRgb: RGB;
}

export const ATLAS_GRID_COLS = 8;
export const ATLAS_GRID_ROWS = 9;
export const TILE_SIZE = 16;
export const ATLAS_WIDTH = ATLAS_GRID_COLS * TILE_SIZE;
export const ATLAS_HEIGHT = ATLAS_GRID_ROWS * TILE_SIZE;

const BLOCK_ORDER: readonly BlockId[] = [
  'dirt',
  'coarse_dirt',
  'grass_top',
  'grass_side',
  'stone',
  'cobblestone',
  'stone_bricks',
  'deepslate',
  'bedrock',
  'sand',
  'sandstone',
  'snow',
  'ice',
  'water',
  'oak_planks',
  'spruce_planks',
  'birch_planks',
  'oak_log_top',
  'oak_log_side',
  'oak_leaves',
  'cherry_leaves',
  'moss_block',
  'bricks',
  'terracotta',
  'tnt_top',
  'tnt_side',
  'obsidian',
  'netherrack',
  'glowstone',
  'sea_lantern',
  'lava',
  'coal_ore',
  'iron_ore',
  'gold_ore',
  'diamond_ore',
  'emerald_ore',
  'redstone_ore',
  'lapis_ore',
  'gold_block',
  'emerald_block',
  'lapis_block',
  'amethyst_block',
  'copper_block',
  'white_concrete',
  'light_gray_concrete',
  'gray_concrete',
  'black_concrete',
  'red_concrete',
  'orange_concrete',
  'yellow_concrete',
  'lime_concrete',
  'green_concrete',
  'cyan_concrete',
  'light_blue_concrete',
  'blue_concrete',
  'purple_concrete',
  'magenta_concrete',
  'pink_concrete',
  'brown_concrete',
  'smooth_quartz',
  'white_terracotta',
  'light_gray_terracotta',
  'gray_terracotta',
  'brown_terracotta',
  'yellow_terracotta',
  'light_gray_wool',
  'dark_oak_planks',
  'mud',
  'shroomlight',
];

const NON_MATCHABLE = new Set<BlockId>([
  'grass_side',
  'oak_log_side',
  'oak_log_top',
  'tnt_top',
  'tnt_side',
  'bricks',
  'bedrock',
  'coal_ore',
  'iron_ore',
  'gold_ore',
  'diamond_ore',
  'emerald_ore',
  'redstone_ore',
  'lapis_ore',
]);

export interface BlockAtlasData {
  readonly atlasPixels: Uint8ClampedArray;
  readonly tiles: readonly Uint8ClampedArray[];
  readonly blocks: readonly BlockMetadata[];
  readonly byId: Record<BlockId, BlockMetadata>;
  readonly matchable: readonly BlockMetadata[];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function setPx(buf: Uint8ClampedArray, x: number, y: number, r: number, g: number, b: number, a = 255): void {
  if (x < 0 || x >= 16 || y < 0 || y >= 16) return;
  const i = (y * 16 + x) * 4;
  buf[i] = clampByte(r);
  buf[i + 1] = clampByte(g);
  buf[i + 2] = clampByte(b);
  buf[i + 3] = clampByte(a);
}

function fillNoise(
  buf: Uint8ClampedArray,
  rng: () => number,
  base: RGB,
  varR: number,
  varG: number,
  varB: number
): void {
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      setPx(
        buf,
        x,
        y,
        base[0] + (rng() - 0.5) * varR,
        base[1] + (rng() - 0.5) * varG,
        base[2] + (rng() - 0.5) * varB
      );
    }
  }
}

function drawOreSpots(buf: Uint8ClampedArray, baseTile: Uint8ClampedArray, c1: RGB, c2: RGB, seed: number): void {
  buf.set(baseTile);
  const rng = createSeededRng(seed);
  const clusters: readonly [number, number][] = [
    [3, 3],
    [10, 4],
    [6, 9],
    [12, 11],
    [3, 12],
  ];
  for (const [cx, cy] of clusters) {
    setPx(buf, cx, cy, c1[0], c1[1], c1[2]);
    setPx(buf, cx + 1, cy, c2[0], c2[1], c2[2]);
    if (rng() > 0.35) setPx(buf, cx, cy + 1, c1[0], c1[1], c1[2]);
    if (rng() > 0.5) setPx(buf, cx + 1, cy + 1, c2[0], c2[1], c2[2]);
  }
}

function generateBlockAtlas(): BlockAtlasData {
  const rng = createSeededRng(2026);
  const tiles: Uint8ClampedArray[] = BLOCK_ORDER.map(() => new Uint8ClampedArray(16 * 16 * 4));
  const idToIdx = new Map<BlockId, number>();
  BLOCK_ORDER.forEach((id, i) => idToIdx.set(id, i));
  const tile = (id: BlockId): Uint8ClampedArray => tiles[idToIdx.get(id)!]!;

  // 1. Doğal toprak, çimen, taş, kaya
  fillNoise(tile('dirt'), rng, [132, 92, 62], 26, 20, 16);
  for (let k = 0; k < 24; k++) {
    const px = Math.floor(rng() * 16);
    const py = Math.floor(rng() * 16);
    setPx(tile('dirt'), px, py, 96, 66, 45);
  }

  tile('coarse_dirt').set(tile('dirt'));
  for (let k = 0; k < 36; k++) {
    const px = Math.floor(rng() * 16);
    const py = Math.floor(rng() * 16);
    setPx(tile('coarse_dirt'), px, py, 108, 102, 96);
  }

  fillNoise(tile('grass_top'), rng, [92, 148, 52], 22, 32, 18);
  for (let k = 0; k < 26; k++) {
    const px = Math.floor(rng() * 16);
    const py = Math.floor(rng() * 16);
    setPx(tile('grass_top'), px, py, 118, 178, 68);
  }

  tile('grass_side').set(tile('dirt'));
  for (let x = 0; x < 16; x++) {
    const drip = 3 + ((x * 7 + (x % 3)) % 3);
    for (let y = 0; y < drip; y++) {
      const shade = y === drip - 1 ? -14 : 6;
      setPx(
        tile('grass_side'),
        x,
        y,
        92 + shade + (rng() - 0.5) * 18,
        148 + shade + (rng() - 0.5) * 24,
        52 + shade + (rng() - 0.5) * 14
      );
    }
  }

  // Taş (yatay tabaka dokusu)
  for (let y = 0; y < 16; y++) {
    const band = y % 4 === 0 ? -12 : y % 4 === 2 ? 8 : 0;
    for (let x = 0; x < 16; x++) {
      const v = 126 + band + (rng() - 0.5) * 18;
      setPx(tile('stone'), x, y, v, v, v + 2);
    }
  }

  // Arnavut kaldırımı (cobblestone)
  fillNoise(tile('cobblestone'), rng, [122, 122, 126], 18, 18, 18);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const mortar = y % 5 === 0 || (x + (Math.floor(y / 5) % 2) * 3) % 6 === 0;
      if (mortar) {
        setPx(tile('cobblestone'), x, y, 74, 74, 78);
      } else if ((x + y) % 5 === 1) {
        setPx(tile('cobblestone'), x, y, 148, 148, 152);
      }
    }
  }

  // Taş tuğla
  fillNoise(tile('stone_bricks'), rng, [124, 124, 128], 14, 14, 14);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const row = Math.floor(y / 8);
      const isMortar = y === 0 || y === 8 || (x + row * 8) % 16 === 0;
      if (isMortar) setPx(tile('stone_bricks'), x, y, 78, 78, 84);
      else if (y === 1 || y === 9) setPx(tile('stone_bricks'), x, y, 146, 146, 150);
    }
  }

  // Deepslate & Bedrock
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const streak = ((x + y * 2) % 6 === 0 ? 12 : 0) + (rng() - 0.5) * 14;
      setPx(tile('deepslate'), x, y, 70 + streak, 72 + streak, 78 + streak);
    }
  }
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const v = rng() > 0.65 ? 92 : rng() > 0.3 ? 52 : 28;
      setPx(tile('bedrock'), x, y, v, v, v + 2);
    }
  }

  // Kum & Kumtaşı
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const ripple = Math.sin((x + y * 0.6) * 0.8) * 9;
      setPx(
        tile('sand'),
        x,
        y,
        222 + ripple + (rng() - 0.5) * 14,
        208 + ripple + (rng() - 0.5) * 14,
        154 + ripple + (rng() - 0.5) * 12
      );
    }
  }
  for (let y = 0; y < 16; y++) {
    const band = y < 4 ? 12 : y === 4 || y === 11 ? -18 : 0;
    for (let x = 0; x < 16; x++) {
      setPx(
        tile('sandstone'),
        x,
        y,
        214 + band + (rng() - 0.5) * 12,
        196 + band + (rng() - 0.5) * 12,
        138 + band + (rng() - 0.5) * 10
      );
    }
  }

  // Kar, Buz, Su
  fillNoise(tile('snow'), rng, [242, 246, 252], 12, 10, 8);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const gleam = (x + y) % 9 === 0 || (x - y + 16) % 13 === 0;
      setPx(
        tile('ice'),
        x,
        y,
        gleam ? 195 : 132 + (rng() - 0.5) * 14,
        gleam ? 232 : 184 + (rng() - 0.5) * 14,
        gleam ? 255 : 246 + (rng() - 0.5) * 10
      );
    }
  }
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const wave = Math.sin(x * 0.7 + y * 0.5) > 0.68;
      setPx(
        tile('water'),
        x,
        y,
        wave ? 98 : 42 + (rng() - 0.5) * 12,
        wave ? 172 : 112 + (rng() - 0.5) * 16,
        wave ? 245 : 216 + (rng() - 0.5) * 16
      );
    }
  }

  // Ahşap kalaslar & kütükler
  const makePlanks = (id: BlockId, base: RGB) => {
    for (let y = 0; y < 16; y++) {
      const seam = y % 4 === 0 ? -28 : y % 4 === 1 ? 10 : 0;
      for (let x = 0; x < 16; x++) {
        const vSeam = (x + Math.floor(y / 4) * 7) % 12 === 0 ? -22 : 0;
        const grain = (rng() - 0.5) * 14;
        setPx(tile(id), x, y, base[0] + seam + vSeam + grain, base[1] + seam + vSeam + grain * 0.8, base[2] + seam + vSeam + grain * 0.6);
      }
    }
  };
  makePlanks('oak_planks', [168, 130, 82]);
  makePlanks('spruce_planks', [114, 82, 48]);
  makePlanks('birch_planks', [212, 198, 148]);
  makePlanks('dark_oak_planks', [68, 44, 24]);

  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      const isBark = d >= 6.5;
      const ring = Math.floor(d) % 2 === 0 ? 12 : -8;
      setPx(
        tile('oak_log_top'),
        x,
        y,
        isBark ? 94 : 168 + ring,
        isBark ? 72 : 132 + ring,
        isBark ? 44 : 84 + ring
      );
      const streak = x % 3 === 0 ? -16 : (rng() - 0.5) * 16;
      setPx(tile('oak_log_side'), x, y, 102 + streak, 78 + streak, 48 + streak);
    }
  }

  // Yapraklar & Yosun
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dark = (x * 3 + y * 5) % 7 < 2;
      setPx(
        tile('oak_leaves'),
        x,
        y,
        dark ? 36 : 74 + (rng() - 0.5) * 20,
        dark ? 78 : 134 + (rng() - 0.5) * 26,
        dark ? 26 : 44 + (rng() - 0.5) * 14
      );
      const petal = (x * 5 + y * 3) % 7 < 3;
      setPx(
        tile('cherry_leaves'),
        x,
        y,
        petal ? 246 : 212 + (rng() - 0.5) * 18,
        petal ? 178 : 134 + (rng() - 0.5) * 18,
        petal ? 208 : 168 + (rng() - 0.5) * 16
      );
    }
  }
  fillNoise(tile('moss_block'), rng, [88, 128, 50], 22, 26, 16);

  // Tuğla & Terracotta
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const row = Math.floor(y / 4);
      const mortar = y % 4 === 0 || (x + row * 4) % 8 === 0;
      setPx(
        tile('bricks'),
        x,
        y,
        mortar ? 192 : 156 + (rng() - 0.5) * 22,
        mortar ? 186 : 78 + (rng() - 0.5) * 14,
        mortar ? 176 : 64 + (rng() - 0.5) * 14
      );
    }
  }
  fillNoise(tile('terracotta'), rng, [156, 98, 76], 18, 14, 12);

  // TNT (üst ve klasik yazılı yan yüz)
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const darkRim = x < 2 || x > 13 || y < 2 || y > 13;
      const fuse = x >= 6 && x <= 9 && y >= 6 && y <= 9;
      setPx(tile('tnt_top'), x, y, fuse ? 52 : darkRim ? 165 : 212, fuse ? 52 : darkRim ? 36 : 52, fuse ? 52 : darkRim ? 32 : 44);
      const inBand = y >= 5 && y <= 10;
      setPx(tile('tnt_side'), x, y, inBand ? 236 : 206, inBand ? 236 : 46, inBand ? 236 : 42);
    }
  }
  // Basit piksel "TNT" şeridi
  const tntPts: readonly [number, number][] = [
    [2, 6], [3, 6], [4, 6], [3, 7], [3, 8], [3, 9],
    [6, 6], [6, 7], [6, 8], [6, 9], [7, 7], [8, 8], [9, 6], [9, 7], [9, 8], [9, 9],
    [11, 6], [12, 6], [13, 6], [12, 7], [12, 8], [12, 9],
  ];
  for (const [px, py] of tntPts) setPx(tile('tnt_side'), px, py, 26, 26, 28);

  // Obsidyen & Netherrack
  fillNoise(tile('obsidian'), rng, [24, 18, 42], 14, 10, 18);
  for (let k = 0; k < 24; k++) {
    setPx(tile('obsidian'), Math.floor(rng() * 16), Math.floor(rng() * 16), 72, 46, 114);
  }
  fillNoise(tile('netherrack'), rng, [118, 46, 46], 26, 18, 18);

  // Parlayan bloklar (Glowstone, Sea Lantern, Lava)
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const crystal = (x + y * 2) % 5 === 0 || (x * 2 - y + 16) % 7 === 0;
      setPx(
        tile('glowstone'),
        x,
        y,
        crystal ? 255 : 196 + (rng() - 0.5) * 24,
        crystal ? 228 : 144 + (rng() - 0.5) * 24,
        crystal ? 132 : 66 + (rng() - 0.5) * 18
      );
      const border = x < 2 || x > 13 || y < 2 || y > 13;
      setPx(
        tile('sea_lantern'),
        x,
        y,
        border ? 132 : 212 + (rng() - 0.5) * 16,
        border ? 204 : 246 + (rng() - 0.5) * 10,
        border ? 200 : 240 + (rng() - 0.5) * 12
      );
      const hot = Math.sin(x * 0.7 + y * 0.6) > 0.25;
      setPx(
        tile('lava'),
        x,
        y,
        hot ? 255 : 210 + (rng() - 0.5) * 20,
        hot ? 168 : 74 + (rng() - 0.5) * 20,
        hot ? 36 : 14 + (rng() - 0.5) * 12
      );
    }
  }

  // Maden Cevherleri (Taş tabanı üzerinde)
  drawOreSpots(tile('coal_ore'), tile('stone'), [34, 34, 38], [52, 52, 56], 501);
  drawOreSpots(tile('iron_ore'), tile('stone'), [216, 182, 152], [184, 146, 118], 502);
  drawOreSpots(tile('gold_ore'), tile('stone'), [248, 206, 52], [218, 166, 36], 503);
  drawOreSpots(tile('diamond_ore'), tile('stone'), [62, 232, 240], [164, 252, 255], 504);
  drawOreSpots(tile('emerald_ore'), tile('stone'), [42, 224, 108], [132, 252, 168], 505);
  drawOreSpots(tile('redstone_ore'), tile('stone'), [238, 32, 32], [255, 110, 96], 506);
  drawOreSpots(tile('lapis_ore'), tile('stone'), [36, 86, 208], [94, 146, 242], 507);

  // Değerli Bloklar
  const makeMetalBlock = (id: BlockId, inner: RGB, edge: RGB) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isEdge = x === 0 || y === 0 || x === 15 || y === 15;
        const isGleam = x >= 2 && x <= 5 && y >= 2 && y <= 5;
        const base = isEdge ? edge : inner;
        const boost = isGleam ? 24 : (rng() - 0.5) * 14;
        setPx(tile(id), x, y, base[0] + boost, base[1] + boost, base[2] + boost);
      }
    }
  };
  makeMetalBlock('gold_block', [246, 206, 54], [202, 156, 28]);
  makeMetalBlock('emerald_block', [46, 212, 102], [24, 158, 68]);
  makeMetalBlock('lapis_block', [36, 82, 188], [22, 54, 138]);
  makeMetalBlock('amethyst_block', [146, 98, 198], [108, 64, 158]);
  makeMetalBlock('copper_block', [196, 112, 78], [154, 80, 52]);

  // 16 Concrete renk ailesi (temiz ince pürüzsüz beton dokusu)
  const concretes: ReadonlyArray<[BlockId, RGB]> = [
    ['white_concrete', [214, 218, 220]],
    ['light_gray_concrete', [148, 150, 146]],
    ['gray_concrete', [82, 86, 90]],
    ['black_concrete', [24, 26, 32]],
    ['red_concrete', [156, 44, 42]],
    ['orange_concrete', [224, 106, 28]],
    ['yellow_concrete', [240, 184, 42]],
    ['lime_concrete', [112, 178, 38]],
    ['green_concrete', [76, 104, 46]],
    ['cyan_concrete', [36, 128, 146]],
    ['light_blue_concrete', [68, 156, 214]],
    ['blue_concrete', [48, 62, 154]],
    ['purple_concrete', [114, 48, 158]],
    ['magenta_concrete', [176, 58, 162]],
    ['pink_concrete', [218, 118, 152]],
    ['brown_concrete', [106, 70, 44]],
  ];
  for (const [id, rgb] of concretes) {
    fillNoise(tile(id), rng, rgb, 10, 10, 10);
  }

  // Nötr krem, sıcak kil (Terracotta), yün & toprak ara tonları (bulut/portre geçişleri için)
  fillNoise(tile('smooth_quartz'), rng, [234, 229, 220], 6, 6, 6);
  for (let i = 0; i < 16; i++) {
    setPx(tile('smooth_quartz'), i, 0, 244, 240, 234);
    setPx(tile('smooth_quartz'), 0, i, 244, 240, 234);
    setPx(tile('smooth_quartz'), i, 15, 214, 208, 198);
    setPx(tile('smooth_quartz'), 15, i, 214, 208, 198);
  }
  fillNoise(tile('white_terracotta'), rng, [209, 178, 161], 12, 10, 10);
  fillNoise(tile('light_gray_terracotta'), rng, [136, 108, 98], 12, 10, 10);
  fillNoise(tile('gray_terracotta'), rng, [58, 42, 36], 10, 8, 8);
  fillNoise(tile('brown_terracotta'), rng, [78, 52, 36], 12, 10, 8);
  fillNoise(tile('yellow_terracotta'), rng, [186, 134, 38], 14, 12, 10);
  fillNoise(tile('light_gray_wool'), rng, [176, 178, 180], 18, 18, 18);
  fillNoise(tile('mud'), rng, [60, 56, 60], 14, 14, 14);

  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const spot = (x * 3 + y * 5) % 9 < 2;
      setPx(
        tile('shroomlight'),
        x,
        y,
        spot ? 255 : 232 + (rng() - 0.5) * 16,
        spot ? 226 : 138 + (rng() - 0.5) * 20,
        spot ? 142 : 52 + (rng() - 0.5) * 16
      );
    }
  }

  // Birleşik 128x144 (8x9 karo) atlas buffer'ı + OKLab merkezleri
  const atlasPixels = new Uint8ClampedArray(ATLAS_WIDTH * ATLAS_HEIGHT * 4);
  const blocks: BlockMetadata[] = [];
  const byId = {} as Record<BlockId, BlockMetadata>;
  const matchable: BlockMetadata[] = [];

  for (let idx = 0; idx < BLOCK_ORDER.length; idx++) {
    const id = BLOCK_ORDER[idx]!;
    const t = tiles[idx]!;
    const col = idx % ATLAS_GRID_COLS;
    const row = Math.floor(idx / ATLAS_GRID_COLS);

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const srcI = (y * 16 + x) * 4;
        const dstX = col * 16 + x;
        const dstY = row * 16 + y;
        const dstI = (dstY * ATLAS_WIDTH + dstX) * 4;
        const r = t[srcI] ?? 0;
        const g = t[srcI + 1] ?? 0;
        const b = t[srcI + 2] ?? 0;
        atlasPixels[dstI] = r;
        atlasPixels[dstI + 1] = g;
        atlasPixels[dstI + 2] = b;
        atlasPixels[dstI + 3] = 255;
        rSum += r;
        gSum += g;
        bSum += b;
      }
    }

    const avgRgb: RGB = [Math.round(rSum / 256), Math.round(gSum / 256), Math.round(bSum / 256)];
    const sideId: BlockId =
      id === 'grass_top'
        ? 'grass_side'
        : id === 'tnt_top'
        ? 'tnt_side'
        : id === 'oak_log_top'
        ? 'oak_log_side'
        : id;

    let emissive = 0;
    let emissiveRgb: RGB = [0, 0, 0];
    if (id === 'glowstone') {
      emissive = 0.95;
      emissiveRgb = [255, 204, 102];
    } else if (id === 'lava') {
      emissive = 1.0;
      emissiveRgb = [255, 118, 28];
    } else if (id === 'sea_lantern') {
      emissive = 0.9;
      emissiveRgb = [165, 248, 240];
    } else if (id === 'redstone_ore') {
      emissive = 0.25;
      emissiveRgb = [240, 48, 48];
    } else if (id === 'diamond_ore') {
      emissive = 0.18;
      emissiveRgb = [80, 238, 245];
    } else if (id === 'shroomlight') {
      emissive = 0.90;
      emissiveRgb = [255, 175, 82];
    }

    const maxC = Math.max(avgRgb[0], avgRgb[1], avgRgb[2]);
    const minC = Math.min(avgRgb[0], avgRgb[1], avgRgb[2]);
    const saturation = maxC > 0 ? (maxC - minC) / maxC : 0;

    const reflectivity =
      id === 'water' ? 0.72 : id === 'ice' ? 0.45 : id === 'gold_block' || id === 'emerald_block' ? 0.22 : 0;

    const meta: BlockMetadata = {
      id,
      index: idx,
      sideIndex: idToIdx.get(sideId) ?? idx,
      matchable: !NON_MATCHABLE.has(id),
      emissive,
      emissiveRgb,
      reflectivity,
      isWater: id === 'water',
      saturation,
      lab: rgbToOklab(avgRgb[0], avgRgb[1], avgRgb[2]),
      avgRgb,
    };

    blocks.push(meta);
    byId[id] = meta;
    if (meta.matchable) matchable.push(meta);
  }

  return { atlasPixels, tiles, blocks, byId, matchable };
}

let cachedAtlas: BlockAtlasData | null = null;

export function getBlockAtlas(): BlockAtlasData {
  if (!cachedAtlas) {
    cachedAtlas = generateBlockAtlas();
  }
  return cachedAtlas;
}
