import { MotionController } from '../controllers/MotionController.ts';
import { canvasPool } from '../core/CanvasPool.ts';
import { clamp } from '../core/ColorSpace.ts';
import { ImageLoader } from '../core/ImageLoader.ts';
import {
  createSampleImageCanvas,
  SAMPLE_IMAGES,
  type SampleImageId,
} from '../core/SampleImages.ts';
import type {
  EngineId,
  EngineParamsMap,
  RenderContext,
  TextOverlayParams,
  TiltState,
} from '../core/types.ts';
import { webgl2Pipeline } from '../core/WebGL2Pipeline.ts';
import { ExportEngine } from '../engines/ExportEngine.ts';
import { TextOverlayEngine } from '../engines/TextOverlayEngine.ts';
import {
  createDefaultEngineParams,
  createDefaultParams,
  createDefaultTextOverlay,
  createEngines,
  ENGINE_METADATA_MAP,
  STUDIO_PRESETS,
  type EngineCollection,
  type StudioPreset,
} from './EngineRegistry.ts';
import { renderParamControls } from './ParamControls.ts';

type ExportMimeType = 'image/png' | 'image/webp' | 'image/jpeg';

const EXPORT_EXTENSION: Record<ExportMimeType, string> = {
  'image/png': 'png',
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
};

export class AppController {
  private readonly mainCanvas = document.getElementById('mainCanvas') as HTMLCanvasElement | null;
  private readonly ctx = this.mainCanvas?.getContext('2d') ?? null;
  private readonly canvasStage = document.getElementById('canvasStage');
  private readonly canvasLoadingBadge = document.getElementById('canvasLoadingBadge');
  private readonly compareCanvas = document.getElementById(
    'compareCanvas'
  ) as HTMLCanvasElement | null;
  private readonly compareCtx = this.compareCanvas?.getContext('2d') ?? null;
  private readonly compareDivider = document.getElementById('compareDivider');
  private readonly viewportTools = document.getElementById('viewportTools');
  private readonly viewportMeta = document.getElementById('viewportMeta');
  private readonly btnCompareToggle = document.getElementById(
    'btnCompareToggle'
  ) as HTMLButtonElement | null;
  private readonly btnPeekOriginal = document.getElementById(
    'btnPeekOriginal'
  ) as HTMLButtonElement | null;
  private readonly compareRange = document.getElementById(
    'compareRange'
  ) as HTMLInputElement | null;
  private readonly comparePercentLabel = document.getElementById('comparePercentLabel');

  private readonly dropZone = document.getElementById('drop-zone');
  private readonly fileInput = document.getElementById('fileInput') as HTMLInputElement | null;
  private readonly placeholder = document.getElementById('placeholder');
  private readonly btnPlaceholderUpload = document.getElementById(
    'btnPlaceholderUpload'
  ) as HTMLButtonElement | null;
  private readonly sampleBar = document.getElementById('sampleBar');
  private readonly presetBar = document.getElementById('presetBar');
  private readonly paramsContainer = document.getElementById('paramsContainer');
  private readonly engineBar = document.getElementById('engineBar');
  private readonly exportOptionsCard = document.getElementById('exportOptionsCard');
  private readonly exportFormat = document.getElementById(
    'exportFormat'
  ) as HTMLSelectElement | null;
  private readonly exportMaxDim = document.getElementById(
    'exportMaxDim'
  ) as HTMLSelectElement | null;
  private readonly exportOutputDims = document.getElementById('exportOutputDims');
  private readonly exportQuality = document.getElementById(
    'exportQuality'
  ) as HTMLInputElement | null;
  private readonly exportQualityWrap = document.getElementById('exportQualityWrap');
  private readonly exportQualityVal = document.getElementById('exportQualityVal');
  private readonly btnUpload = document.getElementById('btnUpload') as HTMLButtonElement | null;
  private readonly btnDownload = document.getElementById('btnDownload') as HTMLButtonElement | null;
  private readonly btnCopyClipboard = document.getElementById(
    'btnCopyClipboard'
  ) as HTMLButtonElement | null;
  private readonly btnShare = document.getElementById('btnShare') as HTMLButtonElement | null;
  private readonly btnExportWebM = document.getElementById(
    'btnExportWebM'
  ) as HTMLButtonElement | null;
  private readonly statusToast = document.getElementById('statusToast');
  private readonly gpuStatusBadge = document.getElementById(
    'gpuStatusBadge'
  ) as HTMLButtonElement | null;

  private readonly engines: EngineCollection = createEngines();
  private readonly textOverlay = new TextOverlayEngine();
  private readonly params: EngineParamsMap = createDefaultParams();
  private readonly textOverlayParams: TextOverlayParams = createDefaultTextOverlay();
  private readonly motion: MotionController;

