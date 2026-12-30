// Packages Cullyard runtime files into web/cullyard-app.zip and copies the Windows
// installer scripts (Cullyard.cmd, install.ps1) into web/ for direct Vercel hosting.
import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.join(root, 'web');
const outZip = path.join(web, 'cullyard-app.zip');
const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'cullyard-dist-'));

const INCLUDE = ['bin', 'src', 'desk', 'package.json', 'package-lock.json', 'LICENSE', 'README.md'];

try {
  await fs.mkdir(web, { recursive: true });
  for (const item of INCLUDE) {
    const src = path.join(root, item);
    const dst = path.join(stage, item);
    await fs.cp(src, dst, { recursive: true });
  }
  await fs.rm(outZip, { force: true });
  if (process.platform === 'win32') {
    const r = spawnSync('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      'Compress-Archive -Path (Join-Path $env:CY_STAGE "*") -DestinationPath $env:CY_ZIP -Force',
    ], { env: { ...process.env, CY_STAGE: stage, CY_ZIP: outZip }, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('Compress-Archive failed');
  } else {
    const r = spawnSync('zip', ['-r', '-q', outZip, '.'], { cwd: stage, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('zip failed');
  }

  // Normalize Cullyard.cmd to CRLF for Windows cmd.exe reliability.
  const cmdSrc = await fs.readFile(path.join(root, 'install', 'Cullyard.cmd'), 'utf8');
  await fs.writeFile(path.join(web, 'Cullyard.cmd'), cmdSrc.replace(/\r?\n/g, '\r\n'), 'utf8');
  await fs.copyFile(path.join(root, 'install', 'install.ps1'), path.join(web, 'install.ps1'));

  const zipBytes = (await fs.stat(outZip)).size;
  const cmdBytes = (await fs.stat(path.join(web, 'Cullyard.cmd'))).size;
  const psBytes = (await fs.stat(path.join(web, 'install.ps1'))).size;
  console.log(`dist ready: cullyard-app.zip (${zipBytes} B), Cullyard.cmd (${cmdBytes} B), install.ps1 (${psBytes} B)`);
} finally {
  await fs.rm(stage, { recursive: true, force: true });
}
