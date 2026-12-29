// Edits that write a new file next to the original. The source is never modified.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function outputPath(src, suffix, ext) {
  const { dir, name } = path.parse(src);
  return path.join(dir, `${name}${suffix}.${ext}`);
}

async function assertNew(file) {
  try {
    await fs.access(file);
    throw new Error(`${path.basename(file)} already exists; choose another output name`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

export async function resizeImage(src, { width, height, format = 'webp', quality = 85 }) {
  if (!width && !height) throw new Error('give width, height, or both');
  const sharp = (await import('sharp')).default;
  const out = outputPath(src, `-${width ?? 'auto'}x${height ?? 'auto'}`, format);
  await assertNew(out);
  const pipeline = sharp(src, { failOn: 'none' }).rotate().resize({ width, height, fit: 'inside', withoutEnlargement: true });
  const encoders = { webp: 'webp', jpg: 'jpeg', jpeg: 'jpeg', png: 'png', avif: 'avif' };
  const enc = encoders[format];
  if (!enc) throw new Error(`unsupported output format ${format}`);
  await pipeline[enc]({ quality }).toFile(out);
  const meta = await sharp(out).metadata();
  return { output: out, width: meta.width, height: meta.height, bytes: (await fs.stat(out)).size };
}

export function ffmpegBin() {
  return require('ffmpeg-static');
}

const ENCODERS = { webp: 'webp', jpg: 'jpeg', jpeg: 'jpeg', png: 'png', avif: 'avif', tif: 'tiff', tiff: 'tiff' };
const escXml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));

// Photo adjustments in one pass, written to "<name>-edit.<ext>". Crops to an aspect
// ratio keep the most detailed region (sharp's "attention" strategy), which is
// usually the subject rather than the dead centre.
export async function editImage(src, ops = {}) {
  const sharp = (await import('sharp')).default;
  const { freeOutput } = await import('./workspace.js');
  const srcExt = path.extname(src).slice(1).toLowerCase();
  const format = (ops.format ?? (ENCODERS[srcExt] ? srcExt : 'jpg')).toLowerCase();
  const enc = ENCODERS[format];
  if (!enc) throw new Error(`unsupported output format ${format}`);

  let img = sharp(src, { failOn: 'none' }).rotate();
  if (ops.rotate) img = img.rotate(ops.rotate, { background: '#000000' });
  if (ops.flipVertical) img = img.flip();
  if (ops.flipHorizontal) img = img.flop();
  if (ops.crop) img = img.extract({ left: ops.crop.left, top: ops.crop.top, width: ops.crop.width, height: ops.crop.height });
  // Settle orientation and crop before measuring for the aspect crop.
  let buf = await img.png().toBuffer({ resolveWithObject: true });
  img = sharp(buf.data);
  let { width, height } = buf.info;
  if (ops.aspect) {
    const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(ops.aspect);
    if (!m) throw new Error('aspect must look like 4:5');
    const a = Number(m[1]) / Number(m[2]);
    const w = width / height > a ? Math.round(height * a) : width;
    const h = width / height > a ? height : Math.round(width / a);
    img = img.resize(w, h, { fit: 'cover', position: sharp.strategy.attention });
    width = w; height = h;
  }
  if (ops.width || ops.height) {
    img = img.resize({ width: ops.width, height: ops.height, fit: 'inside', withoutEnlargement: true });
  }
  if (ops.brightness != null || ops.saturation != null || ops.hue != null) {
    img = img.modulate({ brightness: ops.brightness ?? 1, saturation: ops.saturation ?? 1, hue: ops.hue ?? 0 });
  }
  if (ops.contrast != null && ops.contrast !== 1) img = img.linear(ops.contrast, 128 * (1 - ops.contrast));
  if (ops.warmth) {
    const k = Math.max(-1, Math.min(1, ops.warmth)) * 0.12;
    img = img.linear([1 + k, 1, 1 - k], [0, 0, 0]);
  }
  if (ops.autoLevel) img = img.normalise();
  if (ops.greyscale) img = img.greyscale();
  if (ops.sharpen) img = img.sharpen({ sigma: 1 });
  if (ops.blur) img = img.blur(Math.max(0.3, ops.blur));

  buf = await img.png().toBuffer({ resolveWithObject: true });
  img = sharp(buf.data);
  if (ops.watermark) {
    const { width: w, height: h } = buf.info;
    const size = Math.max(14, Math.round(Math.min(w, h) / 22));
    const pos = ops.watermarkPosition ?? 'bottom-right';
    const x = pos.endsWith('left') ? size : pos === 'center' ? w / 2 : w - size;
    const y = pos.startsWith('top') ? size * 1.6 : pos === 'center' ? h / 2 : h - size;
    const anchor = pos.endsWith('left') ? 'start' : pos === 'center' ? 'middle' : 'end';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><text x="${x}" y="${y}" text-anchor="${anchor}" font-family="Segoe UI, Arial, sans-serif" font-weight="600" font-size="${size}" fill="#ffffff" fill-opacity="${ops.watermarkOpacity ?? 0.7}" stroke="#000000" stroke-opacity="0.25" stroke-width="1">${escXml(ops.watermark)}</text></svg>`;
    img = img.composite([{ input: Buffer.from(svg) }]);
  }
  const { dir, name } = path.parse(src);
  const out = await freeOutput(dir, `${name}-edit`, format === 'jpeg' ? 'jpg' : format);
  await img[enc]({ quality: ops.quality ?? 88 }).toFile(out);
  const meta = await sharp(out).metadata();
  return { file: out, width: meta.width, height: meta.height };
}

function run(bin, args) {
  return new Promise((resolve, reject) => {
    // stdin stays closed: under a stdio MCP server, a child that reads stdin can stall the session.
    const child = spawn(bin, ['-nostdin', ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => { stderr += '\nffmpeg took longer than 120 s and was stopped'; child.kill(); }, 120_000);
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(stderr.trim().split('\n').slice(-4).join('\n'))); });
  });
}

// Copies a time range without re-encoding, so it is fast and lossless.
export async function trimMedia(src, { startSec, endSec }) {
  if (!(endSec > startSec) || startSec < 0) throw new Error('need 0 <= startSec < endSec');
  const bin = ffmpegBin();
  if (!bin) throw new Error('ffmpeg binary not found');
  const ext = path.extname(src).slice(1).toLowerCase() || 'mp4';
  const out = outputPath(src, `-trim-${startSec}-${endSec}`, ext);
  await assertNew(out);
  await run(bin, ['-hide_banner', '-loglevel', 'error', '-ss', String(startSec), '-to', String(endSec), '-i', src, '-c', 'copy', out]);
  return { output: out, bytes: (await fs.stat(out)).size };
}
