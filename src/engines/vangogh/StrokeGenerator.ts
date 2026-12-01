import { clamp, oklabToRgb, rgbToOklab, type OKLab, type RGB } from '../../core/ColorSpace.ts';
import { createSeededRng, PerlinNoise2D } from '../../core/Noise.ts';
import type { VanGoghParams } from '../../core/types.ts';
import {
  computeScharrStructureTensor,
  generateStratifiedSeeds,
  traceStreamlineRK2,
  type Point2D,
  type StructureTensorField,
} from './StructureTensor.ts';

export interface StrokeInstance {
  points: Point2D[];
  width: number;
  bristles: number;
  alpha: number;
  rgb: RGB;
  seed: number;
  impastoStrength: number;
}

export const FLOATS_PER_VERTEX = 11;
export const CHUNK_FLOAT_LIMIT = 240_000 * FLOATS_PER_VERTEX;

function enhanceVanGoghPigment(
  lab: OKLab,
  vibrationNorm: number,
  isHighlightPeak: boolean,
  rng: () => number
): RGB {
  let L = lab.L;
  let a = lab.a;
  let b = lab.b;

  // Zifiri siyah gölgeleri Van Gogh'un Prusya mavisi / çivit derinliğine taşı
  if (L < 0.16 && vibrationNorm > 0.05) {
    const lift = (0.16 - L) * 0.42 * vibrationNorm;
    L = clamp(L + lift, 0, 1);
    b -= 0.018 * vibrationNorm;
  }

  // Orta ton kontrastını ve renk doygunluğunu adaptif olarak canlandır (açık ten/yüksek key kırpılmasını önle)
  const midContrast = L > 0.78 ? L : clamp(0.5 + (L - 0.5) * (1.0 + 0.14 * vibrationNorm), 0.03, 0.96);
  L = midContrast;
  const chroma = Math.hypot(a, b);
  const chromaGain = 1.0 + vibrationNorm * (0.30 + 0.24 * (1 - Math.min(1, chroma / 0.14)));
  a *= chromaGain;
  b *= chromaGain;

  // Sıcak (altın/okra) <-> Soğuk (kobalt/turkuaz) tamamlayıcı fırça titreşimi
  const warmProb = isHighlightPeak ? 0.74 : L > 0.56 ? 0.58 : 0.42;
  const isWarm = rng() < warmProb;
  const tempAmp = (0.006 + 0.032 * vibrationNorm) * (0.45 + 0.55 * rng());

  if (isWarm) {
    a += tempAmp * 0.34;
    b += tempAmp * 0.94;
    const warmLift = L > 0.80 ? 0.008 : 0.022;
    L = clamp(L + (isHighlightPeak ? 0.04 : warmLift) * vibrationNorm, 0, 0.97);
  } else {
    a -= tempAmp * 0.28;
    b -= tempAmp * 0.96;
    L = clamp(L - (L > 0.80 ? 0.032 : 0.02) * vibrationNorm, 0, 0.97);
  }

  // Delacroix tipi tamamlayıcı pigment kıvılcımı
  if (rng() < 0.18 * vibrationNorm) {
    a += (rng() - 0.5) * 0.034 * vibrationNorm;
    b += (rng() - 0.5) * 0.034 * vibrationNorm;
  }

  L = clamp(L + (rng() - 0.5) * (0.02 + 0.045 * vibrationNorm), 0, 1);
  return oklabToRgb(L, a, b);
}

function findLocalExtremaNear(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  radiusPx: number
): {
  brightX: number;
  brightY: number;
  brightLum: number;
  darkX: number;
  darkY: number;
  darkLum: number;
} {
  const cx = Math.min(width - 1, Math.max(0, Math.floor(x)));
  const cy = Math.min(height - 1, Math.max(0, Math.floor(y)));
  let brightX = cx;
  let brightY = cy;
  let brightLum = -1;
  let darkX = cx;
  let darkY = cy;
  let darkLum = 2;
  const step = Math.max(1, Math.round(radiusPx * 0.5));

  for (let dy = -radiusPx; dy <= radiusPx; dy += step) {
    const sy = Math.min(height - 1, Math.max(0, cy + dy));
    for (let dx = -radiusPx; dx <= radiusPx; dx += step) {
      const sx = Math.min(width - 1, Math.max(0, cx + dx));
      const idx = (sy * width + sx) * 4;
      if ((pixels[idx + 3] ?? 0) < 26) continue;
      const r = pixels[idx] ?? 0;
      const g = pixels[idx + 1] ?? 0;
      const b = pixels[idx + 2] ?? 0;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum > brightLum) {
        brightLum = lum;
        brightX = sx;
        brightY = sy;
      }
      if (lum < darkLum) {
        darkLum = lum;
        darkX = sx;
        darkY = sy;
      }
    }
  }
  return {
    brightX,
    brightY,
    brightLum: Math.max(0, brightLum),
    darkX,
    darkY,
    darkLum: Math.min(1, darkLum),
  };
}

