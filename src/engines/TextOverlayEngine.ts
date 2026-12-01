import type { TextOverlayPosition } from '../core/types.ts';

export interface OnomatopoeiaOptions {
  fontSize?: number;
  scale?: number;
  x?: number;
  y?: number;
  position?: TextOverlayPosition;
  rotation?: number;
  color?: string;
}

export class TextOverlayEngine {
  renderOnomatopoeia(
    targetCanvas: HTMLCanvasElement,
    text = 'THWIP!',
    options: OnomatopoeiaOptions = {}
  ): void {
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    const resScale = Math.max(w, h) / 1200;
    const userScale = options.scale ?? 1.0;

    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;

    let fontSize = Math.max(12, Math.round((options.fontSize ?? 90) * resScale * userScale));
    ctx.font = `900 ${fontSize}px "Impact", "Arial Black", sans-serif`;
    const metrics = ctx.measureText(text);
    const maxW = w * 0.88;
    if (metrics.width > maxW && metrics.width > 0) {
      fontSize = Math.max(10, Math.floor(fontSize * (maxW / metrics.width)));
    }

    const posYFactor =
      options.position === 'center' ? 0.5 : options.position === 'bottom' ? 0.78 : 0.3;
    const x = options.x ?? w * 0.5;
    const y = options.y ?? h * posYFactor;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(options.rotation ?? -0.12);

    ctx.font = `900 ${fontSize}px "Impact", "Arial Black", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const shadowDepth = Math.max(1, Math.round(8 * resScale * userScale));
    for (let i = shadowDepth; i > 0; i--) {
      ctx.fillStyle = '#000000';
      ctx.fillText(text, i, i);
    }

    ctx.fillStyle = options.color ?? '#ffe600';
    ctx.fillText(text, 0, 0);

    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(2, Math.round(4 * resScale * userScale));
    ctx.strokeText(text, 0, 0);

    ctx.restore();
  }

  renderComicFrame(targetCanvas: HTMLCanvasElement): void {
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    const scale = Math.max(w, h) / 1200;
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();

    // Dış çizgi roman panel çerçevesi
    const borderW = Math.max(3, Math.round(10 * scale));
    ctx.strokeStyle = '#0b0f17';
    ctx.lineWidth = borderW;
    ctx.strokeRect(borderW * 0.5, borderW * 0.5, w - borderW, h - borderW);

    const innerInset = borderW + Math.max(2, Math.round(3 * scale));
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = Math.max(1, Math.round(2 * scale));
    ctx.strokeRect(innerInset, innerInset, w - innerInset * 2, h - innerInset * 2);

    // Köşe damga kutusu
    const bx = Math.round(22 * scale);
    const by = Math.round(22 * scale);
    const bw = Math.round(136 * scale);
    const bh = Math.round(52 * scale);
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(bx + 3 * scale, by + 3 * scale, bw, bh);
    ctx.fillStyle = '#ff0055';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1, Math.round(2 * scale));
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(8, Math.round(16 * scale))}px sans-serif`;
    ctx.fillText('ANOMALIES', bx + 8 * scale, by + 21 * scale);
    ctx.font = `bold ${Math.max(7, Math.round(13 * scale))}px sans-serif`;
    ctx.fillText('#42 APPROVED', bx + 8 * scale, by + 41 * scale);

    ctx.restore();
  }
}
