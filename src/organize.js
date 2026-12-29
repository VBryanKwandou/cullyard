// Sorting by what files are, not only by how they look: group by date, camera,
// artist, album, genre, orientation, resolution, length or size; move many files
// in one call; rename from a pattern such as "{artist} - {title}".
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { scanFolder, describeFile } from './scan.js';
import { loadState, saveState, createLane, moveToLane, pushUndo, appendLog, safeLaneName } from './lanes.js';
import { within } from './workspace.js';

const day = (f) => (f.taken ?? f.modified ?? '').slice(0, 10);

const GROUPERS = {
  kind: (f) => f.kind,
  extension: (f) => f.ext || 'no extension',
  year: (f) => String(f.taken?.slice(0, 4) ?? f.year ?? f.modified.slice(0, 4)),
  month: (f) => (f.taken ?? f.modified).slice(0, 7),
  day,
  artist: (f) => f.artist || 'Unknown artist',
  album: (f) => f.album || 'Unknown album',
  genre: (f) => f.genre?.split(',')[0].trim() || 'No genre',
  camera: (f) => f.camera || 'No camera data',
  orientation: (f) => (!f.width || !f.height ? 'n/a' : f.width > f.height * 1.05 ? 'Landscape' : f.height > f.width * 1.05 ? 'Portrait' : 'Square'),
  resolution: (f) => {
    const m = Math.max(f.width ?? 0, f.height ?? 0);
    return !m ? 'n/a' : m >= 3840 ? '4K and up' : m >= 1920 ? 'Full HD' : m >= 1280 ? 'HD' : 'Small';
  },
  length: (f) => (f.durationSec == null ? 'n/a' : f.durationSec < 30 ? 'Under 30 s' : f.durationSec < 300 ? 'Under 5 min' : f.durationSec < 1200 ? 'Under 20 min' : 'Long'),
  size: (f) => (f.bytes < 1048576 ? 'Under 1 MB' : f.bytes < 104857600 ? 'Under 100 MB' : '100 MB and up'),
};
export const GROUP_BY = Object.keys(GROUPERS);

// A lane name that the folder rules accept, from any group key.
function laneFor(key) {
  const clean = String(key).replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 40);
  try { return safeLaneName(clean); } catch { return 'Other'; }
}

export async function groupFiles(root, { by, lane } = {}) {
  const fn = GROUPERS[by];
  if (!fn) throw new Error(`group by one of: ${GROUP_BY.join(', ')}`);
  const dir = lane ? within(root, lane) : root;
  const files = await scanFolder(dir);
  const groups = new Map();
  for (const f of files) {
    const key = fn(f);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(lane ? `${lane}/${f.name}` : f.name);
  }
  return {
    by,
    total: files.length,
    groups: [...groups].map(([key, list]) => ({ key, lane: laneFor(key), count: list.length, files: list })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
  };
}

// Moves a batch. One bad entry does not stop the rest; each result says what happened.
export async function moveMany(root, moves, { createLanes = true } = {}) {
  const results = [];
  for (const m of moves) {
    try {
      if (createLanes && !(await loadState(root)).lanes.includes(m.lane)) await createLane(root, m.lane);
      results.push({ ok: true, ...(await moveToLane(root, m.file, m.lane, m.reason)) });
    } catch (err) {
      results.push({ ok: false, file: m.file, lane: m.lane, error: err.message });
    }
  }
  return { moved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;

// Fills a pattern for one file. Tokens: {name} {n} {date} {time} {year} {month}
// {artist} {title} {album} {track} {camera} {kind}. Unknown values become "unknown".
export function fillPattern(pattern, f, n, width) {
  const taken = f.taken ?? f.modified;
  const values = {
    name: path.parse(f.name).name,
    n: String(n).padStart(width, '0'),
    date: day(f),
    time: taken.slice(11, 19).replace(/:/g, ''),
    year: String(f.year ?? taken.slice(0, 4)),
    month: taken.slice(0, 7),
    artist: f.artist, title: f.title, album: f.album,
    track: f.track != null ? String(f.track).padStart(2, '0') : undefined,
    camera: f.camera, kind: f.kind,
  };
  const stem = pattern.replace(/\{(\w+)\}/g, (all, k) => (k in values ? String(values[k] ?? 'unknown') : all));
  return stem.replace(ILLEGAL, '-').replace(/\s+/g, ' ').trim().slice(0, 180);
}

export async function renameFiles(root, files, pattern, { start = 1 } = {}) {
  if (!/\{\w+\}/.test(pattern)) throw new Error('pattern needs at least one token, e.g. "{date}_{n}"');
  const width = Math.max(2, String(start + files.length - 1).length);
  const state = await loadState(root);
  const results = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const abs = within(root, files[i]);
      const dir = path.dirname(abs);
      const f = await describeFile(abs, path.basename(abs));
      const ext = path.extname(abs);
      let stem = fillPattern(pattern, f, start + i, width);
      if (!stem) { results.push({ ok: false, file: files[i], error: 'pattern produced an empty name' }); continue; }
      let target = path.join(dir, stem + ext);
      if (target === abs) { results.push({ ok: true, file: files[i], unchanged: true }); continue; }
      for (let k = 2; k < 1000; k++) {
        try { await fs.access(target); target = path.join(dir, `${stem} (${k})${ext}`); } catch { break; }
      }
      await fs.rename(abs, target);
      const from = path.relative(root, abs);
      const to = path.relative(root, target);
      if (state.assignments[from]) { state.assignments[to] = state.assignments[from]; delete state.assignments[from]; }
      await pushUndo(root, { from, to });
      await appendLog(root, { action: 'rename', file: path.basename(abs), to: path.basename(target) });
      results.push({ ok: true, from, to });
    }
  } finally {
    await saveState(root, state);
  }
  return { renamed: results.filter((r) => r.ok && !r.unchanged).length, results };
}
