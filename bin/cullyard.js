#!/usr/bin/env node
// Usage: cullyard [workspace-folder] [--no-desk] [--desk-only] [--open] [--port <n>]
// Speaks MCP over stdio and opens the desk on http://127.0.0.1:4870.
// Logs go to stderr so they never corrupt the protocol stream.
import process from 'node:process';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';

// stdout belongs to the MCP protocol. Libraries that print warnings (pdf.js does)
// would corrupt it, so everything they print goes to stderr instead.
console.log = console.info = console.warn = console.debug = (...a) => console.error(...a);
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from '../src/server.js';
import { startDesk } from '../src/desk-server.js';

const args = process.argv.slice(2);
const noDesk = args.includes('--no-desk');
const deskOnly = args.includes('--desk-only');
const openBrowser = args.includes('--open');

let port = Number(process.env.CULLYARD_PORT ?? 4870);
let workspace = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--port' && args[i + 1]) {
    port = Number(args[++i]);
    continue;
  }
  if (a.startsWith('--port=')) {
    port = Number(a.slice('--port='.length));
    continue;
  }
  if (a.startsWith('--')) continue;
  if (!workspace) workspace = a;
}
if (!Number.isInteger(port) || port < 1 || port > 65535) port = 4870;

const root = path.resolve(workspace ?? process.cwd());
await fs.mkdir(root, { recursive: true });

function launchBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* opening the browser is optional */ }
}

if (!deskOnly) {
  const { server } = createServer({ workspace: root });
  await server.connect(new StdioServerTransport());
  console.error(`cullyard: workspace ${root}`);
}

if (!noDesk || deskOnly) {
  const desk = await startDesk({ root, port });
  const activePort = desk ? desk.address().port : port;
  const url = `http://127.0.0.1:${activePort}`;
  if (desk) console.error(`cullyard: desk on ${url}`);
  if (openBrowser) launchBrowser(url);
  if (deskOnly && desk) {
    const stop = () => { desk.close(() => process.exit(0)); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
}
