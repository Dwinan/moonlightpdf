import { initI18n, t, applyTranslations } from './i18n.js';
import type { SignController } from './sign-ui.js';
import type { OrganizeController } from './organize-ui.js';
import { categories, getToolConfig, type ToolConfig, type ToolCtx, type ToolOption } from './tools.js';
import { download, escapeHtml, fileMatchesAccept, fmtBytes } from './utils.js';
import {
  createIcons,
  Moon,
  ArrowLeft,
  Upload,
  X,
  Merge,
  Scissors,
  Zap,
  Lock,
  Unlock,
  RotateCw,
  PenTool,
  Scan,
  Image,
  ImagePlus,
  Sun,
  Monitor,
  FileText,
  LayoutGrid,
  Stamp,
  Hash,
  FileType,
  Shield,
} from 'lucide';
import '../css/styles.css';

const ICONS = {
  Moon,
  ArrowLeft,
  Upload,
  X,
  Merge,
  Scissors,
  Zap,
  Lock,
  Unlock,
  RotateCw,
  PenTool,
  Scan,
  Image,
  ImagePlus,
  Sun,
  Monitor,
  FileText,
  LayoutGrid,
  Stamp,
  Hash,
  FileType,
  Shield,
};
const renderIcons = () => createIcons({ icons: ICONS });

type Theme = 'light' | 'dark' | 'system';

function getStoredTheme(): Theme {
  return (localStorage.getItem('theme') as Theme) || 'system';
}

function getSystemTheme(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme: Theme) {
  const resolved = theme === 'system' ? getSystemTheme() : theme;
  document.documentElement.setAttribute('data-theme', resolved);
  localStorage.setItem('theme', theme);
  updateThemeIcon(theme);
}

function updateThemeIcon(theme: Theme) {
  const toggle = document.getElementById('themeToggle');
  if (!toggle) return;
  toggle.querySelectorAll('.theme-icon').forEach(icon => icon.classList.add('hidden'));
  const iconMap: Record<Theme, string> = {
    light: '.theme-icon-light',
    dark: '.theme-icon-dark',
    system: '.theme-icon-system',
  };
  toggle.querySelector(iconMap[theme])?.classList.remove('hidden');
}

function initTheme() {
  const stored = getStoredTheme();
  applyTheme(stored);

  const toggle = document.getElementById('themeToggle');
  if (!toggle) return;

  const themes: Theme[] = ['light', 'dark', 'system'];
  let currentIndex = Math.max(0, themes.indexOf(stored));

  const cycleTheme = () => {
    currentIndex = (currentIndex + 1) % themes.length;
    applyTheme(themes[currentIndex]);
  };

  toggle.addEventListener('click', cycleTheme);
  toggle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      cycleTheme();
    }
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getStoredTheme() === 'system') applyTheme('system');
  });
}

interface ToolState {
  files: File[];
  pdfDoc: any;
  pageCount: number;
  currentPage: number;
  thumbUrls: string[];
  signController?: SignController | null;
  organizeController?: OrganizeController | null;
  resultNote?: string;
}

interface ToolCallbacks {
  onProcessComplete?: (result: Uint8Array | Blob, filename: string) => void;
}

class ToolRunner {
  config: ToolConfig;
  state: ToolState;
  callbacks: ToolCallbacks;
  container: HTMLElement;
  pdfLib: any = null;
  pdfjs: any = null;
  previewObserver: IntersectionObserver | null = null;
  previewRenderGen = 0;
  onKeyDown: ((e: KeyboardEvent) => void) | null = null;

  constructor(config: ToolConfig, container: HTMLElement, callbacks: ToolCallbacks = {}) {
    this.config = config;
    this.container = container;
    this.callbacks = callbacks;
    this.state = { files: [], pdfDoc: null, pageCount: 0, currentPage: 1, thumbUrls: [] };
  }

  async init() {
    this.render();
    this.bindEvents();
    await this.loadDeps();
  }

