import { describe, expect, it } from 'vitest';
import {
  createDefaultEngineParams,
  ENGINE_METADATA,
  ENGINE_METADATA_MAP,
  STUDIO_PRESETS,
} from '../src/app/EngineRegistry.ts';
import { downsampleAreaAverage } from '../src/core/ImageResampler.ts';
import {
  solveSpectrumBlock,
  SPECTRUM_BRIGHT_BANK,
  SPECTRUM_NORMAL_BANK,
} from '../src/engines/ColorClashEngine.ts';
import { processPixelArtGrid } from '../src/engines/PixelArtEngine.ts';
import { computePostcardEngravingSegments } from '../src/engines/PostcardEngine.ts';
import { processSensorCorruptPixels } from '../src/engines/SensorCorruptEngine.ts';
import { processThermalDots } from '../src/engines/ThermalPaperEngine.ts';
import { buildVoxelCamera } from '../src/engines/MinecraftEngine.ts';
import { ATLAS_HEIGHT, ATLAS_WIDTH, getBlockAtlas } from '../src/engines/minecraft/BlockAtlas.ts';
import {
  buildVoxelWorld,
  quantizeGridToBlocks,
  resolveCliffStrataBlock,
  VOXEL_FLOATS_PER_VERTEX,
} from '../src/engines/minecraft/VoxelWorld.ts';

describe('ImageResampler', () => {
  it('computes exact box area average when downsampling 4x4 -> 2x2', () => {
    const src = new Uint8ClampedArray(4 * 4 * 4);
    // Sol-üst 2x2 blok: (0,0)=0, (1,0)=100, (0,1)=100, (1,1)=200 => ort = 100
    const setPx = (x: number, y: number, val: number) => {
      const i = (y * 4 + x) * 4;
      src[i] = val;
      src[i + 1] = val;
      src[i + 2] = val;
      src[i + 3] = 255;
    };
    setPx(0, 0, 0);
    setPx(1, 0, 100);
    setPx(0, 1, 100);
    setPx(1, 1, 200);
    setPx(2, 0, 200);
    setPx(3, 0, 200);
    setPx(2, 1, 200);
    setPx(3, 1, 200);

    const out = downsampleAreaAverage(src, 4, 4, 2, 2);
    expect(out[0]).toBe(100);
    expect(out[4]).toBe(200);
  });
});

describe('ColorClashEngine ZX Spectrum BRIGHT Bank Constraint', () => {
  it('never mixes Normal (192) and Bright (255) non-black colors in the same block', () => {
    const w = 8;
    const h = 8;
    const pixels = new Uint8ClampedArray(w * h * 4);

    // Yarısı parlak camgöbeği (0,255,255), yarısı koyu kırmızı (180,0,0)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (x < 4) {
          pixels[i] = 180;
          pixels[i + 1] = 0;
          pixels[i + 2] = 0;
        } else {
          pixels[i] = 0;
          pixels[i + 1] = 255;
          pixels[i + 2] = 255;
        }
        pixels[i + 3] = 255;
      }
    }

    const res = solveSpectrumBlock(pixels, w, h, 0, 0, 8);
    const key = (c: readonly [number, number, number]) => c.join(',');
    const normalKeys = new Set(SPECTRUM_NORMAL_BANK.map(key));
    const brightKeys = new Set(SPECTRUM_BRIGHT_BANK.map(key));

    const bothNormal = normalKeys.has(key(res.ink)) && normalKeys.has(key(res.paper));
    const bothBright = brightKeys.has(key(res.ink)) && brightKeys.has(key(res.paper));

    expect(bothNormal || bothBright).toBe(true);
  });
});

