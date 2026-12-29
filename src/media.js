// Video and audio: what the agent can see or hear of a file, the edits it can make,
// and a timeline renderer that turns clips, photos and title cards into one film.
// Every output is a new file; the source is never written to.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ffmpeg, probe, stamp } from './ffmpeg.js';
import { gridSheet } from './look.js';
import { kindOf } from './kinds.js';
import { within, freeOutput } from './workspace.js';

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const num = (n) => Number(n.toFixed(3));
const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
const sharp = async () => (await import('sharp')).default;

function parseSize(size) {
  const m = /^(\d{2,4})x(\d{2,4})$/.exec(String(size));
  if (!m) throw new Error('size must look like 1920x1080');
  return { width: even(Number(m[1])), height: even(Number(m[2])) };
}

function parseAspect(aspect) {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(aspect));
  if (!m) throw new Error('aspect must look like 9:16');
  return Number(m[1]) / Number(m[2]);
}

// Breaks a caption into at most three lines of about `width` characters.
function wrap(text, width) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if ((cur + ' ' + w).trim().length > width && cur) lines.push(w);
    else lines[lines.length - 1] = (cur + ' ' + w).trim();
  }
  return lines.slice(0, 3);
}

// A transparent PNG the size of the frame with a caption band, for overlay.
export async function captionPng(width, height, text, position = 'bottom') {
  const s = await sharp();
  const size = Math.round(height / 18);
  const lines = wrap(text, Math.max(16, Math.round(width / (size * 0.55))));
  const lineH = Math.round(size * 1.3);
  const band = lines.length * lineH + size;
  const top = position === 'top' ? Math.round(height * 0.05) : position === 'center' ? Math.round((height - band) / 2) : Math.round(height * 0.95 - band);
  const tspans = lines.map((l, i) => `<text x="50%" y="${top + size * 0.5 + lineH * (i + 0.8)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-weight="600" font-size="${size}" fill="#ffffff">${esc(l)}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${Math.round(width * 0.08)}" y="${top}" width="${Math.round(width * 0.84)}" height="${band}" rx="${Math.round(size * 0.4)}" fill="#000000" fill-opacity="0.5"/>${tspans}</svg>`;
  return s(Buffer.from(svg)).png().toBuffer();
}

async function titlePng(width, height, { title, subtitle = '', background = '#0e1013', color = '#e6e8eb', accent = '#f2b33d' }) {
  const s = await sharp();
  const big = Math.round(height / 11);
  const small = Math.round(height / 28);
  const lines = wrap(title, Math.max(12, Math.round(width / (big * 0.55))));
  const blockH = lines.length * big * 1.15 + (subtitle ? small * 2 : 0);
  let y = (height - blockH) / 2 + big;
  const rows = lines.map((l) => { const r = `<text x="50%" y="${Math.round(y)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-weight="700" font-size="${big}" fill="${esc(color)}">${esc(l)}</text>`; y += big * 1.15; return r; }).join('');
  const sub = subtitle ? `<text x="50%" y="${Math.round(y + small * 0.6)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${small}" fill="${esc(accent)}">${esc(subtitle)}</text>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${esc(background)}"/>${rows}${sub}</svg>`;
  return s(Buffer.from(svg)).png().toBuffer();
}

// A photo fitted to the frame. If its shape is close to the frame it fills it;
// otherwise it sits whole on a blurred copy of itself, so no heads get cropped.
async function fitStill(abs, width, height) {
  const s = await sharp();
  const meta = await s(abs, { failOn: 'none' }).rotate().metadata();
  const w = meta.autoOrient?.width ?? meta.width;
  const h = meta.autoOrient?.height ?? meta.height;
  const close = Math.abs(w / h - width / height) / (width / height) < 0.12;
  if (close) return s(abs, { failOn: 'none' }).rotate().resize(width, height, { fit: 'cover', position: 'attention' }).png().toBuffer();
  const bg = await s(abs, { failOn: 'none' }).rotate().resize(width, height, { fit: 'cover' }).blur(40).modulate({ brightness: 0.6 }).png().toBuffer();
  const fg = await s(abs, { failOn: 'none' }).rotate().resize(width, height, { fit: 'inside' }).png().toBuffer();
  return s(bg).composite([{ input: fg, gravity: 'centre' }]).png().toBuffer();
}

const ENC_VIDEO = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'];
const ENC_AUDIO = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];
const AUDIO_NORM = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';

