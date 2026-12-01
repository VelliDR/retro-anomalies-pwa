import { canvasPool } from '../core/CanvasPool.ts';
import { clamp, clampByte } from '../core/ColorSpace.ts';
import { downsampleAreaAverage } from '../core/ImageResampler.ts';
import { createSeededRng } from '../core/Noise.ts';
import type { IImageEngine, MinecraftParams, RenderContext } from '../core/types.ts';
import { webgl2Pipeline } from '../core/WebGL2Pipeline.ts';
import { workerBridge } from '../core/WorkerBridge.ts';
import { ATLAS_HEIGHT, ATLAS_WIDTH, getBlockAtlas, TILE_SIZE } from './minecraft/BlockAtlas.ts';
import {
  buildVoxelWorld,
  resolveCliffStrataBlock,
  VOXEL_FLOATS_PER_VERTEX,
  type VoxelWorldData,
} from './minecraft/VoxelWorld.ts';

const VOXEL_HEIGHT_SCALE = 0.72;
const CHUNK_FLOAT_LIMIT = 180_000 * VOXEL_FLOATS_PER_VERTEX;

const VOXEL_SKY_FS = `#version 300 es
precision highp float;

uniform int uTimeOfDay; // 0 = day, 1 = sunset, 2 = night
uniform vec2 uResolution;

in vec2 vUv;
layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 fragEmissive;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float y = vUv.y; // FBO'da 0 = alt, 1 = üst
  vec3 col;
  vec3 em = vec3(0.0);

  if (uTimeOfDay == 1) {
    vec3 bot = vec3(0.98, 0.56, 0.30);
    vec3 mid = vec3(0.62, 0.28, 0.48);
    vec3 top = vec3(0.14, 0.12, 0.32);
    col = y < 0.45 ? mix(bot, mid, y / 0.45) : mix(mid, top, (y - 0.45) / 0.55);

    float sunGlow = max(0.0, 1.0 - length((vUv - vec2(0.18, 0.72)) * vec2(1.0, 0.8)) * 2.2);
    col += vec3(0.45, 0.25, 0.08) * sunGlow * sunGlow;
    em += vec3(0.35, 0.18, 0.06) * pow(sunGlow, 3.0);
  } else if (uTimeOfDay == 2) {
    vec3 bot = vec3(0.07, 0.10, 0.24);
    vec3 top = vec3(0.02, 0.03, 0.09);
    col = mix(bot, top, y);

    vec2 starCell = floor((vUv * uResolution) / 5.0);
    float h = hash12(starCell);
    if (y > 0.25 && h > 0.992) {
      float b = 0.65 + 0.35 * hash12(starCell + 7.1);
      col += vec3(0.85, 0.90, 1.0) * b;
      em += vec3(0.55, 0.65, 0.95) * b;
    }

    vec2 moonDiff = (vUv - vec2(0.82, 0.80)) * vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
    float moonD = max(abs(moonDiff.x), abs(moonDiff.y));
    if (moonD < 0.045) {
      col = vec3(0.95, 0.96, 0.86);
      em = vec3(0.45, 0.46, 0.38);
    } else if (moonD < 0.14) {
      float halo = (0.14 - moonD) / 0.095;
      col += vec3(0.12, 0.15, 0.28) * halo * halo;
    }
  } else {
    vec3 bot = vec3(0.62, 0.84, 0.98);
    vec3 top = vec3(0.24, 0.50, 0.90);
    col = mix(bot, top, y);

    // Minecraft tarzı zarif yatay blok bulutları (gökyüzünün üst üçte birlik bandı)
    if (y > 0.67) {
      float cloudPxY = floor(vUv.y * uResolution.y / 14.0);
      float rowHash = hash12(vec2(cloudPxY, 17.0));
      if (rowHash > 0.48 && mod(cloudPxY, 3.0) < 1.5) {
        float xStart = fract(rowHash * 7.31) * 0.75;
        float xLen = 0.09 + fract(rowHash * 3.97) * 0.14;
        if (vUv.x >= xStart && vUv.x <= xStart + xLen) {
          float skyFade = smoothstep(0.67, 0.74, y);
          col = mix(col, vec3(0.96, 0.98, 1.0), 0.74 * skyFade);
        }
      }
    }
  }

  fragColor = vec4(col, 1.0);
  fragEmissive = vec4(em, 1.0);
}
`;

const VOXEL_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aMeta; // texIdx, faceKind (0=top,1=left,2=right), ao, matFlag
layout(location = 3) in vec3 aTint;

uniform mat4 uViewProj;
uniform float uHeightScale;

out vec3 vWorldPos;
out vec2 vUv;
out vec4 vMeta;
out vec3 vTint;

void main() {
  vWorldPos = aPos;
  vec3 scaled = vec3(aPos.x, aPos.y * uHeightScale, aPos.z);
  gl_Position = uViewProj * vec4(scaled, 1.0);
  vUv = aUv;
  vMeta = aMeta;
  vTint = aTint;
}
`;

const VOXEL_FS = `#version 300 es
precision highp float;

uniform sampler2D uAtlas;
uniform sampler2D uHeightLightMap;
uniform sampler2D uSurfaceColorMap;
uniform vec2 uGridSize;
uniform vec3 uSunDir;
uniform vec3 uEyePos;
uniform float uHeightScale;
uniform float uColorful;
uniform float uShaders;
uniform int uTimeOfDay;

in vec3 vWorldPos;
in vec2 vUv;
in vec4 vMeta;
in vec3 vTint;

layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 fragEmissive;

