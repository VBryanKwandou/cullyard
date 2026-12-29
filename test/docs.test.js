import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import sharp from 'sharp';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readDocument, parsePages, mergePdfs, editPdf, imagesToPdf } from '../src/docs.js';
import { groupFiles, moveMany, renameFiles, fillPattern } from '../src/organize.js';
import { undoLast, loadState } from '../src/lanes.js';
import { describeFile } from '../src/scan.js';

const ws = () => fs.mkdtemp(path.join(os.tmpdir(), 'cullyard-docs-'));

async function pdf(file, pages, label) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle(`${label} title`);
  for (let i = 1; i <= pages; i++) doc.addPage([400, 300]).drawText(`${label} page ${i}`, { x: 40, y: 150, size: 18, font });
  await fs.writeFile(file, await doc.save());
}

const pageCount = async (file) => (await PDFDocument.load(await fs.readFile(file))).getPageCount();

test('read_document: text from PDF pages, text files and html', async () => {
  const root = await ws();
  await pdf(path.join(root, 'invoice.pdf'), 2, 'Invoice 42');
  const r = await readDocument(path.join(root, 'invoice.pdf'));
  assert.equal(r.pageCount, 2);
  assert.equal(r.title, 'Invoice 42 title');
  assert.match(r.text, /--- page 2 ---\nInvoice 42 page 2/);
  await fs.writeFile(path.join(root, 'notes.md'), '﻿# Shoot list\n\n\n\nbride, groom');
  assert.equal((await readDocument(path.join(root, 'notes.md'))).text, '# Shoot list\n\nbride, groom');
  await fs.writeFile(path.join(root, 'page.html'), '<html><style>x{}</style><body><h1>Hi &amp; bye</h1></body></html>');
  assert.equal((await readDocument(path.join(root, 'page.html'))).text, 'Hi & bye');
  await fs.writeFile(path.join(root, 'a.psd'), 'x');
  await assert.rejects(readDocument(path.join(root, 'a.psd')), /cannot read text/);
  const big = await readDocument(path.join(root, 'invoice.pdf'), { maxChars: 10 });
  assert.equal(big.truncated, true);
  assert.equal(big.text.length, 10);
});

test('pdf: page ranges, merge, keep pages with numbers and watermark, photos to pdf', async () => {
  const root = await ws();
  await pdf(path.join(root, 'a.pdf'), 3, 'A');
  await pdf(path.join(root, 'b.pdf'), 2, 'B');
  assert.deepEqual(parsePages('1-2,5,7-', 8), [0, 1, 4, 6, 7]);
  assert.throws(() => parsePages('9', 8), /outside/);
  const merged = await mergePdfs([path.join(root, 'a.pdf'), path.join(root, 'b.pdf')], root, 'Both');
  assert.equal(merged.pages, 5);
  assert.equal(path.basename(merged.file), 'Both.pdf');
  const cut = await editPdf(path.join(root, 'a.pdf'), { pages: '2-3', pageNumbers: true, watermark: 'DRAFT', rotate: 90 });
  assert.equal(await pageCount(cut.file), 2);
  const text = (await readDocument(cut.file)).text;
  assert.match(text, /A page 2/);
  assert.match(text, /1 \/ 2/);
  assert.match(text, /DRAFT/);
  assert.equal(await pageCount(path.join(root, 'a.pdf')), 3);
  await sharp({ create: { width: 800, height: 600, channels: 3, background: '#888888' } }).png().toFile(path.join(root, 'scan1.png'));
  await sharp({ create: { width: 600, height: 800, channels: 3, background: '#444444' } }).jpeg().toFile(path.join(root, 'scan2.jpg'));
  const book = await imagesToPdf([path.join(root, 'scan1.png'), path.join(root, 'scan2.jpg')], root, 'Scans');
  assert.equal(book.pages, 2);
  const doc = await PDFDocument.load(await fs.readFile(book.file));
  assert.ok(doc.getPage(0).getWidth() > doc.getPage(0).getHeight(), 'landscape scan on a landscape page');
});

function song(root, name, artist, title, album) {
  const r = spawnSync(ffmpegPath, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-metadata', `artist=${artist}`, '-metadata', `title=${title}`, '-metadata', `album=${album}`, '-metadata', 'genre=Jazz', '-metadata', 'date=2019', path.join(root, name)], { windowsHide: true });
  assert.equal(r.status, 0, String(r.stderr));
}

test('organize: group songs by artist, move many, rename from tags, undo all of it', async () => {
  const root = await ws();
  song(root, 'track01.mp3', 'Nadia', 'Blue Hour', 'Dusk');
  song(root, 'track02.mp3', 'Nadia', 'Night Bus', 'Dusk');
  song(root, 'zz.mp3', 'Raka', 'Sun: Rise?', 'Morning');
  const meta = await describeFile(path.join(root, 'track01.mp3'), 'track01.mp3');
  assert.equal(meta.album, 'Dusk');
  assert.equal(meta.genre, 'Jazz');
  assert.equal(meta.year, 2019);

  const g = await groupFiles(root, { by: 'artist' });
  assert.deepEqual(g.groups.map((x) => [x.key, x.count]), [['Nadia', 2], ['Raka', 1]]);
  await assert.rejects(groupFiles(root, { by: 'colour' }), /group by one of/);

  const res = await moveMany(root, [
    ...g.groups.flatMap((grp) => grp.files.map((f) => ({ file: f, lane: grp.lane, reason: `by ${grp.key}` }))),
    { file: 'missing.mp3', lane: 'Nadia' },
  ]);
  assert.equal(res.moved, 3);
  assert.equal(res.failed, 1);
  assert.ok((await loadState(root)).lanes.includes('Raka'));

  const renamed = await renameFiles(root, ['Nadia/track01.mp3', 'Nadia/track02.mp3', 'Raka/zz.mp3'], '{artist} - {title}');
  assert.equal(renamed.renamed, 3);
  assert.deepEqual((await fs.readdir(path.join(root, 'Nadia'))).sort(), ['Nadia - Blue Hour.mp3', 'Nadia - Night Bus.mp3']);
  assert.deepEqual(await fs.readdir(path.join(root, 'Raka')), ['Raka - Sun- Rise-.mp3']);

  const u = await undoLast(root, 6);
  assert.equal(u.undone.length, 6);
  assert.equal(u.remaining, 0);
  assert.deepEqual((await fs.readdir(root)).filter((f) => f.endsWith('.mp3')).sort(), ['track01.mp3', 'track02.mp3', 'zz.mp3']);
  await assert.rejects(undoLast(root), /nothing to undo/);
});

test('organize: pattern tokens with numbering and dates', () => {
  const f = { name: 'IMG_1.JPG', kind: 'image', modified: '2026-05-01T10:20:30.000Z', taken: '2025-12-24T18:05:09.000Z', camera: 'X-T5' };
  assert.equal(fillPattern('{date}_{n}_{camera}', f, 7, 3), '2025-12-24_007_X-T5');
  assert.equal(fillPattern('{time} {artist}', f, 1, 2), '180509 unknown');
});
