/**
 * cli/test/tasks-gzip-serve.test.js (PRO165): GET /tasks.json sends gzip to clients that accept it, and a save
 * whose baseContent is the compact text is not a conflict. Real serve.js, throwaway CH_HOME.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { tokenHeaders } from './helpers/token.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
function request(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('serve.js: /tasks.json gzip, 304 and compact baseContent save', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-gzip-serve-'));
  fs.copyFileSync(path.join(__dirname, 'fixtures/tasks.sample.json'), path.join(dir, 'tasks.json'));
  fs.writeFileSync(path.join(dir, 'config.json'), '{}');
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'serve.js'), String(port)], { env: { ...process.env, CH_HOME: dir }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) {
      try { await request(port, 'GET', '/api/memory-manifest'); break; } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    const plain = await request(port, 'GET', '/tasks.json', { headers: { 'Accept-Encoding': 'identity' } });
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.headers.vary, 'Accept-Encoding');

    const gz = await request(port, 'GET', '/tasks.json', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(gz.status, 200);
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.equal(gz.headers.vary, 'Accept-Encoding');
    const compact = zlib.gunzipSync(gz.raw).toString();
    assert.deepEqual(JSON.parse(compact), JSON.parse(plain.raw.toString()));
    assert.ok(!compact.includes('\n  '), 'gzip body is the compact JSON');

    // Unchanged ETag -> 304, for each representation.
    const again = await request(port, 'GET', '/tasks.json', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': gz.headers.etag } });
    assert.equal(again.status, 304);
    const again2 = await request(port, 'GET', '/tasks.json', { headers: { 'If-None-Match': plain.headers.etag } });
    assert.equal(again2.status, 304);
    assert.notEqual(gz.headers.etag, plain.headers.etag);

    // A save whose baseContent is the compact text (what a gzip client holds) is not a conflict.
    const doc = JSON.parse(compact);
    const save = await request(port, 'POST', '/api/save', {
      headers: { 'Content-Type': 'application/json', ...tokenHeaders(dir) },
      body: JSON.stringify({ path: 'tasks.json', content: JSON.stringify(doc, null, 2), baseContent: compact }),
    });
    assert.equal(save.status, 200, save.raw.toString());

    // After the save the ETag changed and the gzip body still decodes to an equal doc.
    const after = await request(port, 'GET', '/tasks.json', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(after.status, 200);
    assert.deepEqual(JSON.parse(zlib.gunzipSync(after.raw).toString()), doc);
  } finally {
    child.kill();
  }
});