void main() {
  float texIdx = floor(vMeta.x + 0.5);
  float tileCol = mod(texIdx, 8.0);
  float tileRow = floor(texIdx / 8.0);
  vec2 tilePx = vec2(tileCol * 16.0, tileRow * 16.0);
  vec2 localUv = clamp(vUv, 0.0, 0.9999);
  vec2 inner = clamp(floor(localUv * 16.0) + 0.5, 0.5, 15.5);
  vec2 atlasUv = (tilePx + inner) / vec2(${ATLAS_WIDTH}.0, ${ATLAS_HEIGHT}.0);
  vec3 albedo = texture(uAtlas, atlasUv).rgb;

  if (uColorful > 0.5 && vTint.r >= 0.0) {
    float texLum = dot(albedo, vec3(0.299, 0.587, 0.114));
    vec3 tinted = vTint * clamp(0.62 + texLum * 0.70, 0.25, 1.38);
    albedo = mix(albedo, clamp(tinted, 0.0, 1.0), 0.72);
  }

  int faceKind = int(floor(vMeta.y + 0.5));
  vec3 N = faceKind == 0 ? vec3(0.0, 1.0, 0.0) : (faceKind == 1 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0));
  float faceShade = faceKind == 0 ? 1.0 : (faceKind == 2 ? 0.85 : 0.68);
  float ao = vMeta.z;
  float matFlag = vMeta.w;

  vec3 ambientCol = uTimeOfDay == 1
    ? vec3(0.40, 0.30, 0.45)
    : (uTimeOfDay == 2 ? vec3(0.27, 0.34, 0.55) : vec3(0.44, 0.50, 0.60));
  vec3 sunCol = uTimeOfDay == 1
    ? vec3(1.06, 0.60, 0.32)
    : (uTimeOfDay == 2 ? vec3(0.58, 0.68, 0.92) : vec3(0.84, 0.81, 0.72));

  float sunVis = 1.0;
  if (uShaders > 0.5) {
    vec3 rayStart = vWorldPos + N * 0.08 + vec3(0.0, 0.06, 0.0);
    float hits = 0.0;
    for (int s = 1; s <= 18; s++) {
      vec3 p = rayStart + uSunDir * (float(s) * 0.75);
      if (p.x < 0.0 || p.x >= uGridSize.x || p.z < 0.0 || p.z >= uGridSize.y) break;
      vec2 hUv = (floor(vec2(p.x, p.z)) + 0.5) / uGridSize;
      float colH = texture(uHeightLightMap, hUv).r * 255.0;
      if (p.y < colH - 0.05) {
        hits += 1.0;
        if (hits >= 2.0) break;
      }
    }
    sunVis = 1.0 - clamp(hits * 0.5, 0.0, 1.0);
  }

  // Su yüzeyi Fresnel yansıması ve arazi yansıma ışınımı
  vec3 waterEm = vec3(0.0);
  if (uShaders > 0.5 && matFlag < -0.5 && faceKind == 0) {
    float ripple = sin(vWorldPos.x * 4.2 + vWorldPos.z * 3.1) * 0.032 +
                   cos(vWorldPos.z * 5.0 - vWorldPos.x * 2.2) * 0.022;
    albedo = clamp(albedo + vec3(ripple * 0.6, ripple * 0.8, ripple), 0.0, 1.0);

    vec3 worldScaled = vec3(vWorldPos.x, vWorldPos.y * uHeightScale, vWorldPos.z);
    vec3 viewDir = normalize(uEyePos - worldScaled);
    vec3 reflDir = normalize(vec3(-viewDir.x, max(0.20, abs(viewDir.y) + ripple * 1.4), -viewDir.z));
    vec3 stepVec = vec3(reflDir.x, reflDir.y / uHeightScale, reflDir.z);

    vec3 skyRefl = uTimeOfDay == 1
      ? vec3(0.92, 0.55, 0.42)
      : (uTimeOfDay == 2 ? vec3(0.10, 0.16, 0.34) : vec3(0.65, 0.85, 0.99));
    vec3 reflCol = skyRefl;
    for (int s = 1; s <= 14; s++) {
      vec3 p = vWorldPos + vec3(0.0, 0.14, 0.0) + stepVec * (float(s) * 0.85);
      if (p.x < 0.0 || p.x >= uGridSize.x || p.z < 0.0 || p.z >= uGridSize.y) break;
      vec2 hUv = (floor(vec2(p.x, p.z)) + 0.5) / uGridSize;
      float colH = texture(uHeightLightMap, hUv).r * 255.0;
      if (p.y < colH) {
        reflCol = texture(uSurfaceColorMap, hUv).rgb;
        break;
      }
    }
    float fresnel = 0.25 + 0.45 * pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 2.0);
    albedo = mix(albedo, reflCol, fresnel);
    float glint = pow(clamp(dot(reflDir, uSunDir), 0.0, 1.0), 16.0) * sunVis;
    waterEm = sunCol * glint * 0.45;
  }

  // Blok kenar vurgusu (ince piksel pahı)
  float edgeDist = min(min(localUv.x, 1.0 - localUv.x), min(localUv.y, 1.0 - localUv.y));
  float edgeBevel = faceKind == 0 && edgeDist < 0.065 ? 1.05 : 1.0;
  float edgeBorder = edgeDist < 0.025 ? 0.92 : 1.0;

  // Parlayan bloklar ve yerel ışık yayılımı
  vec3 spill = uShaders > 0.5
    ? texture(uHeightLightMap, clamp(vWorldPos.xz / uGridSize, 0.0, 1.0)).gba
    : vec3(0.0);

  float nDotL = clamp(dot(N, uSunDir) * 0.6 + 0.4, 0.0, 1.0);
  vec3 direct = sunCol * (nDotL * sunVis * 0.88);
  float spillGain = uTimeOfDay == 2 ? 1.35 : 0.82;
  vec3 totalLight = (ambientCol + direct) * ao * faceShade + spill * spillGain;

  vec3 litColor;
  vec3 emOut = waterEm;

  if (matFlag > 0.0) {
    litColor = albedo * mix(totalLight, vec3(1.18), matFlag);
    emOut += albedo * matFlag * 0.75;
  } else {
    litColor = albedo * totalLight * edgeBevel * edgeBorder;
  }

  fragColor = vec4(clamp(litColor, 0.0, 1.0), 1.0);
  fragEmissive = vec4(clamp(emOut, 0.0, 1.0), 1.0);
}
`;

const VOXEL_BLOOM_BLUR_FS = `#version 300 es
precision highp float;

