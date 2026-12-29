import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import sharp from 'sharp';
import { probe } from '../src/ffmpeg.js';
import { videoFrames, analyzeAudio, editVideo, editAudio, convertMedia, exportFrame, renderTimeline } from '../src/media.js';

const ws = () => fs.mkdtemp(path.join(os.tmpdir(), 'cullyard-media-'));

function make(args) {
  const r = spawnSync(ffmpegPath, ['-nostdin', '-v', 'error', '-y', ...args], { windowsHide: true });
  assert.equal(r.status, 0, String(r.stderr));
}

// 4 s of test pattern; a tone for the first 2 s, then silence.
async function clip(root, name = 'clip.mp4') {
  const file = path.join(root, name);
  make(['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-filter_complex', '[1:a]apad=whole_dur=4[a]', '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', '4', file]);
  return file;
}

test('video_frames: samples frames with timestamps into one grid image', async () => {
  const root = await ws();
  const r = await videoFrames(await clip(root), { count: 4 });
  assert.equal(r.frames.length, 4);
  assert.equal(r.frames[0].atSec, 0.5);
  const meta = await sharp(Buffer.from(r.data, 'base64')).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 1280);
  assert.equal(r.video.width, 320);
});

test('analyze_audio: loudness, peak and the silent tail of a clip', async () => {
  const root = await ws();
  const r = await analyzeAudio(await clip(root));
  assert.equal(typeof r.integratedLufs, 'number');
  assert.ok(r.integratedLufs < -5 && r.integratedLufs > -40, `lufs ${r.integratedLufs}`);
  const tail = r.silences.find((s) => s.start > 1.5 && s.start < 2.5);
  assert.ok(tail, `silences ${JSON.stringify(r.silences)}`);
  assert.ok(r.silentPct >= 35 && r.silentPct <= 60, `silent ${r.silentPct}%`);
  assert.ok(r.notes.some((n) => n.includes('silence at the end')));
  assert.equal((await sharp(Buffer.from(r.data, 'base64')).metadata()).width, 1200);
});

test('edit_video: reframes to 9:16, speeds up, burns a caption, keeps the source', async () => {
  const root = await ws();
  const src = await clip(root);
  const before = await fs.readFile(src);
  const out = await editVideo(src, { aspect: '9:16', speed: 2, text: 'Hello there', fadeInSec: 0.3 });
  const p = await probe(out.file);
  assert.equal(p.video.height, 240);
  assert.equal(p.video.width, 136);
  assert.ok(Math.abs(p.durationSec - 2) < 0.2, `duration ${p.durationSec}`);
  assert.ok(p.audio);
  assert.deepEqual(await fs.readFile(src), before);
  assert.equal(path.basename(out.file), 'clip-edit.mp4');
  const again = await editVideo(src, { mute: true, startSec: 1, endSec: 2 });
  assert.equal(path.basename(again.file), 'clip-edit (2).mp4');
  assert.equal((await probe(again.file)).audio, null);
});

test('edit_audio: normalises a quiet track close to the target loudness', async () => {
  const root = await ws();
  const src = path.join(root, 'quiet.wav');
  make(['-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', '-af', 'volume=-24dB', src]);
  const before = await analyzeAudio(src);
  const out = await editAudio(src, { normalizeLufs: -14, fadeOutSec: 1 });
  assert.equal(path.extname(out.file), '.wav');
  const after = await analyzeAudio(out.file);
  assert.ok(before.integratedLufs < -25, `before ${before.integratedLufs}`);
  assert.ok(Math.abs(after.integratedLufs + 14) < 2, `after ${after.integratedLufs}`);
  await assert.rejects(editAudio(src, {}), /nothing to change/);
});

test('convert_media and export_frame: gif, mp3 and a still', async () => {
  const root = await ws();
  const src = await clip(root);
  const gif = await convertMedia(src, { to: 'gif', maxHeight: 120, durationSec: 1 });
  assert.equal((await sharp(gif.file).metadata()).format, 'gif');
  const mp3 = await convertMedia(src, { to: 'mp3' });
  const p = await probe(mp3.file);
  assert.equal(p.audio.codec, 'mp3');
  assert.equal(p.video, null);
  const still = await exportFrame(src, 1.5);
  assert.equal((await sharp(still.file).metadata()).width, 320);
  await assert.rejects(convertMedia(src, { to: 'xyz' }), /cannot convert/);
});

test('render_timeline: clip, photo and title joined with crossfades and a ducked music bed', async () => {
  const root = await ws();
  await clip(root);
  await sharp({ create: { width: 300, height: 400, channels: 3, background: '#3a6ea5' } }).jpeg().toFile(path.join(root, 'portrait.jpg'));
  make(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', path.join(root, 'bed.mp3')]);
  const jobs = [];
  const r = await renderTimeline(root, {
    name: 'Holiday cut',
    size: '320x180',
    fps: 25,
    items: [
      { title: 'Holiday', subtitle: 'June 2026', duration: 1.5 },
      { file: 'clip.mp4', start: 0, end: 2, caption: 'Day one' },
      { file: 'portrait.jpg', duration: 2 },
    ],
    transition: { type: 'fade', duration: 0.5 },
    music: { file: 'bed.mp3', volume: 0.3 },
  }, { onProgress: (p) => jobs.push(p) });
  assert.equal(path.basename(r.file), 'Holiday cut.mp4');
  const p = await probe(r.file);
  assert.equal(p.video.width, 320);
  assert.equal(p.video.height, 180);
  assert.ok(p.audio);
  assert.ok(Math.abs(p.durationSec - 4.5) < 0.25, `duration ${p.durationSec}`);
  assert.ok(jobs.length > 1 && jobs.at(-1) > 0.9);
  const project = JSON.parse(await fs.readFile(path.join(root, '.cullyard', 'projects', 'Holiday cut.json'), 'utf8'));
  assert.equal(project.items.length, 3);
  assert.deepEqual(await fs.readdir(path.join(root, '.cullyard', 'tmp')), []);

  const cut = await renderTimeline(root, { name: 'straight', size: '320x180', lane: 'Final cut', items: [{ file: 'portrait.jpg', duration: 1, caption: 'Golden hour' }, { title: 'End', duration: 1, caption: 'Bye' }], transition: { type: 'none' }, fade: false });
  assert.equal(path.basename(path.dirname(cut.file)), 'Final cut');
  assert.ok(Math.abs((await probe(cut.file)).durationSec - 2) < 0.2);
  await assert.rejects(renderTimeline(root, { items: [{ file: '../outside.mp4' }] }), /outside the workspace/);
  await assert.rejects(renderTimeline(root, { items: [{ title: 'a', duration: 0.5 }, { title: 'b', duration: 0.5 }], transition: { duration: 0.6 } }), /too short/);
});
