# MoonlightPDF

A privacy-first PDF toolkit (15 tools) that runs entirely in your browser. Files open and get processed on your own device; nothing is uploaded to a server.

## Tools

### Organize & Edit
| Tool | What it does |
|------|--------------|
| Merge PDF | Combine and reorder multiple PDFs into one file. |
| Split PDF | Break a PDF into separate pages, a page range, or a single page. |
| Organize Pages | Reorder, rotate, or delete individual pages visually. |
| Rotate PDF | Turn all, odd, even, or a single page by 90, 180, or 270 degrees. |
| Watermark PDF | Stamp a configurable diagonal, center, or bottom text watermark. |
| Page Numbers | Add page numbering in multiple formats and positions. |
| Sign PDF | Draw, type, or upload a signature and drag to place it on a page. |

### Convert & OCR
| Tool | What it does |
|------|--------------|
| Images to PDF | Turn and reorder images into a single PDF with page size and margin options. |
| PDF to Images | Render each page to PNG, JPEG, or WebP, delivered as a zip. |
| PDF to Text | Extract page text as plain `.txt` or Markdown `.md`. |
| OCR PDF | Run text recognition and add an invisible selectable text layer. |

### Optimize & Secure
| Tool | What it does |
|------|--------------|
| Compress PDF | Shrink PDFs losslessly with QPDF or rasterize at medium/low quality. |
| Protect PDF | Add AES-256 password protection and print/copy permissions. |
| Unlock PDF | Remove password protection when you know the password. |
| Metadata & Wipe | Edit PDF metadata or strip all Info fields and XMP metadata. |

## How it works

Tools load only the engines they need (`pdf-lib`, `pdf.js`, `qpdf-wasm`, and `tesseract.js`) inside the browser. Your file is read locally into memory, processed client-side, and returned as a download. A lightweight service worker caches static assets for offline reuse and minimal bandwidth on repeat visits.

## Getting started

You need Node.js 20.19 or newer (Node 24+ supported natively for tests).

```bash
npm install
npm run dev
```

### Scripts

| Command | Effect |
|---------|--------|
| `npm run dev` | Start the dev server with hot reload. |
| `npm run build` | Build the production static site into `dist/`. |
| `npm run preview` | Serve the built `dist/` locally to check it. |
| `npm test` | Run unit and WASM integration tests (`node --test`). |

## Deployment

The build output in `dist/` is a plain static site with relative asset paths (`base: './'`) plus cache headers in `vercel.json` and `public/_headers`. It deploys free out-of-the-box on **Cloudflare Pages**, **Vercel**, **Netlify**, or **GitHub Pages**.

One tool needs a network connection on first run per language: OCR (`tesseract.js` fetches language data once and caches it locally). All other 14 tools work fully offline once cached.

## Limitations

- Unlock PDF requires the correct password to decrypt the file.
- Compress PDF medium/low modes rasterize pages to JPEG when lossless QPDF savings are smaller, so text is no longer selectable in those modes.
- OCR PDF uses standard Latin fonts (WinAnsi) for its invisible text layer.
- The interface is English only.

## License

AGPL-3.0.
