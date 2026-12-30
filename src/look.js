// Lets the agent look at photos: measured quality signals, a preview it can see,
// and a numbered contact sheet. Numbers are signals for the agent, not verdicts;
// a shallow-focus portrait or a night shot can be a keeper with "bad" numbers.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { kindOf } from './kinds.js';
import { appendLog } from './lanes.js';

const STATE_DIR = '.cullyard';
const QUALITY_FILE = 'quality.json';
const GRID = 4; // sharpness is measured per tile so a sharp subject on a soft background still counts
const SIDE = 512;

async function sharp() {
  return (await import('sharp')).default;
}

export const DEFAULT_THRESHOLDS = {
  softRatio: 0.35,
  softMinAbsolute: 30,
  darkMean: 50,
  shadowClipPct: 25,
  brightMean: 205,
  highlightClipPct: 20,
  burstHashDist: 8,
  burstColourDist: 14,
};

// Variance of the Laplacian over a greyscale buffer, per tile. Returns the global
// value and the top-2 tile average, which tracks the subject better than global
// while rejecting single-corner dust or highlight spikes.
function laplacianStats(px, w, h) {
  const tileW = Math.floor(w / GRID);
  const tileH = Math.floor(h / GRID);
  const tiles = Array.from({ length: GRID * GRID }, () => ({ n: 0, sum: 0, sq: 0 }));
  let n = 0; let sum = 0; let sq = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = px[i - w] + px[i + w] + px[i - 1] + px[i + 1] - 4 * px[i];
      n++; sum += v; sq += v * v;
      const t = tiles[Math.min(GRID - 1, Math.floor(y / tileH)) * GRID + Math.min(GRID - 1, Math.floor(x / tileW))];
      t.n++; t.sum += v; t.sq += v * v;
    }
  }
  const variance = (a) => (a.n ? a.sq / a.n - (a.sum / a.n) ** 2 : 0);
  const tvs = tiles.map(variance).sort((a, b) => b - a);
  return { global: variance({ n, sum, sq }), peak: tvs.length >= 2 ? (tvs[0] + tvs[1]) / 2 : (tvs[0] ?? 0) };
}

function exposureStats(px) {
  const hist = new Uint32Array(256);
  let sum = 0;
  for (const v of px) { hist[v]++; sum += v; }
  const pct = (p) => { let acc = 0; const target = px.length * p; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; } return 255; };
  let dark = 0; let bright = 0;
  for (let i = 0; i <= 5; i++) dark += hist[i];
  for (let i = 250; i < 256; i++) bright += hist[i];
  return { mean: Math.round(sum / px.length), p5: pct(0.05), p95: pct(0.95), shadowClipPct: +(100 * dark / px.length).toFixed(1), highlightClipPct: +(100 * bright / px.length).toFixed(1) };
}

// 64-bit difference hash: near-identical frames (bursts, brackets) land within a few bits.
async function dHash(src) {
  const s = await sharp();
  const px = await (typeof src === 'string' ? s(src, { failOn: 'none' }).rotate() : src.clone()).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += px[y * 9 + x] < px[y * 9 + x + 1] ? '1' : '0';
  return BigInt('0b' + bits).toString(16).padStart(16, '0');
}

// Mean colour of a 3×3 grid. dHash is blind to colour, so the same framing at golden
// hour and at blue hour would otherwise look like one burst.
async function colourPrint(src) {
  const s = await sharp();
  const px = await (typeof src === 'string' ? s(src, { failOn: 'none' }).rotate() : src.clone()).removeAlpha().resize(3, 3, { fit: 'fill' }).raw().toBuffer();
  return px.toString('hex');
}

function colourDistance(a, b) {
  const x = Buffer.from(a, 'hex'); const y = Buffer.from(b, 'hex');
  let d = 0;
  for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i]);
  return d / x.length;
}

// Same burst: near-identical structure and near-identical colour.
export function sameBurst(a, b, cfg = DEFAULT_THRESHOLDS) {
  return hamming(a.hash, b.hash) <= (cfg.burstHashDist ?? 8) && colourDistance(a.colour, b.colour) <= (cfg.burstColourDist ?? 14);
}

