import { canvasPool } from '../core/CanvasPool.ts';
import { clamp } from '../core/ColorSpace.ts';
import { PerlinNoise2D } from '../core/Noise.ts';
import type { IImageEngine, RenderContext, VanGoghParams } from '../core/types.ts';
import { webgl2Pipeline } from '../core/WebGL2Pipeline.ts';
import { workerBridge } from '../core/WorkerBridge.ts';
import {
  FLOATS_PER_VERTEX,
  generateVanGoghStrokes,
  packStrokesToRibbonChunks,
  type StrokeInstance,
} from './vangogh/StrokeGenerator.ts';

const UNDERPAINT_BLUR_FS = `#version 300 es
precision highp float;

uniform sampler2D uTex;
uniform vec2 uTexelStep;
uniform float uGrade;
in vec2 vUv;
out vec4 fragColor;

void main() {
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

  if (uGrade > 0.5) {
    float l = dot(sum.rgb, vec3(0.299, 0.587, 0.114));
    vec3 sat = mix(vec3(l), sum.rgb, 1.32);
    vec3 con = (sat - 0.5) * 1.06 + 0.5;
    // Sıcak keten astar tonuyla harmanla (gölgeleri Prusya derinliğinde tut)
    vec3 linen = vec3(0.84, 0.79, 0.69);
    sum.rgb = clamp(mix(con, linen, 0.06), 0.0, 1.0);
  }
  fragColor = sum;
}
`;

const BRUSH_RIBBON_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec2 aDir;
layout(location = 3) in vec4 aColor;
layout(location = 4) in float aMeta; // floor(meta) = bristles, fract(meta) = seed

uniform vec2 uResolution;

out vec2 vUv;
out vec2 vDir;
out vec4 vColor;
out float vMeta;