describe('Worker-Ready Engine Kernels', () => {
  it('processPixelArtGrid downsamples and quantizes cleanly in OKLab', () => {
    const w = 64;
    const h = 64;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      pixels[i * 4] = 200;
      pixels[i * 4 + 1] = 220;
      pixels[i * 4 + 2] = 40;
      pixels[i * 4 + 3] = 255;
    }

    const res = processPixelArtGrid(
      pixels,
      w,
      h,
      { paletteKey: 'gameboy', pixelSize: 32, ditherMode: 'atkinson' },
      1.0
    );
    expect(res.smallW).toBe(32);
    expect(res.smallH).toBe(32);
    expect(res.pixels.length).toBe(32 * 32 * 4);
  });

  it('processThermalDots generates 0/1 matrix for Atkinson dithering', () => {
    const w = 36;
    const h = 36;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const v = x < 18 ? 30 : 230;
        pixels[i] = v;
        pixels[i + 1] = v;
        pixels[i + 2] = v;
        pixels[i + 3] = 255;
      }
    }

    const res = processThermalDots(
      pixels,
      w,
      h,
      { paperType: 'fresh', ditherMode: 'atkinson', wear: 20, tornEdge: false },
      1.0
    );
    expect(res.matrixCols).toBe(12);
    expect(res.matrixRows).toBe(12);
    expect(res.dots.length).toBe(144);
    // Sol yarı koyu => daha fazla nokta, sağ yarı açık => daha az nokta
    expect(res.dots[0]).toBe(1);
    expect(res.dots[11]).toBe(0);
  });

  it('computePostcardEngravingSegments emits 5-float line tuples in dark areas', () => {
    const w = 64;
    const h = 64;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      pixels[i * 4] = 40;
      pixels[i * 4 + 1] = 40;
      pixels[i * 4 + 2] = 40;
      pixels[i * 4 + 3] = 255;
    }

    const segs = computePostcardEngravingSegments(pixels, w, h, 8, 1.0);
    expect(segs.length).toBeGreaterThan(0);
    expect(segs.length % 5).toBe(0);
  });

  it('preserves portrait aspect ratio in processPixelArtGrid on narrow tall inputs', () => {
    const w = 120;
    const h = 360;
    const pixels = new Uint8ClampedArray(w * h * 4);
    pixels.fill(255);

    const res = processPixelArtGrid(
      pixels,
      w,
      h,
      { paletteKey: 'c64', pixelSize: 128, ditherMode: 'none' },
      1.0
    );
    expect(res.smallH).toBe(128);
    expect(res.smallW).toBe(Math.floor(120 * (128 / 360)));
  });

  it('covers non-divisible edge rows and cols in processThermalDots', () => {
    const w = 37;
    const h = 37;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      pixels[i * 4] = 20;
      pixels[i * 4 + 1] = 20;
      pixels[i * 4 + 2] = 20;
      pixels[i * 4 + 3] = 255;
    }

    const res = processThermalDots(
      pixels,
      w,
      h,
      { paperType: 'fresh', ditherMode: 'bayer', wear: 0, tornEdge: false },
      1.0
    );
    expect(res.dSize).toBe(3);
    expect(res.matrixCols).toBe(13);
    expect(res.matrixRows).toBe(13);
  });

  it('keeps standard RGB noise amplitude invariant across scaleFactor', () => {
    const w = 16;
    const h = 16;
    const makeFlat = () => {
      const arr = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        arr[i * 4] = 128;
        arr[i * 4 + 1] = 128;
        arr[i * 4 + 2] = 128;
        arr[i * 4 + 3] = 255;
      }
      return arr;
    };

    const a = makeFlat();
    const b = makeFlat();
    const params = {
      mode: 'standard' as const,
      noiseIntensity: 100,
      chaosLevel: 0,
      lineJitter: false,
      bitShift: false,
      seed: 12345,
    };

    processSensorCorruptPixels(a, w, h, params, 0.25);
    processSensorCorruptPixels(b, w, h, params, 1.0);
    expect(a).toEqual(b);
  });

  it('safely clamps block height in chaos mode on tiny images without losing alpha', () => {
    const w = 16;
    const h = 10;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      pixels[i * 4] = (i * 13) % 255;
      pixels[i * 4 + 1] = 100;
      pixels[i * 4 + 2] = 200;
      pixels[i * 4 + 3] = 255;
    }

    processSensorCorruptPixels(
      pixels,
      w,
      h,
      {
        mode: 'chaos',
        noiseIntensity: 100,
        chaosLevel: 100,
        lineJitter: true,
        bitShift: true,
        seed: 999,
      },
      2.0
    );

    for (let i = 3; i < pixels.length; i += 4) {
      expect(pixels[i]).toBe(255);
    }
  });

  it('supports new PixelArt palettes including monochrome and pico8', () => {
    const w = 32;
    const h = 32;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      pixels[i * 4] = i % 2 === 0 ? 10 : 245;
      pixels[i * 4 + 1] = i % 2 === 0 ? 10 : 245;
      pixels[i * 4 + 2] = i % 2 === 0 ? 10 : 245;
      pixels[i * 4 + 3] = 255;
    }

    const mono = processPixelArtGrid(
      pixels,
      w,
      h,
      { paletteKey: 'monochrome', pixelSize: 32, ditherMode: 'none' },
      1.0
    );
    const unique = new Set<string>();
    for (let i = 0; i < mono.pixels.length; i += 4) {
      unique.add(`${mono.pixels[i]},${mono.pixels[i + 1]},${mono.pixels[i + 2]}`);
    }
    expect(unique.size).toBeLessThanOrEqual(2);

    const pico = processPixelArtGrid(
      pixels,
      w,
      h,
      { paletteKey: 'pico8', pixelSize: 32, ditherMode: 'bayer' },
      1.0
    );
    expect(pico.smallW).toBe(32);
    expect(pico.smallH).toBe(32);
  });

  it('keeps EngineRegistry metadata and STUDIO_PRESETS internally consistent', () => {
    expect(ENGINE_METADATA.length).toBe(14);
    for (const meta of ENGINE_METADATA) {
      expect(ENGINE_METADATA_MAP[meta.id]).toBe(meta);
      const defaults = createDefaultEngineParams(meta.id);
      expect(defaults).toBeTruthy();
    }
    for (const preset of STUDIO_PRESETS) {
      expect(ENGINE_METADATA_MAP[preset.engine]).toBeDefined();
    }
  });
});

