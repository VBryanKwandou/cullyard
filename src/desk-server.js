// The desk: a small local web app on 127.0.0.1. You drop files in, the agent sorts
// them over MCP, and both sides read the same folders and the same lanes.json.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanFolder } from './scan.js';
import { loadState, createLane, moveToLane, appendLog, undoLast, undoCount } from './lanes.js';
import { loadQuality } from './look.js';
import { loadJobs } from './workspace.js';
import { readDocument } from './docs.js';

const DESK_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'desk');
const STATIC = { '/': 'index.html', '/desk.css': 'desk.css', '/desk.js': 'desk.js', '/i18n.js': 'i18n.js' };
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.avif': 'image/avif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.pdf': 'application/pdf',
};
const MAX_UPLOAD = 2 * 1024 ** 3;

export async function deskState(root) {
  const state = await loadState(root);
  const inbox = await scanFolder(root, { meta: false });
  const lanes = {};
  for (const lane of state.lanes) {
    lanes[lane] = await scanFolder(path.join(root, lane), { meta: false }).catch(() => []);
  }
  const log = await fs.readFile(path.join(root, '.cullyard', 'log.jsonl'), 'utf8').catch(() => '');
  const recent = log.split('\n').filter(Boolean).slice(-40).map((l) => JSON.parse(l)).reverse();
  return {
    workspace: root, laneOrder: state.lanes, inbox, lanes, log: recent,
    quality: await loadQuality(root), jobs: await loadJobs(root), undo: await undoCount(root),
  };
}

// Serves a file with byte ranges, so the desk's video player can seek.
async function sendFile(req, res, abs) {
  const st = await fs.stat(abs);
  const type = TYPES[path.extname(abs).toLowerCase()] ?? 'application/octet-stream';
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) {
      res.writeHead(416, { 'content-range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}`, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
    return createReadStream(abs, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
  createReadStream(abs).pipe(res);
}

function inside(root, rel) {
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(path.resolve(root) + path.sep)) throw Object.assign(new Error('outside workspace'), { status: 403 });
  return abs;
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
  }
  return JSON.parse(body || '{}');
}

// Picks "name (2).ext" when "name.ext" is taken, so a drop never overwrites.
async function freeName(dir, name) {
  const { name: stem, ext } = path.parse(name);
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? name : `${stem} (${i})${ext}`;
    try { await fs.access(path.join(dir, candidate)); } catch { return candidate; }
  }
  throw new Error('too many files with this name');
}

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

function allowedHealthOrigin(origin) {
  if (!origin) return null;
  try {
    const u = new URL(origin);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return origin;
    if (u.protocol === 'https:' && (u.hostname === 'cullyard.vercel.app' || u.hostname.endsWith('.vercel.app'))) return origin;
  } catch { /* ignore malformed origin */ }
  return null;
}

export function createDesk({ root, version = '0.3.2' }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, body, type = 'application/json', extraHeaders = {}) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extraHeaders });
      res.end(req.method === 'HEAD' || body === null ? undefined : type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      // Refuse DNS-rebinding or non-loopback Host headers.
      if (req.headers.host && !LOOPBACK_HOST.test(req.headers.host)) {
        return send(403, { error: 'non-loopback host refused' });
      }
      // CORS is granted strictly on /api/health so the live site can detect a running desk.
      if (url.pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS')) {
        const okOrigin = allowedHealthOrigin(req.headers.origin);
        const cors = okOrigin ? { 'access-control-allow-origin': okOrigin, 'access-control-allow-methods': 'GET, OPTIONS', 'vary': 'Origin' } : {};
        if (req.method === 'OPTIONS') return send(204, null, 'application/json', cors);
        const state = await loadState(root);
        const inbox = await scanFolder(root, { meta: false });
        return send(200, {
          ok: true, name: 'cullyard', version,
          workspaceName: path.basename(root),
          tools: 30, lanes: state.lanes.length, inboxCount: inbox.length,
        }, 'application/json', cors);
      }
      // Only same-origin requests may change files.
      if (req.method !== 'GET' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
        return send(403, { error: 'cross-origin request refused' });
      }
      if (req.method === 'GET' && STATIC[url.pathname]) {
        const file = path.join(DESK_DIR, STATIC[url.pathname]);
        return send(200, await fs.readFile(file), TYPES[path.extname(file)]);
      }
      if (req.method === 'GET' && url.pathname === '/api/state') return send(200, await deskState(root));
      if (req.method === 'GET' && url.pathname === '/api/file') {
        return sendFile(req, res, inside(root, url.searchParams.get('path') ?? ''));
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/thumb') {
        const rel = url.searchParams.get('path') ?? '';
        const abs = inside(root, rel);
        try {
          const st = await fs.stat(abs);
          const key = createHash('sha1').update(`${rel}:${st.size}:${st.mtimeMs}`).digest('hex');
          const thumbDir = path.join(root, '.cullyard', 'thumbs');
          const thumbFile = path.join(thumbDir, `${key}.jpg`);
          try {
            await fs.access(thumbFile);
          } catch {
            const sharp = (await import('sharp')).default;
            await fs.mkdir(thumbDir, { recursive: true });
            const buf = await sharp(abs, { failOn: 'none' }).rotate().resize(160, 160, { fit: 'cover' }).jpeg({ quality: 75 }).toBuffer();
            await fs.writeFile(thumbFile, buf);
          }
          const data = await fs.readFile(thumbFile);
          res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': data.length, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
          return res.end(req.method === 'HEAD' ? undefined : data);
        } catch {
          return sendFile(req, res, abs);
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/read') {
        const doc = await readDocument(inside(root, url.searchParams.get('path') ?? ''), { maxChars: 40000 });
        return send(200, doc);
      }
      if (req.method === 'POST' && url.pathname === '/api/undo') {
        return send(200, await undoLast(root, 1));
      }
      if (req.method === 'POST' && url.pathname === '/api/upload') {
        const raw = path.basename(url.searchParams.get('name') ?? '');
        if (!raw || raw.startsWith('.')) return send(400, { error: 'bad file name' });
        const size = Number(req.headers['content-length'] ?? 0);
        if (size > MAX_UPLOAD) return send(413, { error: 'file larger than 2 GB' });
        const name = await freeName(root, raw);
        await fs.writeFile(path.join(root, name), req);
        await appendLog(root, { action: 'drop', file: name, by: 'desk' });
        return send(201, { name });
      }
      if (req.method === 'POST' && url.pathname === '/api/move') {
        const { file, lane } = await readJson(req);
        return send(200, await moveToLane(root, file, lane));
      }
      if (req.method === 'POST' && url.pathname === '/api/lane') {
        const { name } = await readJson(req);
        return send(200, { lanes: await createLane(root, name) });
      }
      send(404, { error: 'not found' });
    } catch (err) {
      send(err.status ?? (err.code === 'ENOENT' ? 404 : 400), { error: err.message });
    }
  });
}

export function startDesk({ root, port = Number(process.env.CULLYARD_PORT ?? 4870) }) {
  const desk = createDesk({ root });
  return new Promise((resolve) => {
    desk.once('error', (err) => {
      console.error(`desk not started (${err.code}); MCP tools still work`);
      resolve(null);
    });
    desk.listen(port, '127.0.0.1', () => resolve(desk));
  });
}