export function generateVanGoghStrokes(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  params: VanGoghParams,
  scale: number,
  noise = new PerlinNoise2D()
): StrokeInstance[] {
  const tensorField: StructureTensorField = computeScharrStructureTensor(pixels, width, height, 512);
  const rng = createSeededRng(1889 + params.mode * 97 + params.stepSize * 13);
  const vibrationNorm = clamp((params.colorVibration ?? 65) / 100, 0, 1);

  const stepSize = Math.max(2, params.stepSize) * scale;
  const brushMin = params.brushMinLength * scale;
  const brushMax = Math.max(brushMin, params.brushMaxLength * scale);
  const densityScale = clamp(12 / Math.max(6, params.stepSize), 0.5, 2.0);

  // Kalın, görünür ve fiziksel Van Gogh fırça genişlikleri
  const baseBrushW = Math.max(6 * scale, (params.stepSize * 0.85 + params.brushMinLength * 0.35) * scale);
  const strokes: StrokeInstance[] = [];
  const highlightStrokes: StrokeInstance[] = [];

  const layers = [
    {
      density: 0.0056,
      stepLength: stepSize * 0.58,
      maxSteps: 9,
      brushWidth: baseBrushW * 1.62,
      bristles: 4,
      alpha: 0.94,
      turbulence: 0.1,
      colorBarrierSq: 0.065,
      impastoStrength: 0.35,
      detailOnly: false,
    },
    {
      density: 0.0115,
      stepLength: stepSize * 0.48,
      maxSteps: Math.max(6, Math.round((brushMax * 1.15) / Math.max(1, stepSize * 0.48))),
      brushWidth: baseBrushW * 0.82,
      bristles: 4,
      alpha: 0.97,
      turbulence: 0.14,
      colorBarrierSq: 0.048,
      impastoStrength: 1.0,
      detailOnly: false,
    },
    {
      density: 0.0155,
      stepLength: stepSize * 0.34,
      maxSteps: Math.max(4, Math.round((brushMin * 1.2) / Math.max(1, stepSize * 0.34))),
      brushWidth: baseBrushW * 0.5,
      bristles: 3,
      alpha: 0.98,
      turbulence: 0.08,
      colorBarrierSq: 0.02,
      impastoStrength: 1.0,
      detailOnly: true,
    },
  ] as const;

  const snapRadius = Math.max(2, Math.round(5 * scale));

  for (const layer of layers) {
    const seeds = generateStratifiedSeeds(
      width,
      height,
      layer.density * densityScale,
      scale,
      rng
    );

    for (let i = 0; i < seeds.length; i++) {
      const seed = seeds[i]!;
      let sx = seed.x;
      let sy = seed.y;
      let px = Math.min(width - 1, Math.max(0, Math.floor(sx)));
      let py = Math.min(height - 1, Math.max(0, Math.floor(sy)));
      let pIdx = (py * width + px) * 4;

      let r = pixels[pIdx] ?? 0;
      let g = pixels[pIdx + 1] ?? 0;
      let b = pixels[pIdx + 2] ?? 0;
      const a = (pixels[pIdx + 3] ?? 0) / 255;
      if (a < 0.1) continue;

      let seedLab = rgbToOklab(r, g, b);
      const origLum = seedLab.L;
      let isHighlightPeak = false;
      let isDarkContour = false;

      if (layer.detailOnly) {
        // Parlak yıldız/yansımalar VE ince koyu konturlar (göz, gözlük, dal) kaybolmasın
        const ext = findLocalExtremaNear(pixels, width, height, sx, sy, snapRadius);
        const gx = Math.min(
          tensorField.sw - 1,
          Math.max(0, Math.floor((sx / width) * tensorField.sw))
        );
        const gy = Math.min(
          tensorField.sh - 1,
          Math.max(0, Math.floor((sy / height) * tensorField.sh))
        );
        const localGrad = tensorField.gradMag[gy * tensorField.sw + gx] ?? 0;

        if (ext.brightLum - seedLab.L > 0.22 && ext.brightLum > 0.58) {
          sx = ext.brightX;
          sy = ext.brightY;
          px = ext.brightX;
          py = ext.brightY;
          pIdx = (py * width + px) * 4;
          r = pixels[pIdx] ?? 0;
          g = pixels[pIdx + 1] ?? 0;
          b = pixels[pIdx + 2] ?? 0;
          seedLab = rgbToOklab(r, g, b);
          isHighlightPeak = true;
        } else if (seedLab.L - ext.darkLum > 0.18 && ext.darkLum < 0.62) {
          sx = ext.darkX;
          sy = ext.darkY;
          px = ext.darkX;
          py = ext.darkY;
          pIdx = (py * width + px) * 4;
          r = pixels[pIdx] ?? 0;
          g = pixels[pIdx + 1] ?? 0;
          b = pixels[pIdx + 2] ?? 0;
          seedLab = rgbToOklab(r, g, b);
          isDarkContour = true;
        } else if (seedLab.L < 0.68 && localGrad < 7.5) {
          continue;
        }
      }

      const points = traceStreamlineRK2(
        sx,
        sy,
        pixels,
        tensorField,
        noise,
        scale,
        seedLab,
        {
          mode: params.mode,
          stepLength: isHighlightPeak ? layer.stepLength * 0.85 : layer.stepLength,
          maxSteps: isHighlightPeak ? 4 : layer.maxSteps,
          turbulence: layer.turbulence,
          colorBarrierSq: isHighlightPeak || isDarkContour ? 0.08 : layer.colorBarrierSq,
        }
      );

      if (points.length < 2) {
        // Kenara çok yakın veya tekil yıldız/kontur tepeleri için yumuşak fırça darbesi oluştur
        if (!isHighlightPeak && !isDarkContour && px > 8 && px < width - 9 && py > 8 && py < height - 9) {
          continue;
        }
        const dabLen = Math.max(3, layer.stepLength * 1.4);
        const angle = rng() * Math.PI * 2;
        const dx = Math.cos(angle) * dabLen;
        const dy = Math.sin(angle) * dabLen;
        points.push(
          { x: sx + dx * 0.5, y: sy + dy * 0.5 },
          { x: sx + dx, y: sy + dy }
        );
      }

      const strokeRgb = enhanceVanGoghPigment(seedLab, vibrationNorm, isHighlightPeak, rng);
      const strokeW =
        (isHighlightPeak
          ? layer.brushWidth * 0.72
          : isDarkContour
          ? layer.brushWidth * 0.78
          : layer.brushWidth) *
        (0.86 + rng() * 0.28);

      // Koyu gece gökyüzündeki izole parlak yıldız/ışık tepelerine Van Gogh tarzı yumuşak hale ekle
      if (isHighlightPeak && seedLab.L > 0.74 && origLum < 0.36) {
        highlightStrokes.push({
          points,
          width: strokeW * 1.85,
          bristles: 3,
          alpha: 0.34,
          rgb: [
            Math.min(255, Math.round(strokeRgb[0] * 0.88 + 32)),
            Math.min(255, Math.round(strokeRgb[1] * 0.86 + 26)),
            Math.min(255, Math.round(strokeRgb[2] * 0.65 + 24)),
          ],
          seed: rng(),
          impastoStrength: 0.2,
        });
      }

      const strokeObj: StrokeInstance = {
        points,
        width: strokeW,
        bristles: layer.bristles,
        alpha: isHighlightPeak ? 0.9 : layer.alpha,
        rgb: strokeRgb,
        seed: rng(),
        impastoStrength: layer.impastoStrength,
      };

      if (isHighlightPeak) {
        highlightStrokes.push(strokeObj);
      } else {
        strokes.push(strokeObj);
      }
    }
  }

  for (let i = 0; i < highlightStrokes.length; i++) {
    strokes.push(highlightStrokes[i]!);
  }

  return strokes;
}