void main() {
  vec2 ndc = vec2(
    (aPos.x / uResolution.x) * 2.0 - 1.0,
    1.0 - (aPos.y / uResolution.y) * 2.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
  vUv = aUv;
  vDir = aDir;
  vColor = aColor;
  vMeta = aMeta;
}
`;

const BRUSH_RIBBON_FS = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vDir;
in vec4 vColor;
in float vMeta;

layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 fragNormal;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

void main() {
  float u = vUv.x;
  float v = vUv.y;

  float endFade = smoothstep(0.0, 0.06, u) * smoothstep(1.0, 0.84, u);
  float edgeMask = 1.0 - smoothstep(0.86, 1.0, abs(v));
  float bristles = clamp(floor(vMeta), 2.5, 4.5);
  float seed = fract(vMeta);

  // Geniş ve kremamsı yağlı boya kıl sırtları (ince metalik gürültüyü önler)
  float freq = bristles * 3.14159265;
  float phase = v * freq + sin(u * 4.5 + seed * 17.3) * 0.26;
  float ridge = 0.5 + 0.5 * cos(phase);
  float edgeRim = smoothstep(0.62, 0.92, abs(v)) * (1.0 - smoothstep(0.92, 1.0, abs(v)));
  float heightProfile = clamp((0.68 + 0.26 * ridge + 0.16 * edgeRim) * endFade * edgeMask, 0.0, 1.0);

  float dRidgeDv = -sin(phase) * (0.28 + 0.05 * bristles);
  float dRimDv = sign(v) * smoothstep(0.55, 0.88, abs(v)) * (1.0 - smoothstep(0.88, 1.0, abs(v))) * 0.48;
  float dTaperDu = cos(u * 3.14159265) * 0.38;

  // Fırçada çift pigment yüklemesi (kıl başına yumuşak sıcak/soğuk ton geçişi)
  float bristleId = floor((v * 0.5 + 0.5) * bristles);
  float bRand = hash11(bristleId * 19.31 + seed * 97.13) - 0.5;
  vec3 dualTint = mix(vec3(-0.022, -0.004, 0.026), vec3(0.028, 0.016, -0.020), bRand + 0.5);
  vec3 paintRgb = clamp(vColor.rgb + vec3(bRand * 0.06) + dualTint + (ridge - 0.5) * 0.036, 0.0, 1.0);

  float tipBreak = mix(0.90, 0.56, smoothstep(0.72, 1.0, u));
  float bristleGap = smoothstep(0.04, 0.36, ridge + tipBreak * 0.40);
  float alpha = clamp(vColor.a * endFade * edgeMask * (0.84 + 0.16 * bristleGap), 0.0, 1.0);
  if (alpha < 0.01) discard;

  vec2 perp = vec2(-vDir.y, vDir.x);
  vec2 slope = (vDir * dTaperDu + perp * (dRidgeDv + dRimDv)) * endFade;
  vec2 encSlope = clamp(slope * 0.5 + 0.5, 0.0, 1.0);

  fragColor = vec4(paintRgb, alpha);
  fragNormal = vec4(encSlope, heightProfile, alpha);
}
`;

const IMPASTO_LIGHT_FS = `#version 300 es
precision highp float;

uniform sampler2D uColorTex;
uniform sampler2D uNormalTex;
uniform vec2 uResolution;
uniform float uImpasto;

in vec2 vUv;
out vec4 fragColor;

void main() {
  vec4 base = texture(uColorTex, vUv);
  if (uImpasto < 0.5) {
    fragColor = base;
    return;
  }

  vec4 normSample = texture(uNormalTex, vUv);
  vec2 texel = 1.6 / uResolution;

  // Komşu yükseklik farkı ile yumuşak yağlı boya kabartma kenarı ve oyuk gölgesi
  float hC = normSample.b;
  float hL = texture(uNormalTex, vUv - vec2(texel.x, 0.0)).b;
  float hR = texture(uNormalTex, vUv + vec2(texel.x, 0.0)).b;
  float hD = texture(uNormalTex, vUv - vec2(0.0, texel.y)).b;
  float hU = texture(uNormalTex, vUv + vec2(0.0, texel.y)).b;

  vec2 analyticSlope = normSample.rg * 2.0 - 1.0;
  analyticSlope.y = -analyticSlope.y;
  vec2 macroGrad = vec2(hR - hL, hU - hD) * 1.35;
  vec2 combinedSlope = (analyticSlope * 0.50 + macroGrad) * normSample.a;

  // Fırça sırtları arası yumuşak derinlik gölgesi (crevice occlusion)
  float avgH = (hL + hR + hD + hU) * 0.25;
  float crevice = clamp((avgH - hC) * 1.15, 0.0, 0.13) * normSample.a;

  // Sol-üst yönlü doğal atölye ışığı (yağlı boya saten parlaklığı)
  vec3 N = normalize(vec3(-combinedSlope.x, -combinedSlope.y, 0.88));
  vec3 L = normalize(vec3(-0.50, 0.65, 0.82));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 H = normalize(L + V);

  float diff = clamp(dot(N, L), 0.0, 1.0);
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 18.0) * normSample.a;

  // İnce keten tuval dokusu
  vec2 pxCoord = vUv * uResolution;
  float weave = (sin(pxCoord.x * 1.25) * sin(pxCoord.y * 1.25)) * 0.011;

  vec3 lit = base.rgb * (0.87 + 0.21 * diff - crevice + weave) + vec3(0.13, 0.125, 0.105) * spec;
  fragColor = vec4(clamp(lit, 0.0, 1.0), base.a);
}
`;

export class VanGoghEngine implements IImageEngine<VanGoghParams> {
  readonly id = 'vangogh' as const;
  readonly supportsWebGL2 = true;
  private readonly noise = new PerlinNoise2D();
  private sharedVbo: WebGLBuffer | null = null;
  private vboEpoch = -1;

  render(
    sourceCanvas: HTMLCanvasElement,
    params: VanGoghParams,
    context: RenderContext
  ): HTMLCanvasElement {
    const width = sourceCanvas.width;
    const height = sourceCanvas.height;
    const scale = context.referenceScale;

    const targetCanvas = canvasPool.getCanvas('vangogh_output', width, height);
    const srcCtx = canvasPool.getContext2D(sourceCanvas);
    const pixels = srcCtx.getImageData(0, 0, width, height).data;

    const strokes = generateVanGoghStrokes(pixels, width, height, params, scale, this.noise);

    if (context.preferGpu && webgl2Pipeline.canProcess(width, height)) {
      const chunks = packStrokesToRibbonChunks(strokes);
      const ok = this.renderWebGL2Chunks(
        sourceCanvas,
        targetCanvas,
        chunks,
        width,
        height,
        scale,
        params.impasto
      );
      if (ok) return targetCanvas;
    }

    return this.renderCpuFallback(
      sourceCanvas,
      targetCanvas,
      strokes,
      width,
      height,
      scale,
      params.impasto
    );
  }

  async renderAsync(
    sourceCanvas: HTMLCanvasElement,
    params: VanGoghParams,
    context: RenderContext,
    signal?: AbortSignal
  ): Promise<HTMLCanvasElement> {
    const width = sourceCanvas.width;
    const height = sourceCanvas.height;
    const scale = context.referenceScale;
    const srcCtx = canvasPool.getContext2D(sourceCanvas);
    const pixels = srcCtx.getImageData(0, 0, width, height).data;

    const useGpu = context.preferGpu && webgl2Pipeline.canProcess(width, height);

    if (useGpu) {
      const chunks = await workerBridge.computeVanGoghRibbons(
        pixels,
        width,
        height,
        params,
        scale,
        signal
      );
      if (signal?.aborted) {
        const err = new Error('Render cancelled');
        err.name = 'AbortError';
        throw err;
      }

      const targetCanvas = canvasPool.getCanvas('vangogh_output', width, height);
      const ok = this.renderWebGL2Chunks(
        sourceCanvas,
        targetCanvas,
        chunks,
        width,
        height,
        scale,
        params.impasto
      );
      if (ok) return targetCanvas;

      const strokes = await workerBridge.computeVanGoghStrokes(
        pixels,
        width,
        height,
        params,
        scale,
        signal
      );
      if (signal?.aborted) {
        const err = new Error('Render cancelled');
        err.name = 'AbortError';
        throw err;
      }

      return this.renderCpuFallback(
        sourceCanvas,
        targetCanvas,
        strokes,
        width,
        height,
        scale,
        params.impasto
      );
    }

    const strokes = await workerBridge.computeVanGoghStrokes(
      pixels,
      width,
      height,
      params,
      scale,
      signal
    );
    if (signal?.aborted) {
      const err = new Error('Render cancelled');
      err.name = 'AbortError';
      throw err;
    }

    const targetCanvas = canvasPool.getCanvas('vangogh_output', width, height);
    return this.renderCpuFallback(
      sourceCanvas,
      targetCanvas,
      strokes,
      width,
      height,
      scale,
      params.impasto
    );
  }

  private renderWebGL2Chunks(
    sourceCanvas: HTMLCanvasElement,
    outputCanvas: HTMLCanvasElement,
    chunks: readonly Float32Array[],
    width: number,
    height: number,
    scale: number,
    impasto: boolean
  ): boolean {
    const gl = webgl2Pipeline.getContext();
    if (!gl) return false;

    const blurProg = webgl2Pipeline.compileQuadProgram('vg_underpaint_v2', UNDERPAINT_BLUR_FS);
    const brushProg = webgl2Pipeline.compileProgram(
      'vg_brush_v3',
      BRUSH_RIBBON_VS,
      BRUSH_RIBBON_FS
    );
    const lightProg = webgl2Pipeline.compileQuadProgram('vg_impasto_v4', IMPASTO_LIGHT_FS);
    if (!blurProg || !brushProg || !lightProg) return false;

    const srcTex = webgl2Pipeline.uploadCanvasTexture(sourceCanvas, true);
    if (!srcTex) return false;

    const uw = Math.max(64, Math.round(width * 0.5));
    const uh = Math.max(64, Math.round(height * 0.5));
    const blurA = webgl2Pipeline.createTextureFbo(uw, uh, false);
    const mrt = webgl2Pipeline.createMrtFbo(width, height);

    try {
      if (!blurA || !mrt) return false;

      // 1. Astar Katmanı: Ayrılabilir GPU Gauss Blur + Doygunluk
      const blurStep = Math.max(1.0, 2.2 * scale);
      gl.useProgram(blurProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.uniform1i(gl.getUniformLocation(blurProg, 'uTex'), 0);
      gl.uniform2f(gl.getUniformLocation(blurProg, 'uTexelStep'), blurStep / uw, 0);
      gl.uniform1f(gl.getUniformLocation(blurProg, 'uGrade'), 0.0);
      webgl2Pipeline.drawQuad(blurProg, uw, uh, true, blurA);

      // MRT Attachment 0'a astarı çiz, Attachment 1'i nötr normale temizle
      gl.bindFramebuffer(gl.FRAMEBUFFER, mrt.fbo);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.clearBufferfv(gl.COLOR, 1, new Float32Array([0.5, 0.5, 0.0, 0.0]));
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);

      gl.useProgram(blurProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, blurA.texture);
      gl.uniform1i(gl.getUniformLocation(blurProg, 'uTex'), 0);
      gl.uniform2f(gl.getUniformLocation(blurProg, 'uTexelStep'), 0, blurStep / uh);
      gl.uniform1f(gl.getUniformLocation(blurProg, 'uGrade'), 1.0);
      webgl2Pipeline.drawQuad(blurProg, width, height, false, {
        fbo: mrt.fbo,
        texture: mrt.textures[0],
        width,
        height,
      });

      // 2. MRT Fırça Ribbon Çizimi (Renk + Analitik Yüzey Normali)
      const epoch = webgl2Pipeline.getContextEpoch();
      if (!this.sharedVbo || this.vboEpoch !== epoch) {
        this.sharedVbo = gl.createBuffer();
        this.vboEpoch = epoch;
      }
      if (!this.sharedVbo) return false;

      const vao = gl.createVertexArray();
      if (!vao) return false;

      try {
        gl.bindFramebuffer(gl.FRAMEBUFFER, mrt.fbo);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
        gl.viewport(0, 0, width, height);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(
          gl.SRC_ALPHA,
          gl.ONE_MINUS_SRC_ALPHA,
          gl.ONE,
          gl.ONE_MINUS_SRC_ALPHA
        );

        gl.useProgram(brushProg);
        gl.uniform2f(gl.getUniformLocation(brushProg, 'uResolution'), width, height);

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.sharedVbo);

        const stride = FLOATS_PER_VERTEX * 4;
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 16);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 24);
        gl.enableVertexAttribArray(4);
        gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 40);

        for (let c = 0; c < chunks.length; c++) {
          const chunk = chunks[c];
          if (!chunk || chunk.length === 0) continue;
          gl.bufferData(gl.ARRAY_BUFFER, chunk, gl.STREAM_DRAW);
          gl.drawArrays(gl.TRIANGLES, 0, chunk.length / FLOATS_PER_VERTEX);
        }

        gl.disable(gl.BLEND);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      } finally {
        gl.bindVertexArray(null);
        gl.deleteVertexArray(vao);
      }

      // 3. Final Blinn-Phong Impasto Işıklandırma Geçişi
      gl.useProgram(lightProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, mrt.textures[0]);
      gl.uniform1i(gl.getUniformLocation(lightProg, 'uColorTex'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, mrt.textures[1]);
      gl.uniform1i(gl.getUniformLocation(lightProg, 'uNormalTex'), 1);

      gl.uniform2f(gl.getUniformLocation(lightProg, 'uResolution'), width, height);
      gl.uniform1f(gl.getUniformLocation(lightProg, 'uImpasto'), impasto ? 1.0 : 0.0);

      webgl2Pipeline.drawQuad(lightProg, width, height, false, null);
      return webgl2Pipeline.copyToCanvas(outputCanvas);
    } finally {
      gl.deleteTexture(srcTex);
      if (blurA) webgl2Pipeline.deleteFbo(blurA);
      if (mrt) webgl2Pipeline.deleteMrtFbo(mrt);
    }
  }

  private renderCpuFallback(
    sourceCanvas: HTMLCanvasElement,
    targetCanvas: HTMLCanvasElement,
    strokes: StrokeInstance[],
    width: number,
    height: number,
    scale: number,
    impasto: boolean
  ): HTMLCanvasElement {
    const ctx = canvasPool.getContext2D(targetCanvas);

    // Safari/ctx.filter sorununu önlemek için ölçekli astar bulanıklaştırma
    const uw = Math.max(32, Math.round(width / Math.max(4, 10 * scale)));
    const uh = Math.max(32, Math.round(height / Math.max(4, 10 * scale)));
    const underCanvas = canvasPool.getCanvas('vg_under_cpu', uw, uh);
    const underCtx = canvasPool.getContext2D(underCanvas);
    underCtx.imageSmoothingEnabled = true;
    underCtx.imageSmoothingQuality = 'high';
    underCtx.drawImage(sourceCanvas, 0, 0, uw, uh);

    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(underCanvas, 0, 0, width, height);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let s = 0; s < strokes.length; s++) {
      const stroke = strokes[s]!;
      const pts = stroke.points;
      if (pts.length < 2) continue;

      const [r, g, b] = stroke.rgb;
      const traceCenterPath = (ox: number, oy: number) => {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i]!;
          if (i === 0) ctx.moveTo(p.x + ox, p.y + oy);
          else ctx.lineTo(p.x + ox, p.y + oy);
        }
        ctx.stroke();
      };

      // 1. Impasto dip gölgesi (sağ-alt)
      if (impasto && stroke.impastoStrength > 0.45) {
        const reliefOffset = Math.max(0.9, 1.15 * scale);
        ctx.lineWidth = stroke.width * 0.92;
        ctx.strokeStyle = `rgba(10, 14, 24, ${stroke.alpha * 0.24})`;
        traceCenterPath(reliefOffset, reliefOffset);
      }

      // 2. Ana kalın yağlı boya gövdesi
      ctx.lineWidth = stroke.width;
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${stroke.alpha})`;
      traceCenterPath(0, 0);

      // 3. Kıl içi pigment sırtları (hızlı ve belirgin fırça dokusu)
      const ridgeShift = stroke.width * 0.26;
      const p0 = pts[0]!;
      const p1 = pts[pts.length - 1]!;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;

      ctx.lineWidth = Math.max(1.1 * scale, stroke.width * 0.26);
      ctx.strokeStyle = `rgba(${clamp(r + 22, 0, 255)}, ${clamp(g + 18, 0, 255)}, ${clamp(b + 10, 0, 255)}, ${stroke.alpha * 0.58})`;
      traceCenterPath(-nx * ridgeShift, -ny * ridgeShift);

      ctx.strokeStyle = `rgba(${clamp(r - 20, 0, 255)}, ${clamp(g - 16, 0, 255)}, ${clamp(b - 10, 0, 255)}, ${stroke.alpha * 0.52})`;
      traceCenterPath(nx * ridgeShift, ny * ridgeShift);

      // 4. Üst yağlı boya kabartma parlaklığı (sol-üst atölye ışığı)
      if (impasto && stroke.impastoStrength > 0.45) {
        const hiOff = Math.max(0.75, 0.95 * scale);
        ctx.lineWidth = Math.max(0.9 * scale, stroke.width * 0.18);
        ctx.strokeStyle = `rgba(255, 250, 236, ${stroke.alpha * 0.28})`;
        traceCenterPath(-hiOff, -hiOff);
      }
    }

    return targetCanvas;
  }
}