  private fullSourceCanvas: HTMLCanvasElement | null = null;
  private previewSourceCanvas: HTMLCanvasElement | null = null;
  private activeEngine: EngineId = 'pixelart';
  private currentTilt: TiltState = { tiltX: 0, tiltY: 0 };
  private preferGpu = webgl2Pipeline.getCapabilities().available;
  private renderPending = false;
  private isRenderingPreview = false;
  private queuedPreviewRender = false;
  private activePreviewPromise: Promise<void> | null = null;
  private isExporting = false;
  private dragDepth = 0;
  private activeRenderController: AbortController | null = null;
  private renderSequence = 0;
  private shakeTimerId: number | null = null;
  private shakeBaseIntensity: number | null = null;
  private toastTimerId: number | null = null;
  private loadingBadgeTimerId: number | null = null;

  private compareEnabled = false;
  private isPeekingOriginal = false;
  private compareSplitPct = 50;
  private isDraggingCompare = false;

  constructor() {
    this.motion = new MotionController(
      () => this.handleShake(),
      (tilt) => this.handleTilt(tilt)
    );
    this.updateGpuBadge();
    this.initActionCapabilities();
    this.initSampleButtons();
    this.initPresetButtons();
    this.updateExportQualityState();
    this.updateCompareVisuals();
    this.initEventListeners();
  }

  private showStatus(message: string, isError = false): void {
    if (!this.statusToast) {
      if (isError) console.error(message);
      return;
    }
    if (this.toastTimerId !== null) window.clearTimeout(this.toastTimerId);
    this.statusToast.textContent = message;
    this.statusToast.classList.toggle('error', isError);
    this.statusToast.hidden = false;
    this.toastTimerId = window.setTimeout(() => {
      if (this.statusToast) this.statusToast.hidden = true;
      this.toastTimerId = null;
    }, 4500);
  }

  private initActionCapabilities(): void {
    if (this.btnShare) {
      const canWebShare =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function';
      this.btnShare.hidden = !canWebShare;
    }
    if (this.btnCopyClipboard) {
      const canClipboard =
        typeof navigator !== 'undefined' &&
        typeof navigator.clipboard?.write === 'function' &&
        typeof ClipboardItem !== 'undefined';
      this.btnCopyClipboard.hidden = !canClipboard;
    }
    if (this.btnExportWebM) {
      const canWebM =
        typeof MediaRecorder !== 'undefined' &&
        typeof HTMLCanvasElement !== 'undefined' &&
        typeof HTMLCanvasElement.prototype.captureStream === 'function';
      this.btnExportWebM.hidden = !canWebM;
    }
  }

