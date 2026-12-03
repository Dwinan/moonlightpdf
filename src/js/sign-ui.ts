export type SignMode = 'draw' | 'type' | 'upload';
export type SignFont = 'Helvetica' | 'Courier' | 'TimesRoman';

export interface SignState {
  mode: SignMode;
  text: string;
  font: SignFont;
  color: string;
  uploadFile: File | null;
  xPct: number;
  yPct: number;
  widthPct: number;
  getDrawPng: () => Promise<ArrayBuffer | null>;
}

export interface SignController {
  getState: () => SignState;
  renderPage: (pageNum: number) => Promise<void>;
  destroy: () => void;
}

const COLORS = [
  { value: '#0f172a', label: 'Black' },
  { value: '#1d4ed8', label: 'Blue' },
  { value: '#dc2626', label: 'Red' },
];

const FONT_CSS: Record<SignFont, string> = {
  Helvetica: 'ui-sans-serif, system-ui, sans-serif',
  Courier: 'ui-monospace, monospace',
  TimesRoman: 'Georgia, "Times New Roman", serif',
};

export function mountSignUI(
  container: HTMLElement,
  opts: { getPdfDoc: () => any; getPage: () => number }
): SignController {
  let mode: SignMode = 'draw';
  let text = '';
  let font: SignFont = 'Helvetica';
  let color = COLORS[0].value;
  let uploadFile: File | null = null;
  let uploadUrl: string | null = null;
  let xPct = 0.62;
  let yPct = 0.82;
  let widthPct = 0.28;
  let hasDrawn = false;
  let drawing = false;
  let renderGen = 0;
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOrigXPct = 0;
  let dragOrigYPct = 0;

  container.innerHTML = `
    <div class="sign-workspace">
      <div class="sign-controls-card">
        <div class="sign-tabs" role="tablist">
          <button type="button" class="sign-tab active" data-mode="draw" role="tab" aria-selected="true">Draw</button>
          <button type="button" class="sign-tab" data-mode="type" role="tab" aria-selected="false">Type</button>
          <button type="button" class="sign-tab" data-mode="upload" role="tab" aria-selected="false">Upload</button>
        </div>

        <div class="sign-panel" data-panel="draw">
          <canvas class="sign-pad" width="480" height="160" aria-label="Draw signature"></canvas>
          <div class="sign-pad-bar">
            <div class="sign-colors" role="group" aria-label="Ink color">
              ${COLORS.map((c, i) => `<button type="button" class="sign-color-swatch${i === 0 ? ' active' : ''}" data-color="${c.value}" style="background:${c.value}" aria-label="${c.label}"></button>`).join('')}
            </div>
            <button type="button" class="btn btn-secondary sign-clear-btn">Clear</button>
          </div>
        </div>

        <div class="sign-panel hidden" data-panel="type">
          <div class="options-grid">
            <label class="option-text">
              <span>Signature text</span>
              <input type="text" class="sign-type-input" placeholder="Your name">
            </label>
            <label class="option-select">
              <span>Font</span>
              <select class="sign-font-select">
                <option value="Helvetica" selected>Helvetica</option>
                <option value="Courier">Courier</option>
                <option value="TimesRoman">Times</option>
              </select>
            </label>
          </div>
          <div class="sign-pad-bar">
            <div class="sign-colors" role="group" aria-label="Text color">
              ${COLORS.map((c, i) => `<button type="button" class="sign-color-swatch${i === 0 ? ' active' : ''}" data-color="${c.value}" style="background:${c.value}" aria-label="${c.label}"></button>`).join('')}
            </div>
          </div>
        </div>

        <div class="sign-panel hidden" data-panel="upload">
          <div class="sign-upload-row">
            <input type="file" class="sign-upload-input" accept="image/*">
            <button type="button" class="btn btn-secondary sign-upload-clear hidden">Clear</button>
          </div>
          <p class="sign-hint">PNG with transparent background works best.</p>
        </div>

        <label class="option-range sign-size-row">
          <span>Signature width</span>
          <input type="range" class="sign-width-range" min="10" max="60" step="2" value="28">
          <output>28%</output>
        </label>
      </div>

      <div class="sign-stage-wrap">
        <p class="sign-hint">Click or drag on the page below to position your signature.</p>
        <div class="sign-stage" id="signStage">
          <canvas class="sign-page-canvas"></canvas>
          <div class="sign-overlay" id="signOverlay" style="left:62%;top:82%;width:28%;">
            <img class="sign-overlay-img hidden" alt="Signature preview">
            <span class="sign-overlay-text hidden"></span>
            <span class="sign-overlay-placeholder">Sign here</span>
          </div>
        </div>
      </div>
    </div>
  `;

  const pad = container.querySelector('.sign-pad') as HTMLCanvasElement;
  const padCtx = pad.getContext('2d')!;
  const stage = container.querySelector('#signStage') as HTMLElement;
  const pageCanvas = container.querySelector('.sign-page-canvas') as HTMLCanvasElement;
  const overlay = container.querySelector('#signOverlay') as HTMLElement;
  const overlayImg = overlay.querySelector('.sign-overlay-img') as HTMLImageElement;
  const overlayText = overlay.querySelector('.sign-overlay-text') as HTMLElement;
  const overlayPlaceholder = overlay.querySelector('.sign-overlay-placeholder') as HTMLElement;
  const typeInput = container.querySelector('.sign-type-input') as HTMLInputElement;
  const fontSelect = container.querySelector('.sign-font-select') as HTMLSelectElement;
  const uploadInput = container.querySelector('.sign-upload-input') as HTMLInputElement;
  const uploadClear = container.querySelector('.sign-upload-clear') as HTMLButtonElement;
  const widthRange = container.querySelector('.sign-width-range') as HTMLInputElement;
  const widthOutput = widthRange.parentElement?.querySelector('output');

  const clampPlacement = () => {
    const stageW = stage.clientWidth || 1;
    const stageH = stage.clientHeight || 1;
    const boxWFrac = Math.min(1, widthPct);
    const boxHFrac = Math.min(1, (overlay.offsetHeight || 36) / stageH);
    xPct = Math.max(0, Math.min(xPct, Math.max(0, 1 - boxWFrac)));
    yPct = Math.max(0, Math.min(yPct, Math.max(0, 1 - boxHFrac)));
    void stageW;
    overlay.style.left = `${xPct * 100}%`;
    overlay.style.top = `${yPct * 100}%`;
    overlay.style.width = `${widthPct * 100}%`;
  };

  const syncOverlayPreview = () => {
    overlayImg.classList.add('hidden');
    overlayText.classList.add('hidden');
    overlayPlaceholder.classList.add('hidden');

    if (mode === 'draw') {
      if (hasDrawn) {
        overlayImg.src = pad.toDataURL('image/png');
        overlayImg.classList.remove('hidden');
      } else {
        overlayPlaceholder.textContent = 'Draw signature';
        overlayPlaceholder.classList.remove('hidden');
      }
    } else if (mode === 'type') {
      if (text.trim()) {
        overlayText.textContent = text;
        overlayText.style.fontFamily = FONT_CSS[font];
        overlayText.style.color = color;
        overlayText.classList.remove('hidden');
      } else {
        overlayPlaceholder.textContent = 'Type signature';
        overlayPlaceholder.classList.remove('hidden');
      }
    } else {
      if (uploadUrl) {
        overlayImg.src = uploadUrl;
        overlayImg.classList.remove('hidden');
      } else {
        overlayPlaceholder.textContent = 'Upload image';
        overlayPlaceholder.classList.remove('hidden');
      }
    }
    requestAnimationFrame(clampPlacement);
  };

  // Mode tabs
  container.querySelectorAll('.sign-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      mode = (btn as HTMLElement).dataset.mode as SignMode;
      container.querySelectorAll('.sign-tab').forEach(t => {
        const active = t === btn;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      container.querySelectorAll('.sign-panel').forEach(p => {
        p.classList.toggle('hidden', (p as HTMLElement).dataset.panel !== mode);
      });
      syncOverlayPreview();
    });
  });

  // Color swatches synced across panels
  container.querySelectorAll('.sign-color-swatch').forEach(btn => {
    btn.addEventListener('click', () => {
      color = (btn as HTMLElement).dataset.color!;
      container.querySelectorAll('.sign-color-swatch').forEach(s => {
        s.classList.toggle('active', (s as HTMLElement).dataset.color === color);
      });
      syncOverlayPreview();
    });
  });

  // Draw pad pointer logic
  const padPoint = (e: PointerEvent) => {
    const r = pad.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / Math.max(1, r.width)) * pad.width,
      y: ((e.clientY - r.top) / Math.max(1, r.height)) * pad.height,
    };
  };

  pad.addEventListener('pointerdown', e => {
    e.preventDefault();
    drawing = true;
    pad.setPointerCapture(e.pointerId);
    const pt = padPoint(e);
    padCtx.strokeStyle = color;
    padCtx.lineWidth = 3;
    padCtx.lineCap = 'round';
    padCtx.lineJoin = 'round';
    padCtx.beginPath();
    padCtx.moveTo(pt.x, pt.y);
    padCtx.lineTo(pt.x + 0.01, pt.y + 0.01);
    padCtx.stroke();
    hasDrawn = true;
  });

  pad.addEventListener('pointermove', e => {
    if (!drawing) return;
    const pt = padPoint(e);
    padCtx.lineTo(pt.x, pt.y);
    padCtx.stroke();
  });

  const endStroke = (e: PointerEvent) => {
    if (!drawing) return;
    drawing = false;
    try { pad.releasePointerCapture(e.pointerId); } catch {}
    syncOverlayPreview();
  };
  pad.addEventListener('pointerup', endStroke);
  pad.addEventListener('pointercancel', endStroke);

  container.querySelector('.sign-clear-btn')?.addEventListener('click', () => {
    padCtx.clearRect(0, 0, pad.width, pad.height);
    hasDrawn = false;
    syncOverlayPreview();
  });

  typeInput.addEventListener('input', () => {
    text = typeInput.value;
    syncOverlayPreview();
  });
  fontSelect.addEventListener('change', () => {
    font = fontSelect.value as SignFont;
    syncOverlayPreview();
  });

  uploadInput.addEventListener('change', () => {
    const file = uploadInput.files?.[0] ?? null;
    if (uploadUrl) { URL.revokeObjectURL(uploadUrl); uploadUrl = null; }
    uploadFile = file;
    if (file) {
      uploadUrl = URL.createObjectURL(file);
      uploadClear.classList.remove('hidden');
    } else {
      uploadClear.classList.add('hidden');
    }
    syncOverlayPreview();
  });

  uploadClear.addEventListener('click', () => {
    if (uploadUrl) { URL.revokeObjectURL(uploadUrl); uploadUrl = null; }
    uploadFile = null;
    uploadInput.value = '';
    uploadClear.classList.add('hidden');
    syncOverlayPreview();
  });

  widthRange.addEventListener('input', () => {
    widthPct = Number(widthRange.value) / 100;
    if (widthOutput) widthOutput.textContent = `${widthRange.value}%`;
    clampPlacement();
  });

  // Drag overlay & click stage to position
  overlay.addEventListener('pointerdown', e => {
    e.stopPropagation();
    e.preventDefault();
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragOrigXPct = xPct;
    dragOrigYPct = yPct;
    overlay.setPointerCapture(e.pointerId);
  });

  overlay.addEventListener('pointermove', e => {
    if (!dragging) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    xPct = dragOrigXPct + (e.clientX - dragStartX) / rect.width;
    yPct = dragOrigYPct + (e.clientY - dragStartY) / rect.height;
    clampPlacement();
  });

  const endDrag = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    try { overlay.releasePointerCapture(e.pointerId); } catch {}
  };
  overlay.addEventListener('pointerup', endDrag);
  overlay.addEventListener('pointercancel', endDrag);

  stage.addEventListener('click', e => {
    if (e.target === overlay || overlay.contains(e.target as Node)) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const boxHFrac = (overlay.offsetHeight || 36) / rect.height;
    xPct = (e.clientX - rect.left) / rect.width - widthPct / 2;
    yPct = (e.clientY - rect.top) / rect.height - boxHFrac / 2;
    clampPlacement();
  });

  const getDrawPng = async (): Promise<ArrayBuffer | null> => {
    if (!hasDrawn) return null;
    const imgData = padCtx.getImageData(0, 0, pad.width, pad.height);
    const { data, width, height } = imgData;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    const margin = 4;
    const sx = Math.max(0, minX - margin);
    const sy = Math.max(0, minY - margin);
    const sw = Math.min(width - sx, maxX - minX + 1 + margin * 2);
    const sh = Math.min(height - sy, maxY - minY + 1 + margin * 2);
    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    out.getContext('2d')?.drawImage(pad, sx, sy, sw, sh, 0, 0, sw, sh);
    try {
      const blob = await new Promise<Blob>((resolve, reject) =>
        out.toBlob(b => (b ? resolve(b) : reject(new Error('Failed to export signature'))), 'image/png')
      );
      return await blob.arrayBuffer();
    } finally {
      out.width = 0;
      out.height = 0;
    }
  };

  const renderPage = async (pageNum: number) => {
    const doc = opts.getPdfDoc();
    if (!doc) return;
    const gen = ++renderGen;
    const safePage = Math.max(1, Math.min(pageNum || opts.getPage() || 1, doc.numPages));
    const page = await doc.getPage(safePage);
    if (gen !== renderGen) return;
    const vp = page.getViewport({ scale: 1.5 });
    pageCanvas.width = vp.width;
    pageCanvas.height = vp.height;
    const ctx = pageCanvas.getContext('2d');
    if (ctx) await page.render({ canvasContext: ctx, viewport: vp }).promise;
    if (gen !== renderGen) return;
    clampPlacement();
  };

  syncOverlayPreview();

  return {
    getState: () => ({
      mode,
      text,
      font,
      color,
      uploadFile,
      xPct,
      yPct,
      widthPct,
      getDrawPng,
    }),
    renderPage,
    destroy: () => {
      renderGen++;
      if (uploadUrl) { URL.revokeObjectURL(uploadUrl); uploadUrl = null; }
      pad.width = 0;
      pad.height = 0;
      pageCanvas.width = 0;
      pageCanvas.height = 0;
      container.innerHTML = '';
    },
  };
}