export function appendStrokeRibbonVertices(
  out: Float32Array,
  cursor: number,
  stroke: StrokeInstance
): number {
  const pts = stroke.points;
  const count = pts.length;
  if (count < 2) return cursor;

  const halfW = stroke.width * 0.5;
  const r = stroke.rgb[0] / 255;
  const g = stroke.rgb[1] / 255;
  const b = stroke.rgb[2] / 255;
  const a = stroke.alpha;
  const meta = stroke.bristles + clamp(stroke.seed * 0.999, 0.001, 0.998);

  let offset = cursor;

  const computeTangent = (i: number): Point2D => {
    const prev = pts[Math.max(0, i - 1)]!;
    const next = pts[Math.min(count - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  };

  const writeVertex = (x: number, y: number, u: number, v: number, tx: number, ty: number) => {
    out[offset++] = x;
    out[offset++] = y;
    out[offset++] = u;
    out[offset++] = v;
    out[offset++] = tx;
    out[offset++] = ty;
    out[offset++] = r;
    out[offset++] = g;
    out[offset++] = b;
    out[offset++] = a;
    out[offset++] = meta;
  };

  let tPrev = computeTangent(0);
  let uPrev = 0;
  // Dolgun küt-yuvarlak fırça ucu (ince iğne uç yerine gerçek filbert yağlı boya darbesi)
  const wPrev = halfW * 0.72;
  const nx0 = -tPrev.y;
  const ny0 = tPrev.x;
  let lxPrev = pts[0]!.x - nx0 * wPrev;
  let lyPrev = pts[0]!.y - ny0 * wPrev;
  let rxPrev = pts[0]!.x + nx0 * wPrev;
  let ryPrev = pts[0]!.y + ny0 * wPrev;

  for (let i = 1; i < count; i++) {
    const p = pts[i]!;
    const uCurr = i / (count - 1);
    const tCurr = computeTangent(i);
    const wCurr = halfW * (0.72 + 0.28 * Math.sin(uCurr * Math.PI));

    const nx = -tCurr.y;
    const ny = tCurr.x;
    const lxCurr = p.x - nx * wCurr;
    const lyCurr = p.y - ny * wCurr;
    const rxCurr = p.x + nx * wCurr;
    const ryCurr = p.y + ny * wCurr;

    writeVertex(lxPrev, lyPrev, uPrev, -1, tPrev.x, tPrev.y);
    writeVertex(rxPrev, ryPrev, uPrev, 1, tPrev.x, tPrev.y);
    writeVertex(lxCurr, lyCurr, uCurr, -1, tCurr.x, tCurr.y);

    writeVertex(rxPrev, ryPrev, uPrev, 1, tPrev.x, tPrev.y);
    writeVertex(rxCurr, ryCurr, uCurr, 1, tCurr.x, tCurr.y);
    writeVertex(lxCurr, lyCurr, uCurr, -1, tCurr.x, tCurr.y);

    tPrev = tCurr;
    uPrev = uCurr;
    lxPrev = lxCurr;
    lyPrev = lyCurr;
    rxPrev = rxCurr;
    ryPrev = ryCurr;
  }

  return offset;
}

export function packStrokesToRibbonChunks(strokes: readonly StrokeInstance[]): Float32Array[] {
  const chunks: Float32Array[] = [];
  let buf = new Float32Array(CHUNK_FLOAT_LIMIT);
  let cursor = 0;

  for (let s = 0; s < strokes.length; s++) {
    const stroke = strokes[s]!;
    const neededFloats = (stroke.points.length - 1) * 6 * FLOATS_PER_VERTEX;
    if (neededFloats <= 0) continue;

    if (cursor + neededFloats > CHUNK_FLOAT_LIMIT) {
      if (cursor > 0) {
        chunks.push(buf.slice(0, cursor));
      }
      buf = new Float32Array(Math.max(CHUNK_FLOAT_LIMIT, neededFloats));
      cursor = 0;
    }

    cursor = appendStrokeRibbonVertices(buf, cursor, stroke);
  }

  if (cursor > 0) {
    chunks.push(buf.slice(0, cursor));
  }

  return chunks;
}