uniform sampler2D uTex;
uniform vec2 uTexelStep;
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
  fragColor = sum;
}
`;

const VOXEL_COMPOSITE_FS = `#version 300 es
precision highp float;

uniform sampler2D uSceneTex;
uniform sampler2D uBloomTex;
uniform float uShaders;
in vec2 vUv;
out vec4 fragColor;

void main() {
  vec4 scene = texture(uSceneTex, vUv);
  vec3 color = scene.rgb;
  if (uShaders > 0.5) {
    vec3 bloom = texture(uBloomTex, vUv).rgb;
    color = 1.0 - (1.0 - color) * (1.0 - clamp(bloom * 0.85, 0.0, 1.0));
  }
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

type Vec3 = [number, number, number];

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        (a[row] ?? 0) * (b[col * 4] ?? 0) +
        (a[4 + row] ?? 0) * (b[col * 4 + 1] ?? 0) +
        (a[8 + row] ?? 0) * (b[col * 4 + 2] ?? 0) +
        (a[12 + row] ?? 0) * (b[col * 4 + 3] ?? 0);
    }
  }
  return out;
}

function buildLookAtMat4(eye: Vec3, target: Vec3, up: Vec3): Float32Array {
  const f = norm3(sub3(target, eye));
  const r = norm3(cross3(f, up));
  const u = cross3(r, f);
  return new Float32Array([
    r[0], u[0], -f[0], 0,
    r[1], u[1], -f[1], 0,
    r[2], u[2], -f[2], 0,
    -dot3(r, eye), -dot3(u, eye), dot3(f, eye), 1,
  ]);
}

function buildOrthoMat4(
  left: number,
  right: number,
  bottom: number,
  top: number,
  near: number,
  far: number
): Float32Array {
  const rl = right - left || 1;
  const tb = top - bottom || 1;
  const fn = far - near || 1;
  return new Float32Array([
    2 / rl, 0, 0, 0,
    0, 2 / tb, 0, 0,
    0, 0, -2 / fn, 0,
    -(right + left) / rl, -(top + bottom) / tb, -(far + near) / fn, 1,
  ]);
}

