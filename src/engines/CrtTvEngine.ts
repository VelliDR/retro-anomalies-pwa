import { canvasPool } from '../core/CanvasPool.ts';
import { webgl2Pipeline } from '../core/WebGL2Pipeline.ts';
import type { CrtTvParams, IImageEngine, RenderContext } from '../core/types.ts';

const CRT_BLUR_FS = `#version 300 es
precision highp float;

uniform sampler2D uTex;
uniform vec2 uTexelStep;
in vec2 vUv;
out vec4 fragColor;

void main() {
  // 9-tap Gauss ağırlıklı ayrılabilir bulanıklaştırma (Fosfor Bloom için)
  const float w0 = 0.2270270270;
  const float w1 = 0.1945945946;
  const float w2 = 0.1216216216;
  const float w3 = 0.0540540541;
  const float w4 = 0.0162162162;

  vec4 sum = texture(uTex, vUv) * w0;
  sum += (texture(uTex, vUv + uTexelStep * 1.0) + texture(uTex, vUv - uTexelStep * 1.0)) * w1;
  sum += (texture(uTex, vUv + uTexelStep * 2.0) + texture(uTex, vUv - uTexelStep * 2.0)) * w2;
  sum += (texture(uTex, vUv + uTexelStep * 3.0) + texture(uTex, vUv - uTexelStep * 3.0)) * w3;
  sum += (texture(uTex, vUv + uTexelStep * 4.0) + texture(uTex, vUv - uTexelStep * 4.0)) * w4;
  fragColor = sum;
}
`;

const CRT_COMPOSITE_FS = `#version 300 es
precision highp float;

uniform sampler2D uSource;
uniform sampler2D uBloom;
uniform vec2 uResolution;
uniform float uShiftUv;
uniform float uBloomEnabled;
uniform float uRgbMask;
uniform float uCurvature;
uniform float uScale;
uniform float uScanGap;
uniform float uLineH;
in vec2 vUv;
out vec4 fragColor;

vec3 screenBlend(vec3 base, vec3 top, float alpha) {
  vec3 blended = 1.0 - (1.0 - base) * (1.0 - top);
  return mix(base, blended, alpha);
}

void main() {
  vec2 uv = vUv;
  if (uCurvature > 0.001) {
    vec2 centeredUv = vUv * 2.0 - 1.0;
    vec2 offset = centeredUv.yx / (5.4 - uCurvature * 2.8);
    vec2 curvedUv = centeredUv + centeredUv * offset * offset;
    uv = curvedUv * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      fragColor = vec4(0.02, 0.025, 0.035, 1.0);
      return;
    }
  }

  vec4 baseSample = texture(uSource, uv);

  // 1. CRT Kromatik Yakınsama Hatası (R sağa, B sola kayma)
  float rShift = texture(uSource, clamp(uv + vec2(uShiftUv, 0.0), 0.0, 1.0)).r;
  float bShift = texture(uSource, clamp(uv - vec2(uShiftUv, 0.0), 0.0, 1.0)).b;
  vec3 color = mix(baseSample.rgb, vec3(rShift, baseSample.g, bShift), 0.65);

  // 2. Fosfor Işıması (Bloom)
  if (uBloomEnabled > 0.5) {
    vec3 bloomCol = clamp(texture(uBloom, uv).rgb * 1.25, 0.0, 1.0);
    color = screenBlend(color, bloomCol, 0.30);
  }

  // 3. Yatay Tarama Çizgileri
  float yPx = uv.y * uResolution.y;
  if (mod(yPx, uScanGap) < uLineH) {
    color *= 0.60;
  }

  // 4. Opsiyonel RGB Fosfor Izgarası (Aperture Grille)
  if (uRgbMask > 0.5) {
    float cell = max(1.0, floor(uScale + 0.5));
    float sub = mod(floor(uv.x * uResolution.x / cell), 3.0);
    vec3 mask = sub < 0.5
      ? vec3(1.12, 0.86, 0.86)
      : (sub < 1.5 ? vec3(0.86, 1.12, 0.86) : vec3(0.86, 0.86, 1.12));
    color = clamp(color * mask, 0.0, 1.0);
  }

  // 5. Tüp Cam Kenar Gölgesi (Vignette)
  vec2 centered = (uv - 0.5) * uResolution;
  float dist = length(centered);
  float innerR = min(uResolution.x, uResolution.y) * 0.40;
  float outerR = max(uResolution.x, uResolution.y) * 0.72;
  float t = clamp((dist - innerR) / max(1.0, outerR - innerR), 0.0, 1.0);
  float vigAlpha = t < 0.7 ? mix(0.0, 0.25, t / 0.7) : mix(0.25, 0.85, (t - 0.7) / 0.3);
  color *= (1.0 - vigAlpha);

  fragColor = vec4(color, baseSample.a);
}
`;