  async loadDeps() {
    const loaders: Promise<void>[] = [];
    if (this.config.needsPdfLib !== false) {
      loaders.push(
        import('pdf-lib').then(m => {
          this.pdfLib = m;
        })
      );
    }
    if (this.config.needsPdfjs !== false) {
      loaders.push(
        (async () => {
          await import('./pdf-shim.js');
          this.pdfjs = await import('pdfjs-dist');
          const { default: workerUrl } = await import('./pdf-worker?worker&url');
          this.pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        })()
      );
    }
    await Promise.all(loaders);
  }

  render() {
    this.container.innerHTML = this.getTemplate();
    this.container.querySelectorAll('[data-i18n]').forEach(el => {
      const k = el.getAttribute('data-i18n');
      if (k) el.textContent = t(k);
    });
    renderIcons();
  }

  getTemplate() {
    return `
      <div class="tool-container" data-tool="${this.config.id}">
        <div class="tool-header"><button class="back-btn" aria-label="${t('back')}" title="${t('back')}"><i data-lucide="arrow-left"></i></button><div class="tool-title"><i data-lucide="${this.config.icon}"></i><h1 data-i18n="tools:${this.config.id}.name">${this.config.name}</h1></div></div>
        <p class="tool-subtitle" data-i18n="tools:${this.config.id}.subtitle">${this.config.subtitle}</p>
        <div class="upload-section" id="uploadSection"><div class="drop-zone" id="dropZone"><input type="file" id="fileInput" accept="${this.config.accept}" ${this.config.multiple ? 'multiple' : ''} hidden><i data-lucide="upload" class="drop-icon"></i><p data-i18n="dropFilesHere">${t('dropFilesHere')}</p><p class="file-types">${this.config.accept}</p><button type="button" class="btn btn-primary browse-btn" data-i18n="browseFiles">${t('browseFiles')}</button></div></div>
        <div class="files-section hidden" id="filesSection"><div class="files-list" id="filesList"></div><div class="file-actions"><button type="button" class="btn btn-secondary clear-btn" data-i18n="clearFiles">${t('clearFiles')}</button><button type="button" class="btn btn-primary process-btn" id="processBtn" disabled data-i18n="tools:${this.config.id}.processBtn">${t('process')}</button></div><div class="result-banner hidden" id="resultBanner" role="status"></div></div>
        <div class="options-section hidden" id="optionsSection"></div>
        <div class="custom-section hidden" id="toolCustomSection"></div>
        <div class="preview-section hidden" id="previewSection"></div>
        <div class="loader-modal hidden" id="loaderModal" role="dialog" aria-live="polite"><div class="loader-content"><div class="spinner"></div><p id="loaderText" data-i18n="processing">${t('processing')}</p><progress id="loaderProgress" class="loader-progress" value="0" max="100"></progress></div></div>
        <div class="alert-modal hidden" id="alertModal" role="alertdialog"><div class="alert-content"><p id="alertText"></p><button type="button" class="btn btn-primary alert-ok" data-i18n="ok">${t('ok')}</button></div></div>
      </div>`;
  }

