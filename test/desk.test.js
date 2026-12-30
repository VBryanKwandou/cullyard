import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createDesk } from '../src/desk-server.js';
import { logDigest, memoText } from '../src/seal.js';

async function withDesk(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cullyard-desk-'));
  const desk = createDesk({ root });
  await new Promise((r) => desk.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${desk.address().port}`;
  try { await fn({ root, base }); } finally { desk.close(); }
}

test('desk: serves the UI', async () => {
  await withDesk(async ({ base }) => {
    const res = await fetch(base + '/');
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Cullyard Desk/);
    const res2 = await fetch(base + '/');
    const html = await res2.text();
    assert.ok(html.includes('pane-inspector'), 'missing pane-inspector');
    assert.ok(html.includes('viewer-meta'), 'missing viewer-meta');
    assert.ok(html.includes('viewer-download'), 'missing viewer-download');
  });
});

test('desk: upload, no overwrite, move, state, log', async () => {
  await withDesk(async ({ root, base }) => {
    let res = await fetch(`${base}/api/upload?name=song.mp3`, { method: 'POST', body: 'abc' });
    assert.equal(res.status, 201);
    res = await fetch(`${base}/api/upload?name=song.mp3`, { method: 'POST', body: 'def' });
    assert.equal((await res.json()).name, 'song (2).mp3');
    assert.equal(await fs.readFile(path.join(root, 'song.mp3'), 'utf8'), 'abc');

    res = await fetch(`${base}/api/move`, { method: 'POST', body: JSON.stringify({ file: 'song.mp3', lane: 'Maybe' }) });
    assert.equal(res.status, 200);
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.deepEqual(state.inbox.map((f) => f.name), ['song (2).mp3']);
    assert.equal(state.lanes.Maybe[0].name, 'song.mp3');
    assert.equal(state.log[0].action, 'move');
  });
});

test('desk: byte ranges for the player, undo, document text, jobs in state', async () => {
  await withDesk(async ({ root, base }) => {
    await fs.writeFile(path.join(root, 'clip.mp4'), '0123456789');
    let res = await fetch(`${base}/api/file?path=clip.mp4`, { headers: { range: 'bytes=2-5' } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(await res.text(), '2345');
    res = await fetch(`${base}/api/file?path=clip.mp4`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await res.text(), '0123456789');
    res = await fetch(`${base}/api/file?path=clip.mp4`, { headers: { range: 'bytes=-3' } });
    assert.equal(await res.text(), '789');
    assert.equal((await fetch(`${base}/api/file?path=clip.mp4`, { headers: { range: 'bytes=50-' } })).status, 416);

    assert.equal((await (await fetch(`${base}/api/state`)).json()).undo, 0);
    await fetch(`${base}/api/move`, { method: 'POST', body: JSON.stringify({ file: 'clip.mp4', lane: 'Picks' }) });
    let state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.undo, 1);
    assert.deepEqual(state.jobs, []);
    res = await fetch(`${base}/api/undo`, { method: 'POST' });
    assert.equal(res.status, 200);
    state = await (await fetch(`${base}/api/state`)).json();
    assert.deepEqual(state.inbox.map((f) => f.name), ['clip.mp4']);
    assert.equal(state.log[0].action, 'undo');
    assert.equal((await fetch(`${base}/api/undo`, { method: 'POST' })).status, 400);

    await fs.writeFile(path.join(root, 'brief.md'), '# Brief\nship it');
    assert.equal((await (await fetch(`${base}/api/read?path=brief.md`)).json()).text, '# Brief\nship it');
    assert.equal((await fetch(`${base}/api/read?path=../x.md`)).status, 403);
  });
});

test('desk: refuses path traversal, hidden names and cross-origin writes', async () => {
  await withDesk(async ({ base }) => {
    assert.equal((await fetch(`${base}/api/file?path=../../etc/hosts`)).status, 403);
    assert.equal((await fetch(`${base}/api/upload?name=.env`, { method: 'POST', body: 'x' })).status, 400);
    const res = await fetch(`${base}/api/lane`, { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{"name":"x"}' });
    assert.equal(res.status, 403);
  });
});

test('desk: /api/health CORS is strictly scoped and non-loopback Host is rejected', async () => {
  const http = await import('node:http');
  await withDesk(async ({ base }) => {
    const port = Number(new URL(base).port);
    const ok = await fetch(`${base}/api/health`, { headers: { origin: 'https://cullyard.vercel.app' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://cullyard.vercel.app');
    const body = await ok.json();
    assert.equal(body.ok, true);
    assert.equal(body.name, 'cullyard');
    assert.equal(body.tools, 30);
    assert.ok(body.workspaceName);

    const badOrigin = await fetch(`${base}/api/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(badOrigin.status, 200);
    assert.equal(badOrigin.headers.get('access-control-allow-origin'), null);

    const stateRes = await fetch(`${base}/api/state`, { headers: { origin: 'https://cullyard.vercel.app' } });
    assert.equal(stateRes.headers.get('access-control-allow-origin'), null);

    const headHealth = await fetch(`${base}/api/health`, { method: 'HEAD' });
    assert.equal(headHealth.status, 200);
    assert.equal(headHealth.headers.get('x-content-type-options'), 'nosniff');

    const badHost = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/health', headers: { host: 'evil.example' } }, (r) => {
        r.resume();
        r.on('end', () => resolve(r.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(badHost, 403);
  });
});

