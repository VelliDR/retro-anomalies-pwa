import { clampByte, luminance, oklabDistanceSq, rgbToOklab } from '../../core/ColorSpace.ts';
import type { MinecraftParams } from '../../core/types.ts';
import { getBlockAtlas, type BlockId, type BlockMetadata } from './BlockAtlas.ts';

export const VOXEL_FLOATS_PER_VERTEX = 12;

const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

export interface VoxelWorldData {
  readonly cols: number;
  readonly rows: number;
  readonly maxHeight: number;
  readonly topBlockIndices: Uint8Array;
  readonly heights: Uint8Array;
  readonly isWater: Uint8Array;
  /** cols * rows * 4: R = height (0..255), G/B/A = emissive light spill RGB */
  readonly heightLightTex: Uint8Array;
  /** cols * rows * 4: matched or source RGBA color for reflections */
  readonly surfaceColorTex: Uint8Array;
  readonly cellRgba: Uint8ClampedArray;
  /** Packed WebGL2 mesh vertices (12 floats/vertex) */
  readonly meshVertices: Float32Array;
}

function clampErr(v: number): number {
  return v < -36 ? -36 : v > 36 ? 36 : v;
}

function findNearestBlock(
  r: number,
  g: number,
  b: number,
  candidates: readonly BlockMetadata[]
): BlockMetadata {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const pixSat = maxC > 0 ? (maxC - minC) / maxC : 0;
  const pixLum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  const lab = rgbToOklab(r, g, b);
  let best = candidates[0]!;
  let bestDist = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    let dist = oklabDistanceSq(lab, c.lab);
    // Nötr/açık krem veya hafif sepya kağıdın yanlışlıkla parlayan lambalara dönüşmesini engelle
    if (c.emissive > 0.4 && (pixSat < 0.44 || (pixLum > 0.85 && pixSat < 0.52))) {
      dist += 0.08;
    }
    // Düşük doygunluklu gri alanlara canlı pembe/mavi konfeti sıçramasını azalt
    if (pixSat < 0.22 && c.saturation > 0.28) {
      dist += (c.saturation - pixSat) * 0.018;
    }
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

export function quantizeGridToBlocks(
  grid: Uint8ClampedArray,
  cols: number,
  rows: number,
  ditherMode: NonNullable<MinecraftParams['ditherMode']>
): Uint8Array {
  const atlas = getBlockAtlas();
  const candidates = atlas.matchable;
  const out = new Uint8Array(cols * rows);

  if (ditherMode === 'floyd-steinberg') {
    const work = new Float32Array(cols * rows * 3);
    for (let i = 0; i < cols * rows; i++) {
      work[i * 3] = grid[i * 4] ?? 0;
      work[i * 3 + 1] = grid[i * 4 + 1] ?? 0;
      work[i * 3 + 2] = grid[i * 4 + 2] ?? 0;
    }

    const pushErr = (nx: number, ny: number, er: number, eg: number, eb: number, w: number) => {
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) return;
      const ni = (ny * cols + nx) * 3;
      work[ni] = (work[ni] ?? 0) + er * w;
      work[ni + 1] = (work[ni + 1] ?? 0) + eg * w;
      work[ni + 2] = (work[ni + 2] ?? 0) + eb * w;
    };

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const idx = y * cols + x;
        const p3 = idx * 3;
        const r = clampByte(work[p3] ?? 0);
        const g = clampByte(work[p3 + 1] ?? 0);
        const b = clampByte(work[p3 + 2] ?? 0);

        const chosen = findNearestBlock(r, g, b, candidates);
        out[idx] = chosen.index;

        const er = clampErr((r - chosen.avgRgb[0]) * 0.58);
        const eg = clampErr((g - chosen.avgRgb[1]) * 0.58);
        const eb = clampErr((b - chosen.avgRgb[2]) * 0.58);
        pushErr(x + 1, y, er, eg, eb, 7 / 16);
        pushErr(x - 1, y + 1, er, eg, eb, 3 / 16);
        pushErr(x, y + 1, er, eg, eb, 5 / 16);
        pushErr(x + 1, y + 1, er, eg, eb, 1 / 16);
      }
    }
    return out;
  }

  const spread = ditherMode === 'bayer' ? 24 : 0;
  for (let y = 0; y < rows; y++) {
    const bayerRow = BAYER_4X4[y & 3]!;
    for (let x = 0; x < cols; x++) {
      const idx = y * cols + x;
      const p4 = idx * 4;
      let r = grid[p4] ?? 0;
      let g = grid[p4 + 1] ?? 0;
      let b = grid[p4 + 2] ?? 0;
      if (spread > 0) {
        const bv = (bayerRow[x & 3] ?? 0) / 16 - 0.5;
        r = clampByte(r + bv * spread);
        g = clampByte(g + bv * spread);
        b = clampByte(b + bv * spread);
      }
      out[idx] = findNearestBlock(r, g, b, candidates).index;
    }
  }

  return out;
}

