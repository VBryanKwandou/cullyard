// Documents and PDFs: read the text so the agent can sort by what a file says,
// and the PDF jobs people actually ask for (merge, keep pages, rotate, number,
// watermark, photos to PDF). Outputs are new files; sources are left alone.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { extOf, TEXTUAL } from './kinds.js';
import { freeOutput } from './workspace.js';

const pdfLib = () => import('pdf-lib');

function stripHtml(html) {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

async function pdfText(abs, maxPages) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(await fs.readFile(abs));
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const meta = await doc.getMetadata().catch(() => null);
    const pages = [];
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      let line = '';
      const out = [];
      for (const it of content.items) {
        line += it.str;
        if (it.hasEOL) { out.push(line); line = ''; } else if (it.str && !it.str.endsWith(' ')) line += ' ';
      }
      if (line) out.push(line);
      pages.push(out.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'));
    }
    return { pageCount: doc.numPages, title: meta?.info?.Title || null, author: meta?.info?.Author || null, pages };
  } finally {
    await doc.destroy();
  }
}

// Plain text of a PDF, Word file, or any text-like file, trimmed to maxChars.
export async function readDocument(abs, { maxChars = 20000, maxPages = 50 } = {}) {
  const ext = extOf(abs);
  let text;
  const info = { ext };
  if (ext === 'pdf') {
    const r = await pdfText(abs, maxPages);
    Object.assign(info, { pageCount: r.pageCount, title: r.title, author: r.author });
    text = r.pages.map((t, i) => `--- page ${i + 1} ---\n${t}`).join('\n');
    if (!r.pages.some((t) => t.length > 20)) info.note = 'almost no text layer: this PDF is probably scanned images';
  } else if (ext === 'docx') {
    const mammoth = (await import('mammoth')).default;
    text = (await mammoth.extractRawText({ path: abs })).value;
  } else if (TEXTUAL.has(ext)) {
    text = (await fs.readFile(abs, 'utf8')).replace(/^﻿/, '');
    if (ext === 'html' || ext === 'xml') text = stripHtml(text);
  } else {
    throw new Error(`cannot read text from .${ext} yet; supported: pdf, docx, and text files (${[...TEXTUAL].slice(0, 8).join(', ')}, ...)`);
  }
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const words = text ? text.split(/\s+/).length : 0;
  return { ...info, words, chars: text.length, truncated: text.length > maxChars, text: text.slice(0, maxChars) };
}

// "1-3,5,8-" against a page count, as zero-based indexes.
export function parsePages(spec, count) {
  if (!spec) return [...Array(count).keys()];
  const out = [];
  for (const part of String(spec).split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new Error(`bad page range "${part}"`);
    const a = Number(m[1] ?? 1);
    const b = m[2] ? Number(m[3] ?? count) : a;
    if (a < 1 || b > count || a > b) throw new Error(`pages ${part} are outside 1-${count}`);
    for (let p = a; p <= b; p++) out.push(p - 1);
  }
  return out;
}

export async function mergePdfs(sources, outDir, name = 'merged') {
  if (sources.length < 2) throw new Error('give at least two PDFs to merge');
  const { PDFDocument } = await pdfLib();
  const merged = await PDFDocument.create();
  for (const src of sources) {
    const doc = await PDFDocument.load(await fs.readFile(src), { ignoreEncryption: true });
    for (const page of await merged.copyPages(doc, doc.getPageIndices())) merged.addPage(page);
  }
  const out = await freeOutput(outDir, safeName(name, 'merged'), 'pdf');
  await fs.writeFile(out, await merged.save());
  return { file: out, pages: merged.getPageCount() };
}

function safeName(name, fallback) {
  return String(name ?? '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60) || fallback;
}

// Keep a page range, rotate, add page numbers and a diagonal watermark, in one pass.
export async function editPdf(src, { pages, rotate, pageNumbers = false, watermark, watermarkOpacity = 0.15 } = {}) {
  if (!pages && !rotate && !pageNumbers && !watermark) throw new Error('nothing to change: give pages, rotate, pageNumbers or watermark');
  const { PDFDocument, StandardFonts, rgb, degrees } = await pdfLib();
  const doc = await PDFDocument.load(await fs.readFile(src), { ignoreEncryption: true });
  const keep = parsePages(pages, doc.getPageCount());
  const out = await PDFDocument.create();
  for (const page of await out.copyPages(doc, keep)) out.addPage(page);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const all = out.getPages();
  all.forEach((page, i) => {
    if (rotate) page.setRotation(degrees((page.getRotation().angle + rotate) % 360));
    const { width, height } = page.getSize();
    if (pageNumbers) {
      const label = `${i + 1} / ${all.length}`;
      page.drawText(label, { x: width / 2 - font.widthOfTextAtSize(label, 9) / 2, y: 18, size: 9, font, color: rgb(0.35, 0.35, 0.35) });
    }
    if (watermark) {
      const size = Math.min(width, height) / Math.max(6, String(watermark).length * 0.55);
      const tw = bold.widthOfTextAtSize(watermark, size);
      page.drawText(watermark, { x: width / 2 - (tw / 2) * 0.7, y: height / 2 - (tw / 2) * 0.7, size, font: bold, color: rgb(0.5, 0.5, 0.5), opacity: watermarkOpacity, rotate: degrees(45) });
    }
  });
  const { dir, name } = path.parse(src);
  const file = await freeOutput(dir, `${name}-edit`, 'pdf');
  await fs.writeFile(file, await out.save());
  return { file, pages: all.length };
}

// Photos or scans into one PDF, one image per page. A4 pages fit the image with a
// margin; "fit" makes each page the size of its image.
export async function imagesToPdf(sources, outDir, name = 'images', pageSize = 'a4') {
  if (!sources.length) throw new Error('give at least one image');
  const sharp = (await import('sharp')).default;
  const { PDFDocument } = await pdfLib();
  const doc = await PDFDocument.create();
  for (const src of sources) {
    const jpg = await sharp(src, { failOn: 'none' }).rotate().resize(2480, 2480, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();
    const img = await doc.embedJpg(jpg);
    if (pageSize === 'fit') {
      const w = img.width * 0.75;
      const h = img.height * 0.75;
      doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    } else {
      const [W, H] = img.width > img.height ? [841.89, 595.28] : [595.28, 841.89];
      const m = 28;
      const s = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height);
      doc.addPage([W, H]).drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
    }
  }
  const file = await freeOutput(outDir, safeName(name, 'images'), 'pdf');
  await fs.writeFile(file, await doc.save());
  return { file, pages: doc.getPageCount() };
}
