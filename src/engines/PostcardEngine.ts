import { canvasPool } from '../core/CanvasPool.ts';
import { clampByte, luminance } from '../core/ColorSpace.ts';
import { createSeededRng } from '../core/Noise.ts';
import type { IImageEngine, PostcardParams, RenderContext } from '../core/types.ts';
import { workerBridge } from '../core/WorkerBridge.ts';
import {
  computeScharrStructureTensor,
  sampleTensorBilinear,
} from './vangogh/StructureTensor.ts';

/** Her segment 5 float içerir: [x0, y0, x1, y1, lineWidth] */
export function computePostcardEngravingSegments(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  density: number,
  scaleFactor: number
): Float32Array {
  const tensor = computeScharrStructureTensor(data, w, h, 384);
  const step = Math.max(3, Math.round(density * scaleFactor));
  const halfStep = step * 0.65;
  const baseAngle = Math.PI * 0.25;

  const cols = Math.ceil(w / step);
  const rows = Math.ceil(h / step);
  const maxSegments = cols * rows * 2;
  const out = new Float32Array(maxSegments * 5);
  let cursor = 0;

  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      let lumSum = 0;
      let count = 0;
      const yEnd = Math.min(h, y + step);
      const xEnd = Math.min(w, x + step);
      for (let py = y; py < yEnd; py++) {
        for (let px = x; px < xEnd; px++) {
          const i = (py * w + px) * 4;
          lumSum += luminance(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0);
          count++;
        }
      }
      const brightness = count > 0 ? lumSum / count : 255;
      if (brightness >= 225) continue;

      const cx = x + step * 0.5;
      const cy = y + step * 0.5;
      const sample = sampleTensorBilinear(tensor, cx, cy);
      const edgeAngle = Math.atan2(sample.vy, sample.vx);

      const vx = sample.vx * sample.coherence + Math.cos(baseAngle) * (1 - sample.coherence);
      const vy = sample.vy * sample.coherence + Math.sin(baseAngle) * (1 - sample.coherence);
      const vLen = Math.hypot(vx, vy) || 1;
      const tx = (vx / vLen) * halfStep;
      const ty = (vy / vLen) * halfStep;

      const darkness = (255 - brightness) / 255;
      out[cursor++] = cx - tx;
      out[cursor++] = cy - ty;
      out[cursor++] = cx + tx;
      out[cursor++] = cy + ty;
      out[cursor++] = Math.max(0.7 * scaleFactor, darkness * step * 0.52);

      if (brightness < 110) {
        const crossAngle =
          edgeAngle * sample.coherence + baseAngle * (1 - sample.coherence) + Math.PI * 0.5;
        const ctxX = Math.cos(crossAngle) * halfStep * 0.85;
        const ctxY = Math.sin(crossAngle) * halfStep * 0.85;
        out[cursor++] = cx - ctxX;
        out[cursor++] = cy - ctxY;
        out[cursor++] = cx + ctxX;
        out[cursor++] = cy + ctxY;
        out[cursor++] = Math.max(0.55 * scaleFactor, ((110 - brightness) / 110) * step * 0.36);
      }
    }
  }

  return out.subarray(0, cursor);
}

export function applyPostcardPaperNoisePixels(data: Uint8ClampedArray): void {
  const rng = createSeededRng(4041);
  for (let i = 0; i < data.length; i += 4) {
    const noise = (rng() - 0.5) * 22;
    data[i] = clampByte((data[i] ?? 0) + noise);
    data[i + 1] = clampByte((data[i + 1] ?? 0) + noise);
    data[i + 2] = clampByte((data[i + 2] ?? 0) + noise);
  }
}

export class PostcardEngine implements IImageEngine<PostcardParams> {
  readonly id = 'postcard' as const;