export function resolveCliffStrataBlock(
  topBlock: BlockMetadata,
  gx: number,
  gy: number,
  lvl: number,
  topHeight: number,
  cliffStrata: boolean
): BlockMetadata {
  const atlas = getBlockAtlas();
  if (!cliffStrata) {
    return lvl === topHeight ? atlas.blocks[topBlock.sideIndex] ?? topBlock : topBlock;
  }

  if (lvl <= 1) {
    return atlas.byId.bedrock;
  }
  if (lvl === topHeight) {
    return atlas.blocks[topBlock.sideIndex] ?? topBlock;
  }

  const depthFromTop = topHeight - lvl;
  if (depthFromTop <= 2) {
    if (topBlock.id === 'grass_top' || topBlock.id === 'moss_block' || topBlock.id === 'oak_leaves') {
      return atlas.byId.dirt;
    }
    if (topBlock.id === 'sand') {
      return atlas.byId.sandstone;
    }
    if (topBlock.id === 'snow') {
      return atlas.byId.stone;
    }
    return topBlock;
  }

  if (lvl <= Math.max(2, Math.floor(topHeight * 0.25))) {
    return atlas.byId.deepslate;
  }

  const hash = ((gx * 73856093) ^ (gy * 19349663) ^ (lvl * 83492791)) >>> 0;
  const roll = hash % 100;
  if (roll === 99) return atlas.byId.diamond_ore;
  if (roll === 98) return atlas.byId.emerald_ore;
  if (roll >= 95) return atlas.byId.gold_ore;
  if (roll >= 90) return atlas.byId.iron_ore;
  if (roll >= 84) return atlas.byId.coal_ore;
  if (roll <= 12) return atlas.byId.cobblestone;
  return atlas.byId.stone;
}

function computeCornerAo(
  heights: Uint8Array,
  cols: number,
  rows: number,
  gx: number,
  gy: number,
  lvl: number,
  dx: number,
  dy: number
): number {
  const hAt = (x: number, y: number): number => {
    if (x < 0 || x >= cols || y < 0 || y >= rows) return 0;
    return heights[y * cols + x] ?? 0;
  };
  const s1 = hAt(gx + dx, gy) > lvl ? 1 : 0;
  const s2 = hAt(gx, gy + dy) > lvl ? 1 : 0;
  const c = hAt(gx + dx, gy + dy) > lvl ? 1 : 0;
  const occ = s1 && s2 ? 3 : s1 + s2 + c;
  return 1.0 - occ * 0.18;
}

