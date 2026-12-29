// Drives the real Cullyard 0.3.0 MCP server the way an agent would, slowly enough to watch
// on the desk. Usage: CULLYARD_KEYPAIR=<devnet keypair file> node scripts/demo-agent.mjs <workspace> [delayMs]
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const workspace = path.resolve(process.argv[2] ?? 'demo-workspace');
const delay = Number(process.argv[3] ?? 1200);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, '..', 'bin', 'cullyard.js'), workspace],
  env: { ...process.env },
  stderr: 'inherit',
});
const client = new Client({ name: 'demo-agent', version: '0.3.0' });
await client.connect(transport);

const sheetOut = process.env.DEMO_SHEET_OUT;
const videoFramesOut = process.env.DEMO_VIDEO_FRAMES_OUT;
const waveformOut = process.env.DEMO_WAVEFORM_OUT;
let savedVideoFrames = false;

async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 300_000 });
  const img = res.content.find((c) => c.type === 'image');
  if (img) {
    console.log(`\n> ${name} ${JSON.stringify(args)}\n[image ${img.mimeType}, ${Math.round(img.data.length * 0.75 / 1024)} KB]`);
    if (name === 'contact_sheet' && sheetOut) await fs.writeFile(sheetOut, Buffer.from(img.data, 'base64'));
    if (name === 'video_frames' && videoFramesOut && !savedVideoFrames) {
      await fs.writeFile(videoFramesOut, Buffer.from(img.data, 'base64'));
      savedVideoFrames = true;
    }
    if (name === 'analyze_audio' && waveformOut) await fs.writeFile(waveformOut, Buffer.from(img.data, 'base64'));
  }
  const body = res.content.find((c) => c.type === 'text').text;
  console.log(`\n> ${name} ${JSON.stringify(args)}\n${res.isError ? 'ERROR ' : ''}${body.length > 600 ? body.slice(0, 600) + ' …' : body}`);
  if (res.isError) throw new Error(body);
  await wait(delay);
  return JSON.parse(body);
}

const holdOpen = Number(process.env.DEMO_HOLD_MS ?? 0);
await wait(delay * 2);

// 1. Scan all files with rich metadata (EXIF, audio tags, video fps, PDF titles).
await call('scan_workspace');

// 2. Photos: measure, inspect contact sheet and rank 1 preview, then sort with reasons.
const { photos } = await call('assess_photos');
await call('contact_sheet');
await call('preview_image', { file: photos[0].file, size: 512 });

const words = { soft: 'out of focus', dark: 'underexposed', bright: 'blown highlights' };
const pickedPhotos = [];
for (const p of photos) {
  const defects = p.flags.filter((f) => f !== 'duplicate');
  let lane;
  let reason;
  if (defects.length) {
    lane = 'Rejects';
    reason = defects.map((f) => words[f]).join(', ');
  } else if (p.flags.includes('duplicate')) {
    lane = 'Rejects';
    reason = `same burst as a sharper frame (${Math.round(p.relativeSharpness * 100)}% sharpness)`;
  } else if (p.rank <= 2) {
    lane = 'Picks';
    reason = `rank ${p.rank}, ${Math.round(p.relativeSharpness * 100)}% sharpness, clean exposure`;
    pickedPhotos.push(p.file);
  } else {
    lane = 'Maybe';
    reason = `clean but rank ${p.rank} of ${photos.length}`;
  }
  await call('move_to_lane', { file: p.file, lane, reason });
}

// 3. Documents: read text, batch-move into Client docs, watermark contract draft.
await call('read_document', { file: 'scan-0193.pdf' });
await call('read_document', { file: 'client-contract.pdf' });
await call('move_many', {
  moves: [
    { file: 'client-contract.pdf', lane: 'Client docs', reason: '3-page photography agreement' },
    { file: 'scan-0193.pdf', lane: 'Client docs', reason: 'Invoice 2026-114 for Harbor Hotel' },
    { file: 'shot-list.csv', lane: 'Client docs', reason: 'shot list for the client' },
  ],
});
await call('edit_pdf', {
  file: 'Client docs/client-contract.pdf',
  pageNumbers: true,
  watermark: 'DRAFT',
});

// 4. Music and audio: inspect artist groups, file into Music, rename from tags, analyze and normalize.
await call('group_files', { by: 'artist' });
await call('move_many', {
  moves: [
    { file: 'night-ferry.mp3', lane: 'Music', reason: 'Studio Demo music bed' },
    { file: 'harbor-lights.mp3', lane: 'Music', reason: 'Kala Trio track' },
  ],
});
await call('rename_files', {
  files: ['Music/night-ferry.mp3', 'Music/harbor-lights.mp3'],
  pattern: '{artist} - {title}',
});
await call('analyze_audio', { file: 'Music/Studio Demo - Night Ferry.mp3' });
const normalized = await call('edit_audio', {
  file: 'Music/Studio Demo - Night Ferry.mp3',
  startSec: 2,
  normalizeLufs: -14,
  fadeOutSec: 1,
});

// 5. Video and photo editing: inspect frames (spots 1.5 s black intro), file clip, edit top pick.
await call('video_frames', { file: 'drone-pass.mp4', count: 8 });
await call('move_to_lane', {
  file: 'drone-pass.mp4',
  lane: 'Picks',
  reason: 'opens with 1.5 s black; usable from 1.6 s',
});
const topPick = pickedPhotos[0];
await call('edit_image', {
  files: [`Picks/${topPick}`],
  aspect: '4:5',
  autoLevel: true,
  sharpen: true,
  watermark: 'Studio Demo',
  format: 'webp',
});

// 6. Render a highlight film on the timeline with a ducked music bed.
const timeline = await call('render_timeline', {
  name: 'Harbor highlight',
  size: '1280x720',
  fps: 25,
  lane: 'Picks',
  items: [
    { title: 'Harbor Shoot', subtitle: 'Studio Demo', duration: 2 },
    { file: 'Picks/drone-pass.mp4', start: 1.6, end: 5.6, caption: 'Harbor pass' },
    ...pickedPhotos.slice(0, 2).map((p) => ({ file: `Picks/${p}`, duration: 2.5 })),
  ],
  transition: { type: 'fade', duration: 0.5 },
  music: { file: normalized.output, volume: 0.35, duck: true },
});

// 7. Inspect the rendered film with video_frames.
await call('video_frames', { file: timeline.output, count: 4 });

// 8. Undo demonstration: move notes.md to Maybe, then undo so it returns to Inbox.
await call('move_to_lane', { file: 'notes.md', lane: 'Maybe', reason: 'check notes later' });
await call('undo', { count: 1 });

// 9. Seal log on Solana devnet and verify back against the chain.
await call('log_digest');
if (process.env.CULLYARD_KEYPAIR) {
  const seal = await call('seal_run');
  await wait(4000);
  await call('verify_seal', { signature: seal.signature });
}
if (holdOpen) await wait(holdOpen);
await client.close();