describe('Minecraft Voxel & BlockAtlas', () => {
  it('generates valid 16x16 texture atlas with side mappings and emissive metadata', () => {
    const atlas = getBlockAtlas();
    expect(atlas.atlasPixels.length).toBe(ATLAS_WIDTH * ATLAS_HEIGHT * 4);
    expect(atlas.blocks.length).toBeGreaterThanOrEqual(65);
    expect(atlas.byId.grass_top.sideIndex).toBe(atlas.byId.grass_side.index);
    expect(atlas.byId.glowstone.emissive).toBeGreaterThan(0.5);
    expect(atlas.byId.water.isWater).toBe(true);
    expect(atlas.byId.smooth_quartz.saturation).toBeLessThan(0.15);
  });

  it('prevents desaturated sepia/gray pixels from turning into emissive lamps across dither modes', () => {
    const cols = 6;
    const rows = 6;
    const grid = new Uint8ClampedArray(cols * rows * 4);
    for (let i = 0; i < cols * rows; i++) {
      // Sıcak açık sepya/krem kağıt tonu
      grid[i * 4] = 236;
      grid[i * 4 + 1] = 224;
      grid[i * 4 + 2] = 186;
      grid[i * 4 + 3] = 255;
    }

    const atlas = getBlockAtlas();
    for (const ditherMode of ['floyd-steinberg', 'bayer', 'none'] as const) {
      const blocks = quantizeGridToBlocks(grid, cols, rows, ditherMode);
      expect(blocks.length).toBe(cols * rows);
      for (const bIdx of blocks) {
        expect(atlas.blocks[bIdx]!.emissive).toBe(0);
      }
    }
  });

  it('builds stratified voxel worlds, silhouette frame tapering, and finite ortho/perspective cameras', () => {
    const atlas = getBlockAtlas();
    expect(resolveCliffStrataBlock(atlas.byId.grass_top, 1, 1, 1, 10, true).id).toBe('bedrock');
    expect(resolveCliffStrataBlock(atlas.byId.grass_top, 1, 1, 9, 10, true).id).toBe('dirt');

    const cols = 10;
    const rows = 10;
    const grid = new Uint8ClampedArray(cols * rows * 4);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        const isFrame = x === 0 || y === 0 || x === cols - 1 || y === rows - 1;
        const isSubject = x >= 4 && x <= 5 && y >= 4 && y <= 5;
        const v = isFrame ? 15 : isSubject ? 30 : 230;
        grid[i] = v;
        grid[i + 1] = v;
        grid[i + 2] = v;
        grid[i + 3] = 255;
      }
    }

    const silWorld = buildVoxelWorld(
      grid,
      cols,
      rows,
      {
        mode: 2,
        blockSize: 16,
        paletteKey: 'classic',
        ditherMode: 'none',
        heightMode: 'silhouette',
        timeOfDay: 'day',
        shaders: true,
        cliffStrata: true,
      },
      true
    );

    expect(silWorld.meshVertices.length % VOXEL_FLOATS_PER_VERTEX).toBe(0);
    expect(silWorld.meshVertices.length).toBeGreaterThan(0);
    // Dış ince tarama çerçevesi yerine merkezdeki özne daha yüksek rölyef oluşturmalı
    expect(silWorld.heights[4 * cols + 4]!).toBeGreaterThan(silWorld.heights[0]!);

    const orthoCam = buildVoxelCamera(cols, rows, silWorld.maxHeight, 800, 600, 2);
    const perspCam = buildVoxelCamera(cols, rows, silWorld.maxHeight, 800, 600, 3);
    for (const v of orthoCam.viewProj) expect(Number.isFinite(v)).toBe(true);
    for (const v of perspCam.viewProj) expect(Number.isFinite(v)).toBe(true);
  });
});
