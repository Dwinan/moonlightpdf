import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PDFDocument, PDFName } from 'pdf-lib';
import {
  escapeHtml,
  fileMatchesAccept,
  fmtBytes,
  hexToRgb,
  parsePageRanges,
  sanitizeWinAnsi,
} from '../src/js/utils.ts';

test('parsePageRanges parses valid ranges and rejects invalid ones', () => {
  assert.deepEqual(parsePageRanges('1-3,5', 6), [1, 2, 3, 5]);
  assert.deepEqual(parsePageRanges('5-3, 4', 6), [3, 4, 5]);
  assert.deepEqual(parsePageRanges('2', 2), [2]);
  assert.throws(() => parsePageRanges('', 5));
  assert.throws(() => parsePageRanges('1-3,abc', 5));
  assert.throws(() => parsePageRanges('0-2', 5));
  assert.throws(() => parsePageRanges('1-99', 5));
});

test('fileMatchesAccept validates MIME and extension fallback', () => {
  assert.equal(fileMatchesAccept({ type: 'application/pdf', name: 'a.pdf' }, 'application/pdf'), true);
  assert.equal(fileMatchesAccept({ type: '', name: 'DOC.PDF' }, 'application/pdf'), true);
  assert.equal(fileMatchesAccept({ type: 'image/png', name: 'a.png' }, 'application/pdf'), false);
  assert.equal(fileMatchesAccept({ type: '', name: 'photo.webp' }, 'image/*'), true);
  assert.equal(fileMatchesAccept({ type: 'application/pdf', name: 'a.pdf' }, 'image/*'), false);
});

test('string & formatting helpers', () => {
  assert.equal(escapeHtml('<img src="x" & \'y\'>'), '&lt;img src=&quot;x&quot; &amp; &#39;y&#39;&gt;');
  assert.equal(sanitizeWinAnsi('Hello 世界!\nOK'), 'Hello   !\nOK');
  assert.equal(fmtBytes(0), '0 B');
  assert.equal(fmtBytes(1536), '1.5 KB');
  assert.deepEqual(hexToRgb('#0ea5e9').map(v => Number(v.toFixed(2))), [0.05, 0.65, 0.91]);
});

test('pdf-lib merge, reorder, and metadata wipe roundtrip', async () => {
  const d1 = await PDFDocument.create();
  d1.addPage([200, 200]).drawText('P1');
  d1.setTitle('Secret Title');
  d1.setAuthor('Alice');
  const d2 = await PDFDocument.create();
  d2.addPage([200, 200]).drawText('P2');

  const merged = await PDFDocument.create();
  for (const bytes of [await d1.save(), await d2.save()]) {
    const src = await PDFDocument.load(bytes);
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach(p => merged.addPage(p));
  }
  assert.equal(merged.getPageCount(), 2);

  const wipedBytes = await (() => {
    d1.setTitle('');
    d1.setAuthor('');
    d1.catalog.delete(PDFName.of('Metadata'));
    return d1.save();
  })();
  const reloaded = await PDFDocument.load(wipedBytes, { updateMetadata: false });
  assert.equal(reloaded.getTitle(), '');
  assert.equal(reloaded.getAuthor(), '');
});

test('qpdf-wasm AES-256 encrypt, decrypt, and lossless compress', async () => {
  const require = createRequire(import.meta.url);
  const createQpdf = require('@neslinesli93/qpdf-wasm');
  const wasmPath = path.resolve('node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm');

  async function run(input: Uint8Array, args: string[]): Promise<Uint8Array> {
    const errs: string[] = [];
    const q = await createQpdf({
      locateFile: () => wasmPath,
      noInitialRun: true,
      print: () => {},
      printErr: (l: string) => l && errs.push(l),
    });
    q.FS.writeFile('/input.pdf', input);
    let code = 0;
    try {
      const r = q.callMain(args);
      if (typeof r === 'number') code = r;
    } catch (e: any) {
      if (e?.name === 'ExitStatus') code = e.status;
      else throw e;
    }
    if (code !== 0 && code !== 3) throw new Error(errs.join('\n') || `exit ${code}`);
    const out = new Uint8Array(q.FS.readFile('/output.pdf'));
    q.FS.unlink('/input.pdf');
    q.FS.unlink('/output.pdf');
    return out;
  }

  const doc = await PDFDocument.create();
  doc.addPage([400, 400]).drawText('MoonlightPDF Test');
  const orig = await doc.save();

  const enc = await run(orig, ['--encrypt', 'user123', 'owner456', '256', '--print=none', '--extract=n', '--', '/input.pdf', '/output.pdf']);
  assert.equal(Buffer.from(enc.slice(0, 5)).toString(), '%PDF-');

  await assert.rejects(() => run(enc, ['--password=wrong', '--decrypt', '/input.pdf', '/output.pdf']));

  const dec = await run(enc, ['--password=user123', '--decrypt', '/input.pdf', '/output.pdf']);
  const decDoc = await PDFDocument.load(dec);
  assert.equal(decDoc.getPageCount(), 1);

  const comp = await run(orig, ['--object-streams=generate', '--recompress-flate', '--compression-level=9', '/input.pdf', '/output.pdf']);
  const compDoc = await PDFDocument.load(comp);
  assert.equal(compDoc.getPageCount(), 1);
});
