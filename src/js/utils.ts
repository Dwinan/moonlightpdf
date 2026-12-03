export function parsePageRanges(input: string, pageCount: number): number[] {
  const trimmed = input.trim();
  if (!trimmed) throw new Error(`Please enter page range (1-${pageCount})`);
  const seen = new Set<number>();
  const pages: number[] = [];
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const match = token.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error(`Invalid range "${token}". Use e.g. 1-3,5`);
    const a = Number(match[1]);
    const b = match[2] !== undefined ? Number(match[2]) : a;
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    if (start < 1 || end > pageCount) throw new Error(`Range ${token} out of bounds (1-${pageCount})`);
    for (let i = start; i <= end; i++) {
      if (!seen.has(i)) {
        seen.add(i);
        pages.push(i);
      }
    }
  }
  if (!pages.length) throw new Error(`Please enter page range (1-${pageCount})`);
  return pages;
}

export function fileMatchesAccept(file: { type: string; name: string }, accept: string): boolean {
  if (accept === 'application/pdf') {
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  }
  if (accept === 'image/*') {
    return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
  }
  return true;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function sanitizeWinAnsi(text: string): string {
  return text.replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ');
}

export function fmtBytes(b: number): string {
  if (b === 0) return '0 B';
  const k = 1024;
  const s = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(b) / Math.log(k));
  return parseFloat((b / Math.pow(k, i)).toFixed(2)) + ' ' + s[i];
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

export async function imageFileToPngBytes(file: File): Promise<ArrayBuffer> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error(`Unsupported image: ${file.name}`))), 'image/png')
    );
    return await blob.arrayBuffer();
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function download(data: Uint8Array | Blob, name: string, mime = 'application/octet-stream'): void {
  const blob = data instanceof Uint8Array ? new Blob([data as BlobPart], { type: mime }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