  bindEvents() {
    const us = this.container.querySelector('#uploadSection');
    const dz = this.container.querySelector('#dropZone');
    const fi = this.container.querySelector('#fileInput') as HTMLInputElement | null;
    const bb = this.container.querySelector('.browse-btn');
    const cb = this.container.querySelector('.clear-btn');
    const pb = this.container.querySelector('#processBtn');
    const bkb = this.container.querySelector('.back-btn');
    const am = this.container.querySelector('#alertModal');

    dz?.addEventListener('dragover', e => {
      e.preventDefault();
      us?.classList.add('drag-over');
    });
    dz?.addEventListener('dragleave', () => us?.classList.remove('drag-over'));
    dz?.addEventListener('drop', (e: Event) => {
      const de = e as DragEvent;
      de.preventDefault();
      us?.classList.remove('drag-over');
      void this.handleFiles(de.dataTransfer?.files ?? null);
    });
    bb?.addEventListener('click', () => fi?.click());
    fi?.addEventListener('change', async e => {
      const input = e.target as HTMLInputElement;
      await this.handleFiles(input.files);
      input.value = '';
    });
    cb?.addEventListener('click', () => this.reset());
    pb?.addEventListener('click', () => void this.process());
    bkb?.addEventListener('click', () => window.history.back());

    am?.querySelector('.alert-ok')?.addEventListener('click', () => am.classList.add('hidden'));
    am?.addEventListener('click', e => {
      if (e.target === am) am.classList.add('hidden');
    });
    if (this.onKeyDown) window.removeEventListener('keydown', this.onKeyDown);
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') am?.classList.add('hidden');
    };
    window.addEventListener('keydown', this.onKeyDown);
  }

  async handleFiles(files: FileList | null) {
    if (!files?.length) return;
    const fa = Array.from(files);
    const valid = fa.filter(f => fileMatchesAccept(f, this.config.accept));
    if (!valid.length) {
      this.showAlert(`Unsupported file type. Expected: ${this.config.accept}`);
      return;
    }
    if (valid.length < fa.length) {
      this.showAlert(`Skipped ${fa.length - valid.length} unsupported file(s). Expected: ${this.config.accept}`);
    }
    const prevFirst = this.state.files[0];
    this.state.files = this.config.multiple ? [...this.state.files, ...valid] : [valid[0]];
    this.updateFileDisplay();
    this.show('filesSection');
    if (!this.container.querySelector('#optionsSection .options-grid')) {
      this.renderOptions();
    }
    if (this.state.files[0] !== prevFirst || !this.state.pdfDoc) {
      await this.loadFirstPdf();
    }
  }

  async loadFirstPdf() {
    if (!this.state.files.length || !this.config.accept.includes('pdf')) return;
    this.cleanupPdfDoc();
    this.hide('resultBanner');

    if (this.config.id === 'metadata-pdf' && this.pdfLib) {
      try {
        const ab = await this.state.files[0].arrayBuffer();
        const doc = await this.pdfLib.PDFDocument.load(ab, { ignoreEncryption: true, updateMetadata: false });
        const setVal = (id: string, v: string) => {
          const el = this.container.querySelector(`#opt-${id}`) as HTMLInputElement | null;
          if (el) el.value = v;
        };
        setVal('title', doc.getTitle() || '');
        setVal('author', doc.getAuthor() || '');
        setVal('subject', doc.getSubject() || '');
        setVal('keywords', doc.getKeywords() || '');
        setVal('creator', doc.getCreator() || '');
      } catch (e) {
        console.error('[MoonlightPDF] metadata inspect failed:', e);
        this.showAlert(t('pdfLoadError'));
      }
      return;
    }

    if (this.config.needsPdfjs === false || !this.pdfjs) return;

    try {
      const ab = await this.state.files[0].arrayBuffer();
      const doc = await this.pdfjs.getDocument({ data: ab }).promise;
      this.state.pdfDoc = doc;
      this.state.pageCount = doc.numPages;
      this.state.currentPage = 1;
      this.updatePageOptionBounds();

      if (this.config.id === 'organize-pages') {
        const customEl = this.container.querySelector('#toolCustomSection') as HTMLElement | null;
        if (customEl) {
          this.state.organizeController?.destroy();
          const { mountOrganizeUI } = await import('./organize-ui.js');
          this.state.organizeController = mountOrganizeUI(customEl, doc, keptCount => {
            const pb = this.container.querySelector('#processBtn') as HTMLButtonElement | null;
            if (pb) pb.disabled = keptCount === 0;
          });
          this.show('toolCustomSection');
        }
      }

      if (this.config.showPreview !== false) {
        await this.renderPreview();
      }

      if (this.config.id === 'sign-pdf') {
        const customEl = this.container.querySelector('#toolCustomSection') as HTMLElement | null;
        if (customEl) {
          if (!this.state.signController) {
            const { mountSignUI } = await import('./sign-ui.js');
            this.state.signController = mountSignUI(customEl, {
              getPdfDoc: () => this.state.pdfDoc,
              getPage: () => this.state.currentPage,
            });
          }
          this.show('toolCustomSection');
          await this.state.signController.renderPage(this.state.currentPage);
        }
      }
    } catch (e: any) {
      if (this.config.id === 'unlock-pdf' && e?.name === 'PasswordException') {
        this.showResultBanner('PDF is password-protected. Enter password below and click Unlock PDF.');
        return;
      }
      console.error('[MoonlightPDF] preview failed:', e);
      this.showAlert(e?.name === 'PasswordException' ? 'This PDF is password-protected.' : t('pdfLoadError'));
    }
  }

  updateFileDisplay() {
    const list = this.container.querySelector('#filesList');
    if (!list) return;
    this.state.thumbUrls.forEach(URL.revokeObjectURL);
    this.state.thumbUrls = [];

    const isImageTool = this.config.id === 'image-to-pdf';
    const isSortable = this.config.multiple && (isImageTool || this.config.id === 'merge-pdf');

    if (isSortable) {
      list.innerHTML = this.state.files.map((f, i) => `
        <div class="file-item sortable-item" data-index="${i}">
          <div class="sort-handle" aria-hidden="true">⠿</div>
          <div class="file-info">
            ${isImageTool
              ? `<div class="img-thumb-wrap"><img class="img-thumb" src="${this.state.thumbUrls[i] = URL.createObjectURL(f)}" alt="${escapeHtml(f.name)}"></div>`
              : `<div class="file-icon"><i data-lucide="file-text"></i></div>`}
            <div class="file-details">
              <div class="file-name">${escapeHtml(f.name)}</div>
              <div class="file-size">${this.fmt(f.size)}</div>
            </div>
          </div>
          <div class="sort-controls">
            <button type="button" class="sort-btn move-up" data-index="${i}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
            <span class="sort-num">${i + 1}</span>
            <button type="button" class="sort-btn move-down" data-index="${i}" aria-label="Move down" ${i === this.state.files.length - 1 ? 'disabled' : ''}>↓</button>
          </div>
          <button type="button" class="remove-file" data-index="${i}" aria-label="${t('removeFile')}"><i data-lucide="x"></i></button>
        </div>`).join('');
      this.bindSortEvents(list as HTMLElement);
    } else {
      list.innerHTML = this.state.files.map((f, i) => `
        <div class="file-item" data-index="${i}">
          <div class="file-info">
            <div class="file-icon"><i data-lucide="file-text"></i></div>
            <div class="file-details"><div class="file-name">${escapeHtml(f.name)}</div><div class="file-size">${this.fmt(f.size)}</div></div>
          </div>
          <button type="button" class="remove-file" data-index="${i}" aria-label="${t('removeFile')}"><i data-lucide="x"></i></button>
        </div>`).join('');
    }

    list.querySelectorAll('.remove-file').forEach(btn => btn.addEventListener('click', e => {
      const idx = parseInt((e.currentTarget as HTMLElement).dataset.index!, 10);
      this.removeFileWithAnimation(list as HTMLElement, idx);
    }));

    const pb = this.container.querySelector('#processBtn') as HTMLButtonElement | null;
    if (pb) pb.disabled = this.state.files.length === 0;
    renderIcons();
  }

  removeFileWithAnimation(list: HTMLElement, idx: number) {
    const item = list.querySelector(`.file-item[data-index="${idx}"]`) as HTMLElement | null;
    if (!item || item.dataset.removing) return;
    item.dataset.removing = '1';

    const target = this.state.files[idx];
    const wasFirst = idx === 0;

    item.style.transition = 'transform 0.2s ease, opacity 0.2s ease';
    item.style.transform = 'translateX(-100%)';
    item.style.opacity = '0';

    setTimeout(() => {
      const realIdx = this.state.files.indexOf(target);
      if (realIdx !== -1) this.state.files.splice(realIdx, 1);
      this.updateFileDisplay();
      if (!this.state.files.length) {
        this.cleanupPdfDoc();
        this.state.signController?.destroy();
        this.state.signController = null;
        this.state.organizeController?.destroy();
        this.state.organizeController = null;
        this.hide('filesSection');
        this.hide('resultBanner');
        this.hide('optionsSection');
        this.hide('toolCustomSection');
        this.hide('previewSection');
      } else if (wasFirst && this.config.accept.includes('pdf')) {
        void this.loadFirstPdf();
      }
    }, 200);
  }

  bindSortEvents(list: HTMLElement) {
    let activeDragIdx = -1;
    let currentOverIdx = -1;
    let startY = 0;
    let draggedElement: HTMLElement | null = null;
    let placeholder: HTMLElement | null = null;
    let animFrame: number | null = null;
    let pendingDeltaY = 0;

    const items = () => Array.from(list.querySelectorAll('.sortable-item')) as HTMLElement[];

    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const item = (e.target as HTMLElement).closest('.sortable-item') as HTMLElement | null;
      if (!item) return;

      e.preventDefault();
      activeDragIdx = parseInt(item.dataset.index!, 10);
      currentOverIdx = activeDragIdx;
      draggedElement = item;

      const rect = item.getBoundingClientRect();
      startY = e.clientY;

      item.classList.add('is-dragging');
      item.style.width = `${rect.width}px`;
      item.style.position = 'fixed';
      item.style.top = `${rect.top}px`;
      item.style.left = `${rect.left}px`;
      item.style.zIndex = '1000';
      item.style.transform = 'translateY(0)';
      item.setPointerCapture(e.pointerId);

      placeholder = document.createElement('div');
      placeholder.className = 'sortable-placeholder';
      placeholder.style.height = `${rect.height}px`;
      item.parentNode?.insertBefore(placeholder, item);

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
      animateDrag();
    };

    const animateDrag = () => {
      if (!draggedElement || activeDragIdx === -1) return;
      draggedElement.style.transform = `translateY(${pendingDeltaY}px)`;
      animFrame = requestAnimationFrame(animateDrag);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!draggedElement || activeDragIdx === -1) return;
      pendingDeltaY = e.clientY - startY;

      const allItems = items().filter(el => el !== draggedElement);
      const cursorY = e.clientY;
      let targetIdx = activeDragIdx;

      for (let i = 0; i < allItems.length; i++) {
        const other = allItems[i];
        const rect = other.getBoundingClientRect();
        const middleY = rect.top + rect.height / 2;
        if (cursorY < middleY) {
          targetIdx = parseInt(other.dataset.index!, 10);
          if (targetIdx > activeDragIdx) targetIdx--;
          break;
        } else if (i === allItems.length - 1) {
          targetIdx = parseInt(other.dataset.index!, 10);
          if (targetIdx < activeDragIdx) targetIdx++;
        }
      }

      targetIdx = Math.max(0, Math.min(this.state.files.length - 1, targetIdx));
      if (targetIdx !== currentOverIdx) {
        currentOverIdx = targetIdx;
        const currentItems = items().filter(el => el !== draggedElement);
        if (placeholder && placeholder.parentNode) {
          if (currentOverIdx >= currentItems.length) {
            list.appendChild(placeholder);
          } else {
            const targetEl = currentItems.find(
              el => parseInt(el.dataset.index!, 10) === (currentOverIdx >= activeDragIdx ? currentOverIdx + 1 : currentOverIdx)
            );
            if (targetEl) list.insertBefore(placeholder, targetEl);
            else list.appendChild(placeholder);
          }
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      if (animFrame) {
        cancelAnimationFrame(animFrame);
        animFrame = null;
      }
      if (!draggedElement || activeDragIdx === -1) return;
      try {
        draggedElement.releasePointerCapture(e.pointerId);
      } catch {}

      const from = activeDragIdx;
      const to = currentOverIdx;

      if (placeholder && placeholder.parentNode) {
        placeholder.parentNode.removeChild(placeholder);
        placeholder = null;
      }

      draggedElement.classList.remove('is-dragging');
      draggedElement.style.position = '';
      draggedElement.style.top = '';
      draggedElement.style.left = '';
      draggedElement.style.width = '';
      draggedElement.style.zIndex = '';
      draggedElement.style.transform = '';
      draggedElement = null;
      activeDragIdx = -1;
      currentOverIdx = -1;
      pendingDeltaY = 0;

      if (from !== to && to >= 0 && to < this.state.files.length) {
        const moved = this.state.files.splice(from, 1)[0];
        this.state.files.splice(to, 0, moved);
      }
      this.updateFileDisplay();
    };

    list.querySelectorAll('.sortable-item').forEach(item => {
      (item as HTMLElement).addEventListener('pointerdown', onPointerDown);
    });

    list.querySelectorAll('.move-up').forEach(btn => btn.addEventListener('click', e => {
      const idx = parseInt((e.currentTarget as HTMLElement).dataset.index!, 10);
      if (idx === 0) return;
      const moved = this.state.files.splice(idx, 1)[0];
      this.state.files.splice(idx - 1, 0, moved);
      this.updateFileDisplay();
    }));

    list.querySelectorAll('.move-down').forEach(btn => btn.addEventListener('click', e => {
      const idx = parseInt((e.currentTarget as HTMLElement).dataset.index!, 10);
      if (idx >= this.state.files.length - 1) return;
      const moved = this.state.files.splice(idx, 1)[0];
      this.state.files.splice(idx + 1, 0, moved);
      this.updateFileDisplay();
    }));
  }

  async renderPreview() {
    const s = this.container.querySelector('#previewSection');
    const doc = this.state.pdfDoc;
    if (!s || !doc) return;

    this.previewObserver?.disconnect();
    const gen = ++this.previewRenderGen;
    s.innerHTML = '<div class="page-thumbnails" id="pageThumbnails"></div>';
    this.show('previewSection');

    const grid = s.querySelector('#pageThumbnails')!;
    grid.innerHTML = Array.from({ length: this.state.pageCount }, (_, i) => {
      const p = i + 1;
      return `<div class="page-thumbnail${p === this.state.currentPage ? ' active' : ''}" data-page="${p}" role="button" tabindex="0" aria-label="Page ${p}"></div>`;
    }).join('');

    const selectPage = (p: number) => {
      this.state.currentPage = p;
      grid.querySelectorAll('.page-thumbnail').forEach(el => {
        el.classList.toggle('active', Number((el as HTMLElement).dataset.page) === p);
      });
      const pageInput = this.container.querySelector('#opt-page') as HTMLInputElement | null;
      if (pageInput) {
        pageInput.value = String(p);
        const out = pageInput.parentElement?.querySelector('output');
        if (out) out.textContent = String(p);
      }
      void this.state.signController?.renderPage(p);
    };

    grid.querySelectorAll('.page-thumbnail').forEach(slot => {
      const p = Number((slot as HTMLElement).dataset.page);
      slot.addEventListener('click', () => selectPage(p));
      slot.addEventListener('keydown', (e: Event) => {
        const ke = e as KeyboardEvent;
        if (ke.key === 'Enter' || ke.key === ' ') {
          ke.preventDefault();
          selectPage(p);
        }
      });
    });

    this.previewObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const slot = entry.target as HTMLElement;
        this.previewObserver?.unobserve(slot);
        if (gen !== this.previewRenderGen) continue;
        const pageNum = Number(slot.dataset.page);
        doc.getPage(pageNum).then(async (page: any) => {
          if (gen !== this.previewRenderGen) return;
          const viewport = page.getViewport({ scale: 0.6 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          if (ctx) await page.render({ canvasContext: ctx, viewport }).promise;
          if (gen !== this.previewRenderGen) return;
          slot.appendChild(canvas);
        }).catch(() => {});
      }
    }, { rootMargin: '200px' });

    grid.querySelectorAll('.page-thumbnail').forEach(slot => this.previewObserver?.observe(slot));
  }

  renderOptions() {
    const s = this.container.querySelector('#optionsSection');
    if (!s || !this.config.options?.length) return;
    s.innerHTML = `<h3 data-i18n="options">${t('options')}</h3><div class="options-grid">${this.config.options.map(o => this.renderOpt(o)).join('')}</div>`;
    s.querySelectorAll('.option-range input[type="range"]').forEach(input => {
      input.addEventListener('input', () => {
        const el = input as HTMLInputElement;
        const out = el.parentElement?.querySelector('output');
        if (out) out.textContent = el.value;
        if (el.id === 'opt-page') {
          const p = Number(el.value) || 1;
          this.state.currentPage = p;
          this.container.querySelectorAll('.page-thumbnail').forEach(slot => {
            slot.classList.toggle('active', Number((slot as HTMLElement).dataset.page) === p);
          });
          void this.state.signController?.renderPage(p);
        }
      });
    });
    this.show('optionsSection');
    this.updatePageOptionBounds();
  }

  updatePageOptionBounds() {
    const pageInput = this.container.querySelector('#opt-page') as HTMLInputElement | null;
    if (!pageInput) return;
    const max = Math.max(1, this.state.pageCount);
    pageInput.max = String(max);
    const val = Math.max(1, Math.min(Number(pageInput.value) || 1, max));
    pageInput.value = String(val);
    const out = pageInput.parentElement?.querySelector('output');
    if (out) out.textContent = String(val);
  }

  renderOpt(o: ToolOption) {
    const id = `opt-${o.id}`;
    const key = `tools:${this.config.id}.options.${o.id}`;
    switch (o.type) {
      case 'checkbox': return `<label class="option-checkbox"><input type="checkbox" id="${id}" ${o.default ? 'checked' : ''}><span data-i18n="${key}">${o.label}</span></label>`;
      case 'select': return `<label class="option-select"><span data-i18n="${key}">${o.label}</span><select id="${id}">${o.options?.map(x => `<option value="${x.value}" ${x.value === o.default ? 'selected' : ''}>${x.label}</option>`).join('')}</select></label>`;
      case 'range': return `<label class="option-range"><span data-i18n="${key}">${o.label}</span><input type="range" id="${id}" min="${o.min}" max="${o.max}" step="${o.step || 1}" value="${o.default}"><output>${o.default}</output></label>`;
      case 'password': return `<label class="option-password"><span data-i18n="${key}">${o.label}</span><input type="password" id="${id}" value="${o.default || ''}"></label>`;
      default: return `<label class="option-text"><span data-i18n="${key}">${o.label}</span><input type="text" id="${id}" value="${o.default || ''}"></label>`;
    }
  }

  getOpts() {
    const r: Record<string, any> = {};
    this.config.options?.forEach(o => {
      const e = this.container.querySelector(`#opt-${o.id}`) as HTMLInputElement | HTMLSelectElement | null;
      if (e) r[o.id] = e instanceof HTMLInputElement && e.type === 'checkbox' ? e.checked : e.value;
    });
    return r;
  }

  async process() {
    this.state.resultNote = '';
    this.hide('resultBanner');
    this.showLoader(t('processing'));
    try {
      const opts = this.getOpts();
      const r = await this.execute(opts);
      if (this.state.resultNote) this.showResultBanner(this.state.resultNote);
      this.callbacks.onProcessComplete?.(r, this.outName(opts));
    } catch (e) {
      console.error('[MoonlightPDF] process failed:', e);
      this.showAlert(e instanceof Error ? e.message : String(e));
    } finally {
      this.hideLoader();
    }
  }

  async execute(opts = this.getOpts()): Promise<Uint8Array | Blob> {
    if (!this.config.execute) throw new Error('No execute function');
    const ctx: ToolCtx = {
      pdfLib: this.pdfLib,
      pdfjs: this.pdfjs,
      onProgress: (pct: number, text?: string) => this.updateProgress(pct, text),
    };
    return await this.config.execute(this.state, opts, ctx);
  }

  outName(opts = this.getOpts()) {
    if (this.config.outputName) return this.config.outputName(this.state.files, this.config, opts);
    const b = this.state.files[0]?.name.replace(/\.pdf$/i, '') || 'output';
    return `${b}-${this.config.id}.pdf`;
  }

  showLoader(txt: string) {
    const m = this.container.querySelector('#loaderModal');
    const tEl = this.container.querySelector('#loaderText');
    const pEl = this.container.querySelector('#loaderProgress') as HTMLProgressElement | null;
    if (pEl) pEl.value = 0;
    if (m && tEl) { tEl.textContent = txt; m.classList.remove('hidden'); }
  }
  updateProgress(pct: number, txt?: string) {
    const pEl = this.container.querySelector('#loaderProgress') as HTMLProgressElement | null;
    if (pEl) pEl.value = Math.max(0, Math.min(100, pct));
    if (txt) {
      const tEl = this.container.querySelector('#loaderText');
      if (tEl) tEl.textContent = txt;
    }
  }
  hideLoader() { this.container.querySelector('#loaderModal')?.classList.add('hidden'); }
  showAlert(msg: string) { const m = this.container.querySelector('#alertModal'), tEl = this.container.querySelector('#alertText'); if (m && tEl) { tEl.textContent = msg; m.classList.remove('hidden'); } }
  showResultBanner(msg: string) { const b = this.container.querySelector('#resultBanner'); if (b) { b.textContent = msg; b.classList.remove('hidden'); } }
  show(id: string) { this.container.querySelector(`#${id}`)?.classList.remove('hidden'); }
  hide(id: string) { this.container.querySelector(`#${id}`)?.classList.add('hidden'); }
  fmt(b: number) { return fmtBytes(b); }

  cleanupPdfDoc() {
    this.previewObserver?.disconnect();
    this.previewObserver = null;
    this.previewRenderGen++;
    if (this.state.pdfDoc) {
      try { this.state.pdfDoc.destroy?.(); } catch {}
      this.state.pdfDoc = null;
    }
    this.state.pageCount = 0;
  }

  cleanupResources() {
    this.cleanupPdfDoc();
    this.state.signController?.destroy();
    this.state.signController = null;
    this.state.organizeController?.destroy();
    this.state.organizeController = null;
    this.state.thumbUrls.forEach(URL.revokeObjectURL);
    this.state.thumbUrls = [];
    if (this.onKeyDown) {
      window.removeEventListener('keydown', this.onKeyDown);
      this.onKeyDown = null;
    }
  }

  reset() {
    this.cleanupResources();
    this.state = { files: [], pdfDoc: null, pageCount: 0, currentPage: 1, thumbUrls: [] };
    this.render();
    this.bindEvents();
  }
  destroy() {
    this.cleanupResources();
    this.container.innerHTML = '';
  }
}

