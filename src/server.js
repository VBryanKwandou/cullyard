// MCP server: exposes the workspace to Claude Code, Antigravity, or any MCP client.
// Tools fall into five groups: read, look, sort, edit, prove.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { scanFolder, describeFileFull } from './scan.js';
import { loadState, createLane, moveToLane, undoLast } from './lanes.js';
import { resizeImage, trimMedia, editImage } from './edit.js';
import { KINDS } from './kinds.js';
import { sealRun, verifySeal, logDigest } from './seal.js';
import { assessPhotos, contactSheet, previewImage, measurePhoto } from './look.js';
import { videoFrames, analyzeAudio, editVideo, editAudio, convertMedia, exportFrame, renderTimeline, TRANSITIONS } from './media.js';
import { readDocument, mergePdfs, editPdf, imagesToPdf } from './docs.js';
import { groupFiles, moveMany, renameFiles, GROUP_BY } from './organize.js';
import { within, recordOutput, startJob } from './workspace.js';

const text = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
const fail = (err) => ({ isError: true, content: [{ type: 'text', text: err.message }] });
const image = (data, extra, mimeType = 'image/jpeg') => ({ content: [{ type: 'image', data, mimeType }, { type: 'text', text: JSON.stringify(extra, null, 2) }] });

export function createServer({ workspace }) {
  const root = path.resolve(workspace);
  const server = new McpServer({ name: 'cullyard', version: '0.3.3' });

  const raw = (name, description, inputSchema, handler) =>
    server.registerTool(name, { description, inputSchema }, async (args) => {
      try {
        return await handler(args);
      } catch (err) {
        return fail(err);
      }
    });
  const tool = (name, description, inputSchema, handler) => raw(name, description, inputSchema, async (args) => text(await handler(args)));
  const file = (rel) => within(root, rel);

  async function savePreview(name, base64) {
    const dir = path.join(root, '.cullyard', 'previews');
    await fs.mkdir(dir, { recursive: true });
    const safe = String(name).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'preview';
    const out = path.join(dir, `${safe}.jpg`);
    await fs.writeFile(out, Buffer.from(base64, 'base64'));
    return path.relative(root, out);
  }

  // An edit returns { file: <absolute output>, ...details }. The output goes into the
  // log with its SHA-256, and long edits show up on the desk as a job with progress.
  const edit = (name, description, inputSchema, run, { job = false } = {}) =>
    tool(name, description, inputSchema, async (args) => {
      const label = args.file ?? args.name ?? name;
      const j = job ? startJob(root, name, String(label)) : null;
      try {
        const { file: out, sources, ...extra } = await run(args, { onProgress: j ? (p, stage) => j.progress(p, stage) : undefined });
        const result = await recordOutput(root, name, sources ?? [args.file ?? name], out, extra);
        await j?.done(result.output);
        return result;
      } catch (err) {
        await j?.fail(err);
        throw err;
      }
    });

  // ---- read -------------------------------------------------------------

  tool('scan_workspace', 'List every file in the workspace inbox with its kind, size and metadata: EXIF date, camera and lens for photos; artist, album, genre, year and BPM for songs; duration, frame size and fps for video; pages, title and author for PDFs.', {}, async () => ({
    workspace: root,
    files: await scanFolder(root),
  }));

  tool('describe_file', 'Return kind and full metadata for one file in the workspace.', {
    file: z.string().describe('path relative to the workspace'),
  }, async ({ file: rel }) => describeFileFull(file(rel), path.basename(rel), { rel }));

  tool('read_document', 'Return the text of a PDF, Word (.docx) or text-like file (txt, md, csv, json, html, code), so you can sort documents by what they say: invoices, contracts, CVs, receipts.', {
    file: z.string(),
    maxChars: z.number().int().min(500).max(100000).default(20000),
  }, async ({ file: rel, maxChars }) => ({ file: rel, ...(await readDocument(file(rel), { maxChars })) }));

  tool('list_kinds', 'List the file kinds Cullyard recognises.', {}, async () => ({ kinds: KINDS }));

  // ---- look -------------------------------------------------------------

  async function chooseImages({ files, lane }) {
    if (files?.length) return files;
    const dir = lane ? file(lane) : root;
    const listed = await scanFolder(dir, { meta: false });
    return listed.filter((f) => f.kind === 'image' || f.kind === 'raw').map((f) => (lane ? `${lane}/${f.name}` : f.name));
  }
  const pickSchema = {
    files: z.array(z.string()).optional().describe('paths relative to the workspace'),
    lane: z.string().optional().describe('use every image in this lane; omit both to use the inbox'),
  };

  const thresholdSchema = z.object({
    softRatio: z.number().min(0.05).max(0.95).optional(),
    softMinAbsolute: z.number().min(1).max(10000).optional(),
    darkMean: z.number().min(1).max(200).optional(),
    shadowClipPct: z.number().min(1).max(100).optional(),
    brightMean: z.number().min(50).max(255).optional(),
    highlightClipPct: z.number().min(1).max(100).optional(),
    burstHashDist: z.number().int().min(0).max(32).optional(),
    burstColourDist: z.number().min(0).max(100).optional(),
  }).optional();

  tool('assess_photos', 'Measure sharpness (per region on a denoised, normalised copy, so sharp subjects on blurred backgrounds and dark shots still score well), exposure and clipping for each photo, find near-duplicate bursts and mark the sharpest frame of each, and rank the set. Flags are relative to the well-exposed subset: soft, dark, bright, duplicate. Override defaults with thresholds for low-key, high-key or heavy-grain shoots. Treat flags as evidence, then look with contact_sheet or preview_image before rejecting a photo.', { ...pickSchema, thresholds: thresholdSchema },
    async (args) => assessPhotos(root, await chooseImages(args), args.thresholds));

  raw('contact_sheet', 'Return up to 16 photos as one numbered grid image you can look at, with a legend mapping numbers to files. Use it to compare a set: composition, faces, closed eyes, missed focus.', {
    ...pickSchema, offset: z.number().int().min(0).default(0).describe('skip this many photos, to page through a large set'),
  }, async ({ files, lane, offset }) => {
    const all = await chooseImages({ files, lane });
    const sheet = await contactSheet(root, all.slice(offset));
    const previewPath = await savePreview(`contact-sheet-${offset}`, sheet.data);
    return image(sheet.data, { legend: sheet.legend, total: all.length, nextOffset: offset + sheet.legend.length < all.length ? offset + sheet.legend.length : null, previewPath });
  });

  raw('preview_image', 'Return one photo as an image you can look at (up to 1024 px), with its measured quality. Use it to check focus on the eyes, expression or detail before deciding.', {
    file: z.string(), size: z.number().int().min(128).max(1024).default(768),
  }, async ({ file: rel, size }) => {
    const abs = file(rel);
    const [data, quality] = await Promise.all([previewImage(abs, size), measurePhoto(abs)]);
    const previewPath = await savePreview(`preview-${path.parse(rel).name}`, data);
    return image(data, { file: rel, previewPath, ...quality });
  });

  raw('video_frames', 'Look inside a video: frames sampled evenly through it (or through startSec-endSec) as one numbered grid image with timestamps. Use it to find the best take, spot black or shaky stretches, pick trim points, and to check a film after render_timeline.', {
    file: z.string(),
    count: z.number().int().min(1).max(16).default(8),
    startSec: z.number().min(0).default(0),
    endSec: z.number().positive().optional(),
  }, async ({ file: rel, count, startSec, endSec }) => {
    const { data, ...rest } = await videoFrames(file(rel), { count, startSec, endSec });
    const previewPath = await savePreview(`frames-${path.parse(rel).name}`, data);
    return image(data, { file: rel, previewPath, ...rest });
  });

  raw('analyze_audio', 'Hear a song, voice-over or the sound of a video by numbers: integrated loudness (LUFS), true peak, loudness range, silent stretches with times, and a waveform image. Use it to find dead air to trim, tracks that need normalising, and clipped masters.', {
    file: z.string(),
  }, async ({ file: rel }) => {
    const { data, ...rest } = await analyzeAudio(file(rel));
    const previewPath = await savePreview(`waveform-${path.parse(rel).name}`, data);
    return image(data, { file: rel, previewPath, ...rest });
  });

  // ---- sort -------------------------------------------------------------

  tool('list_lanes', 'Return the lanes and which file sits in which lane.', {}, async () => {
    const state = await loadState(root);
    return { lanes: state.lanes, assignments: state.assignments };
  });

  tool('create_lane', 'Create a custom lane, for example "Hero shots" or "Final cut".', {
    name: z.string().min(1).max(40),
  }, async ({ name }) => ({ lanes: await createLane(root, name) }));

  tool('move_to_lane', 'Move a file into a lane folder. Never overwrites. Give a short reason; the desk shows it to the person watching.', {
    file: z.string(),
    lane: z.string(),
    reason: z.string().max(160).optional().describe('why this file goes here, e.g. "sharpest of the burst" or "eyes closed"'),
  }, async ({ file: rel, lane, reason }) => moveToLane(root, rel, lane, reason));

  tool('group_files', `Group the files in the inbox (or one lane) by a property, to plan a sort: ${GROUP_BY.join(', ')}. Returns each group with a lane name you can pass to move_many. Nothing is moved.`, {
    by: z.enum(GROUP_BY),
    lane: z.string().optional(),
  }, async ({ by, lane }) => groupFiles(root, { by, lane }));

  tool('move_many', 'Move many files in one call, each with its own lane and reason. Missing lanes are created unless createLanes is false. One failure does not stop the rest.', {
    moves: z.array(z.object({ file: z.string(), lane: z.string(), reason: z.string().max(160).optional() })).min(1).max(500),
    createLanes: z.boolean().default(true),
  }, async ({ moves, createLanes }) => moveMany(root, moves, { createLanes }));

  tool('rename_files', 'Rename files in place from a pattern. Tokens: {name} {n} {date} {time} {year} {month} {artist} {title} {album} {track} {camera} {kind}. Examples: "{date}_{n}" for a shoot, "{artist} - {title}" for songs, "{track} {title}" for an album. Never overwrites; undo puts names back.', {
    files: z.array(z.string()).min(1).max(1000),
    pattern: z.string().min(3).max(120),
    start: z.number().int().min(0).default(1),
  }, async ({ files, pattern, start }) => renameFiles(root, files, pattern, { start }));

  tool('undo', 'Put back the last moves or renames, newest first. Works for changes made by the agent and by the person on the desk.', {
    count: z.number().int().min(1).max(100).default(1),
  }, async ({ count }) => undoLast(root, count));

  // ---- edit -------------------------------------------------------------

  edit('resize_image', 'Write a resized copy of an image next to the original.', {
    file: z.string(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    format: z.enum(['webp', 'jpg', 'png', 'avif']).default('webp'),
  }, async ({ file: rel, width, height, format }) => {
    const { output, ...rest } = await resizeImage(file(rel), { width, height, format });
    return { file: output, ...rest };
  });

  const imageOps = {
    aspect: z.string().optional().describe('crop to a ratio around the subject, e.g. "1:1", "4:5", "16:9", "9:16"'),
    crop: z.object({ left: z.number().int().min(0), top: z.number().int().min(0), width: z.number().int().positive(), height: z.number().int().positive() }).optional(),
    rotate: z.number().optional().describe('degrees clockwise, applied after EXIF orientation'),
    flipHorizontal: z.boolean().optional(),
    flipVertical: z.boolean().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    brightness: z.number().min(0.2).max(3).optional().describe('1 is unchanged'),
    contrast: z.number().min(0.2).max(3).optional().describe('1 is unchanged'),
    saturation: z.number().min(0).max(3).optional().describe('1 is unchanged, 0 is black and white'),
    hue: z.number().min(-180).max(180).optional(),
    warmth: z.number().min(-1).max(1).optional().describe('positive is warmer, negative cooler'),
    autoLevel: z.boolean().optional().describe('stretch the histogram; rescues flat or underexposed frames'),
    greyscale: z.boolean().optional(),
    sharpen: z.boolean().optional(),
    blur: z.number().min(0.3).max(50).optional(),
    watermark: z.string().max(80).optional(),
    watermarkPosition: z.enum(['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center']).optional(),
    format: z.enum(['jpg', 'png', 'webp', 'avif', 'tiff']).optional(),
    quality: z.number().int().min(30).max(100).optional(),
  };

  tool('edit_image', 'Adjust photos and write "<name>-edit" copies: crop to an aspect ratio around the subject, rotate, flip, resize, brightness, contrast, saturation, hue, warmth, auto level, black and white, sharpen, blur, text watermark, format. Give several files to apply the same look to a whole set. Check the result with preview_image.', {
    files: z.array(z.string()).min(1).max(200),
    ...imageOps,
  }, async ({ files, ...ops }) => {
    const results = [];
    for (const rel of files) {
      try {
        const { file: out, ...rest } = await editImage(file(rel), ops);
        results.push({ ok: true, source: rel, ...(await recordOutput(root, 'edit_image', rel, out, rest)) });
      } catch (err) {
        results.push({ ok: false, source: rel, error: err.message });
      }
    }
    return { edited: results.filter((r) => r.ok).length, results };
  });

  edit('trim_media', 'Cut a time range out of a video or audio file without re-encoding. Fast and lossless; cuts land on the nearest keyframe. Use edit_video for frame-exact cuts.', {
    file: z.string(),
    startSec: z.number().min(0),
    endSec: z.number().positive(),
  }, async ({ file: rel, startSec, endSec }) => {
    const { output, bytes, ...rest } = await trimMedia(file(rel), { startSec, endSec });
    return { file: output, ...rest };
  });

  edit('edit_video', 'Re-encode a video with edits, written as "<name>-edit.mp4": exact trim, speed (0.25-4, audio pitch kept), reframe to an aspect such as 9:16 for Reels and Shorts or 1:1, rotate, downscale, mute or change volume, fade in and out, and a caption burned in.', {
    file: z.string(),
    startSec: z.number().min(0).optional(),
    endSec: z.number().positive().optional(),
    speed: z.number().min(0.25).max(4).optional(),
    aspect: z.string().optional().describe('e.g. "9:16", "1:1", "4:5", "16:9"; crops the centre'),
    rotate: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional(),
    maxHeight: z.number().int().min(144).max(4320).optional(),
    mute: z.boolean().optional(),
    volumeDb: z.number().min(-40).max(20).optional(),
    fadeInSec: z.number().min(0).max(10).optional(),
    fadeOutSec: z.number().min(0).max(10).optional(),
    text: z.string().max(140).optional().describe('caption burned into the picture'),
    textPosition: z.enum(['bottom', 'top', 'center']).optional(),
  }, async ({ file: rel, ...opts }, ctx) => editVideo(file(rel), opts, ctx), { job: true });

  edit('edit_audio', 'Fix the sound of a song, voice track or video, written as "<name>-audio": normalise loudness to a target (-14 LUFS for streaming, -16 for podcasts), change gain, fade in and out, trim. On a video the picture is copied untouched.', {
    file: z.string(),
    normalizeLufs: z.number().min(-30).max(-6).optional(),
    gainDb: z.number().min(-30).max(20).optional(),
    fadeInSec: z.number().min(0).max(30).optional(),
    fadeOutSec: z.number().min(0).max(30).optional(),
    startSec: z.number().min(0).optional(),
    endSec: z.number().positive().optional(),
  }, async ({ file: rel, ...opts }, ctx) => editAudio(file(rel), opts, ctx), { job: true });

  edit('convert_media', 'Convert a video or audio file: a smaller MP4 for sharing, WebM, MOV, a looping GIF from part of a clip, or MP3, WAV, FLAC or M4A (also to pull the soundtrack out of a video).', {
    file: z.string(),
    to: z.enum(['mp4', 'mov', 'webm', 'gif', 'mp3', 'wav', 'flac', 'm4a']),
    quality: z.enum(['high', 'medium', 'small']).default('medium'),
    maxHeight: z.number().int().min(144).max(4320).optional(),
    startSec: z.number().min(0).default(0),
    durationSec: z.number().positive().optional(),
  }, async ({ file: rel, ...opts }, ctx) => convertMedia(file(rel), opts, ctx), { job: true });

  edit('export_frame', 'Save one frame of a video as a still image, for a thumbnail or cover.', {
    file: z.string(),
    atSec: z.number().min(0),
    format: z.enum(['jpg', 'png']).default('jpg'),
  }, async ({ file: rel, atSec, format }) => exportFrame(file(rel), atSec, format));

  const item = z.object({
    file: z.string().optional().describe('a video or a photo in the workspace'),
    start: z.number().min(0).optional().describe('video in-point, seconds'),
    end: z.number().positive().optional().describe('video out-point, seconds'),
    duration: z.number().min(0.5).max(60).optional().describe('seconds on screen, for photos (default 4) and titles (default 3)'),
    title: z.string().max(120).optional().describe('make this item a title card instead of a file'),
    subtitle: z.string().max(160).optional(),
    background: z.string().max(20).optional(),
    color: z.string().max(20).optional(),
    caption: z.string().max(140).optional().describe('text burned over this item'),
    captionPosition: z.enum(['bottom', 'top', 'center']).optional(),
    kenBurns: z.boolean().optional().describe('slow push-in on photos; default true'),
    mute: z.boolean().optional(),
    volume: z.number().min(0).max(4).optional(),
  });

  edit('render_timeline', 'Edit a film: put video clips (with in and out points), photos (with a slow push-in) and title cards on a timeline, join them with transitions, lay a music bed that ducks under speech, and render one MP4. Photos that do not fit the frame sit on a blurred copy of themselves. The recipe is saved in .cullyard/projects. Progress shows on the desk. Check the result with video_frames.', {
    name: z.string().min(1).max(60).default('film'),
    items: z.array(item).min(1).max(60),
    size: z.string().default('1920x1080').describe('e.g. 1920x1080, 1080x1920 for vertical, 1080x1080'),
    fps: z.number().int().min(12).max(60).default(30),
    transition: z.object({ type: z.enum(TRANSITIONS).default('fade'), duration: z.number().min(0.1).max(3).default(0.6) }).optional(),
    music: z.object({ file: z.string(), volume: z.number().min(0).max(2).default(0.35), duck: z.boolean().default(true) }).optional(),
    fade: z.boolean().default(true).describe('fade from and to black at the ends'),
    lane: z.string().optional().describe('write the film into this lane folder'),
  }, async (spec, ctx) => {
    for (const it of spec.items) if (!it.file && it.title == null) throw new Error('each item needs a file or a title');
    if (spec.lane) await createLane(root, spec.lane);
    const out = await renderTimeline(root, spec, ctx);
    return { ...out, sources: spec.items.map((i) => i.file ?? `title: ${i.title}`) };
  }, { job: true });

  edit('merge_pdfs', 'Join PDFs into one, in the order given.', {
    files: z.array(z.string()).min(2).max(200),
    name: z.string().max(60).default('merged'),
    lane: z.string().optional(),
  }, async ({ files, name, lane }) => {
    if (lane) await createLane(root, lane);
    return { ...(await mergePdfs(files.map(file), lane ? file(lane) : root, name)), sources: files };
  });

  edit('edit_pdf', 'Write "<name>-edit.pdf": keep a page range (e.g. "1-3,7"), rotate pages, add page numbers, add a diagonal watermark such as DRAFT or CONFIDENTIAL.', {
    file: z.string(),
    pages: z.string().optional(),
    rotate: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional(),
    pageNumbers: z.boolean().optional(),
    watermark: z.string().max(40).optional(),
  }, async ({ file: rel, ...opts }) => editPdf(file(rel), opts));

  edit('images_to_pdf', 'Put photos or scans into one PDF, one per page: A4 with a margin, or each page the size of its image.', {
    ...pickSchema,
    name: z.string().max(60).default('images'),
    pageSize: z.enum(['a4', 'fit']).default('a4'),
  }, async ({ files, lane, name, pageSize }) => {
    if (files?.length && lane) await createLane(root, lane);
    const list = await chooseImages({ files, lane });
    return { ...(await imagesToPdf(list.map(file), lane ? file(lane) : root, name, pageSize)), sources: list };
  });

  // ---- prove ------------------------------------------------------------

  tool('seal_run', 'Write the SHA-256 of the log into a Solana devnet memo, as proof of what was sorted and edited and when. The log holds the hash of every file an edit produced, so the seal covers the delivered files too.', {}, async () => sealRun(root));

  tool('verify_seal', 'Recompute the log hash at seal time and compare it with the memo on Solana devnet.', {
    signature: z.string().min(32),
  }, async ({ signature }) => verifySeal(root, signature));

  tool('log_digest', 'Show the current SHA-256 and entry count of the log, without sending anything.', {}, async () => logDigest(root));

  return { server, root };
}