export function hamming(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

export async function measurePhoto(abs) {
  const s = await sharp();
  // Decode and resize once so 20-30 MB camera JPEGs are not decoded three separate times.
  const { data: rgb, info: rgbInfo } = await s(abs, { failOn: 'none' })
    .rotate()
    .resize(SIDE, SIDE, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const baseImg = s(rgb, { raw: { width: rgbInfo.width, height: rgbInfo.height, channels: rgbInfo.channels } });
  const grey = baseImg.clone().greyscale();
  const { data, info } = await grey.clone().raw().toBuffer({ resolveWithObject: true });
  // Focus is measured on a denoised, contrast-stretched copy: median(3) removes
  // high-ISO sensor grain that fools the Laplacian, while normalise() keeps dark
  // sharp frames from reading as soft.
  const base = info.width >= 3 && info.height >= 3 ? grey.clone().median(3) : grey.clone();
  const stretched = await base.normalise().raw().toBuffer();
  const lap = laplacianStats(stretched, info.width, info.height);
  const [hash, colour] = await Promise.all([dHash(baseImg), colourPrint(baseImg)]);
  return {
    sharpness: Math.round(lap.global),
    subjectSharpness: Math.round(lap.peak),
    exposure: exposureStats(data),
    hash,
    colour,
  };
}

// Measures every image in the given files, then judges each one against the rest of
// the set, because "sharp enough" depends on the lens, the light and the subject.
export async function assessPhotos(root, relFiles, thresholds = {}) {
  const cfg = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const rows = [];
  for (const rel of relFiles) {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(path.resolve(root) + path.sep)) throw new Error(`${rel} is outside the workspace`);
    const kind = kindOf(abs);
    if (kind !== 'image' && kind !== 'raw') continue;
    try {
      rows.push({ file: rel, ...(await measurePhoto(abs)) });
    } catch (err) {
      rows.push({ file: rel, error: err.message.split('\n')[0] });
    }
  }
  const ok = rows.filter((r) => !r.error);

  // Group near-duplicates; the sharpest frame of each group is its pick.
  // On ties (byte-identical copies), prefer the original name over "name (1).ext".
  const isCopy = (f) => / \(\d+\)\.[^.]+$/.test(f);
  let group = 0;
  for (const r of ok) {
    if (r.similarGroup) continue;
    const members = ok.filter((o) => !o.similarGroup && sameBurst(o, r, cfg));
    if (members.length < 2) continue;
    group++;
    const top = members.reduce((a, b) => {
      if (b.subjectSharpness !== a.subjectSharpness) return b.subjectSharpness > a.subjectSharpness ? b : a;
      if (isCopy(a.file) !== isCopy(b.file)) return isCopy(a.file) ? b : a;
      return b.file.length < a.file.length ? b : a;
    });
    for (const m of members) { m.similarGroup = group; m.bestInGroup = m === top; }
  }

  // Pass 1: exposure flags first so clipped highlights do not skew the focus median.
  for (const r of ok) {
    r.flags = [];
    if (r.exposure.mean < cfg.darkMean || r.exposure.shadowClipPct > cfg.shadowClipPct) r.flags.push('dark');
    if (r.exposure.mean > cfg.brightMean || r.exposure.highlightClipPct > cfg.highlightClipPct || (r.exposure.highlightClipPct > 15 && r.exposure.mean > 180)) {
      r.flags.push('bright');
    }
  }
  const exposed = ok.filter((r) => !r.flags.includes('dark') && !r.flags.includes('bright'));
  const refPool = exposed.length ? exposed : ok;
  const sorted = refPool.map((r) => r.subjectSharpness).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;

  // Pass 2: relative focus and duplicate flags.
  for (const r of ok) {
    const soft = refPool.length >= 3 ? r.subjectSharpness < median * cfg.softRatio : r.subjectSharpness < cfg.softMinAbsolute;
    if (soft) r.flags.unshift('soft');
    if (r.similarGroup && !r.bestInGroup) r.flags.push('duplicate');
  }
  // Percentages are against the sharpest well-exposed frame: sensor noise in a dark frame
  // reads as detail and would otherwise set the bar.
  const best = Math.max(1, ...refPool.map((r) => r.subjectSharpness));
  for (const r of ok) r.relativeSharpness = +Math.min(1, r.subjectSharpness / best).toFixed(2);
  // Rank is a keep order: clean frames first, then flagged ones, sharpest first within each.
  ok.sort((a, b) => a.flags.length - b.flags.length || b.subjectSharpness - a.subjectSharpness);
  ok.forEach((r, i) => { r.rank = i + 1; });
  await saveQuality(root, ok);
  await appendLog(root, { action: 'assess', count: ok.length });
  return { measured: ok.length, medianSubjectSharpness: median, groups: group, photos: [...ok, ...rows.filter((r) => r.error)] };
}

async function saveQuality(root, rows) {
  const dir = path.join(root, STATE_DIR);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, QUALITY_FILE);
  const prev = await loadQuality(root);
  for (const r of rows) {
    prev[path.basename(r.file)] = { flags: r.flags, relativeSharpness: r.relativeSharpness, rank: r.rank, mean: r.exposure.mean, similarGroup: r.similarGroup ?? null };
  }
  await fs.writeFile(file, JSON.stringify(prev, null, 2));
}

