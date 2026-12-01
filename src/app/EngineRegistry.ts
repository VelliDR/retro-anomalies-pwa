import type {
  EngineId,
  EngineMetadata,
  EngineParamsMap,
  IImageEngine,
  TextOverlayParams,
} from '../core/types.ts';
import { AsciiMatrixEngine } from '../engines/AsciiMatrixEngine.ts';
import { CmykOffsetEngine } from '../engines/CmykOffsetEngine.ts';
import { ColorClashEngine } from '../engines/ColorClashEngine.ts';
import { CrtTvEngine } from '../engines/CrtTvEngine.ts';
import { FlirThermalEngine } from '../engines/FlirThermalEngine.ts';
import { GlitchEngine } from '../engines/GlitchEngine.ts';
import { MinecraftEngine } from '../engines/MinecraftEngine.ts';
import { PixelArtEngine } from '../engines/PixelArtEngine.ts';
import { PostcardEngine } from '../engines/PostcardEngine.ts';
import { PunkFanzineEngine } from '../engines/PunkFanzineEngine.ts';
import { SensorCorruptEngine } from '../engines/SensorCorruptEngine.ts';
import { TextGlitchEngine } from '../engines/TextGlitchEngine.ts';
import { ThermalPaperEngine } from '../engines/ThermalPaperEngine.ts';
import { VanGoghEngine } from '../engines/VanGoghEngine.ts';

export type EngineCollection = {
  [K in EngineId]: IImageEngine<EngineParamsMap[K]>;
};

export function createEngines(): EngineCollection {
  return {
    pixelart: new PixelArtEngine(),
    glitch: new GlitchEngine(),
    sensorcorrupt: new SensorCorruptEngine(),
    textglitch: new TextGlitchEngine(),
    crttv: new CrtTvEngine(),
    ascii: new AsciiMatrixEngine(),
    thermalpaper: new ThermalPaperEngine(),
    flir: new FlirThermalEngine(),
    cmyk: new CmykOffsetEngine(),
    fanzine: new PunkFanzineEngine(),
    colorclash: new ColorClashEngine(),
    vangogh: new VanGoghEngine(),
    minecraft: new MinecraftEngine(),
    postcard: new PostcardEngine(),
  };
}

export function createDefaultEngineParams<K extends EngineId>(id: K): EngineParamsMap[K] {
  return createDefaultParams()[id];
}

export function createDefaultParams(): EngineParamsMap {
  return {
    pixelart: { pixelSize: 128, paletteKey: 'gameboy', ditherMode: 'bayer', pixelGrid: false },
    thermalpaper: {
      paperType: 'aged',
      wear: 30,
      tornEdge: true,
      ditherMode: 'atkinson',
      receiptFooter: false,
    },
    ascii: { charSetKey: 'density', colorMode: 'matrix', fontSize: 10, customText: 'ANOMALIES' },
    crttv: { scanlineGap: 3, phosphorGlow: true, rgbMask: false, curvature: 0 },
    flir: { mode: 'ironbow' },
    cmyk: { offsetPx: 5, dotSize: 8 },
    fanzine: { contrastBoost: 2.5, tonerNoise: 40 },
    colorclash: { blockSize: 8 },
    glitch: { intensity: 40, gyroEffect: false, seed: 2099 },
    textglitch: { text: 'SYSTEM ERROR', style: 'rgb_shift', fontSize: 42 },
    vangogh: {
      mode: 2,
      stepSize: 12,
      brushMinLength: 10,
      brushMaxLength: 30,
      impasto: true,
      colorVibration: 65,
    },
    minecraft: {
      mode: 1,
      blockSize: 24,
      paletteKey: 'classic',
      ditherMode: 'floyd-steinberg',
      heightMode: 'luminance',
      timeOfDay: 'day',
      shaders: true,
      cliffStrata: true,
    },
    postcard: { mode: 'halftone_paper', stampMargin: 28, engraveDensity: 6, postmark: false },
    sensorcorrupt: {
      mode: 'chaos',
      noiseIntensity: 55,
      chaosLevel: 80,
      lineJitter: true,
      bitShift: true,
      seed: 424242,
    },
  };
}