// --- seeing -----------------------------------------------------------------

// Frames sampled evenly through a video, as one numbered grid image, so a vision
// model can see what happens in it without the whole file.
export async function videoFrames(abs, { count = 8, startSec = 0, endSec } = {}) {
  const info = await probe(abs);
  if (!info.video) throw new Error('no video stream in this file');
  const end = Math.min(endSec ?? info.durationSec, info.durationSec);
  if (!(end > startSec)) throw new Error('need startSec < endSec within the clip');
  const n = Math.min(16, Math.max(1, count));
  const times = Array.from({ length: n }, (_, i) => num(startSec + ((i + 0.5) * (end - startSec)) / n));
  const tiles = [];
  for (const t of times) {
    const frame = await ffmpeg(['-ss', String(t), '-i', abs, '-frames:v', '1', '-vf', 'scale=640:-2', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'], { capture: true }).catch(() => null);
    tiles.push({ input: frame?.length ? frame : null, caption: stamp(t) });
  }
  const ratio = Math.min(1.4, Math.max(0.4, info.video.height / info.video.width));
  const data = await gridSheet(tiles, { cell: 320, cols: 4, ratio });
  return { data, frames: times.map((atSec, i) => ({ n: i + 1, atSec })), durationSec: info.durationSec, video: info.video, audio: info.audio };
}

// Loudness (EBU R128), true peak, silent stretches and a waveform image: what the
// agent can know about a song or a voice track without hearing it.
export async function analyzeAudio(abs, { silenceDb = -40, minSilenceSec = 0.6 } = {}) {
  const info = await probe(abs);
  if (!info.audio) throw new Error('no audio stream in this file');
  const log = await ffmpeg(['-i', abs, '-vn', '-af', `silencedetect=noise=${silenceDb}dB:d=${minSilenceSec},ebur128=peak=true`, '-f', 'null', '-'], { loglevel: 'info', timeoutMs: 300_000 });
  // ebur128 prints a running log and then a summary; only the summary is read.
  const summary = log.slice(log.lastIndexOf('Summary:'));
  const pick = (re) => { const m = re.exec(summary); return m && Number.isFinite(Number(m[1])) ? Number(m[1]) : null; };
  const lufs = pick(/I:\s+(-?[\d.]+) LUFS/);
  const lra = pick(/LRA:\s+(-?[\d.]+) LU/);
  const peak = pick(/Peak:\s+(-?[\d.]+) dBFS/);
  const silences = [];
  const re = /silence_start: (-?[\d.]+)[\s\S]*?silence_end: ([\d.]+)/g;
  let m;
  while ((m = re.exec(log))) silences.push({ start: Math.max(0, num(Number(m[1]))), end: num(Number(m[2])) });
  const trailing = /silence_start: (-?[\d.]+)(?![\s\S]*silence_end)/.exec(log);
  if (trailing) silences.push({ start: Math.max(0, num(Number(trailing[1]))), end: info.durationSec });
  const silentSec = silences.reduce((a, s) => a + (s.end - s.start), 0);
  const notes = [];
  if (lufs != null && lufs < -20) notes.push(`quiet: ${lufs} LUFS, streaming platforms play around -14`);
  if (lufs != null && lufs > -9) notes.push(`very loud: ${lufs} LUFS, likely limited hard`);
  if (peak != null && peak > -0.5) notes.push(`peaks at ${peak} dBFS, close to clipping`);
  if (silences[0]?.start === 0 && silences[0].end > 1) notes.push(`${silences[0].end} s of silence at the start`);
  const last = silences[silences.length - 1];
  if (last && Math.abs(last.end - info.durationSec) < 0.2 && last.end - last.start > 1) notes.push(`${num(last.end - last.start)} s of silence at the end`);
  const wave = await ffmpeg(['-i', abs, '-filter_complex', 'aformat=channel_layouts=mono,showwavespic=s=1200x240:colors=#f2b33d', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'], { capture: true, timeoutMs: 300_000 });
  const s = await sharp();
  const data = (await s({ create: { width: 1200, height: 240, channels: 3, background: '#0e1013' } }).composite([{ input: wave }]).jpeg({ quality: 82 }).toBuffer()).toString('base64');
  return {
    data,
    durationSec: info.durationSec,
    audio: info.audio,
    integratedLufs: lufs,
    loudnessRangeLu: lra,
    truePeakDb: peak,
    silences: silences.slice(0, 50),
    silentPct: info.durationSec ? Math.round((silentSec / info.durationSec) * 100) : 0,
    notes,
  };
}

// --- editing ----------------------------------------------------------------

function atempoChain(speed) {
  const parts = [];
  let s = speed;
  while (s > 2) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.5) { parts.push('atempo=0.5'); s /= 0.5; }
  parts.push(`atempo=${num(s)}`);
  return parts;
}

export async function editVideo(abs, opts = {}, { onProgress } = {}) {
  const info = await probe(abs);
  if (!info.video) throw new Error('no video stream in this file');
  const start = opts.startSec ?? 0;
  const end = Math.min(opts.endSec ?? info.durationSec, info.durationSec);
  if (!(end > start)) throw new Error('need startSec < endSec within the clip');
  const speed = opts.speed ?? 1;
  if (speed < 0.25 || speed > 4) throw new Error('speed must be between 0.25 and 4');
  const dur = (end - start) / speed;
  let w = info.video.width;
  let h = info.video.height;
  const vf = [];
  if (opts.rotate === 90 || opts.rotate === 270) { vf.push(opts.rotate === 90 ? 'transpose=1' : 'transpose=2'); [w, h] = [h, w]; }
  if (opts.rotate === 180) vf.push('transpose=1,transpose=1');
  if (opts.aspect) {
    const a = parseAspect(opts.aspect);
    if (w / h > a) w = even(h * a); else h = even(w / a);
    vf.push(`crop=${w}:${h}`);
  }
  if (opts.maxHeight && h > opts.maxHeight) { w = even((w * opts.maxHeight) / h); h = even(opts.maxHeight); }
  w = even(w); h = even(h);
  vf.push(`scale=${w}:${h}`, 'setsar=1');
  if (speed !== 1) vf.push(`setpts=PTS/${speed}`);
  if (opts.fadeInSec) vf.push(`fade=t=in:st=0:d=${opts.fadeInSec}`);
  if (opts.fadeOutSec) vf.push(`fade=t=out:st=${num(Math.max(0, dur - opts.fadeOutSec))}:d=${opts.fadeOutSec}`);
  vf.push('format=yuv420p');
  const inputs = ['-ss', String(start), '-t', String(end - start), '-i', abs];
  let fc = `[0:v]${vf.join(',')}[v0]`;
  let vOut = '[v0]';
  let tmpPng = null;
  if (opts.text) {
    tmpPng = path.join(path.dirname(abs), `.cullyard-caption-${randomUUID().slice(0, 6)}.png`);
    await fs.writeFile(tmpPng, await captionPng(w, h, opts.text, opts.textPosition));
    inputs.push('-i', tmpPng);
    fc += ';[v0][1:v]overlay=0:0[v1]';
    vOut = '[v1]';
  }
  const keepAudio = info.audio && !opts.mute;
  if (keepAudio) {
    const af = [AUDIO_NORM];
    if (speed !== 1) af.push(...atempoChain(speed));
    if (opts.volumeDb) af.push(`volume=${opts.volumeDb}dB`);
    if (opts.fadeInSec) af.push(`afade=t=in:st=0:d=${opts.fadeInSec}`);
    if (opts.fadeOutSec) af.push(`afade=t=out:st=${num(Math.max(0, dur - opts.fadeOutSec))}:d=${opts.fadeOutSec}`);
    fc += `;[0:a]${af.join(',')}[a]`;
  }
  const { dir, name } = path.parse(abs);
  const out = await freeOutput(dir, `${name}-edit`, 'mp4');
  try {
    await ffmpeg([...inputs, '-filter_complex', fc, '-map', vOut, ...(keepAudio ? ['-map', '[a]', ...ENC_AUDIO] : ['-an']), ...ENC_VIDEO, '-crf', String(opts.crf ?? 20), '-movflags', '+faststart', out], { timeoutMs: 900_000, totalSec: dur, onProgress });
  } finally {
    if (tmpPng) await fs.rm(tmpPng, { force: true });
  }
  return { file: out, width: w, height: h, durationSec: num(dur) };
}

const AUDIO_OUT = { mp3: ['-c:a', 'libmp3lame', '-q:a', '2'], wav: ['-c:a', 'pcm_s16le'], flac: ['-c:a', 'flac'], m4a: ['-c:a', 'aac', '-b:a', '192k'] };

// Loudness, gain, fades and trims on a song or on the sound of a video.
export async function editAudio(abs, opts = {}, { onProgress } = {}) {
  const info = await probe(abs);
  if (!info.audio) throw new Error('no audio stream in this file');
  const start = opts.startSec ?? 0;
  const end = Math.min(opts.endSec ?? info.durationSec, info.durationSec);
  if (!(end > start)) throw new Error('need startSec < endSec within the file');
  const dur = end - start;
  const af = [];
  if (opts.normalizeLufs != null) af.push(`loudnorm=I=${opts.normalizeLufs}:TP=-1.5:LRA=11`, `aresample=${info.audio.sampleRate || 48000}`);
  if (opts.gainDb) af.push(`volume=${opts.gainDb}dB`);
  if (opts.fadeInSec) af.push(`afade=t=in:st=0:d=${opts.fadeInSec}`);
  if (opts.fadeOutSec) af.push(`afade=t=out:st=${num(Math.max(0, dur - opts.fadeOutSec))}:d=${opts.fadeOutSec}`);
  if (!af.length && start === 0 && end === info.durationSec) throw new Error('nothing to change: give normalizeLufs, gainDb, fades or a range');
  const { dir, name, ext } = path.parse(abs);
  const isVideo = !!info.video && kindOf(abs) === 'video';
  const outExt = isVideo ? 'mp4' : (AUDIO_OUT[ext.slice(1).toLowerCase()] ? ext.slice(1).toLowerCase() : 'm4a');
  const out = await freeOutput(dir, `${name}-audio`, outExt);
  const codec = isVideo ? ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'] : ['-vn', ...AUDIO_OUT[outExt]];
  await ffmpeg(['-ss', String(start), '-t', String(dur), '-i', abs, ...(af.length ? ['-af', af.join(',')] : []), ...codec, out], { timeoutMs: 900_000, totalSec: dur, onProgress });
  return { file: out, durationSec: num(dur) };
}

const QUALITY = { high: 18, medium: 23, small: 28 };

// Format changes: smaller MP4s for sharing, MP3 from a video, a GIF from a clip.
export async function convertMedia(abs, { to, quality = 'medium', maxHeight, startSec = 0, durationSec } = {}, { onProgress } = {}) {
  const info = await probe(abs);
  const target = String(to).toLowerCase();
  const span = Math.max(0.1, Math.min(durationSec ?? info.durationSec - startSec, info.durationSec - startSec));
  const range = ['-ss', String(startSec), '-t', String(span), '-i', abs];
  const { dir, name } = path.parse(abs);
  const out = await freeOutput(dir, name, target);
  const scale = maxHeight ? [`scale=-2:'min(${even(maxHeight)},ih)'`] : [];
  let args;
  if (target === 'mp4' || target === 'mov') {
    if (!info.video) throw new Error('no video stream to convert to video');
    args = [...range, '-vf', [...scale, 'format=yuv420p'].join(','), ...ENC_VIDEO, '-crf', String(QUALITY[quality] ?? 23), ...(info.audio ? ENC_AUDIO : ['-an']), '-movflags', '+faststart', out];
  } else if (target === 'webm') {
    if (!info.video) throw new Error('no video stream to convert to video');
    args = [...range, '-vf', [...scale, 'format=yuv420p'].join(','), '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String((QUALITY[quality] ?? 23) + 10), '-deadline', 'realtime', '-cpu-used', '8', ...(info.audio ? ['-c:a', 'libopus', '-b:a', '128k'] : ['-an']), out];
  } else if (target === 'gif') {
    if (!info.video) throw new Error('no video stream to make a GIF from');
    const h = even(maxHeight ?? 360);
    args = [...range, '-filter_complex', `fps=12,scale=-2:'min(${h},ih)':flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`, '-loop', '0', out];
  } else if (AUDIO_OUT[target]) {
    if (!info.audio) throw new Error('no audio stream in this file');
    args = [...range, '-vn', ...AUDIO_OUT[target], out];
  } else {
    throw new Error(`cannot convert to ${target}; use mp4, mov, webm, gif, mp3, wav, flac or m4a`);
  }
  await ffmpeg(args, { timeoutMs: 900_000, totalSec: span, onProgress });
  return { file: out, durationSec: num(span) };
}

export async function exportFrame(abs, atSec = 0, format = 'jpg') {
  const info = await probe(abs);
  if (!info.video) throw new Error('no video stream in this file');
  const t = Math.min(Math.max(0, atSec), Math.max(0, info.durationSec - 0.05));
  const { dir, name } = path.parse(abs);
  const out = await freeOutput(dir, `${name}-frame-${String(num(t)).replace('.', '_')}s`, format === 'png' ? 'png' : 'jpg');
  await ffmpeg(['-ss', String(t), '-i', abs, '-frames:v', '1', ...(format === 'png' ? [] : ['-q:v', '2']), out]);
  return { file: out, atSec: num(t) };
}

// --- the timeline -----------------------------------------------------------

const TRANSITIONS = ['fade', 'dissolve', 'wipeleft', 'wiperight', 'slideleft', 'slideright', 'circleopen', 'circleclose', 'fadeblack', 'smoothleft', 'smoothright', 'radial', 'zoomin', 'none'];
export { TRANSITIONS };

async function renderSegment(root, item, out, { width, height, fps }) {
  const contain = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p`;
  const inputs = [];
  let fc;
  let dur;
  let audio;
  const tmp = [];
  const still = async (buf) => { const f = `${out}.${tmp.length}.png`; await fs.writeFile(f, buf); tmp.push(f); return f; };

  if (item.title != null) {
    dur = item.duration ?? 3;
    inputs.push('-loop', '1', '-framerate', String(fps), '-t', String(dur), '-i', await still(await titlePng(width, height, item)));
    fc = `[0:v]setsar=1,fps=${fps},format=yuv420p[v]`;
  } else {
    const abs = within(root, item.file);
    const kind = kindOf(abs);
    if (kind === 'image' || kind === 'raw') {
      dur = item.duration ?? 4;
      const frames = Math.round(dur * fps);
      if (item.kenBurns === false) {
        inputs.push('-loop', '1', '-framerate', String(fps), '-t', String(dur), '-i', await still(await fitStill(abs, width, height)));
        fc = `[0:v]setsar=1,fps=${fps},format=yuv420p[v]`;
      } else {
        // Rendered at twice the size so the slow push-in stays smooth.
        inputs.push('-i', await still(await fitStill(abs, width * 2, height * 2)));
        const step = (0.1 / frames).toFixed(6);
        fc = `[0:v]zoompan=z='min(zoom+${step},1.1)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps},setsar=1,format=yuv420p[v]`;
      }
    } else if (kind === 'video') {
      const info = await probe(abs);
      if (!info.video) throw new Error(`${item.file} has no video stream`);
      const start = item.start ?? 0;
      const end = Math.min(item.end ?? info.durationSec, info.durationSec);
      if (!(end > start)) throw new Error(`${item.file}: start must be before end`);
      dur = end - start;
      inputs.push('-ss', String(start), '-t', String(dur), '-i', abs);
      fc = `[0:v]${contain}[v]`;
      if (info.audio && !item.mute) audio = `[0:a]${AUDIO_NORM},volume=${item.volume ?? 1}[a]`;
    } else {
      throw new Error(`${item.file} is a ${kind}; a timeline takes videos, photos and titles`);
    }
  }
  if (!audio) {
    inputs.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=48000:cl=stereo');
    audio = `[${inputs.filter((a) => a === '-i').length - 1}:a]anull[a]`;
  }
  let vOut = '[v]';
  if (item.caption) {
    inputs.push('-i', await still(await captionPng(width, height, item.caption, item.captionPosition)));
    fc += `;[v][${inputs.filter((a) => a === '-i').length - 1}:v]overlay=0:0[vc]`;
    vOut = '[vc]';
  }
  try {
    await ffmpeg([...inputs, '-filter_complex', `${fc};${audio}`, '-map', vOut, '-map', '[a]', ...ENC_VIDEO, '-crf', '18', '-r', String(fps), ...ENC_AUDIO, '-t', String(dur), '-video_track_timescale', '90000', out], { timeoutMs: 600_000 });
  } finally {
    for (const f of tmp) await fs.rm(f, { force: true });
  }
}

// Renders a list of clips, photos and title cards into one MP4 with transitions,
// an optional music bed that ducks under speech, and a fade in and out.
export async function renderTimeline(root, spec, { onProgress } = {}) {
  const { width, height } = parseSize(spec.size ?? '1920x1080');
  const fps = spec.fps ?? 30;
  const items = spec.items ?? [];
  if (!items.length) throw new Error('the timeline has no items');
  if (items.length > 60) throw new Error('at most 60 items per timeline');
  const type = spec.transition?.type ?? 'fade';
  if (!TRANSITIONS.includes(type)) throw new Error(`unknown transition ${type}`);
  const T = type === 'none' || items.length === 1 ? 0 : (spec.transition?.duration ?? 0.6);
  const tmp = path.join(root, '.cullyard', 'tmp', randomUUID().slice(0, 8));
  await fs.mkdir(tmp, { recursive: true });
  const report = (p, stage) => onProgress?.(p, stage);
  try {
    const segs = [];
    for (let i = 0; i < items.length; i++) {
      report((0.65 * i) / items.length, `item ${i + 1} of ${items.length}`);
      const file = path.join(tmp, `seg${String(i).padStart(2, '0')}.mp4`);
      await renderSegment(root, items[i], file, { width, height, fps });
      const dur = (await probe(file)).durationSec;
      if (T && dur < T + 0.2) throw new Error(`item ${i + 1} lasts ${dur} s, too short for a ${T} s transition`);
      segs.push({ file, dur });
    }
    const total = num(segs.reduce((a, s) => a + s.dur, 0) - T * (segs.length - 1));
    const args = segs.flatMap((s) => ['-i', s.file]);
    const parts = [];
    let v = '[0:v]';
    let a = '[0:a]';
    if (segs.length > 1 && T > 0) {
      let len = segs[0].dur;
      for (let k = 1; k < segs.length; k++) {
        parts.push(`${v}[${k}:v]xfade=transition=${type}:duration=${T}:offset=${num(len - T)}[v${k}]`);
        parts.push(`${a}[${k}:a]acrossfade=d=${T}[a${k}]`);
        v = `[v${k}]`; a = `[a${k}]`;
        len += segs[k].dur - T;
      }
    } else if (segs.length > 1) {
      parts.push(`${segs.map((_, k) => `[${k}:v][${k}:a]`).join('')}concat=n=${segs.length}:v=1:a=1[vc][ac]`);
      v = '[vc]'; a = '[ac]';
    }
    const edge = spec.fade === false ? 0 : Math.min(0.6, total / 4);
    parts.push(`${v}${edge ? `fade=t=in:st=0:d=${edge},fade=t=out:st=${num(total - edge)}:d=${edge},` : ''}format=yuv420p[vout]`);
    parts.push(`${a}${edge ? `afade=t=in:st=0:d=${edge},afade=t=out:st=${num(total - edge)}:d=${edge}` : 'anull'}[amain]`);
    let aOut = '[amain]';
    if (spec.music?.file) {
      args.push('-stream_loop', '-1', '-i', within(root, spec.music.file));
      const mi = segs.length;
      const vol = spec.music.volume ?? 0.35;
      const fo = Math.min(3, total / 3);
      parts.push(`[${mi}:a]${AUDIO_NORM},volume=${vol},atrim=0:${total},afade=t=in:st=0:d=1,afade=t=out:st=${num(total - fo)}:d=${num(fo)}[mb]`);
      if (spec.music.duck !== false) {
        parts.push('[amain]asplit=2[am][key]', '[mb][key]sidechaincompress=threshold=0.04:ratio=8:attack=20:release=600[md]', '[am][md]amix=inputs=2:duration=first:normalize=0[aout]');
      } else {
        parts.push('[amain][mb]amix=inputs=2:duration=first:normalize=0[aout]');
      }
      aOut = '[aout]';
    }
    const name = String(spec.name ?? 'film').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60) || 'film';
    const outDir = spec.lane ? within(root, spec.lane) : root;
    await fs.mkdir(outDir, { recursive: true });
    const out = await freeOutput(outDir, name, 'mp4');
    await ffmpeg([...args, '-filter_complex', parts.join(';'), '-map', '[vout]', '-map', aOut, ...ENC_VIDEO, '-crf', '20', '-r', String(fps), ...ENC_AUDIO, '-t', String(total), '-movflags', '+faststart', out], {
      timeoutMs: 1_800_000, totalSec: total, onProgress: (p) => report(0.65 + 0.35 * p, 'joining'),
    });
    // The recipe is kept so the film can be inspected, changed and rendered again.
    const projDir = path.join(root, '.cullyard', 'projects');
    await fs.mkdir(projDir, { recursive: true });
    await fs.writeFile(path.join(projDir, `${path.parse(out).name}.json`), JSON.stringify({ ...spec, renderedAt: new Date().toISOString() }, null, 2));
    return { file: out, width, height, fps, durationSec: total, items: segs.length, transition: T ? type : 'none' };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
