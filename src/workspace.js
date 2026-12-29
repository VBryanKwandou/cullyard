// Shared rules for touching the workspace: stay inside it, never overwrite, and
// write every produced file into the log with its SHA-256, so a devnet seal covers
// the delivered files and not only the moves.
import { promises as fs, createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { appendLog } from './lanes.js';

export function within(root, rel) {
  const base = path.resolve(root);
  const abs = path.resolve(base, String(rel ?? ''));
  if (!abs.startsWith(base + path.sep)) throw new Error(`${rel} is outside the workspace`);
  return abs;
}

// "name-edit.jpg", then "name-edit (2).jpg", and so on.
export async function freeOutput(dir, stem, ext) {
  for (let i = 1; i < 1000; i++) {
    const file = path.join(dir, `${stem}${i === 1 ? '' : ` (${i})`}.${ext}`);
    try { await fs.access(file); } catch { return file; }
  }
  throw new Error(`too many files named ${stem}.${ext}`);
}

export function sha256File(abs) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(abs).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

export async function recordOutput(root, tool, sources, output, extra = {}) {
  const sha256 = await sha256File(output);
  const bytes = (await fs.stat(output)).size;
  const rel = path.relative(root, output);
  const from = [].concat(sources).map((s) => path.basename(s));
  await appendLog(root, { action: 'edit', tool, file: from.length === 1 ? from[0] : `${from.length} files`, output: rel, sha256 });
  return { output: rel, bytes, sha256, ...extra };
}

// Long renders report progress through .cullyard/jobs.json; the desk polls it.
const JOBS = (root) => path.join(root, '.cullyard', 'jobs.json');

async function readJobs(root) {
  try { return JSON.parse(await fs.readFile(JOBS(root), 'utf8')); } catch { return []; }
}

let queue = Promise.resolve();
function writeJob(root, job) {
  queue = queue.then(async () => {
    const jobs = (await readJobs(root)).filter((j) => j.id !== job.id);
    jobs.unshift({ ...job });
    await fs.mkdir(path.dirname(JOBS(root)), { recursive: true });
    await fs.writeFile(JOBS(root), JSON.stringify(jobs.slice(0, 8), null, 2));
  }).catch(() => {});
  return queue;
}

export async function loadJobs(root) {
  return readJobs(root);
}

export function startJob(root, tool, label) {
  const job = { id: randomUUID().slice(0, 8), tool, label, status: 'running', progress: 0, stage: '', started: new Date().toISOString() };
  let last = 0;
  writeJob(root, job);
  return {
    id: job.id,
    progress(p, stage) {
      job.progress = Math.round(Math.max(job.progress, p) * 100) / 100;
      if (stage) job.stage = stage;
      if (Date.now() - last > 400) { last = Date.now(); writeJob(root, job); }
    },
    async done(output) { Object.assign(job, { status: 'done', progress: 1, stage: '', output }); await writeJob(root, job); },
    async fail(err) { Object.assign(job, { status: 'failed', error: String(err.message ?? err).slice(0, 200) }); await writeJob(root, job); },
  };
}