  private drawStampFrameAndComposite(
    sourceW: number,
    sourceH: number,
    imgCanvas: HTMLCanvasElement,
    margin: number,
    scaleFactor: number,
    postmark: boolean
  ): HTMLCanvasElement {
    const w = sourceW + margin * 2;
    const h = sourceH + margin * 2;
    const outCanvas = canvasPool.getCanvas('postcard_out', w, h);
    const ctx = canvasPool.getContext2D(outCanvas);

    ctx.fillStyle = '#f3efe6';
    ctx.fillRect(0, 0, w, h);

    const holeRadius = Math.max(3, Math.round(5 * scaleFactor));
    const holeSpacing = Math.max(10, Math.round(14 * scaleFactor));

    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000000';

    for (let x = holeSpacing; x < w; x += holeSpacing) {
      ctx.beginPath();
      ctx.arc(x, 0, holeRadius, 0, Math.PI * 2);
      ctx.arc(x, h, holeRadius, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let y = holeSpacing; y < h; y += holeSpacing) {
      ctx.beginPath();
      ctx.arc(0, y, holeRadius, 0, Math.PI * 2);
      ctx.arc(w, y, holeRadius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(30, 30, 30, 0.85)';
    ctx.lineWidth = Math.max(1, Math.round(1.5 * scaleFactor));
    ctx.strokeRect(holeRadius / 2, holeRadius / 2, w - holeRadius, h - holeRadius);
    ctx.restore();

    ctx.drawImage(imgCanvas, margin, margin);

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = Math.max(1, Math.round(1 * scaleFactor));
    ctx.strokeRect(margin, margin, sourceW, sourceH);

    if (postmark && Math.min(sourceW, sourceH) >= 80) {
      const pmRadius = Math.max(22, Math.min(sourceW, sourceH) * 0.16);
      const pmX = margin + sourceW - pmRadius * 1.15;
      const pmY = margin + pmRadius * 1.15;

      ctx.save();
      ctx.strokeStyle = 'rgba(22, 26, 34, 0.62)';
      ctx.fillStyle = 'rgba(22, 26, 34, 0.62)';
      ctx.lineWidth = Math.max(1.2, 1.8 * scaleFactor);

      ctx.beginPath();
      ctx.arc(pmX, pmY, pmRadius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pmX, pmY, pmRadius * 0.72, 0, Math.PI * 2);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `bold ${Math.max(7, Math.round(pmRadius * 0.24))}px monospace`;
      ctx.fillText('ANOMALIES', pmX, pmY - pmRadius * 0.22);
      ctx.fillText('POST LAB', pmX, pmY + pmRadius * 0.22);

      // Dalgalı posta damgası çizgileri
      for (let k = -1; k <= 1; k++) {
        const wy = pmY + k * pmRadius * 0.34;
        ctx.beginPath();
        for (let t = 0; t <= 12; t++) {
          const lx = pmX - pmRadius * 2.1 + (t / 12) * pmRadius * 1.1;
          const ly = wy + Math.sin(t * 0.9) * pmRadius * 0.08;
          if (t === 0) ctx.moveTo(lx, ly);
          else ctx.lineTo(lx, ly);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    return outCanvas;
  }

  private drawEngravingSegments(
    imgCtx: CanvasRenderingContext2D,
    w: number,
    h: number,
    segments: Float32Array
  ): void {
    imgCtx.fillStyle = '#e8e4d8';
    imgCtx.fillRect(0, 0, w, h);
    imgCtx.lineCap = 'round';
    imgCtx.strokeStyle = '#1b263b';

    if (segments.length === 0) return;

    // Çizgi kalınlıklarını 8 ayrık kovada toplayarak Canvas2D stroke sayısını azalt
    const bucketCount = 8;
    let maxW = 0;
    for (let i = 4; i < segments.length; i += 5) {
      const lw = segments[i] ?? 1;
      if (lw > maxW) maxW = lw;
    }
    const minW = 0.5;
    const span = Math.max(0.1, maxW - minW);

    for (let b = 0; b < bucketCount; b++) {
      const lo = minW + (b / bucketCount) * span;
      const hi = b === bucketCount - 1 ? Infinity : minW + ((b + 1) / bucketCount) * span;
      const midW = minW + ((b + 0.5) / bucketCount) * span;
      let hasAny = false;

      imgCtx.beginPath();
      for (let i = 0; i < segments.length; i += 5) {
        const lw = segments[i + 4] ?? 1;
        if (lw >= lo && lw < hi) {
          imgCtx.moveTo(segments[i] ?? 0, segments[i + 1] ?? 0);
          imgCtx.lineTo(segments[i + 2] ?? 0, segments[i + 3] ?? 0);
          hasAny = true;
        }
      }
      if (hasAny) {
        imgCtx.lineWidth = midW;
        imgCtx.stroke();
      }
    }
  }

  render(
    sourceCanvas: HTMLCanvasElement,
    params: PostcardParams,
    context: RenderContext
  ): HTMLCanvasElement {
    const scaleFactor = context.referenceScale;
    const margin = Math.round(params.stampMargin * scaleFactor);
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;

    const imgCanvas = canvasPool.getCanvas('postcard_img', sw, sh);
    const imgCtx = canvasPool.getContext2D(imgCanvas);
    const srcCtx = canvasPool.getContext2D(sourceCanvas);

    if (params.mode === 'engraving') {
      const data = srcCtx.getImageData(0, 0, sw, sh).data;
      const segments = computePostcardEngravingSegments(
        data,
        sw,
        sh,
        params.engraveDensity,
        scaleFactor
      );
      this.drawEngravingSegments(imgCtx, sw, sh, segments);
    } else {
      const imgData = srcCtx.getImageData(0, 0, sw, sh);
      applyPostcardPaperNoisePixels(imgData.data);
      imgCtx.putImageData(imgData, 0, 0);
    }

    return this.drawStampFrameAndComposite(
      sw,
      sh,
      imgCanvas,
      margin,
      scaleFactor,
      Boolean(params.postmark)
    );
  }

  async renderAsync(
    sourceCanvas: HTMLCanvasElement,
    params: PostcardParams,
    context: RenderContext,
    signal?: AbortSignal
  ): Promise<HTMLCanvasElement> {
    const scaleFactor = context.referenceScale;
    const margin = Math.round(params.stampMargin * scaleFactor);
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const srcCtx = canvasPool.getContext2D(sourceCanvas);

    if (params.mode === 'engraving') {
      const data = srcCtx.getImageData(0, 0, sw, sh).data;
      const segments = await workerBridge.computePostcardEngraving(
        data,
        sw,
        sh,
        params.engraveDensity,
        scaleFactor,
        signal
      );
      if (signal?.aborted) {
        const err = new Error('Render cancelled');
        err.name = 'AbortError';
        throw err;
      }
      const imgCanvas = canvasPool.getCanvas('postcard_img', sw, sh);
      const imgCtx = canvasPool.getContext2D(imgCanvas);
      this.drawEngravingSegments(imgCtx, sw, sh, segments);
      return this.drawStampFrameAndComposite(
        sw,
        sh,
        imgCanvas,
        margin,
        scaleFactor,
        Boolean(params.postmark)
      );
    }

    const imgData = srcCtx.getImageData(0, 0, sw, sh);
    const noisyPixels = await workerBridge.applyPostcardPaperNoise(imgData.data, signal);
    if (signal?.aborted) {
      const err = new Error('Render cancelled');
      err.name = 'AbortError';
      throw err;
    }
    const imgCanvas = canvasPool.getCanvas('postcard_img', sw, sh);
    const imgCtx = canvasPool.getContext2D(imgCanvas);
    imgData.data.set(noisyPixels);
    imgCtx.putImageData(imgData, 0, 0);
    return this.drawStampFrameAndComposite(
      sw,
      sh,
      imgCanvas,
      margin,
      scaleFactor,
      Boolean(params.postmark)
    );
  }
}