export function createDefaultTextOverlay(): TextOverlayParams {
  return {
    enabled: false,
    text: 'THWIP!',
    color: '#ff0055',
    scale: 1.0,
    position: 'top',
    comicFrame: false,
  };
}

export interface StudioPreset<K extends EngineId = EngineId> {
  id: string;
  label: string;
  icon: string;
  engine: K;
  params: Partial<EngineParamsMap[K]>;
  textOverlay?: Partial<TextOverlayParams>;
}

export const STUDIO_PRESETS: readonly StudioPreset[] = [
  {
    id: 'starry-impasto',
    label: 'Yıldızlı Gece',
    icon: '🎨',
    engine: 'vangogh',
    params: {
      mode: 2,
      stepSize: 11,
      brushMinLength: 10,
      brushMaxLength: 34,
      impasto: true,
      colorVibration: 82,
    },
    textOverlay: { enabled: false, comicFrame: false },
  },
  {
    id: 'spider-verse',
    label: 'Spider-Verse',
    icon: '🕸️',
    engine: 'glitch',
    params: { intensity: 65, gyroEffect: false, seed: 4208 },
    textOverlay: {
      enabled: true,
      text: 'THWIP!',
      color: '#ff0055',
      scale: 1.1,
      position: 'top',
      comicFrame: true,
    },
  },
  {
    id: 'arcade-crt',
    label: '90s Tüplü CRT',
    icon: '📺',
    engine: 'crttv',
    params: { scanlineGap: 3, phosphorGlow: true, rgbMask: true, curvature: 28 },
    textOverlay: { enabled: false, comicFrame: false },
  },
  {
    id: 'pico-retro',
    label: 'PICO-8 Piksel',
    icon: '👾',
    engine: 'pixelart',
    params: { pixelSize: 96, paletteKey: 'pico8', ditherMode: 'bayer', pixelGrid: true },
    textOverlay: { enabled: false, comicFrame: false },
  },
  {
    id: 'banknote-stamp',
    label: 'Banknot Pul',
    icon: '📮',
    engine: 'postcard',
    params: { mode: 'engraving', stampMargin: 30, engraveDensity: 5, postmark: true },
    textOverlay: { enabled: false, comicFrame: false },
  },
  {
    id: 'vhs-corrupt',
    label: 'VHS Kaset',
    icon: '📼',
    engine: 'sensorcorrupt',
    params: {
      mode: 'standard',
      noiseIntensity: 70,
      chaosLevel: 40,
      lineJitter: true,
      bitShift: true,
      seed: 848484,
    },
    textOverlay: {
      enabled: true,
      text: 'REC ● 1994',
      color: '#00ffcc',
      scale: 0.7,
      position: 'bottom',
      comicFrame: false,
    },
  },
  {
    id: 'voxel-diorama',
    label: 'Voxel Diorama',
    icon: '🧱',
    engine: 'minecraft',
    params: {
      mode: 3,
      blockSize: 18,
      paletteKey: 'classic',
      ditherMode: 'floyd-steinberg',
      heightMode: 'terrain',
      timeOfDay: 'sunset',
      shaders: true,
      cliffStrata: true,
    },
    textOverlay: { enabled: false, comicFrame: false },
  },
];

