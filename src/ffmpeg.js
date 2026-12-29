// One place that starts ffmpeg and ffprobe, so every edit gets the same timeout,
// the same closed stdin, and the same short error message.
import { spawn, execFile } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function ffmpegBin() {
  const bin = require('ffmpeg-static');
  if (!bin) throw new Error('ffmpeg binary not found');
  return bin;
}

export function ffprobeBin() {
  return require('ffprobe-static').path;
}

// Runs ffmpeg. stdin stays closed: under a stdio MCP server, a child that reads
// stdin can stall the session. Pass totalSec and onProgress to get 0..1 updates,
// or capture: true to get stdout back as a Buffer (used for single frames).
// Otherwise it resolves with stderr, which analysis filters write their results to
// when loglevel is 'info'.
export function ffmpeg(args, { timeoutMs = 120_000, totalSec, onProgress, capture = false, loglevel = 'error' } = {}) {
  return new Promise((resolve, reject) => {
    const progress = onProgress && totalSec ? ['-progress', 'pipe:1', '-nostats'] : [];
    const child = spawn(ffmpegBin(), ['-nostdin', '-hide_banner', '-loglevel', loglevel, ...progress, ...args], {
      windowsHide: true,
      stdio: ['ignore', progress.length || capture ? 'pipe' : 'ignore', 'pipe'],
    });
    let stderr = '';
    const chunks = [];
    const timer = setTimeout(() => {
      stderr += `\nffmpeg took longer than ${Math.round(timeoutMs / 1000)} s and was stopped`;
      child.kill();
    }, timeoutMs);
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout?.on('data', (d) => {
      if (capture) return chunks.push(d);
      const m = /out_time_us=(\d+)/.exec(String(d));
      if (m) onProgress(Math.min(1, Number(m[1]) / 1e6 / totalSec));
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(capture ? Buffer.concat(chunks) : stderr);
      reject(new Error(stderr.trim().split('\n').slice(-4).join('\n') || `ffmpeg exited with ${code}`));
    });
  });
}

// Duration plus the first video and audio stream, enough to plan an edit.
export function probe(abs) {
  const args = ['-v', 'error', '-show_entries', 'format=duration,bit_rate:stream=codec_type,codec_name,width,height,r_frame_rate,channels,sample_rate', '-of', 'json', abs];
  return new Promise((resolve, reject) => {
    execFile(ffprobeBin(), args, { windowsHide: true, timeout: 60_000 }, (err, stdout) => {
      if (err) return reject(new Error(`cannot read media: ${String(err.message).split('\n')[0]}`));
      const j = JSON.parse(stdout);
      const v = j.streams?.find((s) => s.codec_type === 'video');
      const a = j.streams?.find((s) => s.codec_type === 'audio');
      const [num, den] = String(v?.r_frame_rate ?? '0/1').split('/').map(Number);
      resolve({
        durationSec: Math.round(Number(j.format?.duration ?? 0) * 100) / 100,
        bitrate: j.format?.bit_rate ? Number(j.format.bit_rate) : null,
        video: v ? { codec: v.codec_name, width: v.width, height: v.height, fps: den ? Math.round((num / den) * 100) / 100 : null } : null,
        audio: a ? { codec: a.codec_name, channels: a.channels, sampleRate: Number(a.sample_rate) } : null,
      });
    });
  });
}

// "00:01:02.5" style stamp for labels and logs.
export function stamp(sec) {
  const m = Math.floor(sec / 60);
  const s = (sec - m * 60).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${s}`;
}