  private initSampleButtons(): void {
    if (!this.sampleBar) return;
    this.sampleBar.replaceChildren();
    for (const sample of SAMPLE_IMAGES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sample-btn';
      btn.dataset.sample = sample.id;
      btn.textContent = `${sample.icon} ${sample.label}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.loadSampleImage(sample.id);
      });
      this.sampleBar.appendChild(btn);
    }
  }

  private initPresetButtons(): void {
    if (!this.presetBar) return;
    this.presetBar.replaceChildren();
    for (const preset of STUDIO_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.dataset.preset = preset.id;
      btn.textContent = `${preset.icon} ${preset.label}`;
      btn.addEventListener('click', () => this.applyPreset(preset));
      this.presetBar.appendChild(btn);
    }
  }

  private setActivePresetButton(activePresetId: string | null): void {
    this.presetBar?.querySelectorAll('.preset-btn').forEach((btn) => {
      const el = btn as HTMLElement;
      const isMatch = activePresetId !== null && el.dataset.preset === activePresetId;
      el.classList.toggle('active', isMatch);
    });
  }

  private selectEngineButton(engineId: EngineId): void {
    this.engineBar?.querySelectorAll('.engine-btn').forEach((b) => {
      const el = b as HTMLElement;
      const isMatch = el.dataset.engine === engineId;
      el.classList.toggle('active', isMatch);
      el.setAttribute('aria-pressed', String(isMatch));
    });
    this.activeEngine = engineId;
  }

  private applyPreset(preset: StudioPreset): void {
    this.selectEngineButton(preset.engine);
    const defaults = createDefaultEngineParams(preset.engine);
    Object.assign(this.params[preset.engine], defaults, preset.params);

    const defaultOverlay = createDefaultTextOverlay();
    Object.assign(this.textOverlayParams, defaultOverlay, preset.textOverlay ?? {});

    this.setActivePresetButton(preset.id);
    if (this.previewSourceCanvas) {
      this.renderUIControls();
      this.render();
      this.showStatus(`"${preset.label}" tarifi uygulandı.`);
    } else {
      this.loadSampleImage('synthwave');
      this.showStatus(`Örnek görsel üzerine "${preset.label}" tarifi uygulandı.`);
    }
  }

  private updateGpuBadge(): void {
    if (!this.gpuStatusBadge) return;
    const caps = webgl2Pipeline.getCapabilities();
    if (!caps.available) {
      this.gpuStatusBadge.textContent = 'CPU Modu';
      this.gpuStatusBadge.classList.remove('gpu-on', 'gpu-forced-cpu');
      this.gpuStatusBadge.setAttribute('aria-pressed', 'false');
      this.gpuStatusBadge.title = 'Bu cihazda WebGL2 kullanılamıyor';
      return;
    }

    if (this.preferGpu) {
      this.gpuStatusBadge.textContent = `WebGL2 Aktif (${caps.maxTextureSize}px)`;
      this.gpuStatusBadge.classList.add('gpu-on');
      this.gpuStatusBadge.classList.remove('gpu-forced-cpu');
      this.gpuStatusBadge.setAttribute('aria-pressed', 'true');
      this.gpuStatusBadge.title = 'Tıklayarak CPU moduna geçebilirsiniz';
    } else {
      this.gpuStatusBadge.textContent = 'CPU Modu (Zorunlu)';
      this.gpuStatusBadge.classList.remove('gpu-on');
      this.gpuStatusBadge.classList.add('gpu-forced-cpu');
      this.gpuStatusBadge.setAttribute('aria-pressed', 'false');
      this.gpuStatusBadge.title = 'Tıklayarak WebGL2 hızlandırmayı açabilirsiniz';
    }
  }

  private computeTargetExportDims(fullSource: HTMLCanvasElement): { width: number; height: number } {
    const fw = fullSource.width;
    const fh = fullSource.height;
    const maxDimLimit = Number(this.exportMaxDim?.value ?? 0);
    if (!maxDimLimit || maxDimLimit <= 0) return { width: fw, height: fh };

    const currentMax = Math.max(fw, fh);
    if (currentMax <= maxDimLimit) return { width: fw, height: fh };

    const scale = maxDimLimit / currentMax;
    return {
      width: Math.max(1, Math.round(fw * scale)),
      height: Math.max(1, Math.round(fh * scale)),
    };
  }

  private updateExportOutputDimsLabel(): void {
    if (!this.exportOutputDims || !this.fullSourceCanvas) return;
    const { width, height } = this.computeTargetExportDims(this.fullSourceCanvas);
    this.exportOutputDims.textContent = `Çıktı: ${width}×${height} px`;
  }

  private updateExportQualityState(): void {
    const format = (this.exportFormat?.value as ExportMimeType | undefined) ?? 'image/png';
    const isLossy = format !== 'image/png';
    if (this.exportQuality) {
      this.exportQuality.disabled = !isLossy;
    }
    if (this.exportQualityWrap) {
      this.exportQualityWrap.classList.toggle('disabled', !isLossy);
    }
    if (this.exportQualityVal && this.exportQuality) {
      this.exportQualityVal.textContent = isLossy ? `%${this.exportQuality.value}` : 'Kayıpsız';
    }
  }

  private updateCompareVisuals(): void {
    const hasSource = Boolean(this.previewSourceCanvas);
    const compareActive = this.compareEnabled && hasSource;
    const showBefore = (this.compareEnabled || this.isPeekingOriginal) && hasSource;
    const splitPct = this.isPeekingOriginal ? 100 : this.compareSplitPct;

    if (this.canvasStage) {
      this.canvasStage.style.setProperty('--split-pct', `${splitPct}%`);
    }
    if (this.btnCompareToggle) {
      this.btnCompareToggle.classList.toggle('active', compareActive);
      this.btnCompareToggle.setAttribute('aria-pressed', String(compareActive));
    }
    if (this.btnPeekOriginal) {
      this.btnPeekOriginal.classList.toggle('active', this.isPeekingOriginal && hasSource);
    }
    if (this.compareCanvas) {
      this.compareCanvas.hidden = !showBefore;
    }
    if (this.compareDivider) {
      this.compareDivider.hidden = !compareActive || this.isPeekingOriginal;
    }
    if (this.compareRange) {
      this.compareRange.hidden = !compareActive;
      this.compareRange.value = String(this.compareSplitPct);
    }
    if (this.comparePercentLabel) {
      this.comparePercentLabel.hidden = !compareActive;
      this.comparePercentLabel.textContent = `%${Math.round(this.compareSplitPct)}`;
    }
  }

  private syncCompareCanvas(): void {
    if (
      (!this.compareEnabled && !this.isPeekingOriginal) ||
      !this.previewSourceCanvas ||
      !this.mainCanvas ||
      !this.compareCanvas ||
      !this.compareCtx
    ) {
      return;
    }
    const w = this.mainCanvas.width;
    const h = this.mainCanvas.height;
    if (w <= 0 || h <= 0) return;

    if (this.compareCanvas.width !== w || this.compareCanvas.height !== h) {
      this.compareCanvas.width = w;
      this.compareCanvas.height = h;
    }
    const sw = this.previewSourceCanvas.width;
    const sh = this.previewSourceCanvas.height;
    this.compareCtx.clearRect(0, 0, w, h);
    if (w > sw && h > sh) {
      const dx = Math.round((w - sw) / 2);
      const dy = Math.round((h - sh) / 2);
      this.compareCtx.drawImage(this.previewSourceCanvas, dx, dy, sw, sh);
    } else {
      this.compareCtx.drawImage(this.previewSourceCanvas, 0, 0, w, h);
    }
  }

  private updateSplitFromPointer(clientX: number): void {
    if (!this.canvasStage) return;
    const rect = this.canvasStage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    this.compareSplitPct = Math.round(pct);
    this.updateCompareVisuals();
  }

  private describeBackend(engineId: EngineId, w: number, h: number): string {
    const meta = ENGINE_METADATA_MAP[engineId];
    if (meta.usesGpu) {
      const asciiCustomCpu = engineId === 'ascii' && this.params.ascii.charSetKey === 'custom';
      if (!asciiCustomCpu && this.preferGpu && webgl2Pipeline.canProcess(w, h)) {
        return 'WebGL2';
      }
      if (engineId === 'vangogh' && typeof Worker !== 'undefined') {
        return 'Worker+CPU';
      }
      return 'CPU';
    }
    if (engineId !== 'textglitch' && typeof Worker !== 'undefined') {
      return 'Worker';
    }
    return 'CPU';
  }

  private initEventListeners(): void {
    this.gpuStatusBadge?.addEventListener('click', () => {
      if (!webgl2Pipeline.getCapabilities().available) return;
      this.preferGpu = !this.preferGpu;
      this.updateGpuBadge();
      this.render();
    });

    this.btnUpload?.addEventListener('click', () => {
      void this.motion.init();
      this.fileInput?.click();
    });

    this.btnPlaceholderUpload?.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.motion.init();
      this.fileInput?.click();
    });

    if (this.dropZone) {
      this.dropZone.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button')) return;
        if (!this.previewSourceCanvas) {
          void this.motion.init();
          this.fileInput?.click();
        }
      });
      this.dropZone.addEventListener('dragenter', (e) => {
        e.preventDefault();
        this.dragDepth++;
        this.dropZone?.classList.add('drag-over');
      });
      this.dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        this.dropZone?.classList.add('drag-over');
      });
      this.dropZone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        this.dragDepth = Math.max(0, this.dragDepth - 1);
        if (this.dragDepth === 0) {
          this.dropZone?.classList.remove('drag-over');
        }
      });
      this.dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.dragDepth = 0;
        this.dropZone?.classList.remove('drag-over');
        const file = e.dataTransfer?.files[0];
        if (file) void this.handleFile(file);
      });
    }

    // Sayfa geneli sürükle-bırak ve pano yapıştırma (Ctrl+V) desteği
    document.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dragDepth = 0;
      this.dropZone?.classList.remove('drag-over');
      const file = e.dataTransfer?.files[0];
      if (file && (file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name))) {
        void this.handleFile(file);
      }
    });
    document.addEventListener('paste', (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void this.handleFile(blob);
            this.showStatus('Panodan görsel yapıştırıldı.');
            return;
          }
        }
      }
    });

    this.fileInput?.addEventListener('change', () => {
      const file = this.fileInput?.files?.[0];
      if (this.fileInput) this.fileInput.value = '';
      if (file) void this.handleFile(file);
    });

    this.engineBar?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest('.engine-btn') as HTMLElement | null;
      if (!btn) return;

      const engineAttr = btn.dataset.engine as EngineId | undefined;
      if (!engineAttr || !(engineAttr in this.engines)) return;

      this.setActivePresetButton(null);
      this.selectEngineButton(engineAttr);
      this.renderUIControls();
      this.render();
    });

    this.btnCompareToggle?.addEventListener('click', () => {
      if (!this.previewSourceCanvas) return;
      this.compareEnabled = !this.compareEnabled;
      this.syncCompareCanvas();
      this.updateCompareVisuals();
    });

    if (this.btnPeekOriginal) {
      const startPeek = () => {
        if (!this.previewSourceCanvas) return;
        this.isPeekingOriginal = true;
        this.syncCompareCanvas();
        this.updateCompareVisuals();
      };
      const endPeek = () => {
        if (!this.isPeekingOriginal) return;
        this.isPeekingOriginal = false;
        this.updateCompareVisuals();
      };
      this.btnPeekOriginal.addEventListener('pointerdown', startPeek);
      this.btnPeekOriginal.addEventListener('pointerup', endPeek);
      this.btnPeekOriginal.addEventListener('pointercancel', endPeek);
      this.btnPeekOriginal.addEventListener('pointerleave', endPeek);
      this.btnPeekOriginal.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          startPeek();
        }
      });
      this.btnPeekOriginal.addEventListener('keyup', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          endPeek();
        }
      });
      this.btnPeekOriginal.addEventListener('blur', endPeek);
    }

    this.compareRange?.addEventListener('input', () => {
      if (!this.compareRange) return;
      this.compareSplitPct = clamp(Number(this.compareRange.value), 0, 100);
      this.updateCompareVisuals();
    });

    this.compareDivider?.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.compareSplitPct = 50;
      this.updateCompareVisuals();
    });

    this.canvasStage?.addEventListener('pointerdown', (e) => {
      if (!this.compareEnabled || !this.previewSourceCanvas) return;
      this.isDraggingCompare = true;
      this.canvasStage?.setPointerCapture?.(e.pointerId);
      this.updateSplitFromPointer(e.clientX);
    });
    this.canvasStage?.addEventListener('pointermove', (e) => {
      if (!this.isDraggingCompare) return;
      this.updateSplitFromPointer(e.clientX);
    });
    const stopDrag = () => {
      this.isDraggingCompare = false;
    };
    this.canvasStage?.addEventListener('pointerup', stopDrag);
    this.canvasStage?.addEventListener('pointercancel', stopDrag);

    this.exportFormat?.addEventListener('change', () => this.updateExportQualityState());
    this.exportMaxDim?.addEventListener('change', () => this.updateExportOutputDimsLabel());
    this.exportQuality?.addEventListener('input', () => this.updateExportQualityState());

    this.btnDownload?.addEventListener('click', () => this.exportHighResResult('download'));
    this.btnCopyClipboard?.addEventListener('click', () => this.exportHighResResult('clipboard'));
    this.btnShare?.addEventListener('click', () => this.exportHighResResult('share'));
    this.btnExportWebM?.addEventListener('click', () => this.exportAnimatedWebM());
  }

  private handleShake(): void {
    if (this.activeEngine !== 'glitch') return;
    if (this.shakeTimerId !== null) window.clearTimeout(this.shakeTimerId);

    if (this.shakeBaseIntensity === null) {
      this.shakeBaseIntensity = this.params.glitch.intensity;
    }
    this.params.glitch.intensity = Math.min(100, this.shakeBaseIntensity + 30);

    const input = document.getElementById('input-intensity') as HTMLInputElement | null;
    const label = document.getElementById('val-intensity');
    if (input) input.value = String(this.params.glitch.intensity);
    if (label) label.textContent = `${this.params.glitch.intensity}%`;

    this.render();

    this.shakeTimerId = window.setTimeout(() => {
      const restored = this.shakeBaseIntensity ?? this.params.glitch.intensity;
      this.shakeBaseIntensity = null;
      this.shakeTimerId = null;
      this.params.glitch.intensity = restored;

      if (this.activeEngine === 'glitch') {
        const curInput = document.getElementById('input-intensity') as HTMLInputElement | null;
        const curLabel = document.getElementById('val-intensity');
        if (curInput) curInput.value = String(restored);
        if (curLabel) curLabel.textContent = `${restored}%`;
        this.render();
      }
    }, 1000);
  }

  private handleTilt(tilt: TiltState): void {
    if (this.activeEngine === 'glitch' && this.params.glitch.gyroEffect) {
      this.currentTilt = tilt;
      this.render();
    }
  }

  private resetAbortAndPool(): void {
    this.activeRenderController?.abort();
    ++this.renderSequence;
    this.queuedPreviewRender = false;
    this.fullSourceCanvas = null;
    this.previewSourceCanvas = null;
    canvasPool.releaseAll();
  }

  private onImageReady(fullCanvas: HTMLCanvasElement, previewCanvas: HTMLCanvasElement): void {
    this.fullSourceCanvas = fullCanvas;
    this.previewSourceCanvas = previewCanvas;

    if (this.placeholder) this.placeholder.style.display = 'none';
    if (this.viewportTools) this.viewportTools.hidden = false;
    if (this.exportOptionsCard) this.exportOptionsCard.hidden = false;
    if (this.btnDownload) this.btnDownload.disabled = false;
    if (this.btnCopyClipboard) this.btnCopyClipboard.disabled = false;
    if (this.btnShare) this.btnShare.disabled = false;
    if (this.btnExportWebM) this.btnExportWebM.disabled = false;

    this.updateExportOutputDimsLabel();
    this.updateCompareVisuals();
    void this.motion.init();

    this.renderUIControls();
    this.render();
  }

  loadSampleImage(id: SampleImageId): void {
    const sampleCanvas = createSampleImageCanvas(id, 1200, 900);
    const res = ImageLoader.loadFromCanvas(sampleCanvas, 1200, () => this.resetAbortAndPool());
    this.onImageReady(res.fullCanvas, res.previewCanvas);
  }

  async handleFile(file: File): Promise<void> {
    try {
      if (this.btnUpload) {
        this.btnUpload.textContent = '⏳ Yükleniyor...';
        this.btnUpload.disabled = true;
      }

      const res = await ImageLoader.loadFromFile(file, 1200, () => this.resetAbortAndPool());
      if (this.btnUpload) {
        this.btnUpload.textContent = '📁 Fotoğraf Seç';
        this.btnUpload.disabled = false;
      }
      this.onImageReady(res.fullCanvas, res.previewCanvas);
    } catch (err) {
      if (this.btnUpload) {
        this.btnUpload.textContent = '📁 Fotoğraf Seç';
        this.btnUpload.disabled = false;
      }
      const message = err instanceof Error ? err.message : 'Görsel yüklenirken bir hata oluştu.';
      this.showStatus(message, true);
    }
  }

  private async executeEngineAsync<K extends EngineId>(
    key: K,
    targetSourceCanvas: HTMLCanvasElement,
    signal?: AbortSignal,
    options?: {
      params?: EngineParamsMap[K];
      textOverlay?: TextOverlayParams;
      tilt?: TiltState;
      preferGpu?: boolean;
    }
  ): Promise<HTMLCanvasElement> {
    const engine = this.engines[key];
    const params = options?.params ?? this.params[key];
    const textOverlayParams = options?.textOverlay ?? this.textOverlayParams;
    const maxDim = Math.max(targetSourceCanvas.width, targetSourceCanvas.height);

    const context: RenderContext = {
      referenceScale: maxDim / 1200,
      tilt: options?.tilt ?? this.currentTilt,
      preferGpu: options?.preferGpu ?? this.preferGpu,
    };

    const resultCanvas = engine.renderAsync
      ? await engine.renderAsync(targetSourceCanvas, params, context, signal)
      : engine.render(targetSourceCanvas, params, context);

    if (signal?.aborted) {
      const err = new Error('Render cancelled');
      err.name = 'AbortError';
      throw err;
    }

    if (resultCanvas !== targetSourceCanvas) {
      if (textOverlayParams.comicFrame) {
        this.textOverlay.renderComicFrame(resultCanvas);
      }
      if (textOverlayParams.enabled && textOverlayParams.text) {
        this.textOverlay.renderOnomatopoeia(resultCanvas, textOverlayParams.text, {
          color: textOverlayParams.color,
          scale: textOverlayParams.scale,
          position: textOverlayParams.position,
        });
      }
    }

    return resultCanvas;
  }

  render(): void {
    if (!this.previewSourceCanvas) return;
    if (this.isExporting) {
      this.queuedPreviewRender = true;
      return;
    }
    if (!this.renderPending) {
      this.renderPending = true;
      requestAnimationFrame(() => {
        this.renderPending = false;
        this.doRender();
      });
    }
  }

  private doRender(): void {
    if (!this.previewSourceCanvas || !this.mainCanvas || !this.ctx || this.isExporting) return;

    if (this.isRenderingPreview) {
      this.queuedPreviewRender = true;
      this.activeRenderController?.abort();
      return;
    }

    this.activeRenderController?.abort();
    const controller = new AbortController();
    this.activeRenderController = controller;
    const seq = ++this.renderSequence;

    this.isRenderingPreview = true;
    const renderPromise = this.runPreviewRender(
      this.activeEngine,
      this.previewSourceCanvas,
      seq,
      controller.signal
    );
    this.activePreviewPromise = renderPromise;
    void renderPromise;
  }

  private async runPreviewRender(
    engineId: EngineId,
    sourceCanvas: HTMLCanvasElement,
    seq: number,
    signal: AbortSignal
  ): Promise<void> {
    if (!this.mainCanvas || !this.ctx) {
      this.isRenderingPreview = false;
      return;
    }
    const startMs = performance.now();
    if (this.loadingBadgeTimerId !== null) window.clearTimeout(this.loadingBadgeTimerId);
    this.loadingBadgeTimerId = window.setTimeout(() => {
      if (this.canvasLoadingBadge && !signal.aborted) {
        this.canvasLoadingBadge.hidden = false;
      }
    }, 120);

    try {
      const resultCanvas = await this.executeEngineAsync(engineId, sourceCanvas, signal);
      if (signal.aborted || seq !== this.renderSequence) return;
      this.mainCanvas.width = resultCanvas.width;
      this.mainCanvas.height = resultCanvas.height;
      this.ctx.drawImage(resultCanvas, 0, 0);
      this.syncCompareCanvas();

      if (this.viewportMeta) {
        const elapsedMs = Math.max(1, Math.round(performance.now() - startMs));
        const backend = this.describeBackend(engineId, sourceCanvas.width, sourceCanvas.height);
        this.viewportMeta.textContent = `${resultCanvas.width}×${resultCanvas.height} • ${backend} • ${elapsedMs} ms`;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      console.error('Render hatası:', err);
      this.showStatus('Önizleme oluşturulurken bir hata oluştu.', true);
    } finally {
      if (this.loadingBadgeTimerId !== null) {
        window.clearTimeout(this.loadingBadgeTimerId);
        this.loadingBadgeTimerId = null;
      }
      if (this.canvasLoadingBadge) {
        this.canvasLoadingBadge.hidden = true;
      }
      this.isRenderingPreview = false;
      this.activePreviewPromise = null;
      if (this.queuedPreviewRender && !this.isExporting && this.previewSourceCanvas) {
        this.queuedPreviewRender = false;
        this.doRender();
      }
    }
  }

  private resolveExportSource(fullSource: HTMLCanvasElement): HTMLCanvasElement {
    const { width: tw, height: th } = this.computeTargetExportDims(fullSource);
    if (tw === fullSource.width && th === fullSource.height) return fullSource;

    const scaledCanvas = canvasPool.getCanvas('export_scaled_src', tw, th, {
      willReadFrequently: true,
    });
    const sCtx = canvasPool.getContext2D(scaledCanvas, { willReadFrequently: true });
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';
    sCtx.drawImage(fullSource, 0, 0, tw, th);
    return scaledCanvas;
  }

  private canvasToBlobAsync(
    canvas: HTMLCanvasElement,
    mimeType: ExportMimeType,
    quality: number
  ): Promise<Blob | null> {
    let targetCanvas = canvas;
    if (mimeType === 'image/jpeg') {
      const opaque = canvasPool.getCanvas('export_jpeg_opaque', canvas.width, canvas.height);
      const oCtx = canvasPool.getContext2D(opaque);
      oCtx.fillStyle = '#0b0f17';
      oCtx.fillRect(0, 0, canvas.width, canvas.height);
      oCtx.drawImage(canvas, 0, 0);
      targetCanvas = opaque;
    }

    return new Promise((resolve) => {
      targetCanvas.toBlob(
        (blob) => {
          if (blob || mimeType === 'image/png') {
            resolve(blob);
            return;
          }
          // WEBP desteklemeyen tarayıcılar için PNG fallback
          targetCanvas.toBlob((fallbackBlob) => resolve(fallbackBlob), 'image/png', 1.0);
        },
        mimeType,
        mimeType === 'image/png' ? 1.0 : quality
      );
    });
  }

  private setExportButtonsBusy(busy: boolean, activeBtn?: HTMLButtonElement | null): void {
    const controls = [this.btnDownload, this.btnCopyClipboard, this.btnShare, this.btnExportWebM];
    for (const btn of controls) {
      if (!btn) continue;
      if (busy) {
        btn.dataset.prevText = btn.textContent ?? '';
        btn.disabled = true;
      } else {
        if (btn.dataset.prevText !== undefined) {
          btn.textContent = btn.dataset.prevText;
          delete btn.dataset.prevText;
        }
        btn.disabled = !this.fullSourceCanvas;
      }
    }
    if (busy && activeBtn) {
      activeBtn.textContent = '⚙️ İşleniyor...';
    }
  }

  private exportHighResResult(mode: 'download' | 'share' | 'clipboard'): void {
    if (this.isExporting || !this.fullSourceCanvas || !this.btnDownload) return;
    this.isExporting = true;

    const fullSource = this.fullSourceCanvas;
    const engineId = this.activeEngine;
    const paramsSnapshot = structuredClone(this.params[engineId]);
    const overlaySnapshot = structuredClone(this.textOverlayParams);
    const tiltSnapshot = { ...this.currentTilt };
    const preferGpuSnapshot = this.preferGpu;

    const activeBtn =
      mode === 'share' && this.btnShare
        ? this.btnShare
        : mode === 'clipboard' && this.btnCopyClipboard
        ? this.btnCopyClipboard
        : this.btnDownload;

    this.setExportButtonsBusy(true, activeBtn);

    const mimeType =
      mode === 'clipboard'
        ? 'image/png'
        : ((this.exportFormat?.value as ExportMimeType | undefined) ?? 'image/png');
    const quality = clamp(Number(this.exportQuality?.value ?? 92) / 100, 0.5, 1.0);

    window.setTimeout(() => {
      void (async () => {
        try {
          this.activeRenderController?.abort();
          ++this.renderSequence;
          this.queuedPreviewRender = false;
          if (this.activePreviewPromise) {
            await this.activePreviewPromise.catch(() => undefined);
          }

          const exportSrc = this.resolveExportSource(fullSource);
          const highResCanvas = await this.executeEngineAsync(engineId, exportSrc, undefined, {
            params: paramsSnapshot,
            textOverlay: overlaySnapshot,
            tilt: tiltSnapshot,
            preferGpu: preferGpuSnapshot,
          });
          const blob = await this.canvasToBlobAsync(highResCanvas, mimeType, quality);

          if (!blob) {
            this.showStatus('Görsel oluşturulamadı, bellek yetersiz olabilir.', true);
            return;
          }

          if (mode === 'clipboard' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            this.showStatus(`Panoya kopyalandı (${highResCanvas.width}×${highResCanvas.height})`);
            return;
          }

          const finalMime = (blob.type as ExportMimeType) || mimeType;
          const ext = EXPORT_EXTENSION[finalMime] ?? 'png';
          const fileName = `anomalies_${engineId}_${highResCanvas.width}x${highResCanvas.height}_${Date.now()}.${ext}`;

          if (mode === 'share' && typeof navigator.share === 'function') {
            const file = new File([blob], fileName, { type: finalMime });
            if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
              await navigator.share({
                files: [file],
                title: 'Anomalies // Retro Media Lab',
              });
              return;
            }
          }

          const blobUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.download = fileName;
          link.href = blobUrl;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
          this.showStatus(`Kaydedildi (${highResCanvas.width}×${highResCanvas.height})`);
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
          const message = err instanceof Error ? err.message : String(err);
          this.showStatus(`Dışa aktarma sırasında hata oluştu: ${message}`, true);
        } finally {
          // Yüksek çözünürlüklü geçici canvas'ları bellekten temizle (mobil Safari koruması)
          canvasPool.releaseExcept(['loader_full', 'loader_preview']);
          this.isExporting = false;
          this.setExportButtonsBusy(false);
          if (this.queuedPreviewRender && this.previewSourceCanvas) {
            this.queuedPreviewRender = false;
            this.render();
          }
        }
      })();
    }, 30);
  }

  private exportAnimatedWebM(): void {
    if (this.isExporting || !this.previewSourceCanvas) return;
    this.isExporting = true;
    const previewSource = this.previewSourceCanvas;
    const engineId = this.activeEngine;
    const paramsSnapshot = structuredClone(this.params[engineId]);
    const overlaySnapshot = structuredClone(this.textOverlayParams);
    const preferGpuSnapshot = this.preferGpu;

    this.setExportButtonsBusy(true, this.btnExportWebM);
    if (this.btnExportWebM) this.btnExportWebM.textContent = '🎬 Kaydediliyor...';

    void (async () => {
      try {
        this.activeRenderController?.abort();
        ++this.renderSequence;
        this.queuedPreviewRender = false;
        if (this.activePreviewPromise) {
          await this.activePreviewPromise.catch(() => undefined);
        }

        const baseRendered = await this.executeEngineAsync(engineId, previewSource, undefined, {
          params: paramsSnapshot,
          textOverlay: overlaySnapshot,
          preferGpu: preferGpuSnapshot,
        });

        const maxRecDim = 960;
        const bw = baseRendered.width;
        const bh = baseRendered.height;
        const recScale = Math.max(bw, bh) > maxRecDim ? maxRecDim / Math.max(bw, bh) : 1;
        const rw = Math.max(1, Math.round(bw * recScale));
        const rh = Math.max(1, Math.round(bh * recScale));

        const recordCanvas = canvasPool.getCanvas('export_webm_canvas', rw, rh);
        const recCtx = canvasPool.getContext2D(recordCanvas);

        const baseCopy = canvasPool.getCanvas('export_webm_base', rw, rh);
        const baseCopyCtx = canvasPool.getContext2D(baseCopy);
        baseCopyCtx.drawImage(baseRendered, 0, 0, rw, rh);

        const blobUrl = await ExportEngine.recordWebM(
          recordCanvas,
          (t) => {
            recCtx.fillStyle = '#0b0f17';
            recCtx.fillRect(0, 0, rw, rh);
            const jitterX =
              engineId === 'glitch' || engineId === 'sensorcorrupt'
                ? Math.sin(t * 28) * 3
                : 0;
            recCtx.drawImage(baseCopy, jitterX, 0, rw, rh);

            // Canlı CRT tarama bandı & glitch dilim animasyonu
            const barY = ((t * 0.45) % 1) * rh;
            const grad = recCtx.createLinearGradient(0, barY - 24, 0, barY + 24);
            grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
            grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.09)');
            grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
            recCtx.fillStyle = grad;
            recCtx.fillRect(0, barY - 24, rw, 48);

            if (Math.sin(t * 19) > 0.72) {
              const sy = Math.floor(((Math.sin(t * 47) * 0.5 + 0.5) * (rh - 16)));
              const sh = 6 + Math.floor((Math.cos(t * 31) * 0.5 + 0.5) * 14);
              const sxOffset = Math.round(Math.sin(t * 63) * 10);
              recCtx.drawImage(baseCopy, 0, sy, rw, sh, sxOffset, sy, rw, sh);
            }
          },
          2400,
          24
        );

        const fileName = `anomalies_${engineId}_loop_${rw}x${rh}_${Date.now()}.webm`;
        const link = document.createElement('a');
        link.download = fileName;
        link.href = blobUrl;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
        this.showStatus(`WebM klip kaydedildi (${rw}×${rh})`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.showStatus(`Video kaydı sırasında hata: ${message}`, true);
      } finally {
        canvasPool.releaseExcept(['loader_full', 'loader_preview']);
        this.isExporting = false;
        this.setExportButtonsBusy(false);
        if (this.queuedPreviewRender && this.previewSourceCanvas) {
          this.queuedPreviewRender = false;
          this.render();
        }
      }
    })();
  }

  private renderUIControls(): void {
    if (!this.paramsContainer) return;

    if (!this.previewSourceCanvas) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'İşlem yapmak için bir fotoğraf yükleyin veya örnek seçin.';
      this.paramsContainer.replaceChildren(empty);
      return;
    }

    const activeParams = this.params[this.activeEngine] as unknown as Record<string, unknown>;
    renderParamControls(
      this.paramsContainer,
      this.activeEngine,
      activeParams,
      this.textOverlayParams,
      {
        onParamChange: () => {
          this.setActivePresetButton(null);
          if (this.activeEngine === 'glitch') {
            if (this.shakeTimerId !== null) {
              window.clearTimeout(this.shakeTimerId);
              this.shakeTimerId = null;
              this.shakeBaseIntensity = null;
            }
            if (this.params.glitch.gyroEffect) {
              void this.motion.init();
            }
          }
          this.render();
        },
        onAction: (actionId) => {
          this.setActivePresetButton(null);
          if (actionId === 'reroll-seed' && this.activeEngine === 'sensorcorrupt') {
            this.params.sensorcorrupt.seed = Math.floor(Math.random() * 999999);
            this.render();
          } else if (actionId === 'reroll-glitch' && this.activeEngine === 'glitch') {
            this.params.glitch.seed = Math.floor(Math.random() * 999999);
            this.render();
          }
        },
        onResetEngine: () => {
          this.setActivePresetButton(null);
          const fresh = createDefaultEngineParams(this.activeEngine);
          Object.assign(this.params[this.activeEngine], fresh);
          this.renderUIControls();
          this.render();
          this.showStatus(`${ENGINE_METADATA_MAP[this.activeEngine].label} varsayılana sıfırlandı.`);
        },
      }
    );
  }
}
