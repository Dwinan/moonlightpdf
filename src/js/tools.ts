import type { SignController } from './sign-ui.js';
import type { OrganizeController } from './organize-ui.js';
import {
  fmtBytes,
  hexToRgb,
  imageFileToPngBytes,
  parsePageRanges,
  sanitizeWinAnsi,
} from './utils.js';

export interface ToolOption {
  id: string;
  type: 'checkbox' | 'select' | 'text' | 'password' | 'range';
  label: string;
  default?: string | boolean | number;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
}

export interface ToolCtx {
  pdfLib: any;
  pdfjs: any;
  onProgress: (pct: number, text?: string) => void;
}

export interface ToolConfig {
  id: string;
  name: string;
  icon: string;
  subtitle: string;
  accept: string;
  multiple: boolean;
  disabled?: boolean;
  needsPdfLib?: boolean;
  needsPdfjs?: boolean;
  showPreview?: boolean;
  options?: ToolOption[];
  execute?: (state: any, options: any, ctx: ToolCtx) => Promise<Uint8Array | Blob>;
  outputName?: (files: File[], config: ToolConfig, opts?: Record<string, any>) => string;
}

export interface ToolCategory {
  name: string;
  tools: ToolConfig[];
}

export const categories: ToolCategory[] = [
  {
    name: 'Organize & Edit',
    tools: [
      {
        id: 'merge-pdf', name: 'Merge PDF', icon: 'merge', subtitle: 'Combine multiple PDFs',
        accept: 'application/pdf', multiple: true, needsPdfjs: false, showPreview: false,
        outputName: (f) => `merged-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, _o, ctx) => {
          const { PDFDocument } = ctx.pdfLib;
          const mergedDoc = await PDFDocument.create();
          for (let i = 0; i < s.files.length; i++) {
            const doc = await PDFDocument.load(await s.files[i].arrayBuffer());
            const pages = await mergedDoc.copyPages(doc, doc.getPageIndices());
            pages.forEach((p: any) => mergedDoc.addPage(p));
            ctx.onProgress(((i + 1) / s.files.length) * 100);
          }
          return await mergedDoc.save();
        },
      },
      {
        id: 'split-pdf', name: 'Split PDF', icon: 'scissors', subtitle: 'Split PDF into parts',
        accept: 'application/pdf', multiple: false,
        options: [
          { id: 'mode', type: 'select', label: 'Split mode', default: 'all', options: [{ value: 'all', label: 'Every page' }, { value: 'range', label: 'Page range' }, { value: 'single', label: 'Single page' }] },
          { id: 'range', type: 'text', label: 'Page range (e.g. 1-3,5)', default: '' },
        ],
        outputName: (f, _c, o) => {
          const base = f[0]?.name?.replace(/\.pdf$/i, '') || 'output';
          return o?.mode === 'single' ? `page-${base}.pdf` : `split-${base}.zip`;
        },
        execute: async (s, o, ctx) => {
          const { PDFDocument } = ctx.pdfLib;
          const doc = await PDFDocument.load(await s.files[0].arrayBuffer());
          const pageCount = doc.getPageCount();

          if (o.mode === 'single') {
            const raw = String(o.range || '1').trim();
            if (!/^\d+$/.test(raw)) throw new Error(`Invalid page number "${o.range}".`);
            const p = Number(raw);
            if (p < 1 || p > pageCount) throw new Error(`Page ${p} out of range (1-${pageCount})`);
            const nd = await PDFDocument.create();
            const [cp] = await nd.copyPages(doc, [p - 1]);
            nd.addPage(cp);
            ctx.onProgress(100);
            return await nd.save();
          }

          const JSZip = (await import('jszip')).default;
          const zip = new JSZip();
          const pages = o.mode === 'range'
            ? parsePageRanges(String(o.range || ''), pageCount)
            : Array.from({ length: pageCount }, (_, i) => i + 1);

          for (let i = 0; i < pages.length; i++) {
            const p = pages[i];
            const nd = await PDFDocument.create();
            const [cp] = await nd.copyPages(doc, [p - 1]);
            nd.addPage(cp);
            zip.file(`page-${p}.pdf`, await nd.save());
            ctx.onProgress(((i + 1) / pages.length) * 100);
          }
          return await zip.generateAsync({ type: 'uint8array' });
        },
      },
      {
        id: 'organize-pages', name: 'Organize Pages', icon: 'layout-grid', subtitle: 'Reorder, rotate, delete pages',
        accept: 'application/pdf', multiple: false, showPreview: false,
        outputName: (f) => `organized-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, _o, ctx) => {
          const ctrl = s.organizeController as OrganizeController | null;
          if (!ctrl) throw new Error('Page organizer is not ready');
          const plan = ctrl.getPlan();
          if (!plan.length) throw new Error('Keep at least one page');
          const { PDFDocument, degrees } = ctx.pdfLib;
          const srcDoc = await PDFDocument.load(await s.files[0].arrayBuffer());
          const outDoc = await PDFDocument.create();
          const copied = await outDoc.copyPages(srcDoc, plan.map(p => p.index));
          copied.forEach((page: any, i: number) => {
            if (plan[i].rotation) {
              const cur = page.getRotation().angle;
              page.setRotation(degrees((cur + plan[i].rotation) % 360));
            }
            outDoc.addPage(page);
            ctx.onProgress(((i + 1) / copied.length) * 100);
          });
          return await outDoc.save();
        },
      },
      {
        id: 'rotate-pdf', name: 'Rotate PDF', icon: 'rotate-cw', subtitle: 'Rotate pages',
        accept: 'application/pdf', multiple: false,
        options: [
          { id: 'angle', type: 'select', label: 'Rotation', default: '90', options: [{ value: '90', label: '90° CW' }, { value: '180', label: '180°' }, { value: '270', label: '90° CCW' }] },
          { id: 'pages', type: 'select', label: 'Apply to', default: 'all', options: [{ value: 'all', label: 'All pages' }, { value: 'current', label: 'Current page' }, { value: 'even', label: 'Even pages' }, { value: 'odd', label: 'Odd pages' }] },
        ],
        outputName: (f) => `rotated-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const { PDFDocument, degrees } = ctx.pdfLib;
          const angle = parseInt(String(o.angle), 10);
          const doc = await PDFDocument.load(await s.files[0].arrayBuffer());
          const pageCount = doc.getPageCount();

          let pageIndices: number[] = [];
          if (o.pages === 'all') pageIndices = Array.from({ length: pageCount }, (_, i) => i);
          else if (o.pages === 'current') pageIndices = [Math.min(s.currentPage || 1, pageCount) - 1];
          else if (o.pages === 'even') pageIndices = Array.from({ length: pageCount }, (_, i) => i).filter(i => (i + 1) % 2 === 0);
          else if (o.pages === 'odd') pageIndices = Array.from({ length: pageCount }, (_, i) => i).filter(i => (i + 1) % 2 === 1);

          for (const i of pageIndices) {
            const page = doc.getPages()[i];
            page.setRotation(degrees((page.getRotation().angle + angle) % 360));
          }
          ctx.onProgress(100);
          return await doc.save();
        },
      },
      {
        id: 'watermark-pdf', name: 'Watermark PDF', icon: 'stamp', subtitle: 'Add text watermark',
        accept: 'application/pdf', multiple: false,
        options: [
          { id: 'text', type: 'text', label: 'Watermark text', default: 'CONFIDENTIAL' },
          { id: 'position', type: 'select', label: 'Position', default: 'diagonal', options: [{ value: 'diagonal', label: 'Diagonal center' }, { value: 'center', label: 'Horizontal center' }, { value: 'bottom', label: 'Bottom center' }] },
          { id: 'opacity', type: 'range', label: 'Opacity (%)', default: 25, min: 10, max: 100, step: 5 },
          { id: 'fontSize', type: 'range', label: 'Font size', default: 48, min: 16, max: 96, step: 4 },
          { id: 'color', type: 'select', label: 'Color', default: '#64748b', options: [{ value: '#64748b', label: 'Gray' }, { value: '#dc2626', label: 'Red' }, { value: '#1d4ed8', label: 'Blue' }, { value: '#0f172a', label: 'Black' }] },
        ],
        outputName: (f) => `watermarked-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const text = sanitizeWinAnsi(String(o.text || '').trim());
          if (!text) throw new Error('Please enter watermark text');
          const { PDFDocument, StandardFonts, degrees, rgb } = ctx.pdfLib;
          const doc = await PDFDocument.load(await s.files[0].arrayBuffer());
          const font = await doc.embedFont(StandardFonts.HelveticaBold);
          const size = Math.max(12, Math.min(120, Number(o.fontSize) || 48));
          const opacity = Math.max(0.05, Math.min(1, (Number(o.opacity) || 25) / 100));
          const [r, g, b] = hexToRgb(String(o.color || '#64748b'));
          const pages = doc.getPages();

          pages.forEach((page: any, i: number) => {
            const w = page.getWidth();
            const h = page.getHeight();
            const tw = font.widthOfTextAtSize(text, size);
            const th = font.heightAtSize(size);

            if (o.position === 'diagonal') {
              const rad = Math.PI / 4;
              const dx = (tw / 2) * Math.cos(rad) - (th / 2) * Math.sin(rad);
              const dy = (tw / 2) * Math.sin(rad) + (th / 2) * Math.cos(rad);
              page.drawText(text, {
                x: w / 2 - dx,
                y: h / 2 - dy,
                size,
                font,
                color: rgb(r, g, b),
                opacity,
                rotate: degrees(45),
              });
            } else {
              const x = Math.max(12, (w - tw) / 2);
              const y = o.position === 'bottom' ? 24 : (h - th) / 2;
              page.drawText(text, { x, y, size, font, color: rgb(r, g, b), opacity });
            }
            ctx.onProgress(((i + 1) / pages.length) * 100);
          });
          return await doc.save();
        },
      },
      {
        id: 'page-numbers', name: 'Page Numbers', icon: 'hash', subtitle: 'Number PDF pages',
        accept: 'application/pdf', multiple: false,
        options: [
          { id: 'format', type: 'select', label: 'Format', default: 'page-of', options: [{ value: 'num', label: '1' }, { value: 'page', label: 'Page 1' }, { value: 'slash', label: '1 / N' }, { value: 'page-of', label: 'Page 1 of N' }] },
          { id: 'position', type: 'select', label: 'Position', default: 'bottom-center', options: [{ value: 'bottom-center', label: 'Bottom center' }, { value: 'bottom-right', label: 'Bottom right' }, { value: 'bottom-left', label: 'Bottom left' }, { value: 'top-center', label: 'Top center' }, { value: 'top-right', label: 'Top right' }] },
          { id: 'startFrom', type: 'text', label: 'Start number', default: '1' },
          { id: 'margin', type: 'range', label: 'Margin', default: 24, min: 12, max: 60, step: 4 },
        ],
        outputName: (f) => `numbered-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const start = parseInt(String(o.startFrom || '1').trim(), 10);
          if (!Number.isFinite(start) || start < 0) throw new Error('Start number must be 0 or greater');
          const { PDFDocument, StandardFonts, rgb } = ctx.pdfLib;
          const doc = await PDFDocument.load(await s.files[0].arrayBuffer());
          const font = await doc.embedFont(StandardFonts.Helvetica);
          const pages = doc.getPages();
          const total = pages.length;
          const margin = Math.max(8, Number(o.margin) || 24);
          const size = 11;

          pages.forEach((page: any, i: number) => {
            const num = start + i;
            const totalDisp = start + total - 1;
            const label = o.format === 'num'
              ? `${num}`
              : o.format === 'page'
                ? `Page ${num}`
                : o.format === 'slash'
                  ? `${num} / ${totalDisp}`
                  : `Page ${num} of ${totalDisp}`;
            const w = page.getWidth();
            const h = page.getHeight();
            const tw = font.widthOfTextAtSize(label, size);
            const pos = String(o.position || 'bottom-center');
            const x = pos.endsWith('left')
              ? margin
              : pos.endsWith('right')
                ? Math.max(margin, w - tw - margin)
                : (w - tw) / 2;
            const y = pos.startsWith('top') ? Math.max(margin, h - margin - size) : margin;
            page.drawText(label, { x, y, size, font, color: rgb(0.2, 0.2, 0.2) });
            ctx.onProgress(((i + 1) / total) * 100);
          });
          return await doc.save();
        },
      },
      {
        id: 'sign-pdf', name: 'Sign PDF', icon: 'pen-tool', subtitle: 'Add signature',
        accept: 'application/pdf', multiple: false,
        options: [
          { id: 'page', type: 'range', label: 'Page', default: 1, min: 1, max: 1 },
        ],
        outputName: (f) => `signed-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const sign = (s.signController as SignController | null)?.getState();
          if (!sign) throw new Error('Signature editor is not ready');
          const { PDFDocument, StandardFonts, rgb } = ctx.pdfLib;
          const doc = await PDFDocument.load(await s.files[0].arrayBuffer());
          const pageNum = Math.max(0, Math.min(Number(o.page) || s.currentPage || 1, doc.getPageCount()) - 1);
          const page = doc.getPages()[pageNum];
          const pageW = page.getWidth();
          const pageH = page.getHeight();
          const targetW = Math.max(24, sign.widthPct * pageW);

          if (sign.mode === 'type') {
            const sigText = sanitizeWinAnsi(sign.text.trim());
            if (!sigText) throw new Error('Please enter signature text');
            const fontKey = StandardFonts[sign.font as keyof typeof StandardFonts] ?? StandardFonts.Helvetica;
            const font = await doc.embedFont(fontKey);
            let size = Math.max(12, Math.min(48, targetW * 0.25));
            const measuredW = font.widthOfTextAtSize(sigText, size);
            if (measuredW > targetW && measuredW > 0) {
              size = Math.max(8, size * (targetW / measuredW));
            }
            const drawW = font.widthOfTextAtSize(sigText, size);
            const drawH = font.heightAtSize(size);
            const x = Math.max(0, Math.min(sign.xPct * pageW, Math.max(0, pageW - drawW)));
            const y = Math.max(0, Math.min(pageH - sign.yPct * pageH - drawH, Math.max(0, pageH - drawH)));
            const [r, g, b] = hexToRgb(sign.color);
            page.drawText(sigText, { x, y, size, font, color: rgb(r, g, b) });
          } else {
            let img;
            if (sign.mode === 'draw') {
              const png = await sign.getDrawPng();
              if (!png) throw new Error('Please draw a signature first');
              img = await doc.embedPng(png);
            } else {
              if (!sign.uploadFile) throw new Error('Please upload a signature image');
              const buf = await sign.uploadFile.arrayBuffer();
              try { img = await doc.embedPng(buf); }
              catch {
                try { img = await doc.embedJpg(buf); }
                catch { img = await doc.embedPng(await imageFileToPngBytes(sign.uploadFile)); }
              }
            }
            const drawH = targetW * (img.height / Math.max(1, img.width));
            const x = Math.max(0, Math.min(sign.xPct * pageW, Math.max(0, pageW - targetW)));
            const y = Math.max(0, Math.min(pageH - sign.yPct * pageH - drawH, Math.max(0, pageH - drawH)));
            page.drawImage(img, { x, y, width: targetW, height: drawH });
          }

          ctx.onProgress(100);
          return await doc.save();
        },
      },
    ],
  },
  {
    name: 'Convert & OCR',
    tools: [
      {
        id: 'image-to-pdf', name: 'Images to PDF', icon: 'image', subtitle: 'Convert images',
        accept: 'image/*', multiple: true, needsPdfjs: false, showPreview: false,
        options: [
          { id: 'pageSize', type: 'select', label: 'Page size', default: 'auto', options: [{ value: 'auto', label: 'Auto (fit image)' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }] },
          { id: 'margin', type: 'range', label: 'Margin', default: 0, min: 0, max: 50, step: 5 },
        ],
        outputName: () => `images-to-pdf.pdf`,
        execute: async (s, o, ctx) => {
          const { PDFDocument } = ctx.pdfLib;
          const doc = await PDFDocument.create();
          const margin = Math.max(0, Number(o.margin) || 0);
          const pageSizes: Record<string, [number, number]> = {
            a4: [595.28, 841.89],
            letter: [612, 792],
          };

          for (let i = 0; i < s.files.length; i++) {
            const f = s.files[i];
            const buf = await f.arrayBuffer();
            let img;
            try { img = await doc.embedPng(buf); }
            catch {
              try { img = await doc.embedJpg(buf); }
              catch { img = await doc.embedPng(await imageFileToPngBytes(f)); }
            }
            const fixed = pageSizes[String(o.pageSize)];
            if (!fixed) {
              const page = doc.addPage([img.width + margin * 2, img.height + margin * 2]);
              page.drawImage(img, { x: margin, y: margin, width: img.width, height: img.height });
            } else {
              const [pw, ph] = fixed;
              const page = doc.addPage([pw, ph]);
              const availW = Math.max(1, pw - margin * 2);
              const availH = Math.max(1, ph - margin * 2);
              const scale = Math.min(availW / img.width, availH / img.height);
              const w = img.width * scale;
              const h = img.height * scale;
              page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
            }
            ctx.onProgress(((i + 1) / s.files.length) * 100);
          }
          return await doc.save();
        },
      },
      {
        id: 'pdf-to-images', name: 'PDF to Images', icon: 'image-plus', subtitle: 'Extract images',
        accept: 'application/pdf', multiple: true, needsPdfLib: false,
        options: [
          { id: 'format', type: 'select', label: 'Format', default: 'png', options: [{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }, { value: 'webp', label: 'WebP' }] },
          { id: 'dpi', type: 'select', label: 'DPI', default: '150', options: [{ value: '72', label: '72' }, { value: '150', label: '150' }, { value: '300', label: '300' }] },
        ],
        outputName: () => `pdf-to-images.zip`,
        execute: async (s, o, ctx) => {
          const JSZip = (await import('jszip')).default;
          const zip = new JSZip();
          const scale = parseInt(String(o.dpi), 10) / 72;

          for (let fi = 0; fi < s.files.length; fi++) {
            const f = s.files[fi];
            const doc = await ctx.pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
            try {
              for (let i = 1; i <= doc.numPages; i++) {
                const page = await doc.getPage(i);
                const vp = page.getViewport({ scale });
                const canvas = document.createElement('canvas');
                canvas.width = vp.width;
                canvas.height = vp.height;
                await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;

                const blob = await new Promise<Blob>((resolve, reject) =>
                  canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Failed to encode image'))), `image/${o.format}`, o.format === 'jpeg' ? 0.9 : 1)
                );
                canvas.width = 0;
                canvas.height = 0;
                zip.file(`${f.name.replace(/\.pdf$/i, '')}-page-${i}.${o.format}`, blob);
                ctx.onProgress(((fi + i / doc.numPages) / s.files.length) * 100);
                await new Promise(r => setTimeout(r, 0));
              }
            } finally {
              await doc.destroy();
            }
          }
          return await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
        },
      },
      {
        id: 'pdf-to-text', name: 'PDF to Text', icon: 'file-type', subtitle: 'Extract text or Markdown',
        accept: 'application/pdf', multiple: false, needsPdfLib: false,
        options: [
          { id: 'format', type: 'select', label: 'Output format', default: 'txt', options: [{ value: 'txt', label: 'Plain Text (.txt)' }, { value: 'md', label: 'Markdown (.md)' }] },
          { id: 'includePageHeaders', type: 'checkbox', label: 'Include page headers', default: true },
        ],
        outputName: (f, _c, o) => `${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.${o?.format === 'md' ? 'md' : 'txt'}`,
        execute: async (s, o, ctx) => {
          const doc = await ctx.pdfjs.getDocument({ data: await s.files[0].arrayBuffer() }).promise;
          const chunks: string[] = [];
          try {
            for (let i = 1; i <= doc.numPages; i++) {
              const page = await doc.getPage(i);
              const content = await page.getTextContent();
              const lines: string[] = [];
              let currentLine: string[] = [];
              let lastY: number | null = null;

              for (const item of content.items as any[]) {
                if (!('str' in item)) continue;
                const y: number | null = Array.isArray(item.transform) ? Math.round(item.transform[5]) : lastY;
                if (lastY !== null && y !== null && Math.abs(y - lastY) > 4 && currentLine.length) {
                  lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
                  currentLine = [];
                }
                if (item.str) currentLine.push(item.str);
                if (item.hasEOL && currentLine.length) {
                  lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
                  currentLine = [];
                  lastY = null;
                } else {
                  lastY = y;
                }
              }
              if (currentLine.length) lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());

              const body = lines.filter(Boolean).join('\n');
              if (o.format === 'md') {
                chunks.push(o.includePageHeaders ? `## Page ${i}\n\n${body}` : body);
              } else {
                chunks.push(o.includePageHeaders ? `--- Page ${i} ---\n${body}` : body);
              }
              ctx.onProgress((i / doc.numPages) * 100);
            }
          } finally {
            await doc.destroy();
          }
          const sep = o.format === 'md' && o.includePageHeaders ? '\n\n---\n\n' : '\n\n';
          return new Blob([chunks.join(sep)], {
            type: o.format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
          });
        },
      },
      {
        id: 'ocr-pdf', name: 'OCR PDF', icon: 'scan', subtitle: 'Make searchable',
        accept: 'application/pdf', multiple: false,
        options: [
          { id: 'lang', type: 'select', label: 'Language', default: 'eng', options: [{ value: 'eng', label: 'English' }, { value: 'ind', label: 'Indonesian' }, { value: 'fra', label: 'French' }, { value: 'deu', label: 'German' }, { value: 'spa', label: 'Spanish' }] },
        ],
        outputName: (f) => `ocr-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const { createWorker } = await import('tesseract.js');
          const { PDFDocument, StandardFonts, rgb } = ctx.pdfLib;
          const buf = await s.files[0].arrayBuffer();
          const doc = await PDFDocument.load(buf);
          const font = await doc.embedFont(StandardFonts.Helvetica);
          const src = await ctx.pdfjs.getDocument({ data: buf.slice(0) }).promise;
          let activePageIdx = 0;
          const total = doc.getPageCount();
          const worker = await createWorker(String(o.lang || 'eng'), undefined, {
            logger: (m: any) => {
              if (m?.status === 'recognizing text' && typeof m.progress === 'number') {
                ctx.onProgress(
                  ((activePageIdx + m.progress) / Math.max(1, total)) * 100,
                  `OCR page ${activePageIdx + 1}/${total}...`
                );
              }
            },
          });
          try {
            for (let i = 0; i < total; i++) {
              activePageIdx = i;
              ctx.onProgress((i / Math.max(1, total)) * 100, `OCR page ${i + 1}/${total}...`);
              const page = await src.getPage(i + 1);
              const vp = page.getViewport({ scale: 2 });
              const canvas = document.createElement('canvas');
              canvas.width = vp.width;
              canvas.height = vp.height;
              await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
              const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
              const canvasW = canvas.width;
              const canvasH = canvas.height;
              canvas.width = 0;
              canvas.height = 0;

              const p = doc.getPages()[i];
              const pageW = p.getWidth();
              const pageH = p.getHeight();
              const scaleX = pageW / Math.max(1, canvasW);
              const scaleY = pageH / Math.max(1, canvasH);

              let wordCount = 0;
              for (const block of data.blocks ?? []) {
                for (const para of block.paragraphs ?? []) {
                  for (const line of para.lines ?? []) {
                    for (const w of line.words ?? []) {
                      const wordText = sanitizeWinAnsi((w.text || '').trim());
                      if (!wordText) continue;
                      const boxW = Math.max(1, (w.bbox.x1 - w.bbox.x0) * scaleX);
                      const boxH = Math.max(4, (w.bbox.y1 - w.bbox.y0) * scaleY);
                      const x = Math.max(0, w.bbox.x0 * scaleX);
                      const y = Math.max(0, pageH - w.bbox.y1 * scaleY);
                      let size = Math.max(4, Math.min(72, boxH * 0.85));
                      const measured = font.widthOfTextAtSize(wordText, size);
                      if (measured > boxW * 1.15 && measured > 0) {
                        size = Math.max(4, size * (boxW / measured));
                      }
                      p.drawText(wordText, { x, y, size, font, color: rgb(0, 0, 0), opacity: 0 });
                      wordCount++;
                    }
                  }
                }
              }

              if (wordCount === 0) {
                const cleaned = sanitizeWinAnsi((data.text || '').trim());
                if (cleaned) {
                  p.drawText(cleaned.slice(0, 3000), { x: 20, y: 20, size: 8, font, color: rgb(0, 0, 0), opacity: 0, lineHeight: 10, maxWidth: pageW - 40 });
                }
              }
              ctx.onProgress(((i + 1) / Math.max(1, total)) * 100);
            }
          } finally {
            await worker.terminate();
            await src.destroy();
          }
          return await doc.save();
        },
      },
    ],
  },
  {
    name: 'Optimize & Secure',
    tools: [
      {
        id: 'compress-pdf', name: 'Compress PDF', icon: 'zap', subtitle: 'Reduce PDF size',
        accept: 'application/pdf', multiple: false,
        options: [
          { id: 'quality', type: 'select', label: 'Quality', default: 'medium', options: [{ value: 'low', label: 'Low (smallest)' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High (largest)' }] },
        ],
        outputName: (f) => `compressed-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const { PDFDocument } = ctx.pdfLib;
          const buf = await s.files[0].arrayBuffer();
          const origBytes = new Uint8Array(buf);
          ctx.onProgress(15, 'Optimizing PDF structure...');

          let lossless: Uint8Array;
          try {
            const { runQpdf } = await import('./qpdf.js');
            lossless = await runQpdf(origBytes, [
              '--object-streams=generate',
              '--recompress-flate',
              '--compression-level=9',
              '/input.pdf',
              '/output.pdf',
            ]);
          } catch {
            const doc = await PDFDocument.load(buf);
            lossless = await doc.save({ useObjectStreams: true, objectsPerTick: 50 });
          }

          let best = lossless.byteLength < origBytes.byteLength ? lossless : origBytes;
          if (o.quality !== 'high') {
            const scale = o.quality === 'low' ? 100 / 72 : 150 / 72;
            const jpegQ = o.quality === 'low' ? 0.5 : 0.72;
            const outDoc = await PDFDocument.create();
            const src = await ctx.pdfjs.getDocument({ data: buf.slice(0) }).promise;
            try {
              for (let i = 1; i <= src.numPages; i++) {
                const page = await src.getPage(i);
                const vp1 = page.getViewport({ scale: 1 });
                const vp = page.getViewport({ scale });
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(vp.width));
                canvas.height = Math.max(1, Math.round(vp.height));
                await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
                const blob = await new Promise<Blob>((resolve, reject) =>
                  canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Failed to encode compressed page'))), 'image/jpeg', jpegQ)
                );
                canvas.width = 0;
                canvas.height = 0;
                const jpg = await outDoc.embedJpg(await blob.arrayBuffer());
                const outPage = outDoc.addPage([vp1.width, vp1.height]);
                outPage.drawImage(jpg, { x: 0, y: 0, width: vp1.width, height: vp1.height });
                ctx.onProgress(25 + (i / src.numPages) * 75);
              }
            } finally {
              await src.destroy();
            }
            const rasterized = await outDoc.save({ useObjectStreams: true, objectsPerTick: 50 });
            if (rasterized.byteLength < best.byteLength) best = rasterized;
          } else {
            ctx.onProgress(100);
          }

          const saved = origBytes.byteLength - best.byteLength;
          const pct = origBytes.byteLength ? Math.round((saved / origBytes.byteLength) * 100) : 0;
          s.resultNote = saved > 0
            ? `${fmtBytes(origBytes.byteLength)} → ${fmtBytes(best.byteLength)} (-${pct}%)`
            : `${fmtBytes(origBytes.byteLength)} (already optimal)`;
          return best;
        },
      },
      {
        id: 'protect-pdf', name: 'Protect PDF', icon: 'lock', subtitle: 'Password protect PDF',
        accept: 'application/pdf', multiple: false, needsPdfLib: false,
        options: [
          { id: 'userPass', type: 'password', label: 'User password', default: '' },
          { id: 'ownerPass', type: 'password', label: 'Owner password (optional)', default: '' },
          { id: 'perms', type: 'checkbox', label: 'Allow printing', default: true },
          { id: 'perms2', type: 'checkbox', label: 'Allow copying', default: true },
        ],
        outputName: (f) => `protected-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const user = String(o.userPass || '');
          const owner = String(o.ownerPass || user);
          if (!user && !owner) throw new Error('Please enter a user or owner password');
          ctx.onProgress(30, 'Encrypting PDF (AES-256)...');
          const { runQpdf } = await import('./qpdf.js');
          const out = await runQpdf(new Uint8Array(await s.files[0].arrayBuffer()), [
            '--encrypt',
            user,
            owner,
            '256',
            `--print=${o.perms ? 'full' : 'none'}`,
            `--extract=${o.perms2 ? 'y' : 'n'}`,
            '--',
            '/input.pdf',
            '/output.pdf',
          ]);
          ctx.onProgress(100);
          return out;
        },
      },
      {
        id: 'unlock-pdf', name: 'Unlock PDF', icon: 'unlock', subtitle: 'Remove password',
        accept: 'application/pdf', multiple: false, needsPdfLib: false,
        options: [
          { id: 'password', type: 'password', label: 'Password', default: '' },
        ],
        outputName: (f) => `unlocked-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          ctx.onProgress(30, 'Decrypting PDF...');
          const { runQpdf } = await import('./qpdf.js');
          const out = await runQpdf(new Uint8Array(await s.files[0].arrayBuffer()), [
            `--password=${o.password || ''}`,
            '--decrypt',
            '/input.pdf',
            '/output.pdf',
          ]);
          ctx.onProgress(100);
          return out;
        },
      },
      {
        id: 'metadata-pdf', name: 'Metadata & Wipe', icon: 'shield', subtitle: 'Edit or strip metadata',
        accept: 'application/pdf', multiple: false, needsPdfjs: false, showPreview: false,
        options: [
          { id: 'wipe', type: 'checkbox', label: 'Strip all metadata & XMP (Privacy Wipe)', default: false },
          { id: 'title', type: 'text', label: 'Title', default: '' },
          { id: 'author', type: 'text', label: 'Author', default: '' },
          { id: 'subject', type: 'text', label: 'Subject', default: '' },
          { id: 'keywords', type: 'text', label: 'Keywords (comma-separated)', default: '' },
          { id: 'creator', type: 'text', label: 'Creator', default: '' },
        ],
        outputName: (f, _c, o) => `${o?.wipe ? 'sanitized' : 'metadata'}-${f[0]?.name?.replace(/\.pdf$/i, '') || 'output'}.pdf`,
        execute: async (s, o, ctx) => {
          const { PDFDocument, PDFName } = ctx.pdfLib;
          const doc = await PDFDocument.load(await s.files[0].arrayBuffer(), { updateMetadata: false });
          if (o.wipe) {
            doc.setTitle('');
            doc.setAuthor('');
            doc.setSubject('');
            doc.setKeywords([]);
            doc.setCreator('');
            doc.setProducer('');
            doc.catalog.delete(PDFName.of('Metadata'));
            s.resultNote = 'All Info fields and XMP metadata stream stripped.';
          } else {
            doc.setTitle(String(o.title || ''));
            doc.setAuthor(String(o.author || ''));
            doc.setSubject(String(o.subject || ''));
            const kw = String(o.keywords || '').split(',').map((x: string) => x.trim()).filter(Boolean);
            doc.setKeywords(kw);
            doc.setCreator(String(o.creator || ''));
            s.resultNote = 'PDF metadata updated.';
          }
          ctx.onProgress(100);
          return await doc.save();
        },
      },
    ],
  },
];

export const allTools = categories.flatMap(c => c.tools);

export function getToolConfig(id: string): ToolConfig | undefined {
  return allTools.find(t => t.id === id);
}
