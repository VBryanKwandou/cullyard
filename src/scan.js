// Reads a folder and describes each file. Metadata is best-effort: a broken file
// still shows up in the desk with its kind and size, it is never dropped.
import { promises as fs, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { kindOf, extOf, TEXTUAL } from './kinds.js';
import { probe } from './ffmpeg.js';

// Duration, codec, frame size and frame rate from the bundled ffprobe.
async function probeVideo(absPath) {
  const p = await probe(absPath);
  return {
    durationSec: Math.round(p.durationSec * 10) / 10,
    codec: p.video?.codec ?? null,
    width: p.video?.width ?? null,
    height: p.video?.height ?? null,
    fps: p.video?.fps ?? null,
    hasAudio: !!p.audio,
  };
}

// The camera fields people sort by. Missing EXIF (screenshots, PNGs) is normal.
async function readExif(absPath) {
  const exifr = (await import('exifr')).default;
  const e = await exifr.parse(absPath, { pick: ['DateTimeOriginal', 'CreateDate', 'Make', 'Model', 'LensModel', 'ISO', 'FNumber', 'ExposureTime', 'FocalLength', 'GPSLatitude'] }).catch(() => null);
  if (!e) return {};
  const taken = e.DateTimeOriginal ?? e.CreateDate;
  const make = String(e.Make ?? '').trim();
  const model = String(e.Model ?? '').trim();
  return {
    ...(taken instanceof Date && !Number.isNaN(taken.getTime()) && { taken: taken.toISOString() }),
    ...((make || model) && { camera: model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`.trim() }),
    ...(e.LensModel && { lens: String(e.LensModel) }),
    ...(e.ISO && { iso: e.ISO }),
    ...(e.FNumber && { aperture: `f/${e.FNumber}` }),
    ...(e.ExposureTime && { shutter: e.ExposureTime >= 1 ? `${e.ExposureTime}s` : `1/${Math.round(1 / e.ExposureTime)}` }),
    ...(e.FocalLength && { focalMm: Math.round(e.FocalLength) }),
    ...(e.GPSLatitude != null && { hasGps: true }),
  };
}

export async function describeFile(absPath, name, { meta = true } = {}) {
  const st = await fs.stat(absPath);
  const kind = kindOf(name);
  const info = { name, kind, ext: extOf(name), bytes: st.size, modified: st.mtime.toISOString() };
  if (!meta) return info;
  try {
    if (kind === 'image' || kind === 'raw') {
      const sharp = (await import('sharp')).default;
      const meta = await sharp(absPath, { failOn: 'none' }).metadata();
      info.width = meta.width;
      info.height = meta.height;
      info.format = meta.format;
      // EXIF orientation 5-8 means the stored pixels are on their side.
      if (meta.orientation >= 5) [info.width, info.height] = [meta.height, meta.width];
      Object.assign(info, await readExif(absPath));
    } else if (kind === 'audio') {
      const { parseFile } = await import('music-metadata');
      const meta = await parseFile(absPath, { duration: true, skipCovers: true });
      const c = meta.common;
      info.durationSec = Math.round(meta.format.duration ?? 0);
      info.title = c.title ?? null;
      info.artist = c.artist ?? null;
      info.album = c.album ?? null;
      info.genre = c.genre?.length ? c.genre.join(', ') : null;
      info.year = c.year ?? null;
      if (c.track?.no) info.track = c.track.no;
      if (c.bpm) info.bpm = Math.round(c.bpm);
      if (meta.format.bitrate) info.kbps = Math.round(meta.format.bitrate / 1000);
      if (meta.format.sampleRate) info.sampleRate = meta.format.sampleRate;
    } else if (kind === 'video') {
      Object.assign(info, await probeVideo(absPath));
    } else if (kind === 'pdf') {
      const { PDFDocument } = await import('pdf-lib');
      const doc = await PDFDocument.load(await fs.readFile(absPath), { ignoreEncryption: true, updateMetadata: false });
      info.pages = doc.getPageCount();
      const title = doc.getTitle();
      const author = doc.getAuthor();
      if (title) info.title = title;
      if (author) info.author = author;
    }
  } catch (err) {
    info.metaError = err.message.split('\n')[0];
  }
  return info;
}

// Lists the files at the top level of one folder. Pass { meta: false } for a quick
// listing without opening each file.
export async function scanFolder(root, opts = {}) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const files = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.')) continue;
    files.push(await describeFile(path.join(root, ent.name), ent.name, opts));
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

const MAX_HASH_BYTES = 100 * 1024 * 1024;
const MAX_TEXT_COUNT_BYTES = 2 * 1024 * 1024;

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) { const t = y; y = x % y; x = t; }
  return x || 1;
}

function aspectRatio(w, h) {
  if (!w || !h) return null;
  const d = gcd(w, h);
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  return rw <= 32 && rh <= 32 ? `${rw}:${rh}` : `${+(w / h).toFixed(2)}:1`;
}

function sha256File(absPath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(absPath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function toIsoSafe(val) {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  return null;
}

function formatShutter(exp) {
  if (!Number.isFinite(exp) || exp <= 0) return null;
  return exp >= 1 ? `${+exp.toFixed(2)}s` : `1/${Math.round(1 / exp)}`;
}

function formatEv(val) {
  if (!Number.isFinite(val)) return null;
  const rounded = +val.toFixed(2);
  return rounded > 0 ? `+${rounded} EV` : `${rounded} EV`;
}

function sanitizeExifValue(v) {
  if (v == null) return undefined;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString();
  if (v instanceof Uint8Array || Buffer.isBuffer(v)) return undefined;
  if (Array.isArray(v)) {
    if (v.length === 0 || v.length > 8) return undefined;
    if (v.some((item) => typeof item === 'object' && item !== null && !(item instanceof Date))) return undefined;
    const str = v.map((item) => (item instanceof Date ? item.toISOString() : String(item))).join(', ');
    return str.length > 240 ? `${str.slice(0, 239)}…` : str;
  }
  if (typeof v === 'object') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean') return v;
  const s = String(v).replace(/\0/g, '').trim();
  if (!s) return undefined;
  return s.length > 240 ? `${s.slice(0, 239)}…` : s;
}

async function readExifFull(absPath) {
  const exifr = (await import('exifr')).default;
  const e = await exifr.parse(absPath, {
    tiff: true, exif: true, gps: true, iptc: true, xmp: true, icc: true, jfif: true,
  }).catch(() => null);
  if (!e || typeof e !== 'object') return { exif: {}, exifCount: 0 };

  const taken = toIsoSafe(e.DateTimeOriginal ?? e.CreateDate);
  const modifyDate = toIsoSafe(e.ModifyDate);
  const offsetTime = e.OffsetTimeOriginal ?? e.OffsetTime ?? null;
  const make = String(e.Make ?? '').trim();
  const model = String(e.Model ?? '').trim();
  const camera = (make || model)
    ? (make && model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`.trim())
    : null;
  const lens = String(e.LensModel ?? e.LensMake ?? '').trim() || null;
  const software = String(e.Software ?? '').trim() || null;
  const artist = String(e.Artist ?? e.Creator ?? '').trim() || null;
  const copyright = String(e.Copyright ?? '').trim() || null;
  const description = String(e.ImageDescription ?? '').trim() || null;
  const colorProfile = String(e.ProfileDescription ?? '').trim() || null;
  const shutter = formatShutter(e.ExposureTime);
  const exposureCompensation = formatEv(e.ExposureCompensation);

  const hasCoords = Number.isFinite(e.latitude) && Number.isFinite(e.longitude);
  const gps = hasCoords
    ? {
        latitude: +e.latitude.toFixed(6),
        longitude: +e.longitude.toFixed(6),
        ...(Number.isFinite(e.GPSAltitude) ? { altitudeM: +Number(e.GPSAltitude).toFixed(1) } : {}),
      }
    : null;

  const exifEntries = [];
  for (const [k, rawVal] of Object.entries(e)) {
    if (/^\d+$/.test(k)) continue;
    const clean = sanitizeExifValue(rawVal);
    if (clean !== undefined) exifEntries.push([k, clean]);
  }
  exifEntries.sort((a, b) => a[0].localeCompare(b[0]));
  const exif = Object.fromEntries(exifEntries);

  return {
    ...(taken && { taken }),
    ...(modifyDate && { modifyDate }),
    ...(offsetTime && { offsetTime: String(offsetTime) }),
    ...(make && { make }),
    ...(model && { model }),
    ...(camera && { camera }),
    ...(lens && { lens }),
    ...(software && { software }),
    ...(artist && { artist }),
    ...(copyright && { copyright }),
    ...(description && { description }),
    ...(e.ISO && { iso: e.ISO }),
    ...(Number.isFinite(e.FNumber) && { aperture: `f/${e.FNumber}` }),
    ...(shutter && { shutter }),
    ...(Number.isFinite(e.FocalLength) && { focalMm: +Number(e.FocalLength).toFixed(1) }),
    ...(Number.isFinite(e.FocalLengthIn35mmFormat) && { focal35mm: e.FocalLengthIn35mmFormat }),
    ...(exposureCompensation && { exposureCompensation }),
    ...(e.ExposureProgram && { exposureProgram: String(e.ExposureProgram) }),
    ...(e.ExposureMode && { exposureMode: String(e.ExposureMode) }),
    ...(e.MeteringMode && { meteringMode: String(e.MeteringMode) }),
    ...(e.WhiteBalance && { whiteBalance: String(e.WhiteBalance) }),
    ...(e.Flash && { flash: String(e.Flash) }),
    ...(e.SceneCaptureType && { sceneCaptureType: String(e.SceneCaptureType) }),
    ...(e.LightSource && { lightSource: String(e.LightSource) }),
    ...(Number.isFinite(e.DigitalZoomRatio) && e.DigitalZoomRatio > 0 && { digitalZoomRatio: +Number(e.DigitalZoomRatio).toFixed(2) }),
    ...(colorProfile && { colorProfile }),
    ...(gps && { gps }),
    ...((gps || e.GPSLatitude != null) && { hasGps: true }),
    exif,
    exifCount: exifEntries.length,
  };
}

// Complete metadata for inspector panel and describe_file MCP tool.
export async function describeFileFull(absPath, name, { rel = name } = {}) {
  const st = await fs.stat(absPath);
  const normRel = String(rel).replace(/\\/g, '/');
  const slashIdx = normRel.indexOf('/');
  const kind = kindOf(name);
  const info = {
    name,
    path: normRel,
    lane: slashIdx > 0 ? normRel.slice(0, slashIdx) : null,
    kind,
    ext: extOf(name),
    bytes: st.size,
    created: toIsoSafe(st.birthtime),
    modified: st.mtime.toISOString(),
    sha256: st.size <= MAX_HASH_BYTES ? await sha256File(absPath).catch(() => null) : null,
  };

  try {
    if (kind === 'image' || kind === 'raw') {
      const sharp = (await import('sharp')).default;
      const meta = await sharp(absPath, { failOn: 'none' }).metadata();
      let width = meta.width ?? null;
      let height = meta.height ?? null;
      if (meta.orientation >= 5 && width && height) [width, height] = [height, width];
      info.width = width;
      info.height = height;
      if (width && height) {
        info.megapixels = +((width * height) / 1e6).toFixed(2);
        info.aspectRatio = aspectRatio(width, height);
      }
      info.format = meta.format ?? null;
      info.space = meta.space ?? null;
      info.channels = meta.channels ?? null;
      info.depth = meta.depth ?? null;
      if (meta.density != null) info.density = meta.density;
      if (meta.chromaSubsampling) info.chromaSubsampling = meta.chromaSubsampling;
      if (typeof meta.isProgressive === 'boolean') info.isProgressive = meta.isProgressive;
      if (typeof meta.hasAlpha === 'boolean') info.hasAlpha = meta.hasAlpha;
      if (typeof meta.hasProfile === 'boolean') info.hasProfile = meta.hasProfile;
      if (meta.orientation != null) info.orientation = meta.orientation;
      Object.assign(info, await readExifFull(absPath));
    } else if (kind === 'video') {
      Object.assign(info, await probeVideo(absPath));
      if (info.width && info.height) info.aspectRatio = aspectRatio(info.width, info.height);
    } else if (kind === 'audio') {
      const { parseFile } = await import('music-metadata');
      const meta = await parseFile(absPath, { duration: true, skipCovers: true });
      const c = meta.common;
      info.durationSec = Math.round(meta.format.duration ?? 0);
      info.title = c.title ?? null;
      info.artist = c.artist ?? null;
      info.album = c.album ?? null;
      info.genre = c.genre?.length ? c.genre.join(', ') : null;
      info.year = c.year ?? null;
      if (c.track?.no) info.track = c.track.no;
      if (c.bpm) info.bpm = Math.round(c.bpm);
      if (meta.format.bitrate) info.kbps = Math.round(meta.format.bitrate / 1000);
      if (meta.format.sampleRate) info.sampleRate = meta.format.sampleRate;
      info.codec = meta.format.codec ?? null;
      info.channels = meta.format.numberOfChannels ?? null;
      info.lossless = typeof meta.format.lossless === 'boolean' ? meta.format.lossless : null;
    } else if (kind === 'pdf') {
      const { PDFDocument } = await import('pdf-lib');
      const doc = await PDFDocument.load(await fs.readFile(absPath), { ignoreEncryption: true, updateMetadata: false });
      info.pages = doc.getPageCount();
      const title = doc.getTitle();
      const author = doc.getAuthor();
      const subject = doc.getSubject();
      const creator = doc.getCreator();
      const producer = doc.getProducer();
      const creationDate = toIsoSafe(doc.getCreationDate());
      const modificationDate = toIsoSafe(doc.getModificationDate());
      if (title) info.title = title;
      if (author) info.author = author;
      if (subject) info.subject = subject;
      if (creator) info.creator = creator;
      if (producer) info.producer = producer;
      if (creationDate) info.creationDate = creationDate;
      if (modificationDate) info.modificationDate = modificationDate;
    } else if ((kind === 'document' || kind === 'code') && TEXTUAL.has(info.ext) && st.size <= MAX_TEXT_COUNT_BYTES) {
      const text = await fs.readFile(absPath, 'utf8');
      info.chars = text.length;
      info.lines = text.length ? text.split(/\r?\n/).length : 0;
    }
  } catch (err) {
    info.metaError = err.message.split('\n')[0];
  }
  return info;
}
