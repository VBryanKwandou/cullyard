import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.join(here, '..', 'bin', 'cullyard.js');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

test('mcp: stdio server lists tools and sorts a file end to end', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cullyard-e2e-'));
  await fs.writeFile(path.join(root, 'shot.png'), PNG);

  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, root, '--no-desk'], stderr: 'pipe' });
  const client = new Client({ name: 'cullyard-test', version: '0.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ['scan_workspace', 'move_to_lane', 'create_lane', 'resize_image', 'trim_media', 'video_frames', 'analyze_audio', 'read_document',
      'edit_image', 'edit_video', 'edit_audio', 'convert_media', 'export_frame', 'render_timeline', 'merge_pdfs', 'edit_pdf', 'images_to_pdf',
      'group_files', 'move_many', 'rename_files', 'undo']) {
      assert.ok(names.includes(n), `missing tool ${n}`);
    }
    assert.equal(tools.length, 30);

    const scan = await client.callTool({ name: 'scan_workspace', arguments: {} });
    const body = JSON.parse(scan.content[0].text);
    assert.equal(body.files[0].name, 'shot.png');
    assert.equal(body.files[0].kind, 'image');

    const preview = await client.callTool({ name: 'preview_image', arguments: { file: 'shot.png' } });
    assert.equal(preview.isError, undefined);
    assert.equal(preview.content[0].type, 'image');
    assert.equal(preview.content[0].mimeType, 'image/jpeg');
    assert.ok(Buffer.from(preview.content[0].data, 'base64').length > 100);
    const previewMeta = JSON.parse(preview.content[1].text);
    assert.ok('subjectSharpness' in previewMeta);
    assert.match(previewMeta.previewPath, /^\.cullyard[\\/]previews[\\/]/);
    await fs.access(path.join(root, previewMeta.previewPath));

    const sheet = await client.callTool({ name: 'contact_sheet', arguments: {} });
    assert.equal(sheet.content[0].type, 'image');
    const sheetMeta = JSON.parse(sheet.content[1].text);
    assert.deepEqual(sheetMeta.legend, [{ n: 1, file: 'shot.png' }]);
    assert.match(sheetMeta.previewPath, /^\.cullyard[\\/]previews[\\/]/);
    await fs.access(path.join(root, sheetMeta.previewPath));

    const moved = await client.callTool({ name: 'move_to_lane', arguments: { file: 'shot.png', lane: 'Picks', reason: 'only frame' } });
    assert.equal(moved.isError, undefined);
    assert.equal(JSON.parse(moved.content[0].text).lane, 'Picks');
    assert.equal(JSON.parse(moved.content[0].text).reason, 'only frame');

    const assessed = await client.callTool({ name: 'assess_photos', arguments: { lane: 'Picks' } });
    assert.equal(JSON.parse(assessed.content[0].text).photos[0].file, 'Picks/shot.png');

    const bad = await client.callTool({ name: 'move_to_lane', arguments: { file: 'shot.png', lane: 'Ghost' } });
    assert.equal(bad.isError, true);

    // Edits: the output lands in the log with its hash, so a seal covers it.
    const edited = await client.callTool({ name: 'edit_image', arguments: { files: ['Picks/shot.png'], width: 1, watermark: 'C', format: 'jpg' } });
    const er = JSON.parse(edited.content[0].text);
    assert.equal(er.edited, 1, edited.content[0].text);
    assert.equal(er.results[0].output, path.join('Picks', 'shot-edit.jpg'));
    assert.match(er.results[0].sha256, /^[0-9a-f]{64}$/);
    const log = (await fs.readFile(path.join(root, '.cullyard', 'log.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(log.at(-1).action, 'edit');
    assert.equal(log.at(-1).sha256, er.results[0].sha256);

    for (const [name, args] of [['resize_image', { file: '../escape.png', width: 1 }], ['read_document', { file: '../../x.txt' }], ['video_frames', { file: '../a.mp4' }]]) {
      const out = await client.callTool({ name, arguments: args });
      assert.equal(out.isError, true, name);
      assert.match(out.content[0].text, /outside the workspace/);
    }

    await fs.writeFile(path.join(root, 'notes.txt'), 'call the venue');
    const doc = await client.callTool({ name: 'read_document', arguments: { file: 'notes.txt' } });
    assert.equal(JSON.parse(doc.content[0].text).text, 'call the venue');
    const grouped = JSON.parse((await client.callTool({ name: 'group_files', arguments: { by: 'kind' } })).content[0].text);
    assert.deepEqual(grouped.groups.map((g) => g.key), ['document']);
    const undone = JSON.parse((await client.callTool({ name: 'undo', arguments: {} })).content[0].text);
    assert.equal(undone.undone[0].from, 'shot.png');
    await fs.access(path.join(root, 'shot.png'));

    // images_to_pdf writing into a new lane registers and creates the lane cleanly.
    const pdfRes = await client.callTool({ name: 'images_to_pdf', arguments: { files: ['shot.png'], lane: 'Exports', name: 'bundle' } });
    assert.equal(pdfRes.isError, undefined, pdfRes.content[0].text);
    const pdfBody = JSON.parse(pdfRes.content[0].text);
    assert.equal(pdfBody.output, path.join('Exports', 'bundle.pdf'));
    const lanesAfter = JSON.parse((await client.callTool({ name: 'list_lanes', arguments: {} })).content[0].text);
    assert.ok(lanesAfter.lanes.includes('Exports'));
  } finally {
    await client.close();
  }
});