export class CrtTvEngine implements IImageEngine<CrtTvParams> {
  readonly id = 'crttv' as const;
  readonly supportsWebGL2 = true;

  render(
    sourceCanvas: HTMLCanvasElement,
    params: CrtTvParams,
    context: RenderContext
  ): HTMLCanvasElement {
    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    const scale = context.referenceScale;
    const gap = Math.max(2, Math.round(params.scanlineGap * scale));
    const lineH = Math.max(1, Math.round(gap * 0.45));
    const shiftPx = Math.max(1, Math.round(2 * scale));
    const rgbMask = Boolean(params.rgbMask);
    const curvature = Math.max(0, Math.min(1, (params.curvature ?? 0) / 100));

    const outputCanvas = canvasPool.getCanvas('crt_output', w, h, {
      willReadFrequently: !context.preferGpu,
    });

    if (context.preferGpu && webgl2Pipeline.canProcess(w, h)) {
      const ok = this.renderWebGL2(
        sourceCanvas,
        outputCanvas,
        w,
        h,
        scale,
        gap,
        lineH,
        shiftPx,
        params.phosphorGlow,
        rgbMask,
        curvature
      );
      if (ok) return outputCanvas;
    }

    return this.renderCpuFallback(
      sourceCanvas,
      outputCanvas,
      w,
      h,
      scale,
      gap,
      lineH,
      shiftPx,
      params.phosphorGlow,
      rgbMask,
      curvature
    );
  }

