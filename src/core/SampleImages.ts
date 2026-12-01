import { createSeededRng } from './Noise.ts';

export type SampleImageId = 'synthwave' | 'portrait' | 'valley';

export interface SampleImageDescriptor {
  id: SampleImageId;
  label: string;
  icon: string;
}

export const SAMPLE_IMAGES: readonly SampleImageDescriptor[] = [
  { id: 'synthwave', label: 'Neon Şehir', icon: '🌆' },
  { id: 'portrait', label: 'Pop Figür', icon: '🎭' },
  { id: 'valley', label: 'Vadi', icon: '🏔️' },
];

export function renderSampleImagePixels(
  id: SampleImageId,
  width = 1200,
  height = 900
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const rng = createSeededRng(id === 'synthwave' ? 1984 : id === 'portrait' ? 2049 : 777);

  if (id === 'synthwave') {
    const horizon = Math.round(height * 0.56);
    const sunCx = width * 0.5;
    const sunCy = horizon - height * 0.08;
    const sunR = Math.min(width, height) * 0.24;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (y < horizon) {
          const skyT = y / horizon;
          let r = Math.round(14 + skyT * 88);
          let g = Math.round(10 + skyT * 24);
          let b = Math.round(46 + skyT * 82);

          // Yıldızlar
          if (skyT < 0.55 && rng() > 0.9965) {
            r = 245;
            g = 240;
            b = 255;
          }

          // Retrowave Güneş + yatay dilimler
          const dist = Math.hypot(x - sunCx, y - sunCy);
          if (dist < sunR) {
            const sunT = (y - (sunCy - sunR)) / (2 * sunR);
            const sliceBand = sunT > 0.45 && Math.sin(sunT * 52) > 0.35;
            if (!sliceBand) {
              r = 255;
              g = Math.round(220 - sunT * 165);
              b = Math.round(70 + sunT * 110);
            }
          }

          // Dağ silüeti
          const nx = x / width;
          const ridge =
            horizon -
            height *
              (0.06 +
                Math.abs(Math.sin(nx * 9.5 + 0.6)) * 0.09 +
                Math.abs(Math.sin(nx * 23.0)) * 0.035);
          if (y >= ridge) {
            r = 22;
            g = 12;
            b = 44;
          }

          out[idx] = r;
          out[idx + 1] = g;
          out[idx + 2] = b;
          out[idx + 3] = 255;
        } else {
          // Perspektif Neon Izgara
          const depth = Math.max(0.02, (y - horizon) / (height - horizon));
          const px = (x - width * 0.5) / depth;
          const pz = 1.0 / depth;
          const gx = Math.abs((px / (width * 0.08)) % 1);
          const gz = Math.abs((pz * 1.4) % 1);
          const onGrid = gx < 0.06 || gx > 0.94 || gz < 0.07 || gz > 0.93;

          const baseR = Math.round(12 + (1 - depth) * 32);
          const baseG = Math.round(6 + (1 - depth) * 10);
          const baseB = Math.round(28 + (1 - depth) * 42);

          if (onGrid) {
            const glow = 0.55 + 0.45 * depth;
            out[idx] = Math.round(0 * glow + baseR * (1 - glow));
            out[idx + 1] = Math.round(240 * glow + baseG * (1 - glow));
            out[idx + 2] = Math.round(255 * glow + baseB * (1 - glow));
          } else {
            out[idx] = baseR;
            out[idx + 1] = baseG;
            out[idx + 2] = baseB;
          }
          out[idx + 3] = 255;
        }
      }
    }
    return out;
  }

  if (id === 'portrait') {
    const cx = width * 0.5;
    const cy = height * 0.46;
    const unit = Math.min(width, height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const u = x / width;
        const v = y / height;

        // Çift tonlu Pop-Art arka plan + radyal stüdyo ışığı
        const diag = u * 0.8 + v * 0.6;
        const radial = Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.44) * 1.45);
        let r = diag > 0.72 ? Math.round(215 + radial * 36) : Math.round(18 + radial * 24);
        let g = diag > 0.72 ? Math.round(158 + radial * 42) : Math.round(34 + radial * 36);
        let b = diag > 0.72 ? Math.round(58 + radial * 28) : Math.round(82 + radial * 54);

        // Geometrik güneş halosu
        const haloD = Math.hypot(x - cx, y - cy);
        if (haloD < unit * 0.36 && haloD > unit * 0.31) {
          r = 255;
          g = Math.round(56 + radial * 32);
          b = Math.round(104 + radial * 20);
        }

        // Omuzlar / Ceket
        const dx = x - cx;
        const dy = y - cy;
        if (y > cy + unit * 0.22 && Math.abs(dx) < unit * 0.34 - (y - (cy + unit * 0.22)) * 0.1) {
          const fold = Math.sin((x - cx) * 0.03) * 18;
          r = Math.max(0, Math.min(255, Math.round(204 + fold)));
          g = Math.max(0, Math.min(255, Math.round(36 + fold * 0.4)));
          b = Math.max(0, Math.min(255, Math.round(76 + fold * 0.5)));
        }

        // Baş & Yüz gölge ayrımı (Van Gogh ve Engraving için güçlü yapı tensörü kenarları)
        const headD = Math.hypot(dx / (unit * 0.175), dy / (unit * 0.22));
        if (headD < 1.0) {
          const litSide = dx < unit * 0.02;
          const cheek = (1 - headD) * 16;
          r = Math.min(255, Math.round((litSide ? 236 : 194) + cheek));
          g = Math.min(255, Math.round((litSide ? 196 : 148) + cheek));
          b = Math.min(255, Math.round((litSide ? 164 : 120) + cheek));

          // Vizör / Retro Gözlük
          if (Math.abs(dy + unit * 0.02) < unit * 0.042 && Math.abs(dx) < unit * 0.145) {
            const sheen = Math.abs(dx + dy * 1.4) < unit * 0.03;
            r = sheen ? 210 : 16;
            g = sheen ? 250 : 215;
            b = sheen ? 255 : 225;
          }
        }

        // Saç / Taç Silüeti
        const hairD = Math.hypot((dx + unit * 0.01) / (unit * 0.21), (dy + unit * 0.12) / (unit * 0.16));
        if (hairD < 1.0 && dy < -unit * 0.05) {
          r = 26;
          g = 32;
          b = 62;
        }

        out[idx] = r;
        out[idx + 1] = g;
        out[idx + 2] = b;
        out[idx + 3] = 255;
      }
    }
    return out;
  }

  // 'valley': Parlak gökyüzü, bulutlar, zümrüt tepeler, göl yansıması
  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const idx = (y * width + x) * 4;

      // Gökyüzü
      let r = Math.round(70 + ny * 95);
      let g = Math.round(145 + ny * 70);
      let b = Math.round(235 - ny * 25);

      // Güneş
      const sunDist = Math.hypot(x - width * 0.76, y - height * 0.22);
      const sunR = Math.min(width, height) * 0.095;
      if (sunDist < sunR) {
        r = 255;
        g = 242;
        b = 148;
      } else if (sunDist < sunR * 1.8) {
        const glow = 1 - (sunDist - sunR) / (sunR * 0.8);
        r = Math.min(255, Math.round(r + glow * 85));
        g = Math.min(255, Math.round(g + glow * 70));
      }

      // Uzak Dağlar
      const farPeak = 0.48 - Math.sin(nx * 6.2 + 0.4) * 0.08 - Math.cos(nx * 14.0) * 0.03;
      if (ny > farPeak) {
        r = 84;
        g = 112;
        b = 148;
      }

      // Yakın Zümrüt Tepeler
      const hill = 0.58 + Math.sin(nx * 4.8 + 1.2) * 0.06 + Math.sin(nx * 11.5) * 0.02;
      if (ny > hill) {
        const shade = (ny - hill) * 2.5;
        r = Math.max(24, Math.round(62 - shade * 20));
        g = Math.max(68, Math.round(168 - shade * 45));
        b = Math.max(26, Math.round(66 - shade * 20));
      }

      // Göl ve Yansıma
      const lakeStart = 0.74;
      if (ny > lakeStart) {
        const ripple = Math.sin(ny * 120 + nx * 18) * 10;
        r = Math.max(15, Math.min(255, Math.round(36 + ripple)));
        g = Math.max(50, Math.min(255, Math.round(115 + ripple)));
        b = Math.max(100, Math.min(255, Math.round(215 + ripple)));
        if (Math.abs(nx - 0.76) < 0.06 * (1 + (ny - lakeStart) * 2) && Math.sin(ny * 140) > 0.1) {
          r = 252;
          g = 224;
          b = 132;
        }
      }

      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = 255;
    }
  }
  return out;
}

export function createSampleImageCanvas(
  id: SampleImageId,
  width = 1200,
  height = 900
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const imgData = ctx.createImageData(width, height);
    imgData.data.set(renderSampleImagePixels(id, width, height));
    ctx.putImageData(imgData, 0, 0);
  }
  return canvas;
}