let currentRunner: ToolRunner | null = null;

async function renderTool(config: ToolConfig) {
  const container = document.getElementById('app');
  if (!container) return;
  if (currentRunner) { currentRunner.destroy(); currentRunner = null; }
  currentRunner = new ToolRunner(config, container, {
    onProcessComplete: (result, filename) => download(result, filename),
  });
  await currentRunner.init();
}

async function renderHomepage() {
  const container = document.getElementById('app');
  if (!container) return;
  if (currentRunner) { currentRunner.destroy(); currentRunner = null; }
  container.innerHTML = `
    <div class="homepage">
      <h1 class="homepage-title" data-i18n="homepage.title">MoonlightPDF</h1>
      <p class="homepage-subtitle" data-i18n="homepage.subtitle">Privacy-first PDF toolkit that runs entirely in your browser</p>
      ${categories.map(category => `
        <section class="category-section">
          <h2 class="category-title">${category.name}</h2>
          <div class="tool-grid">
            ${category.tools.map(tool => `
              <a href="#/${tool.id}" class="tool-card${tool.disabled ? ' is-disabled' : ''}" data-tool-id="${tool.id}" ${tool.disabled ? 'aria-disabled="true" tabindex="-1"' : ''}>
                <div class="tool-card-icon"><i data-lucide="${tool.icon}"></i></div>
                <div class="tool-card-content">
                  <span class="tool-name" data-i18n="tools:${tool.id}.name">${tool.name}</span>
                  <span class="tool-subtitle" data-i18n="tools:${tool.id}.subtitle">${tool.subtitle}</span>
                </div>
              </a>
            `).join('')}
          </div>
        </section>
      `).join('')}
    </div>
  `;
  container.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  renderIcons();
}

async function handleRoute() {
  const hash = window.location.hash.slice(1) || '/';
  const toolMatch = hash.match(/^\/([a-z0-9-]+)$/);
  if (toolMatch) {
    const config = getToolConfig(toolMatch[1]);
    if (config && !config.disabled) {
      await renderTool(config);
      return;
    }
  }
  await renderHomepage();
}

async function init() {
  await initI18n();
  applyTranslations();
  renderIcons();
  initTheme();

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  window.addEventListener('hashchange', () => { void handleRoute(); });
  await handleRoute();
  console.log('MoonlightPDF ready');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { void init(); });
} else {
  void init();
}