  private renderWebGL2(
    sourceCanvas: HTMLCanvasElement,
    outputCanvas: HTMLCanvasElement,
    w: number,
    h: number,
    scale: number,
    gap: number,
    lineH: number,
    shiftPx: number,
    phosphorGlow: boolean,
    rgbMask: boolean,
    curvature: number
  ): boolean {
    const gl = webgl2Pipeline.getContext();
    if (!gl) return false;

    const compProg = webgl2Pipeline.compileQuadProgram('crt_composite_v2', CRT_COMPOSITE_FS);
    const blurProg = phosphorGlow
      ? webgl2Pipeline.compileQuadProgram('crt_blur_v1', CRT_BLUR_FS)
      : null;
    if (!compProg || (phosphorGlow && !blurProg)) return false;

    const srcTex = webgl2Pipeline.uploadCanvasTexture(sourceCanvas, true);
    if (!srcTex) return false;

    let fboA = null;
    let fboB = null;
    try {
      if (phosphorGlow && blurProg) {
        const bw = Math.max(64, Math.round(w * 0.5));
        const bh = Math.max(64, Math.round(h * 0.5));
        fboA = webgl2Pipeline.createTextureFbo(bw, bh, false);
        fboB = webgl2Pipeline.createTextureFbo(bw, bh, false);
        if (!fboA || !fboB) return false;

        const radiusScale = Math.max(0.75, scale * 1.35);

        gl.useProgram(blurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(gl.getUniformLocation(blurProg, 'uTex'), 0);
        gl.uniform2f(gl.getUniformLocation(blurProg, 'uTexelStep'), radiusScale / bw, 0);
        webgl2Pipeline.drawQuad(blurProg, bw, bh, false, fboA);

        gl.useProgram(blurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, fboA.texture);
        gl.uniform1i(gl.getUniformLocation(blurProg, 'uTex'), 0);
        gl.uniform2f(gl.getUniformLocation(blurProg, 'uTexelStep'), 0, radiusScale / bh);
        webgl2Pipeline.drawQuad(blurProg, bw, bh, false, fboB);
      }

      gl.useProgram(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.uniform1i(gl.getUniformLocation(compProg, 'uSource'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fboB ? fboB.texture : srcTex);
      gl.uniform1i(gl.getUniformLocation(compProg, 'uBloom'), 1);

      gl.uniform2f(gl.getUniformLocation(compProg, 'uResolution'), w, h);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uShiftUv'), shiftPx / w);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uBloomEnabled'), phosphorGlow ? 1.0 : 0.0);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uRgbMask'), rgbMask ? 1.0 : 0.0);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uCurvature'), curvature);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uScale'), scale);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uScanGap'), gap);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uLineH'), lineH);

      webgl2Pipeline.drawQuad(compProg, w, h, true, null);
      return webgl2Pipeline.copyToCanvas(outputCanvas);
    } finally {
      gl.deleteTexture(srcTex);
      if (fboA) webgl2Pipeline.deleteFbo(fboA);
      if (fboB) webgl2Pipeline.deleteFbo(fboB);
    }
  }

  private renderCpuFallback(
    sourceCanvas: HTMLCanvasElement,
    outputCanvas: HTMLCanvasElement,
    w: number,
    h: number,
    scale: number,
    gap: number,
    lineH: number,
    shiftPx: number,
    phosphorGlow: boolean,
    rgbMask: boolean,
    curvature: number
  ): HTMLCanvasElement {
    const ctx = canvasPool.getContext2D(outputCanvas, { willReadFrequently: true });
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(sourceCanvas, 0, 0);

    if (phosphorGlow) {
      const blurDiv = Math.max(2, Math.round(4 * scale));
      const bw = Math.max(32, Math.round(w / blurDiv));
      const bh = Math.max(32, Math.round(h / blurDiv));
      const glowCanvas = canvasPool.getCanvas('crt_glow_cpu', bw, bh);
      const glowCtx = canvasPool.getContext2D(glowCanvas);
      glowCtx.imageSmoothingEnabled = true;
      glowCtx.imageSmoothingQuality = 'high';
      glowCtx.drawImage(sourceCanvas, 0, 0, bw, bh);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.28;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(glowCanvas, 0, 0, w, h);
      ctx.restore();
    }

    const srcCtx = canvasPool.getContext2D(sourceCanvas);
    const srcData = srcCtx.getImageData(0, 0, w, h).data;
    const baseData = phosphorGlow ? ctx.getImageData(0, 0, w, h).data : srcData;
    const outImg = ctx.createImageData(w, h);
    const outData = outImg.data;
    const cellW = Math.max(1, Math.round(scale));
    const innerR = Math.min(w, h) * 0.4;
    const outerR = Math.max(1, Math.max(w, h) * 0.72 - innerR);
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    const kDiv = 5.4 - curvature * 2.8;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sx = x;
        let sy = y;

        if (curvature > 0.001) {
          const cx = (x / w) * 2 - 1;
          const cy = (y / h) * 2 - 1;
          const ox = cy / kDiv;
          const oy = cx / kDiv;
          const ux = (cx + cx * ox * ox) * 0.5 + 0.5;
          const uy = (cy + cy * oy * oy) * 0.5 + 0.5;
          if (ux < 0 || ux > 1 || uy < 0 || uy > 1) {
            const p = (y * w + x) * 4;
            outData[p] = 5;
            outData[p + 1] = 6;
            outData[p + 2] = 9;
            outData[p + 3] = 255;
            continue;
          }
          sx = Math.min(w - 1, Math.max(0, Math.round(ux * (w - 1))));
          sy = Math.min(h - 1, Math.max(0, Math.round(uy * (h - 1))));
        }

        const dstIdx = (y * w + x) * 4;
        const srcIdx = (sy * w + sx) * 4;
        const rIdx = (sy * w + Math.min(w - 1, sx + shiftPx)) * 4;
        const bIdx = (sy * w + Math.max(0, sx - shiftPx)) * 4;

        let r = (baseData[srcIdx] ?? 0) * 0.35 + (srcData[rIdx] ?? 0) * 0.65;
        let g = (baseData[srcIdx + 1] ?? 0) * 0.35 + (srcData[srcIdx + 1] ?? 0) * 0.65;
        let b = (baseData[srcIdx + 2] ?? 0) * 0.35 + (srcData[bIdx + 2] ?? 0) * 0.65;

        if (sy % gap < lineH) {
          r *= 0.6;
          g *= 0.6;
          b *= 0.6;
        }

        if (rgbMask) {
          const sub = Math.floor(sx / cellW) % 3;
          if (sub === 0) {
            r *= 1.12;
            g *= 0.86;
            b *= 0.86;
          } else if (sub === 1) {
            r *= 0.86;
            g *= 1.12;
            b *= 0.86;
          } else {
            r *= 0.86;
            g *= 0.86;
            b *= 1.12;
          }
        }

        const dist = Math.hypot(sx - halfW, sy - halfH);
        const t = Math.max(0, Math.min(1, (dist - innerR) / outerR));
        const vig = t < 0.7 ? (t / 0.7) * 0.25 : 0.25 + ((t - 0.7) / 0.3) * 0.6;
        const vigMul = 1 - vig;

        outData[dstIdx] = Math.min(255, Math.round(r * vigMul));
        outData[dstIdx + 1] = Math.min(255, Math.round(g * vigMul));
        outData[dstIdx + 2] = Math.min(255, Math.round(b * vigMul));
        outData[dstIdx + 3] = srcData[srcIdx + 3] ?? 255;
      }
    }

    ctx.putImageData(outImg, 0, 0);
    return outputCanvas;
  }
}
