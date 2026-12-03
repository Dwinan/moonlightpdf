import i18next from 'i18next';

const resources = {
  en: {
    common: {
      back: 'Back',
      ok: 'OK',
      processing: 'Processing...',
      options: 'Options',
      dropFilesHere: 'Drop files here',
      browseFiles: 'Browse Files',
      clearFiles: 'Clear Files',
      pdfLoadError: 'Failed to load PDF. The file may be invalid, corrupted, or password-protected.',
      homepage: {
        title: 'MoonlightPDF',
        subtitle: 'Privacy-first PDF toolkit that runs entirely in your browser'
      },
      nav: { home: 'Home' },
      footer: { copyright: '© 2026 MoonlightPDF. Open source under AGPL-3.0.' },
      removeFile: 'Remove file',
      process: 'Process'
    },
    tools: {
      'merge-pdf': { name: 'Merge PDF', subtitle: 'Combine multiple PDFs', processBtn: 'Merge PDFs', options: {} },
      'split-pdf': { name: 'Split PDF', subtitle: 'Split PDF into parts', processBtn: 'Split PDF', options: { mode: 'Split mode', range: 'Page range (e.g. 1-3,5)' } },
      'organize-pages': { name: 'Organize Pages', subtitle: 'Reorder, rotate, delete pages', processBtn: 'Save PDF', options: {} },
      'compress-pdf': { name: 'Compress PDF', subtitle: 'Reduce PDF size', processBtn: 'Compress PDF', options: { quality: 'Quality' } },
      'protect-pdf': { name: 'Protect PDF', subtitle: 'Password protect PDF', processBtn: 'Protect PDF', options: { userPass: 'User password', ownerPass: 'Owner password (optional)', perms: 'Allow printing', perms2: 'Allow copying' } },
      'unlock-pdf': { name: 'Unlock PDF', subtitle: 'Remove password', processBtn: 'Unlock PDF', options: { password: 'Password' } },
      'rotate-pdf': { name: 'Rotate PDF', subtitle: 'Rotate pages', processBtn: 'Rotate PDF', options: { angle: 'Rotation', pages: 'Apply to' } },
      'watermark-pdf': { name: 'Watermark PDF', subtitle: 'Add text watermark', processBtn: 'Apply Watermark', options: { text: 'Watermark text', position: 'Position', opacity: 'Opacity (%)', fontSize: 'Font size', color: 'Color' } },
      'page-numbers': { name: 'Page Numbers', subtitle: 'Number PDF pages', processBtn: 'Add Page Numbers', options: { format: 'Format', position: 'Position', startFrom: 'Start number', margin: 'Margin' } },
      'sign-pdf': { name: 'Sign PDF', subtitle: 'Add signature', processBtn: 'Sign PDF', options: { page: 'Page' } },
      'ocr-pdf': { name: 'OCR PDF', subtitle: 'Make searchable', processBtn: 'OCR PDF', options: { lang: 'Language' } },
      'image-to-pdf': { name: 'Images to PDF', subtitle: 'Convert images', processBtn: 'Convert to PDF', options: { pageSize: 'Page size', margin: 'Margin' } },
      'pdf-to-images': { name: 'PDF to Images', subtitle: 'Extract images', processBtn: 'Extract Images', options: { format: 'Format', dpi: 'DPI' } },
      'pdf-to-text': { name: 'PDF to Text', subtitle: 'Extract text or Markdown', processBtn: 'Extract Text', options: { format: 'Output format', includePageHeaders: 'Include page headers' } },
      'metadata-pdf': { name: 'Metadata & Wipe', subtitle: 'Edit or strip metadata', processBtn: 'Save Metadata', options: { wipe: 'Strip all metadata & XMP (Privacy Wipe)', title: 'Title', author: 'Author', subject: 'Subject', keywords: 'Keywords (comma-separated)', creator: 'Creator' } }
    }
  }
} as const;

let initialized = false;

export async function initI18n(): Promise<typeof i18next> {
  if (initialized) return i18next;
  await i18next.init({
    lng: 'en', fallbackLng: 'en', ns: ['common', 'tools'], defaultNS: 'common',
    resources,
    interpolation: { escapeValue: false },
  });
  initialized = true;
  return i18next;
}

export function t(key: string, options?: Record<string, unknown>): string {
  return i18next.t(key, options);
}

export function applyTranslations(): void {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key && el instanceof HTMLInputElement) el.placeholder = t(key);
  });
}