export const ENGINE_METADATA: readonly EngineMetadata[] = [
  {
    id: 'pixelart',
    label: 'Pixel Art',
    icon: '👾',
    fields: [
      { type: 'range', key: 'pixelSize', label: 'Çözünürlük / Piksel Boyutu', min: 32, max: 256, unit: 'px' },
      {
        type: 'select',
        key: 'paletteKey',
        label: 'Nostaljik Renk Paleti',
        options: [
          { value: 'gameboy', label: 'Game Boy Classic' },
          { value: 'gb-pocket', label: 'Game Boy Pocket' },
          { value: 'cga', label: 'CGA Mode 1' },
          { value: 'c64', label: 'Commodore 64' },
          { value: 'pico8', label: 'PICO-8 (16 Renk)' },
          { value: 'nes', label: 'NES Klasik' },
          { value: 'monochrome', label: '1-Bit Monokrom' },
          { value: 'cyberpunk', label: 'Cyberpunk Neon' },
          { value: 'vaporwave', label: 'Vaporwave Sunset' },
        ],
      },
      {
        type: 'select',
        key: 'ditherMode',
        label: 'Gölgelendirme (Dithering)',
        options: [
          { value: 'bayer', label: 'Bayer 4×4 (Retro Konsol)' },
          { value: 'floyd-steinberg', label: 'Floyd-Steinberg (Yumuşak Geçiş)' },
          { value: 'atkinson', label: 'Atkinson (Keskin Macintosh)' },
          { value: 'none', label: 'Düz (Dithering Yok)' },
        ],
      },
      { type: 'checkbox', key: 'pixelGrid', label: 'Piksel Izgarası (LCD Matrisi)' },
    ],
  },
  {
    id: 'glitch',
    label: 'Spider Glitch',
    icon: '🌀',
    usesGpu: true,
    fields: [
      {
        type: 'range',
        key: 'intensity',
        label: 'Anomali Şiddeti',
        min: 5,
        max: 100,
        unit: '%',
        hint: '💡 Cihazı sallamak şiddeti anlık artırır.',
      },
      { type: 'checkbox', key: 'gyroEffect', label: 'Jiroskop Paralaks Etkisi (Cihazı Eğ)' },
      { type: 'action', id: 'reroll-glitch', label: '🎲 Farklı Poligon Düzeni' },
    ],
  },
  {
    id: 'sensorcorrupt',
    label: 'Sensor Corrupt',
    icon: '🔌',
    fields: [
      {
        type: 'select',
        key: 'mode',
        label: 'Arıza Modu',
        options: [
          { value: 'chaos', label: 'Chaos' },
          { value: 'standard', label: 'Standard RGB' },
        ],
      },
      { type: 'range', key: 'noiseIntensity', label: 'Şiddet', min: 0, max: 140, unit: '%' },
      {
        type: 'range',
        key: 'chaosLevel',
        label: 'Kaos / Blok Kayması',
        min: 0,
        max: 100,
        unit: '%',
        visibleWhen: { key: 'mode', equals: 'chaos' },
      },
      {
        type: 'checkbox',
        key: 'lineJitter',
        label: 'Satır Kayması (Line Jitter)',
        visibleWhen: { key: 'mode', equals: 'standard' },
      },
      {
        type: 'checkbox',
        key: 'bitShift',
        label: 'Bit Kaydırma (Bit Shift)',
        visibleWhen: { key: 'mode', equals: 'standard' },
      },
      { type: 'action', id: 'reroll-seed', label: '🎲 Farklı Varyasyon Üret' },
    ],
  },
  {
    id: 'textglitch',
    label: 'Glitch Tipografi',
    icon: '🔤',
    fields: [
      { type: 'text', key: 'text', label: 'Damga Metni', placeholder: 'Yazı yazın...' },
      {
        type: 'select',
        key: 'style',
        label: 'Stil',
        options: [
          { value: 'rgb_shift', label: 'RGB Shift' },
          { value: 'vhs', label: 'VHS Timestamp' },
          { value: 'stamp', label: 'Punk Stamp' },
        ],
      },
      { type: 'range', key: 'fontSize', label: 'Boyut', min: 16, max: 80, unit: 'px' },
    ],
  },
  {
    id: 'crttv',
    label: 'CRT TV',
    icon: '📺',
    usesGpu: true,
    fields: [
      { type: 'range', key: 'scanlineGap', label: 'Tarama Çizgileri (Scanlines)', min: 2, max: 6, unit: 'px' },
      { type: 'range', key: 'curvature', label: 'Tüp Eğriliği (Curvature)', min: 0, max: 60, unit: '%' },
      { type: 'checkbox', key: 'phosphorGlow', label: 'Fosfor Işıması (Bloom)' },
      { type: 'checkbox', key: 'rgbMask', label: 'RGB Fosfor Izgarası (Aperture Grille)' },
    ],
  },
  {
    id: 'ascii',
    label: 'ASCII Matrix',
    icon: '💻',
    usesGpu: true,
    fields: [
      {
        type: 'select',
        key: 'charSetKey',
        label: 'Karakter Seti',
        options: [
          { value: 'density', label: 'Standart Yoğunluk' },
          { value: 'binary', label: 'Binary (01)' },
          { value: 'hex', label: 'Hexadecimal (0-F)' },
          { value: 'custom', label: 'Özel Metin' },
        ],
      },
      {
        type: 'text',
        key: 'customText',
        label: 'Özel Metin',
        placeholder: 'Metin girin...',
        visibleWhen: { key: 'charSetKey', equals: 'custom' },
      },
      {
        type: 'select',
        key: 'colorMode',
        label: 'Renk Modu',
        options: [
          { value: 'matrix', label: 'Matrix Yeşili' },
          { value: 'amber', label: 'Amber CRT' },
          { value: 'cyan', label: 'Terminal Cyan' },
          { value: 'paper', label: 'Daktilo Kağıdı' },
          { value: 'fullcolor', label: 'Renkli ASCII' },
        ],
      },
      { type: 'range', key: 'fontSize', label: 'Font Büyüklüğü', min: 6, max: 20, unit: 'px' },
    ],
  },
  {
    id: 'thermalpaper',
    label: 'Market Fişi',
    icon: '🧾',
    fields: [
      {
        type: 'select',
        key: 'paperType',
        label: 'Kağıt Tipi',
        options: [
          { value: 'aged', label: 'Sararmış Fiş' },
          { value: 'fresh', label: 'Taze Termal' },
        ],
      },
      {
        type: 'select',
        key: 'ditherMode',
        label: 'Baskı Taraması',
        options: [
          { value: 'atkinson', label: 'Atkinson (Yüksek Netlik)' },
          { value: 'bayer', label: 'Bayer 4×4 (Klasik POS)' },
        ],
      },
      { type: 'range', key: 'wear', label: 'Yazıcı Aşınması', min: 0, max: 100, unit: '%' },
      { type: 'checkbox', key: 'tornEdge', label: 'Tırtıklı Kenarlar' },
      { type: 'checkbox', key: 'receiptFooter', label: 'Fiş Alt Bilgisi & Barkod' },
    ],
  },
  {
    id: 'flir',
    label: 'Termal Görüş',
    icon: '🌡️',
    usesGpu: true,
    fields: [
      {
        type: 'select',
        key: 'mode',
        label: 'Gradient Mode',
        options: [
          { value: 'ironbow', label: 'Ironbow' },
          { value: 'rainbow', label: 'Rainbow' },
          { value: 'emerald', label: 'Emerald (Night Vision)' },
        ],
      },
    ],
  },
  {
    id: 'cmyk',
    label: 'CMYK Matbaa',
    icon: '🖨️',
    usesGpu: true,
    fields: [
      { type: 'range', key: 'offsetPx', label: 'Kanal Kayması', min: 1, max: 15, unit: 'px' },
      { type: 'range', key: 'dotSize', label: 'Nokta Boyutu', min: 4, max: 16, unit: 'px' },
    ],
  },
  {
    id: 'fanzine',
    label: 'Kötü Fotokopi',
    icon: '📄',
    usesGpu: true,
    fields: [
      { type: 'range', key: 'contrastBoost', label: 'Kontrast Sertliği', min: 1.0, max: 4.0, step: 0.1, unit: 'x' },
      { type: 'range', key: 'tonerNoise', label: 'Toner Kiri', min: 0, max: 100, unit: '%' },
    ],
  },
  {
    id: 'colorclash',
    label: 'Color Clash',
    icon: '📼',
    fields: [
      { type: 'range', key: 'blockSize', label: 'Spectrum Izgara Boyutu', min: 4, max: 24, step: 2, unit: 'px' },
    ],
  },
  {
    id: 'vangogh',
    label: 'Van Gogh',
    icon: '🎨',
    usesGpu: true,
    fields: [
      {
        type: 'select',
        key: 'mode',
        label: 'Fırça Akış Modu',
        isNumeric: true,
        options: [
          { value: '1', label: 'Mod 1: Paralel Hat Akışı' },
          { value: '2', label: 'Mod 2: Girdap & Odak Bağlantıları (Yıldızlı Gece)' },
          { value: '3', label: 'Mod 3: Merkez Dik / Kenarlar Radyal' },
        ],
      },
      { type: 'range', key: 'stepSize', label: 'Fırça Yoğunluğu / Adım', min: 6, max: 24, unit: 'px' },
      { type: 'range', key: 'brushMinLength', label: 'Min Fırça Boyu', min: 5, max: 20, unit: 'px' },
      { type: 'range', key: 'brushMaxLength', label: 'Max Fırça Boyu', min: 15, max: 50, unit: 'px' },
      {
        type: 'range',
        key: 'colorVibration',
        label: 'Renk Titreşimi (Van Gogh Paleti)',
        min: 0,
        max: 100,
        unit: '%',
      },
      { type: 'checkbox', key: 'impasto', label: '3D Boya Kabartma (Impasto Işığı)' },
    ],
  },
  {
    id: 'minecraft',
    label: 'Minecraft',
    icon: '🎮',
    usesGpu: true,
    fields: [
      {
        type: 'select',
        key: 'mode',
        label: 'Render Modu',
        isNumeric: true,
        options: [
          { value: '1', label: '2D Map Art (Harita)' },
          { value: '2', label: '2.5D İzometrik Shader' },
          { value: '3', label: '3D Voxel Diorama' },
        ],
      },
      {
        type: 'select',
        key: 'paletteKey',
        label: 'Renk Paleti',
        options: [
          { value: 'classic', label: 'Orijinal Blok Dokuları' },
          { value: 'colorful', label: 'Blok + Renk Tonlama' },
        ],
      },
      {
        type: 'select',
        key: 'ditherMode',
        label: 'Blok Eşleme (Dither)',
        options: [
          { value: 'floyd-steinberg', label: 'Floyd-Steinberg (Yüksek Detay)' },
          { value: 'bayer', label: 'Bayer 4×4 (Retro Harita)' },
          { value: 'none', label: 'Keskin (Dither Yok)' },
        ],
      },
      { type: 'range', key: 'blockSize', label: 'Blok Boyutu', min: 8, max: 48, step: 2, unit: 'px' },
      {
        type: 'select',
        key: 'heightMode',
        label: 'Arazi Yüksekliği',
        visibleWhen: { key: 'mode', notEquals: '1' },
        options: [
          { value: 'luminance', label: 'Parlaklık (Kabartma)' },
          { value: 'terrain', label: 'Doğal Arazi (Su + Tepe)' },
          { value: 'silhouette', label: 'Portre / Silüet Rölyefi' },
          { value: 'flat', label: 'Düz Katman' },
        ],
      },
      {
        type: 'select',
        key: 'timeOfDay',
        label: 'Günün Saati',
        visibleWhen: { key: 'mode', notEquals: '1' },
        options: [
          { value: 'day', label: 'Öğle Güneşi' },
          { value: 'sunset', label: 'Altın Gün Batımı' },
          { value: 'night', label: 'Ay Işığı & Parlayan Bloklar' },
        ],
      },
      {
        type: 'checkbox',
        key: 'shaders',
        label: 'Gelişmiş Shader (Gölge, Su, Bloom)',
        visibleWhen: { key: 'mode', notEquals: '1' },
      },
      {
        type: 'checkbox',
        key: 'cliffStrata',
        label: 'Jeolojik Kaya Katmanları',
        visibleWhen: { key: 'mode', notEquals: '1' },
      },
    ],
  },
  {
    id: 'postcard',
    label: 'Kartpostal / Pul',
    icon: '📮',
    fields: [
      {
        type: 'select',
        key: 'mode',
        label: 'Doku Modu',
        options: [
          { value: 'halftone_paper', label: 'Halftone Paper' },
          { value: 'engraving', label: 'Engraving (Banknot)' },
        ],
      },
      { type: 'range', key: 'stampMargin', label: 'Pul Kenarı', min: 12, max: 60, unit: 'px' },
      {
        type: 'range',
        key: 'engraveDensity',
        label: 'Çizgi Aralığı',
        min: 3,
        max: 14,
        unit: 'px',
        visibleWhen: { key: 'mode', equals: 'engraving' },
      },
      { type: 'checkbox', key: 'postmark', label: 'Posta Damgası Mührü' },
    ],
  },
];

export const ENGINE_METADATA_MAP: Record<EngineId, EngineMetadata> = Object.fromEntries(
  ENGINE_METADATA.map((meta) => [meta.id, meta])
) as Record<EngineId, EngineMetadata>;