// Keyed by file name so the scores follow a photo when it moves between lanes.
export async function loadQuality(root) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, STATE_DIR, QUALITY_FILE), 'utf8'));
  } catch {
    return {};
  }
}

export async function previewImage(abs, size = 768) {
  const s = await sharp();
  const buf = await s(abs, { failOn: 'none' }).rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return buf.toString('base64');
}

const esc = (t) => t.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

// Numbered grid of thumbnails, so the agent can compare a whole set in one look and
// refer to frames by number. The legend maps numbers back to files.
// Cells are 4:3, close to most camera frames, so little of the sheet is padding.
// A numbered grid of images with a caption under each, as base64 JPEG. Each tile
// is an image source sharp can read (path or Buffer); null draws a grey placeholder.
export async function gridSheet(tiles, { cell = 256, cols = 4, ratio = 0.75 } = {}) {
  const s = await sharp();
  const rows = Math.max(1, Math.ceil(tiles.length / cols));
  const cellH = Math.round(cell * ratio);
  const label = 26;
  const layers = [];
  for (let i = 0; i < tiles.length; i++) {
    let img;
    try {
      if (tiles[i].input == null) throw new Error('no image');
      img = await s(tiles[i].input, { failOn: 'none' }).rotate().resize(cell, cellH, { fit: 'contain', background: '#0e1013' }).png().toBuffer();
    } catch {
      img = await s({ create: { width: cell, height: cellH, channels: 3, background: '#2a2f37' } }).png().toBuffer();
    }
    const x = (i % cols) * cell;
    const y = Math.floor(i / cols) * (cellH + label);
    const cap = String(tiles[i].caption ?? '');
    const tag = Buffer.from(`<svg width="${cell}" height="${label}"><rect width="100%" height="100%" fill="#0e1013"/><text x="8" y="18" font-family="Consolas, monospace" font-size="14" fill="#f2b33d">${i + 1}</text><text x="34" y="18" font-family="Consolas, monospace" font-size="13" fill="#e6e8eb">${esc(cap.length > 26 ? cap.slice(0, 25) + '…' : cap)}</text></svg>`);
    layers.push({ input: img, left: x, top: y }, { input: tag, left: x, top: y + cellH });
  }
  const sheet = await s({ create: { width: cols * cell, height: rows * (cellH + label), channels: 3, background: '#0e1013' } })
    .composite(layers).jpeg({ quality: 80 }).toBuffer();
  return sheet.toString('base64');
}

export async function contactSheet(root, relFiles, { cell = 256, cols = 4 } = {}) {
  const files = relFiles.slice(0, 16);
  const tiles = files.map((f) => {
    const abs = path.resolve(root, f);
    if (!abs.startsWith(path.resolve(root) + path.sep)) throw new Error(`${f} is outside the workspace`);
    return { input: abs, caption: path.basename(f) };
  });
  const data = await gridSheet(tiles, { cell, cols });
  return { data, legend: files.map((file, i) => ({ n: i + 1, file })), skipped: relFiles.length - files.length };
}