function buildPerspectiveMat4(
  fovYRad: number,
  aspect: number,
  near: number,
  far: number
): Float32Array {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export interface CameraSetup {
  viewProj: Float32Array;
  eyePos: Vec3;
}

export function buildVoxelCamera(
  cols: number,
  rows: number,
  maxHeight: number,
  canvasW: number,
  canvasH: number,
  mode: 2 | 3
): CameraSetup {
  const aspect = Math.max(0.2, canvasW / Math.max(1, canvasH));
  const hWorld = maxHeight * VOXEL_HEIGHT_SCALE;
  const target: Vec3 = [cols * 0.5, hWorld * 0.42, rows * 0.5];
  const corners: Vec3[] = [
    [0, 0, 0],
    [cols, 0, 0],
    [0, hWorld, 0],
    [cols, hWorld, 0],
    [0, 0, rows],
    [cols, 0, rows],
    [0, hWorld, rows],
    [cols, hWorld, rows],
  ];

  if (mode === 3) {
    const yaw = 0.68; // ~39° yatay kamera açısı
    const pitch = 0.46; // ~26° dikey eğim
    const dir = norm3([
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    ]);
    const f: Vec3 = [-dir[0], -dir[1], -dir[2]];
    const r = norm3(cross3(f, [0, 1, 0]));
    const u = cross3(r, f);

    const fovY = (35 * Math.PI) / 180;
    const tanHalfY = Math.tan(fovY * 0.5);
    const tanHalfX = tanHalfY * aspect;

    let reqDist = 10;
    for (const c of corners) {
      const d = sub3(c, target);
      const rx = Math.abs(dot3(d, r));
      const ry = Math.abs(dot3(d, u));
      const depth = dot3(d, f); // negatif -> kameraya yakın
      const distX = (rx * 1.01) / tanHalfX + depth;
      const distY = (ry * 1.01) / tanHalfY + depth;
      reqDist = Math.max(reqDist, distX, distY);
    }

    const eyePos: Vec3 = [
      target[0] + dir[0] * reqDist,
      target[1] + dir[1] * reqDist,
      target[2] + dir[2] * reqDist,
    ];
    const radius = Math.hypot(cols, hWorld, rows) * 0.65;
    const view = buildLookAtMat4(eyePos, target, [0, 1, 0]);
    const proj = buildPerspectiveMat4(
      fovY,
      aspect,
      Math.max(0.5, reqDist - radius * 1.6),
      reqDist + radius * 2.2
    );
    return { viewProj: mulMat4(proj, view), eyePos };
  }

  // Mod 2: Tam çerçeveye oturan ortografik izometrik kamera
  const dir = norm3([1.0, 0.88, 1.0]);
  const dist = Math.max(cols, rows, hWorld) * 2.2;
  const eyePos: Vec3 = [
    target[0] + dir[0] * dist,
    target[1] + dir[1] * dist,
    target[2] + dir[2] * dist,
  ];
  const view = buildLookAtMat4(eyePos, target, [0, 1, 0]);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const c of corners) {
    const vx = (view[0] ?? 0) * c[0] + (view[4] ?? 0) * c[1] + (view[8] ?? 0) * c[2] + (view[12] ?? 0);
    const vy = (view[1] ?? 0) * c[0] + (view[5] ?? 0) * c[1] + (view[9] ?? 0) * c[2] + (view[13] ?? 0);
    const vz = (view[2] ?? 0) * c[0] + (view[6] ?? 0) * c[1] + (view[10] ?? 0) * c[2] + (view[14] ?? 0);
    if (vx < minX) minX = vx;
    if (vx > maxX) maxX = vx;
    if (vy < minY) minY = vy;
    if (vy > maxY) maxY = vy;
    if (vz < minZ) minZ = vz;
    if (vz > maxZ) maxZ = vz;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  let spanW = (maxX - minX) * 1.01;
  let spanH = (maxY - minY) * 1.01;
  if (spanW / spanH > aspect) {
    spanH = spanW / aspect;
  } else {
    spanW = spanH * aspect;
  }

  // view space z negatif olduğu için near/far = [-maxZ + pad, -minZ + pad]
  const proj = buildOrthoMat4(
    cx - spanW * 0.5,
    cx + spanW * 0.5,
    cy - spanH * 0.5,
    cy + spanH * 0.5,
    Math.max(0.5, -maxZ - 20),
    Math.max(10, -minZ + 20)
  );
  return { viewProj: mulMat4(proj, view), eyePos };
}

function getSunDirection(timeOfDay: NonNullable<MinecraftParams['timeOfDay']>): Vec3 {
  if (timeOfDay === 'sunset') return norm3([-1.0, 0.42, -0.55]);
  if (timeOfDay === 'night') return norm3([0.55, 0.9, -0.5]);
  return norm3([-0.65, 1.05, -0.45]);
}

export class MinecraftEngine implements IImageEngine<MinecraftParams> {
  readonly id = 'minecraft' as const;
  readonly supportsWebGL2 = true;

  private tileCanvases: HTMLCanvasElement[] | null = null;
  private atlasGlTex: WebGLTexture | null = null;
  private atlasEpoch = -1;
  private sharedVbo: WebGLBuffer | null = null;
  private vboEpoch = -1;
  private isoSpriteCacheKey = '';
  private isoSpriteCache = new Map<string, HTMLCanvasElement>();

  private getTileCanvases(): readonly HTMLCanvasElement[] {
    if (this.tileCanvases) return this.tileCanvases;
    const atlas = getBlockAtlas();
    this.tileCanvases = atlas.tiles.map((tilePixels) => {
      const cvs = document.createElement('canvas');
      cvs.width = TILE_SIZE;
      cvs.height = TILE_SIZE;
      const ctx = cvs.getContext('2d');
      if (ctx) {
        const img = ctx.createImageData(TILE_SIZE, TILE_SIZE);
        img.data.set(tilePixels);
        ctx.putImageData(img, 0, 0);
      }
      return cvs;
    });
    return this.tileCanvases;
  }

  private getOrUploadAtlasTexture(): WebGLTexture | null {
    const epoch = webgl2Pipeline.getContextEpoch();
    if (this.atlasGlTex && this.atlasEpoch === epoch) {
      return this.atlasGlTex;
    }
    const atlas = getBlockAtlas();
    const tex = webgl2Pipeline.uploadRgbaTexture(atlas.atlasPixels, ATLAS_WIDTH, ATLAS_HEIGHT, false);
    if (!tex) return null;
    this.atlasGlTex = tex;
    this.atlasEpoch = epoch;
    return tex;
  }

  render(
    sourceCanvas: HTMLCanvasElement,
    params: MinecraftParams,
    context: RenderContext
  ): HTMLCanvasElement {
    const width = sourceCanvas.width;
    const height = sourceCanvas.height;
    const scale = context.referenceScale;
    const bSize = Math.max(4, Math.round(params.blockSize * scale));

    const srcCtx = canvasPool.getContext2D(sourceCanvas);
    const pixels = srcCtx.getImageData(0, 0, width, height).data;

    const cols =
      params.mode === 1
        ? Math.max(1, Math.ceil(width / bSize))
        : Math.max(1, Math.floor(width / bSize));
    const rows =
      params.mode === 1
        ? Math.max(1, Math.ceil(height / bSize))
        : Math.max(1, Math.floor(height / bSize));

    const grid = downsampleAreaAverage(pixels, width, height, cols, rows);
    const needMesh = params.mode !== 1 && context.preferGpu && webgl2Pipeline.canProcess(width, height);
    const world = buildVoxelWorld(grid, cols, rows, params, needMesh);
    return this.compositeWorld(width, height, bSize, scale, params, context, world);
  }

  async renderAsync(
    sourceCanvas: HTMLCanvasElement,
    params: MinecraftParams,
    context: RenderContext,
    signal?: AbortSignal
  ): Promise<HTMLCanvasElement> {
    const width = sourceCanvas.width;
    const height = sourceCanvas.height;
    const scale = context.referenceScale;
    const bSize = Math.max(4, Math.round(params.blockSize * scale));

    const srcCtx = canvasPool.getContext2D(sourceCanvas);
    const pixels = srcCtx.getImageData(0, 0, width, height).data;

    const cols =
      params.mode === 1
        ? Math.max(1, Math.ceil(width / bSize))
        : Math.max(1, Math.floor(width / bSize));
    const rows =
      params.mode === 1
        ? Math.max(1, Math.ceil(height / bSize))
        : Math.max(1, Math.floor(height / bSize));

    const needMesh = params.mode !== 1 && context.preferGpu && webgl2Pipeline.canProcess(width, height);
    const world = await workerBridge.buildMinecraftWorld(
      pixels,
      width,
      height,
      cols,
      rows,
      params,
      needMesh,
      signal
    );

    if (signal?.aborted) {
      const err = new Error('Render cancelled');
      err.name = 'AbortError';
      throw err;
    }

    return this.compositeWorld(width, height, bSize, scale, params, context, world);
  }

  private compositeWorld(
    width: number,
    height: number,
    bSize: number,
    scale: number,
    params: MinecraftParams,
    context: RenderContext,
    world: VoxelWorldData
  ): HTMLCanvasElement {
    const targetCanvas = canvasPool.getCanvas('minecraft_output', width, height);

    if (params.mode === 1) {
      const ctx = canvasPool.getContext2D(targetCanvas);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#141820';
      ctx.fillRect(0, 0, width, height);
      this.render2DMapArt(ctx, world, bSize, params);
      return targetCanvas;
    }

    if (context.preferGpu && webgl2Pipeline.canProcess(width, height) && world.meshVertices.length > 0) {
      const ok = this.renderWebGL2Voxels(targetCanvas, width, height, scale, params, world);
      if (ok) return targetCanvas;
    }

    const ctx = canvasPool.getContext2D(targetCanvas);
    ctx.imageSmoothingEnabled = false;
    this.renderCpu3DVoxels(ctx, width, height, scale, params, world);
    return targetCanvas;
  }

  private render2DMapArt(
    ctx: CanvasRenderingContext2D,
    world: VoxelWorldData,
    bSize: number,
    params: MinecraftParams
  ): void {
    const tiles = this.getTileCanvases();
    const { cols, rows, topBlockIndices, cellRgba, heights } = world;
    const isColorful = params.paletteKey === 'colorful';
    const reliefShaders = params.shaders ?? true;

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const a = (cellRgba[idx * 4 + 3] ?? 0) / 255;
        if (a < 0.1) continue;

        const blockIdx = topBlockIndices[idx] ?? 0;
        const tile = tiles[blockIdx] ?? tiles[0]!;
        const x = gx * bSize;
        const y = gy * bSize;
        ctx.drawImage(tile, x, y, bSize, bSize);

        if (isColorful) {
          const r = cellRgba[idx * 4] ?? 0;
          const g = cellRgba[idx * 4 + 1] ?? 0;
          const b = cellRgba[idx * 4 + 2] ?? 0;
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.56)`;
          ctx.fillRect(x, y, bSize, bSize);
        }

        // Gerçek Minecraft Harita Sanatı kuzey komşu yükseklik gölgelendirmesi
        if (reliefShaders && gy > 0) {
          const curH = heights[idx] ?? 0;
          const northH = heights[(gy - 1) * cols + gx] ?? curH;
          if (curH > northH) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
            ctx.fillRect(x, y, bSize, bSize);
          } else if (curH < northH) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
            ctx.fillRect(x, y, bSize, bSize);
          }
        }

        if (bSize >= 6) {
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
          ctx.lineWidth = 0.5;
          ctx.strokeRect(x, y, bSize, bSize);
        }
      }
    }
  }

  private renderWebGL2Voxels(
    outputCanvas: HTMLCanvasElement,
    width: number,
    height: number,
    scale: number,
    params: MinecraftParams,
    world: VoxelWorldData
  ): boolean {
    const gl = webgl2Pipeline.getContext();
    if (!gl) return false;

    const skyProg = webgl2Pipeline.compileQuadProgram('mc_sky_v1', VOXEL_SKY_FS);
    const voxelProg = webgl2Pipeline.compileProgram('mc_voxel_v1', VOXEL_VS, VOXEL_FS);
    const blurProg = webgl2Pipeline.compileQuadProgram('mc_bloom_blur_v1', VOXEL_BLOOM_BLUR_FS);
    const compProg = webgl2Pipeline.compileQuadProgram('mc_comp_v1', VOXEL_COMPOSITE_FS);
    if (!skyProg || !voxelProg || !blurProg || !compProg) return false;

    const atlasTex = this.getOrUploadAtlasTexture();
    const heightLightTex = webgl2Pipeline.uploadRgbaTexture(
      world.heightLightTex,
      world.cols,
      world.rows,
      true
    );
    const surfaceColorTex = webgl2Pipeline.uploadRgbaTexture(
      world.surfaceColorTex,
      world.cols,
      world.rows,
      false
    );
    if (!atlasTex || !heightLightTex || !surfaceColorTex) {
      if (heightLightTex) gl.deleteTexture(heightLightTex);
      if (surfaceColorTex) gl.deleteTexture(surfaceColorTex);
      return false;
    }

    const mrt = webgl2Pipeline.createDepthMrtFbo(width, height);
    const shadersEnabled = params.shaders ?? true;
    const bw = Math.max(64, Math.round(width * 0.5));
    const bh = Math.max(64, Math.round(height * 0.5));
    const bloomA = shadersEnabled ? webgl2Pipeline.createTextureFbo(bw, bh, false) : null;
    const bloomB = shadersEnabled ? webgl2Pipeline.createTextureFbo(bw, bh, false) : null;

    try {
      if (!mrt || (shadersEnabled && (!bloomA || !bloomB))) return false;

      const timeOfDay = params.timeOfDay ?? 'day';
      const timeCode = timeOfDay === 'sunset' ? 1 : timeOfDay === 'night' ? 2 : 0;

      // 1. Arka Plan Gökyüzü + Derinlik Tamponu Temizliği
      gl.bindFramebuffer(gl.FRAMEBUFFER, mrt.fbo);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.clearDepth(1.0);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      gl.useProgram(skyProg);
      gl.uniform1i(gl.getUniformLocation(skyProg, 'uTimeOfDay'), timeCode);
      gl.uniform2f(gl.getUniformLocation(skyProg, 'uResolution'), width, height);
      webgl2Pipeline.drawQuad(skyProg, width, height, false, {
        fbo: mrt.fbo,
        texture: mrt.textures[0],
        width,
        height,
      });

      // 2. 3D Voxel Sahne Çizimi (Z-buffer + Raymarch Gölgeler + Su Yansıması + Emissive)
      const epoch = webgl2Pipeline.getContextEpoch();
      if (!this.sharedVbo || this.vboEpoch !== epoch) {
        this.sharedVbo = gl.createBuffer();
        this.vboEpoch = epoch;
      }
      const vao = gl.createVertexArray();
      if (!this.sharedVbo || !vao) return false;

      const mode3d = params.mode === 3 ? 3 : 2;
      const cam = buildVoxelCamera(world.cols, world.rows, world.maxHeight, width, height, mode3d);
      const sunDir = getSunDirection(timeOfDay);

      try {
        gl.bindFramebuffer(gl.FRAMEBUFFER, mrt.fbo);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
        gl.viewport(0, 0, width, height);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        gl.useProgram(voxelProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(voxelProg, 'uViewProj'), false, cam.viewProj);
        gl.uniform1f(gl.getUniformLocation(voxelProg, 'uHeightScale'), VOXEL_HEIGHT_SCALE);
        gl.uniform2f(gl.getUniformLocation(voxelProg, 'uGridSize'), world.cols, world.rows);
        gl.uniform3f(gl.getUniformLocation(voxelProg, 'uSunDir'), sunDir[0], sunDir[1], sunDir[2]);
        gl.uniform3f(gl.getUniformLocation(voxelProg, 'uEyePos'), cam.eyePos[0], cam.eyePos[1], cam.eyePos[2]);
        gl.uniform1f(
          gl.getUniformLocation(voxelProg, 'uColorful'),
          params.paletteKey === 'colorful' ? 1.0 : 0.0
        );
        gl.uniform1f(gl.getUniformLocation(voxelProg, 'uShaders'), shadersEnabled ? 1.0 : 0.0);
        gl.uniform1i(gl.getUniformLocation(voxelProg, 'uTimeOfDay'), timeCode);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, atlasTex);
        gl.uniform1i(gl.getUniformLocation(voxelProg, 'uAtlas'), 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, heightLightTex);
        gl.uniform1i(gl.getUniformLocation(voxelProg, 'uHeightLightMap'), 1);

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, surfaceColorTex);
        gl.uniform1i(gl.getUniformLocation(voxelProg, 'uSurfaceColorMap'), 2);

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.sharedVbo);

        const stride = VOXEL_FLOATS_PER_VERTEX * 4;
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 20);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 3, gl.FLOAT, false, stride, 36);

        const verts = world.meshVertices;
        for (let off = 0; off < verts.length; off += CHUNK_FLOAT_LIMIT) {
          const end = Math.min(verts.length, off + CHUNK_FLOAT_LIMIT);
          const slice = verts.subarray(off, end);
          gl.bufferData(gl.ARRAY_BUFFER, slice, gl.STREAM_DRAW);
          gl.drawArrays(gl.TRIANGLES, 0, slice.length / VOXEL_FLOATS_PER_VERTEX);
        }
      } finally {
        gl.disable(gl.DEPTH_TEST);
        gl.bindVertexArray(null);
        gl.deleteVertexArray(vao);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      }

      // 3. Ayrılabilir Emissive Bloom
      if (shadersEnabled && bloomA && bloomB) {
        const blurStep = Math.max(1.0, scale * 1.5);
        gl.useProgram(blurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mrt.textures[1]);
        gl.uniform1i(gl.getUniformLocation(blurProg, 'uTex'), 0);
        gl.uniform2f(gl.getUniformLocation(blurProg, 'uTexelStep'), blurStep / bw, 0);
        webgl2Pipeline.drawQuad(blurProg, bw, bh, false, bloomA);

        gl.useProgram(blurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, bloomA.texture);
        gl.uniform1i(gl.getUniformLocation(blurProg, 'uTex'), 0);
        gl.uniform2f(gl.getUniformLocation(blurProg, 'uTexelStep'), 0, blurStep / bh);
        webgl2Pipeline.drawQuad(blurProg, bw, bh, false, bloomB);
      }

      // 4. Final Bileştirme
      gl.useProgram(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, mrt.textures[0]);
      gl.uniform1i(gl.getUniformLocation(compProg, 'uSceneTex'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bloomB ? bloomB.texture : mrt.textures[1]);
      gl.uniform1i(gl.getUniformLocation(compProg, 'uBloomTex'), 1);
      gl.uniform1f(gl.getUniformLocation(compProg, 'uShaders'), shadersEnabled ? 1.0 : 0.0);

      webgl2Pipeline.drawQuad(compProg, width, height, false, null);
      return webgl2Pipeline.copyToCanvas(outputCanvas);
    } finally {
      gl.deleteTexture(heightLightTex);
      gl.deleteTexture(surfaceColorTex);
      if (mrt) webgl2Pipeline.deleteDepthMrtFbo(mrt);
      if (bloomA) webgl2Pipeline.deleteFbo(bloomA);
      if (bloomB) webgl2Pipeline.deleteFbo(bloomB);
    }
  }

  private getOrCreateIsoSprite(
    topIdx: number,
    sideIdx: number,
    isoW: number,
    isoH: number,
    sideH: number
  ): HTMLCanvasElement {
    const dimKey = `${isoW}x${isoH}x${sideH}`;
    if (this.isoSpriteCacheKey !== dimKey) {
      this.isoSpriteCache.clear();
      this.isoSpriteCacheKey = dimKey;
    }
    const cacheKey = `${topIdx}:${sideIdx}`;
    const existing = this.isoSpriteCache.get(cacheKey);
    if (existing) return existing;

    const tiles = this.getTileCanvases();
    const topTex = tiles[topIdx] ?? tiles[0]!;
    const sideTex = tiles[sideIdx] ?? topTex;

    const sprite = document.createElement('canvas');
    sprite.width = isoW;
    sprite.height = isoH + sideH;
    const sCtx = sprite.getContext('2d');
    if (!sCtx) return sprite;

    sCtx.imageSmoothingEnabled = false;
    sCtx.translate(isoW / 2, 0);
    const hHalf = isoH / 2;

    // Üst Yüz
    sCtx.save();
    sCtx.beginPath();
    sCtx.moveTo(0, 0);
    sCtx.lineTo(isoW / 2, hHalf);
    sCtx.lineTo(0, isoH);
    sCtx.lineTo(-isoW / 2, hHalf);
    sCtx.closePath();
    sCtx.clip();
    sCtx.transform(isoW / 32, hHalf / 16, -isoW / 32, hHalf / 16, 0, 0);
    sCtx.drawImage(topTex, -16, 0, 32, 16);
    sCtx.restore();

    // Sol-Ön Yüz (+Z)
    sCtx.save();
    sCtx.beginPath();
    sCtx.moveTo(-isoW / 2, hHalf);
    sCtx.lineTo(0, isoH);
    sCtx.lineTo(0, isoH + sideH);
    sCtx.lineTo(-isoW / 2, hHalf + sideH);
    sCtx.closePath();
    sCtx.clip();
    sCtx.transform(isoW / 32, hHalf / 16, 0, sideH / 16, -isoW / 2, hHalf);
    sCtx.drawImage(sideTex, 0, 0, 16, 16);
    sCtx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    sCtx.fillRect(0, 0, 16, 16);
    sCtx.restore();

    // Sağ-Ön Yüz (+X)
    sCtx.save();
    sCtx.beginPath();
    sCtx.moveTo(0, isoH);
    sCtx.lineTo(isoW / 2, hHalf);
    sCtx.lineTo(isoW / 2, hHalf + sideH);
    sCtx.lineTo(0, isoH + sideH);
    sCtx.closePath();
    sCtx.clip();
    sCtx.transform(isoW / 32, -hHalf / 16, 0, sideH / 16, 0, isoH);
    sCtx.drawImage(sideTex, 0, 0, 16, 16);
    sCtx.fillStyle = 'rgba(0, 0, 0, 0.15)';
    sCtx.fillRect(0, 0, 16, 16);
    sCtx.restore();

    sCtx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
    sCtx.lineWidth = 0.6;
    sCtx.beginPath();
    sCtx.moveTo(-isoW / 2, hHalf);
    sCtx.lineTo(0, isoH);
    sCtx.lineTo(isoW / 2, hHalf);
    sCtx.moveTo(0, isoH);
    sCtx.lineTo(0, isoH + sideH);
    sCtx.stroke();

    this.isoSpriteCache.set(cacheKey, sprite);
    return sprite;
  }

  private drawCpuSkyBackdrop(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    timeOfDay: NonNullable<MinecraftParams['timeOfDay']>
  ): void {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (timeOfDay === 'sunset') {
      grad.addColorStop(0, '#241f52');
      grad.addColorStop(0.55, '#9e477a');
      grad.addColorStop(1, '#fa8f4d');
    } else if (timeOfDay === 'night') {
      grad.addColorStop(0, '#050817');
      grad.addColorStop(1, '#121a3d');
    } else {
      grad.addColorStop(0, '#3d80e6');
      grad.addColorStop(1, '#9ed6ff');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    if (timeOfDay === 'night') {
      const rng = createSeededRng(9001);
      ctx.fillStyle = 'rgba(235, 242, 255, 0.85)';
      for (let i = 0; i < 65; i++) {
        const sx = Math.floor(rng() * width);
        const sy = Math.floor(rng() * height * 0.65);
        const s = rng() > 0.7 ? 3 : 2;
        ctx.fillRect(sx, sy, s, s);
      }
    } else if (timeOfDay === 'day') {
      const rng = createSeededRng(3030);
      ctx.fillStyle = 'rgba(250, 252, 255, 0.68)';
      for (let i = 0; i < 10; i++) {
        const cx = Math.floor(rng() * width);
        const cy = Math.floor(rng() * height * 0.35);
        const cw = Math.round(45 + rng() * 90);
        const ch = Math.round(12 + rng() * 14);
        ctx.fillRect(cx, cy, cw, ch);
      }
    }
  }

  private renderCpu3DVoxels(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    _scale: number,
    params: MinecraftParams,
    world: VoxelWorldData
  ): void {
    const timeOfDay = params.timeOfDay ?? 'day';
    this.drawCpuSkyBackdrop(ctx, width, height, timeOfDay);

    const { cols, rows, maxHeight, topBlockIndices, heights, cellRgba, heightLightTex } = world;
    const atlas = getBlockAtlas();
    const shaders = params.shaders ?? true;
    const cliffStrata = params.cliffStrata ?? true;
    const isColorful = params.paletteKey === 'colorful';

    const mode3d = params.mode === 3 ? 3 : 2;
    const cam = buildVoxelCamera(cols, rows, maxHeight, width, height, mode3d);
    const vp = cam.viewProj;

    const project = (x: number, y: number, z: number): [number, number] => {
      const wy = y * VOXEL_HEIGHT_SCALE;
      const cx = (vp[0] ?? 0) * x + (vp[4] ?? 0) * wy + (vp[8] ?? 0) * z + (vp[12] ?? 0);
      const cy = (vp[1] ?? 0) * x + (vp[5] ?? 0) * wy + (vp[9] ?? 0) * z + (vp[13] ?? 0);
      const cw = (vp[3] ?? 0) * x + (vp[7] ?? 0) * wy + (vp[11] ?? 0) * z + (vp[15] ?? 0);
      const invW = cw !== 0 ? 1 / cw : 1;
      return [((cx * invW) * 0.5 + 0.5) * width, ((1 - cy * invW) * 0.5) * height];
    };

    const sunDir = getSunDirection(timeOfDay);
    const computeShadow = (gx: number, gy: number, h: number): number => {
      if (!shaders) return 1.0;
      for (let s = 1; s <= 14; s++) {
        const rx = Math.floor(gx + 0.5 + sunDir[0] * s * 0.85);
        const rz = Math.floor(gy + 0.5 + sunDir[2] * s * 0.85);
        if (rx < 0 || rx >= cols || rz < 0 || rz >= rows) break;
        const ry = h + 0.1 + sunDir[1] * s * 0.85;
        if (ry < (heights[rz * cols + rx] ?? 0) - 0.05) {
          return 0.45;
        }
      }
      return 1.0;
    };

    // Mod 2'de sprite tabanlı hızlı izometrik çizim, Mod 3'te perspektif projektif çokgen çizimi
    if (mode3d === 2) {
      const [, p00y] = project(0, 0, 0);
      const [p10x, p10y] = project(1, 0, 0);
      const [p01x] = project(0, 0, 1);
      const [, pTopY] = project(0, 1, 0);
      const isoW = Math.max(4, Math.round(Math.abs(p10x - p01x)));
      const isoH = Math.max(2, Math.round(Math.abs(p10y - p00y) * 2));
      const sideH = Math.max(3, Math.round(Math.abs(p00y - pTopY)));

      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          const h = heights[idx] ?? 0;
          if (h <= 0) continue;

          const topBlock = atlas.blocks[topBlockIndices[idx] ?? 0]!;
          const rightH = gx < cols - 1 ? (heights[gy * cols + (gx + 1)] ?? 0) : 0;
          const downH = gy < rows - 1 ? (heights[(gy + 1) * cols + gx] ?? 0) : 0;
          const baseLvl = Math.min(h, Math.max(1, Math.min(rightH, downH) + 1));

          for (let lvl = baseLvl; lvl <= h; lvl++) {
            const isTop = lvl === h;
            const sideBlock = resolveCliffStrataBlock(topBlock, gx, gy, lvl, h, cliffStrata);
            const sprite = this.getOrCreateIsoSprite(
              isTop ? topBlock.index : sideBlock.index,
              sideBlock.index,
              isoW,
              isoH,
              sideH
            );
            const [sx, sy] = project(gx, lvl, gy);
            ctx.drawImage(sprite, Math.round(sx - isoW / 2), Math.round(sy));
          }

          const [tx, ty] = project(gx, h, gy);
          const [, by] = project(gx, baseLvl - 1, gy);
          const sunVis = computeShadow(gx, gy, h);
          const spillR = (heightLightTex[idx * 4 + 1] ?? 0) / 255;
          const spillG = (heightLightTex[idx * 4 + 2] ?? 0) / 255;
          const spillB = (heightLightTex[idx * 4 + 3] ?? 0) / 255;

          const hHalf = isoH * 0.5;
          const darkOverlay =
            topBlock.emissive > 0
              ? 0
              : (timeOfDay === 'night' ? 0.42 : 0) + (1 - sunVis) * 0.36;

          if (isColorful || darkOverlay > 0.02 || spillR + spillG + spillB > 0.1) {
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(tx + isoW * 0.5, ty + hHalf);
            ctx.lineTo(tx + isoW * 0.5, by + hHalf);
            ctx.lineTo(tx, by + isoH);
            ctx.lineTo(tx - isoW * 0.5, by + hHalf);
            ctx.lineTo(tx - isoW * 0.5, ty + hHalf);
            ctx.closePath();

            if (isColorful) {
              ctx.fillStyle = `rgba(${cellRgba[idx * 4] ?? 0}, ${cellRgba[idx * 4 + 1] ?? 0}, ${cellRgba[idx * 4 + 2] ?? 0}, 0.50)`;
              ctx.fill();
            }
            if (darkOverlay > 0.02) {
              ctx.fillStyle = `rgba(10, 14, 28, ${clamp(darkOverlay, 0, 0.72)})`;
              ctx.fill();
            }
            if (spillR + spillG + spillB > 0.1) {
              ctx.save();
              ctx.globalCompositeOperation = 'screen';
              ctx.fillStyle = `rgba(${clampByte(spillR * 255)}, ${clampByte(spillG * 255)}, ${clampByte(spillB * 255)}, 0.42)`;
              ctx.fill();
              ctx.restore();
            }
          }
        }
      }
      return;
    }

    // Mod 3 CPU geri dönüşü: Gerçek 3D perspektif projeksiyonlu arka-ön katman çizimi
    const fillQuad = (
      p0: [number, number],
      p1: [number, number],
      p2: [number, number],
      p3: [number, number],
      color: string
    ) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.lineTo(p3[0], p3[1]);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.16)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    };

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const h = heights[idx] ?? 0;
        if (h <= 0) continue;

        const topBlock = atlas.blocks[topBlockIndices[idx] ?? 0]!;
        const sunVis = computeShadow(gx, gy, h);
        const shadeMul = topBlock.emissive > 0 ? 1.05 : (0.55 + 0.45 * sunVis) * (timeOfDay === 'night' ? 0.65 : 1.0);

        const baseR = isColorful ? (cellRgba[idx * 4] ?? 0) : topBlock.avgRgb[0];
        const baseG = isColorful ? (cellRgba[idx * 4 + 1] ?? 0) : topBlock.avgRgb[1];
        const baseB = isColorful ? (cellRgba[idx * 4 + 2] ?? 0) : topBlock.avgRgb[2];

        const topCol = `rgb(${clampByte(baseR * shadeMul)}, ${clampByte(baseG * shadeMul)}, ${clampByte(baseB * shadeMul)})`;

        const downH = gy < rows - 1 ? (heights[(gy + 1) * cols + gx] ?? 0) : 0;
        if (h > downH) {
          for (let lvl = downH + 1; lvl <= h; lvl++) {
            const sb = resolveCliffStrataBlock(topBlock, gx, gy, lvl, h, cliffStrata);
            const sr = isColorful && lvl === h ? baseR : sb.avgRgb[0];
            const sg = isColorful && lvl === h ? baseG : sb.avgRgb[1];
            const sbC = isColorful && lvl === h ? baseB : sb.avgRgb[2];
            const leftCol = `rgb(${clampByte(sr * shadeMul * 0.68)}, ${clampByte(sg * shadeMul * 0.68)}, ${clampByte(sbC * shadeMul * 0.68)})`;
            fillQuad(
              project(gx, lvl, gy + 1),
              project(gx, lvl - 1, gy + 1),
              project(gx + 1, lvl - 1, gy + 1),
              project(gx + 1, lvl, gy + 1),
              leftCol
            );
          }
        }

        const rightH = gx < cols - 1 ? (heights[gy * cols + (gx + 1)] ?? 0) : 0;
        if (h > rightH) {
          for (let lvl = rightH + 1; lvl <= h; lvl++) {
            const sb = resolveCliffStrataBlock(topBlock, gx, gy, lvl, h, cliffStrata);
            const sr = isColorful && lvl === h ? baseR : sb.avgRgb[0];
            const sg = isColorful && lvl === h ? baseG : sb.avgRgb[1];
            const sbC = isColorful && lvl === h ? baseB : sb.avgRgb[2];
            const rightCol = `rgb(${clampByte(sr * shadeMul * 0.84)}, ${clampByte(sg * shadeMul * 0.84)}, ${clampByte(sbC * shadeMul * 0.84)})`;
            fillQuad(
              project(gx + 1, lvl, gy + 1),
              project(gx + 1, lvl - 1, gy + 1),
              project(gx + 1, lvl - 1, gy),
              project(gx + 1, lvl, gy),
              rightCol
            );
          }
        }

        fillQuad(
          project(gx, h, gy),
          project(gx, h, gy + 1),
          project(gx + 1, h, gy + 1),
          project(gx + 1, h, gy),
          topCol
        );
      }
    }
  }
}