export function buildVoxelWorld(
  grid: Uint8ClampedArray,
  cols: number,
  rows: number,
  params: MinecraftParams,
  emitMesh = true
): VoxelWorldData {
  const atlas = getBlockAtlas();
  const ditherMode = params.ditherMode ?? 'floyd-steinberg';
  const heightMode = params.heightMode ?? 'luminance';
  const shaders = params.shaders ?? true;
  const cliffStrata = params.cliffStrata ?? true;
  const isColorful = params.paletteKey === 'colorful';

  const topBlockIndices = quantizeGridToBlocks(grid, cols, rows, ditherMode);
  const heights = new Uint8Array(cols * rows);
  const isWater = new Uint8Array(cols * rows);

  const maxH = heightMode === 'flat' ? 5 : 22;
  const lums = new Float32Array(cols * rows);
  const sats = new Float32Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    const p = i * 4;
    const r = grid[p] ?? 0;
    const g = grid[p + 1] ?? 0;
    const b = grid[p + 2] ?? 0;
    lums[i] = luminance(r, g, b) / 255;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    sats[i] = maxC > 0 ? (maxC - minC) / maxC : 0;
  }

  // Silüet modu için iç kenar bandındaki ortalama arka plan parlaklığını ölç (dış çerçeve vinyetini yoksay)
  let ringSum = 0;
  let ringCnt = 0;
  const insetX = Math.min(Math.floor(cols * 0.12), 4);
  const insetY = Math.min(Math.floor(rows * 0.12), 4);
  for (let gy = insetY; gy < rows - insetY; gy++) {
    for (let gx = insetX; gx < cols - insetX; gx++) {
      if (gx === insetX || gx === cols - insetX - 1 || gy === insetY || gy === rows - insetY - 1) {
        ringSum += lums[gy * cols + gx] ?? 0.5;
        ringCnt++;
      }
    }
  }
  const ringBgLum = ringCnt > 0 ? ringSum / ringCnt : 0.5;

  const WATER_TONE_IDS = new Set<BlockId>([
    'water',
    'ice',
    'cyan_concrete',
    'light_blue_concrete',
    'blue_concrete',
    'lapis_block',
  ]);

  const isWaterCandidate = (i: number): boolean => {
    const blk = atlas.blocks[topBlockIndices[i] ?? 0]!;
    if (blk.isWater) return true;
    return WATER_TONE_IDS.has(blk.id) && (lums[i] ?? 0) < 0.78;
  };

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const idx = gy * cols + gx;
      const a = (grid[idx * 4 + 3] ?? 0) / 255;
      if (a < 0.1) {
        heights[idx] = 0;
        continue;
      }

      const block = atlas.blocks[topBlockIndices[idx] ?? 0]!;
      const lum = lums[idx] ?? 0;
      let waterNeighbors = 0;
      if (gx > 0 && isWaterCandidate(idx - 1)) waterNeighbors++;
      if (gx < cols - 1 && isWaterCandidate(idx + 1)) waterNeighbors++;
      if (gy > 0 && isWaterCandidate(idx - cols)) waterNeighbors++;
      if (gy < rows - 1 && isWaterCandidate(idx + cols)) waterNeighbors++;

      const waterFlag =
        block.isWater ||
        (heightMode === 'terrain' && isWaterCandidate(idx) && waterNeighbors >= 2);
      isWater[idx] = waterFlag ? 1 : 0;

      let h: number;
      if (heightMode === 'flat') {
        h = 2 + Math.round(lum * 3);
      } else if (heightMode === 'terrain') {
        const seaLevel = 5;
        if (waterFlag) {
          h = seaLevel;
        } else {
          // Topografik pürüzsüzleştirme (komşularla yumuşak arazi basamakları)
          const lLeft = lums[gy * cols + Math.max(0, gx - 1)] ?? lum;
          const lRight = lums[gy * cols + Math.min(cols - 1, gx + 1)] ?? lum;
          const lUp = lums[Math.max(0, gy - 1) * cols + gx] ?? lum;
          const lDown = lums[Math.min(rows - 1, gy + 1) * cols + gx] ?? lum;
          const smoothLum = lum * 0.5 + (lLeft + lRight + lUp + lDown) * 0.125;
          h = seaLevel + 1 + Math.round(smoothLum * (maxH - seaLevel - 1));
        }
      } else if (heightMode === 'silhouette') {
        const lLeft = lums[gy * cols + Math.max(0, gx - 1)] ?? lum;
        const lRight = lums[gy * cols + Math.min(cols - 1, gx + 1)] ?? lum;
        const lUp = lums[Math.max(0, gy - 1) * cols + gx] ?? lum;
        const lDown = lums[Math.min(rows - 1, gy + 1) * cols + gx] ?? lum;
        const edgeDist = Math.min(gx, cols - 1 - gx, gy, rows - 1 - gy);
        const frameTaper = Math.min(1, edgeDist / 3.0);
        const edge = Math.min(1, (Math.abs(lLeft - lRight) + Math.abs(lUp - lDown)) * 2.2) * frameTaper;
        const bgContrast = Math.min(1, Math.abs(lum - ringBgLum) * 1.75) * frameTaper;
        const centerDistX = Math.abs((gx + 0.5) / cols - 0.5) * 2;
        const centerDistY = Math.abs((gy + 0.5) / rows - 0.5) * 2;
        const centerWeight = Math.max(0.15, 1.0 - Math.hypot(centerDistX, centerDistY) * 0.45);
        const relief = (bgContrast * 0.68 + edge * 0.32) * centerWeight;
        h = 2 + Math.round(relief * (maxH - 2));
      } else {
        // 'luminance'
        h = 2 + Math.round(lum * (maxH - 2));
      }

      heights[idx] = Math.max(2, Math.min(60, h));
    }
  }

  let actualMaxH = 2;
  for (let i = 0; i < heights.length; i++) {
    if ((heights[i] ?? 0) > actualMaxH) actualMaxH = heights[i]!;
  }

  // Parlayan bloklardan çevreye yayılan noktasal ışık tamponu (RGB float -> 4 geçişli yayılım)
  const nightGlow = new Float32Array(cols * rows);
  const timeOfDay = params.timeOfDay ?? 'day';
  if (timeOfDay === 'night') {
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const lum = lums[idx] ?? 0;
        const sat = sats[idx] ?? 0;
        if (lum > 0.72) {
          nightGlow[idx] = 0.72;
          continue;
        }
        // Çevresine kıyasla sıcak veya canlı gece fenerleri / kamp ateşleri
        if (sat > 0.42 && lum > 0.16) {
          let sum = 0;
          let cnt = 0;
          for (let dy = -2; dy <= 2; dy++) {
            const ny = gy + dy;
            if (ny < 0 || ny >= rows) continue;
            for (let dx = -2; dx <= 2; dx++) {
              const nx = gx + dx;
              if (nx < 0 || nx >= cols) continue;
              sum += lums[ny * cols + nx] ?? 0;
              cnt++;
            }
          }
          const localAvg = cnt > 0 ? sum / cnt : lum;
          if (lum > localAvg + 0.08 || (lum > 0.24 && sat > 0.55)) {
            nightGlow[idx] = Math.min(0.95, 0.45 + sat * 0.55);
          }
        }
      }
    }
  }

  const lightBuf = new Float32Array(cols * rows * 3);
  for (let i = 0; i < cols * rows; i++) {
    const block = atlas.blocks[topBlockIndices[i] ?? 0]!;
    let em = block.emissive;
    let er = block.emissiveRgb[0] / 255;
    let eg = block.emissiveRgb[1] / 255;
    let eb = block.emissiveRgb[2] / 255;

    const ng = nightGlow[i] ?? 0;
    if (em === 0 && ng > 0) {
      em = ng;
      er = Math.min(1, ((grid[i * 4] ?? 255) / 255) * 1.15);
      eg = Math.min(1, ((grid[i * 4 + 1] ?? 200) / 255) * 1.10);
      eb = Math.min(1, ((grid[i * 4 + 2] ?? 110) / 255) * 1.05);
    }

    if (em > 0) {
      lightBuf[i * 3] = er * em;
      lightBuf[i * 3 + 1] = eg * em;
      lightBuf[i * 3 + 2] = eb * em;
    }
  }

  if (shaders) {
    const tmpLight = new Float32Array(cols * rows * 3);
    for (let pass = 0; pass < 4; pass++) {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 3;
          let r = (lightBuf[i] ?? 0) * 0.55;
          let g = (lightBuf[i + 1] ?? 0) * 0.55;
          let b = (lightBuf[i + 2] ?? 0) * 0.55;
          let wSum = 0.55;
          const addN = (nx: number, ny: number) => {
            if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) return;
            const ni = (ny * cols + nx) * 3;
            r += (lightBuf[ni] ?? 0) * 0.11;
            g += (lightBuf[ni + 1] ?? 0) * 0.11;
            b += (lightBuf[ni + 2] ?? 0) * 0.11;
            wSum += 0.11;
          };
          addN(x - 1, y);
          addN(x + 1, y);
          addN(x, y - 1);
          addN(x, y + 1);
          tmpLight[i] = Math.min(1, Math.max(lightBuf[i] ?? 0, (r / wSum) * 0.92));
          tmpLight[i + 1] = Math.min(1, Math.max(lightBuf[i + 1] ?? 0, (g / wSum) * 0.92));
          tmpLight[i + 2] = Math.min(1, Math.max(lightBuf[i + 2] ?? 0, (b / wSum) * 0.92));
        }
      }
      lightBuf.set(tmpLight);
    }
  }

  const heightLightTex = new Uint8Array(cols * rows * 4);
  const surfaceColorTex = new Uint8Array(cols * rows * 4);
  for (let i = 0; i < cols * rows; i++) {
    const h = heights[i] ?? 0;
    const block = atlas.blocks[topBlockIndices[i] ?? 0]!;
    heightLightTex[i * 4] = h;
    heightLightTex[i * 4 + 1] = clampByte((lightBuf[i * 3] ?? 0) * 255);
    heightLightTex[i * 4 + 2] = clampByte((lightBuf[i * 3 + 1] ?? 0) * 255);
    heightLightTex[i * 4 + 3] = clampByte((lightBuf[i * 3 + 2] ?? 0) * 255);

    if (isColorful) {
      surfaceColorTex[i * 4] = grid[i * 4] ?? 0;
      surfaceColorTex[i * 4 + 1] = grid[i * 4 + 1] ?? 0;
      surfaceColorTex[i * 4 + 2] = grid[i * 4 + 2] ?? 0;
    } else {
      surfaceColorTex[i * 4] = block.avgRgb[0];
      surfaceColorTex[i * 4 + 1] = block.avgRgb[1];
      surfaceColorTex[i * 4 + 2] = block.avgRgb[2];
    }
    surfaceColorTex[i * 4 + 3] = 255;
  }

  if (!emitMesh) {
    return {
      cols,
      rows,
      maxHeight: actualMaxH,
      topBlockIndices,
      heights,
      isWater,
      heightLightTex,
      surfaceColorTex,
      cellRgba: grid,
      meshVertices: new Float32Array(0),
    };
  }

  // WebGL2 Voxel Mesh: Her sütun için üst yüz + görünür sol (+Z) ve sağ (+X) uçurum katmanları
  const verts: number[] = [];
  const pushVert = (
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    texIdx: number,
    faceKind: number,
    ao: number,
    matFlag: number,
    tr: number,
    tg: number,
    tb: number
  ) => {
    verts.push(x, y, z, u, v, texIdx, faceKind, ao, matFlag, tr, tg, tb);
  };

  const emitQuad = (
    x0: number,
    y0: number,
    z0: number,
    u0: number,
    v0: number,
    ao0: number,
    x1: number,
    y1: number,
    z1: number,
    u1: number,
    v1: number,
    ao1: number,
    x2: number,
    y2: number,
    z2: number,
    u2: number,
    v2: number,
    ao2: number,
    x3: number,
    y3: number,
    z3: number,
    u3: number,
    v3: number,
    ao3: number,
    texIdx: number,
    faceKind: number,
    matFlag: number,
    tr: number,
    tg: number,
    tb: number
  ) => {
    pushVert(x0, y0, z0, u0, v0, texIdx, faceKind, ao0, matFlag, tr, tg, tb);
    pushVert(x1, y1, z1, u1, v1, texIdx, faceKind, ao1, matFlag, tr, tg, tb);
    pushVert(x2, y2, z2, u2, v2, texIdx, faceKind, ao2, matFlag, tr, tg, tb);
    pushVert(x0, y0, z0, u0, v0, texIdx, faceKind, ao0, matFlag, tr, tg, tb);
    pushVert(x2, y2, z2, u2, v2, texIdx, faceKind, ao2, matFlag, tr, tg, tb);
    pushVert(x3, y3, z3, u3, v3, texIdx, faceKind, ao3, matFlag, tr, tg, tb);
  };

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const idx = gy * cols + gx;
      const h = heights[idx] ?? 0;
      if (h <= 0) continue;

      const topBlock = atlas.blocks[topBlockIndices[idx] ?? 0]!;
      const tr = isColorful ? (grid[idx * 4] ?? 255) / 255 : 1;
      const tg = isColorful ? (grid[idx * 4 + 1] ?? 255) / 255 : 1;
      const tb = isColorful ? (grid[idx * 4 + 2] ?? 255) / 255 : 1;
      const ng = nightGlow[idx] ?? 0;
      const matFlag = isWater[idx]
        ? -1.0
        : topBlock.emissive > 0
        ? topBlock.emissive
        : ng > 0
        ? ng
        : 0;

      // 1. Üst Yüz (+Y)
      const ao00 = shaders ? computeCornerAo(heights, cols, rows, gx, gy, h, -1, -1) : 1;
      const ao10 = shaders ? computeCornerAo(heights, cols, rows, gx, gy, h, 1, -1) : 1;
      const ao11 = shaders ? computeCornerAo(heights, cols, rows, gx, gy, h, 1, 1) : 1;
      const ao01 = shaders ? computeCornerAo(heights, cols, rows, gx, gy, h, -1, 1) : 1;

      emitQuad(
        gx, h, gy, 0, 0, ao00,
        gx, h, gy + 1, 0, 1, ao01,
        gx + 1, h, gy + 1, 1, 1, ao11,
        gx + 1, h, gy, 1, 0, ao10,
        topBlock.index,
        0,
        matFlag,
        tr,
        tg,
        tb
      );

      // 2. Sol-Ön Yüz (+Z, gy+1 komşusuna bakan uçurum)
      const downH = gy < rows - 1 ? (heights[(gy + 1) * cols + gx] ?? 0) : 0;
      if (h > downH) {
        for (let lvl = downH + 1; lvl <= h; lvl++) {
          const sb = resolveCliffStrataBlock(topBlock, gx, gy, lvl, h, cliffStrata);
          const isTop = lvl === h;
          const sr = isColorful && isTop ? tr : 1;
          const sg = isColorful && isTop ? tg : 1;
          const sbCol = isColorful && isTop ? tb : 1;
          const sMat = sb.emissive > 0 ? sb.emissive : isTop && matFlag > 0 ? matFlag : 0;

          const leftNeighborHigher = gx > 0 && (heights[(gy + 1) * cols + (gx - 1)] ?? 0) >= lvl;
          const rightNeighborHigher =
            gx < cols - 1 && (heights[(gy + 1) * cols + (gx + 1)] ?? 0) >= lvl;
          const floorCrease = lvl === downH + 1 && downH > 0 ? 0.72 : 1.0;
          const bAoL = shaders ? Math.min(floorCrease, leftNeighborHigher ? 0.65 : 1.0) : 1;
          const bAoR = shaders ? Math.min(floorCrease, rightNeighborHigher ? 0.65 : 1.0) : 1;

          emitQuad(
            gx, lvl, gy + 1, 0, 0, 1,
            gx, lvl - 1, gy + 1, 0, 1, bAoL,
            gx + 1, lvl - 1, gy + 1, 1, 1, bAoR,
            gx + 1, lvl, gy + 1, 1, 0, 1,
            sb.index,
            1,
            sMat,
            sr,
            sg,
            sbCol
          );
        }
      }

      // 3. Sağ-Ön Yüz (+X, gx+1 komşusuna bakan uçurum)
      const rightH = gx < cols - 1 ? (heights[gy * cols + (gx + 1)] ?? 0) : 0;
      if (h > rightH) {
        for (let lvl = rightH + 1; lvl <= h; lvl++) {
          const sb = resolveCliffStrataBlock(topBlock, gx, gy, lvl, h, cliffStrata);
          const isTop = lvl === h;
          const sr = isColorful && isTop ? tr : 1;
          const sg = isColorful && isTop ? tg : 1;
          const sbCol = isColorful && isTop ? tb : 1;
          const sMat = sb.emissive > 0 ? sb.emissive : isTop && matFlag > 0 ? matFlag : 0;

          const frontNeighborHigher =
            gy < rows - 1 && (heights[(gy + 1) * cols + (gx + 1)] ?? 0) >= lvl;
          const backNeighborHigher = gy > 0 && (heights[(gy - 1) * cols + (gx + 1)] ?? 0) >= lvl;
          const floorCrease = lvl === rightH + 1 && rightH > 0 ? 0.72 : 1.0;
          const bAoF = shaders ? Math.min(floorCrease, frontNeighborHigher ? 0.65 : 1.0) : 1;
          const bAoB = shaders ? Math.min(floorCrease, backNeighborHigher ? 0.65 : 1.0) : 1;

          emitQuad(
            gx + 1, lvl, gy + 1, 0, 0, 1,
            gx + 1, lvl - 1, gy + 1, 0, 1, bAoF,
            gx + 1, lvl - 1, gy, 1, 1, bAoB,
            gx + 1, lvl, gy, 1, 0, 1,
            sb.index,
            2,
            sMat,
            sr,
            sg,
            sbCol
          );
        }
      }
    }
  }

  return {
    cols,
    rows,
    maxHeight: actualMaxH,
    topBlockIndices,
    heights,
    isWater,
    heightLightTex,
    surfaceColorTex,
    cellRgba: grid,
    meshVertices: new Float32Array(verts),
  };
}

export type { BlockId };
