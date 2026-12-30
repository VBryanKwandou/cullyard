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
