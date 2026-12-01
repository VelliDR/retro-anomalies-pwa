import { describe, expect, it } from 'vitest';
import { oklabToRgb, redmeanDistanceSq, rgbToOklab } from '../src/core/ColorSpace.ts';
import { createSeededRng, PerlinNoise2D } from '../src/core/Noise.ts';
import { renderSampleImagePixels, SAMPLE_IMAGES } from '../src/core/SampleImages.ts';
import { buildFlirLut } from '../src/engines/FlirThermalEngine.ts';

describe('ColorSpace', () => {
  it('round-trips sRGB <-> OKLab accurately across primary and midtone colors', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [255, 0, 85],
      [16, 185, 129],
      [42, 99, 210],
      [180, 140, 95],
    ];

    for (const [r, g, b] of samples) {
      const lab = rgbToOklab(r, g, b);
      const [rr, gg, bb] = oklabToRgb(lab.L, lab.a, lab.b);
      expect(Math.abs(rr - r)).toBeLessThanOrEqual(1);
      expect(Math.abs(gg - g)).toBeLessThanOrEqual(1);
      expect(Math.abs(bb - b)).toBeLessThanOrEqual(1);
    }
  });

  it('computes symmetric zero distance for identical colors in Redmean', () => {
    expect(redmeanDistanceSq(120, 45, 200, 120, 45, 200)).toBe(0);
    expect(redmeanDistanceSq(10, 20, 30, 40, 50, 60)).toBe(
      redmeanDistanceSq(40, 50, 60, 10, 20, 30)
    );
  });
});

describe('Noise & PRNG', () => {
  it('produces identical sequences for identical seeds', () => {
    const a = createSeededRng(424242);
    const b = createSeededRng(424242);
    for (let i = 0; i < 20; i++) {
      expect(a()).toBe(b());
    }
  });

  it('generates near-zero divergence for curl noise', () => {
    const perlin = new PerlinNoise2D();
    const h = 0.005;
    const x = 1.73;
    const y = 2.41;
    const vxRight = perlin.curl(x + h, y).vx;
    const vxLeft = perlin.curl(x - h, y).vx;
    const vyUp = perlin.curl(x, y + h).vy;
    const vyDown = perlin.curl(x, y - h).vy;

    const divergence = (vxRight - vxLeft) / (2 * h) + (vyUp - vyDown) / (2 * h);
    expect(Math.abs(divergence)).toBeLessThan(0.05);
  });
});

describe('FlirThermalEngine Ironbow LUT', () => {
  it('covers the [0.25, 0.50) red-magenta transition without negative wraparound', () => {
    const lut = buildFlirLut('ironbow');
    // Index 96 => norm ≈ 0.376 (ikinci çeyrek)
    const idx = 96 * 3;
    const r = lut[idx]!;
    const g = lut[idx + 1]!;
    const b = lut[idx + 2]!;
    expect(r).toBeGreaterThan(100);
    expect(r).toBeLessThanOrEqual(225);
    expect(g).toBeGreaterThanOrEqual(0);
    expect(g).toBeLessThanOrEqual(30);
    expect(b).toBeGreaterThan(50);
    expect(b).toBeLessThan(180);
  });
});

describe('ColorSpace LUT & SampleImages', () => {
  it('handles fractional RGB inputs consistently near integer LUT entries', () => {
    const intLab = rgbToOklab(128, 64, 200);
    const floatLab = rgbToOklab(128.001, 64.001, 199.999);
    expect(Math.abs(intLab.L - floatLab.L)).toBeLessThan(0.001);
    expect(Math.abs(intLab.a - floatLab.a)).toBeLessThan(0.001);
    expect(Math.abs(intLab.b - floatLab.b)).toBeLessThan(0.001);
  });

  it('generates opaque non-flat RGBA buffers for all offline sample images', () => {
    for (const sample of SAMPLE_IMAGES) {
      const pixels = renderSampleImagePixels(sample.id, 160, 120);
      expect(pixels.length).toBe(160 * 120 * 4);
      let minAlpha = 255;
      const colors = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4) {
        const a = pixels[i + 3] ?? 0;
        if (a < minAlpha) minAlpha = a;
        colors.add(((pixels[i] ?? 0) << 16) | ((pixels[i + 1] ?? 0) << 8) | (pixels[i + 2] ?? 0));
      }
      expect(minAlpha).toBe(255);
      expect(colors.size).toBeGreaterThan(20);
    }
  });
});