test('desk: /api/thumb generates and caches <=160px JPEG thumbnails with nosniff', async () => {
  const sharp = (await import('sharp')).default;
  await withDesk(async ({ root, base }) => {
    await sharp({ create: { width: 800, height: 600, channels: 3, background: '#3a6ea5' } }).jpeg({ quality: 90 }).toFile(path.join(root, 'big.jpg'));
    const res1 = await fetch(`${base}/api/thumb?path=big.jpg`);
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res1.headers.get('content-type'), 'image/jpeg');
    const buf = Buffer.from(await res1.arrayBuffer());
    const meta = await sharp(buf).metadata();
    assert.ok(meta.width <= 160 && meta.height <= 160, `${meta.width}x${meta.height}`);
    const thumbs = await fs.readdir(path.join(root, '.cullyard', 'thumbs'));
    assert.equal(thumbs.length, 1);
    const headThumb = await fetch(`${base}/api/thumb?path=big.jpg`, { method: 'HEAD' });
    assert.equal(headThumb.status, 200);
    assert.equal(headThumb.headers.get('content-type'), 'image/jpeg');
    assert.equal(headThumb.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(`${base}/api/thumb?path=../secret.jpg`)).status, 403);

    const res320 = await fetch(`${base}/api/thumb?path=big.jpg&size=320`);
    assert.equal(res320.status, 200);
    const meta320 = await sharp(Buffer.from(await res320.arrayBuffer())).metadata();
    assert.ok(meta320.width <= 320 && meta320.height <= 320, `${meta320.width}x${meta320.height}`);
  });
});

test('desk: /api/file?download=1, /api/preview, and /api/meta work with nosniff and traversal checks', async () => {
  const sharp = (await import('sharp')).default;
  await withDesk(async ({ root, base }) => {
    const imgPath = path.join(root, 'big.jpg');
    await sharp({ create: { width: 800, height: 600, channels: 3, background: '#4a7a5a' } }).jpeg({ quality: 90 }).toFile(imgPath);
    const diskBytes = await fs.readFile(imgPath);
    const diskHash = createHash('sha256').update(diskBytes).digest('hex');

    const dlGet = await fetch(`${base}/api/file?path=big.jpg&download=1`);
    assert.equal(dlGet.status, 200);
    assert.equal(dlGet.headers.get('x-content-type-options'), 'nosniff');
    assert.match(dlGet.headers.get('content-disposition') ?? '', /^attachment; filename="big\.jpg"/);
    const dlBuf = Buffer.from(await dlGet.arrayBuffer());
    assert.deepEqual(dlBuf, diskBytes);

    const dlHead = await fetch(`${base}/api/file?path=big.jpg&download=1`, { method: 'HEAD' });
    assert.equal(dlHead.status, 200);
    assert.match(dlHead.headers.get('content-disposition') ?? '', /^attachment; filename="big\.jpg"/);
    assert.equal(Number(dlHead.headers.get('content-length')), diskBytes.length);
    assert.equal((await fetch(`${base}/api/file?path=../secret.jpg&download=1`)).status, 403);

    const prevGet = await fetch(`${base}/api/preview?path=big.jpg&size=512`);
    assert.equal(prevGet.status, 200);
    assert.equal(prevGet.headers.get('content-type'), 'image/jpeg');
    assert.equal(prevGet.headers.get('x-content-type-options'), 'nosniff');
    const prevMeta = await sharp(Buffer.from(await prevGet.arrayBuffer())).metadata();
    assert.ok(prevMeta.width <= 512 && prevMeta.height <= 512, `${prevMeta.width}x${prevMeta.height}`);
    const prevFiles = await fs.readdir(path.join(root, '.cullyard', 'previews-web'));
    assert.equal(prevFiles.length, 1);

    const prevHead = await fetch(`${base}/api/preview?path=big.jpg&size=512`, { method: 'HEAD' });
    assert.equal(prevHead.status, 200);
    assert.equal(prevHead.headers.get('content-type'), 'image/jpeg');
    assert.equal((await fetch(`${base}/api/preview?path=../secret.jpg`)).status, 403);
    assert.equal((await fetch(`${base}/api/preview?path=missing.jpg`)).status, 404);

    const metaRes = await fetch(`${base}/api/meta?path=big.jpg`);
    assert.equal(metaRes.status, 200);
    assert.equal(metaRes.headers.get('x-content-type-options'), 'nosniff');
    const meta = await metaRes.json();
    assert.equal(meta.width, 800);
    assert.equal(meta.height, 600);
    assert.equal(meta.megapixels, 0.48);
    assert.equal(meta.aspectRatio, '4:3');
    assert.equal(meta.sha256, diskHash);
    assert.equal(typeof meta.measured?.sharpness, 'number');
    assert.equal(typeof meta.measured?.exposure?.mean, 'number');
    assert.equal(typeof meta.exif, 'object');
    assert.equal((await fetch(`${base}/api/meta?path=../secret.jpg`)).status, 403);
    assert.equal((await fetch(`${base}/api/meta?path=missing.jpg`)).status, 404);
  });
});

test('seal: digest matches a plain sha256 of the log and the memo format is stable', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cullyard-seal-'));
  assert.equal((await logDigest(root)).entries, 0);
  await fs.mkdir(path.join(root, '.cullyard'));
  const log = '{"action":"move"}\n{"action":"move"}\n';
  await fs.writeFile(path.join(root, '.cullyard', 'log.jsonl'), log);
  const d = await logDigest(root);
  assert.equal(d.sha256, createHash('sha256').update(log).digest('hex'));
  assert.equal(d.entries, 2);
  assert.equal(memoText(d), `cullyard:v1 log=${d.sha256} entries=2`);
});
