// Lanes are plain folders inside the workspace. A file's lane is recorded in
// .cullyard/lanes.json so the desk and the agent always agree on where it sits.
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const DEFAULT_LANES = ['Picks', 'Maybe', 'Rejects'];
const STATE_DIR = '.cullyard';
const STATE_FILE = 'lanes.json';
const LOG_FILE = 'log.jsonl';

export function safeLaneName(name) {
  const clean = String(name ?? '').trim();
  if (!clean || clean.length > 40) throw new Error('lane name must be 1-40 characters');
  if (/[\\/:*?"<>|]/.test(clean) || clean === '.' || clean === '..' || clean.endsWith('.')) {
    throw new Error(`lane name "${clean}" contains characters not allowed in a folder name`);
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(clean)) {
    throw new Error(`lane name "${clean}" is reserved on Windows`);
  }
  return clean;
}

export async function loadState(root) {
  const file = path.join(root, STATE_DIR, STATE_FILE);
  try {
    const state = JSON.parse(await fs.readFile(file, 'utf8'));
    state.lanes ??= [...DEFAULT_LANES];
    state.assignments ??= {};
    return state;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return { lanes: [...DEFAULT_LANES], assignments: {} };
  }
}

export async function saveState(root, state) {
  const dir = path.join(root, STATE_DIR);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, STATE_FILE), JSON.stringify(state, null, 2));
}

export async function appendLog(root, entry) {
  const dir = path.join(root, STATE_DIR);
  await fs.mkdir(dir, { recursive: true });
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
  await fs.appendFile(path.join(dir, LOG_FILE), line);
}

export async function createLane(root, name) {
  const lane = safeLaneName(name);
  const state = await loadState(root);
  if (!state.lanes.includes(lane)) state.lanes.push(lane);
  await saveState(root, state);
  await fs.mkdir(path.join(root, lane), { recursive: true });
  return state.lanes;
}

// Moves a file into a lane folder inside the workspace. Refuses to leave the root
// and never overwrites an existing file.
export async function moveToLane(root, relFile, lane, reason) {
  const laneName = safeLaneName(lane);
  const state = await loadState(root);
  if (!state.lanes.includes(laneName)) throw new Error(`unknown lane "${laneName}"`);

  const from = path.resolve(root, relFile);
  if (!from.startsWith(path.resolve(root) + path.sep)) throw new Error('file is outside the workspace');
  const base = path.basename(from);
  const destDir = path.join(root, laneName);
  const to = path.join(destDir, base);

  await fs.mkdir(destDir, { recursive: true });
  try {
    await fs.access(to);
    throw new Error(`"${base}" already exists in lane ${laneName}`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  await fs.rename(from, to);

  const rel = path.relative(root, to);
  delete state.assignments[path.relative(root, from)];
  state.assignments[rel] = laneName;
  await saveState(root, state);
  await pushUndo(root, { from: path.relative(root, from), to: rel });
  const why = reason ? String(reason).trim().slice(0, 160) : '';
  await appendLog(root, { action: 'move', file: base, lane: laneName, ...(why && { reason: why }) });
  return { from: path.relative(root, from), to: rel, lane: laneName, ...(why && { reason: why }) };
}

// Every move and rename is a {from, to} pair on a stack, so the last ones can be
// put back. The stack keeps the most recent 500.
const UNDO_FILE = 'undo.json';

async function readUndo(root) {
  try { return JSON.parse(await fs.readFile(path.join(root, STATE_DIR, UNDO_FILE), 'utf8')); } catch { return []; }
}

async function writeUndo(root, stack) {
  await fs.mkdir(path.join(root, STATE_DIR), { recursive: true });
  await fs.writeFile(path.join(root, STATE_DIR, UNDO_FILE), JSON.stringify(stack.slice(-500)));
}

export async function pushUndo(root, step) {
  const stack = await readUndo(root);
  stack.push(step);
  await writeUndo(root, stack);
}

export async function undoCount(root) {
  return (await readUndo(root)).length;
}

export async function undoLast(root, count = 1) {
  const stack = await readUndo(root);
  const state = await loadState(root);
  const undone = [];
  if (!stack.length) throw new Error('nothing to undo');
  try {
    for (let i = 0; i < count && stack.length; i++) {
      const step = stack[stack.length - 1];
      const now = path.resolve(root, step.to);
      const back = path.resolve(root, step.from);
      const inRoot = (p) => p.startsWith(path.resolve(root) + path.sep);
      if (!inRoot(now) || !inRoot(back)) throw new Error('undo step points outside the workspace');
      try { await fs.access(back); throw new Error(`cannot undo: ${step.from} exists again`); } catch (err) { if (err.code !== 'ENOENT') throw err; }
      await fs.mkdir(path.dirname(back), { recursive: true });
      await fs.rename(now, back);
      stack.pop();
      delete state.assignments[step.to];
      const lane = path.dirname(step.from);
      if (lane !== '.' && state.lanes.includes(lane)) state.assignments[step.from] = lane;
      undone.push(step);
      await appendLog(root, { action: 'undo', file: path.basename(step.from), from: step.to, to: step.from });
    }
  } finally {
    await writeUndo(root, stack);
    await saveState(root, state);
  }
  return { undone, remaining: stack.length };
}
