// Reads a folder and describes each file. Metadata is best-effort: a broken file
// still shows up in the desk with its kind and size, it is never dropped.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { kindOf, extOf } from './kinds.js';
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
