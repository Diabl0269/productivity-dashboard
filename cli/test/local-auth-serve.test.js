/**
 * cli/test/local-auth-serve.test.js: the security gate (server/local-auth.js) on a real serve.js with a
 * throwaway CH_HOME (never ~/.productivity-dashboard). Raw http.request throughout, so Host, Origin and
 * encoded paths reach the server exactly as written.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { readToken } from './helpers/token.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });

let dir, port, child, token;

function request(method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-local-auth-'));
  fs.copyFileSync(path.join(__dirname, 'fixtures/tasks.sample.json'), path.join(dir, 'tasks.json'));
  fs.writeFileSync(path.join(dir, 'config.json'), '{}');
  port = await freePort();
  child = spawn(process.execPath, [path.join(REPO_ROOT, 'serve.js'), String(port)], { env: { ...process.env, CH_HOME: dir }, stdio: 'ignore' });
  for (let i = 0; ; i++) {
    try { await request('GET', '/api/memory-manifest'); break; } catch (e) {
      if (i === 100) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  token = readToken(dir);
});

after(() => {
  child?.kill();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const autorunFile = () => path.join(dir, 'autorun.json');
const postAutorun = (headers) => request('POST', '/api/autorun', { headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ maxRuns: 3 }) });

test('the token file is readable by its owner only', () => {
  assert.equal(fs.statSync(path.join(dir, '.local-token')).mode & 0o777, 0o600);
  assert.ok(token.length >= 32);
});

test('a write without the token, with a wrong one, or from another origin or host is refused', async () => {
  const wrong = token.replace(/.$/, (c) => (c === '0' ? '1' : '0'));
  const cases = {
    'no token': {},
    'wrong token': { 'X-Dashboard-Token': wrong },
    'short token': { 'X-Dashboard-Token': 'nope' },
    'foreign origin': { 'X-Dashboard-Token': token, Origin: 'http://evil.example' },
    'other local port': { 'X-Dashboard-Token': token, Origin: `http://127.0.0.1:${port + 1}` },
    'null origin': { 'X-Dashboard-Token': token, Origin: 'null' },
    'foreign host': { 'X-Dashboard-Token': token, Host: `evil.example:${port}` },
  };
  for (const [name, headers] of Object.entries(cases)) {
    const r = await postAutorun(headers);
    assert.equal(r.status, 403, `${name}: ${r.text}`);
    assert.equal(fs.existsSync(autorunFile()), false, `${name}: nothing written`);
  }
});

test('a write with the token from this server\'s own origin is accepted', async () => {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    const r = await postAutorun({ 'X-Dashboard-Token': token, Host: host, Origin: `http://${host}` });
    assert.equal(r.status, 200, r.text);
  }
  assert.equal(JSON.parse(fs.readFileSync(autorunFile(), 'utf8')).maxRuns, 3);
});

test('a read with a foreign Host (DNS rebinding) or Origin is refused', async () => {
  for (const headers of [{ Host: `evil.example:${port}` }, { Host: 'localhost' }, { Origin: 'http://evil.example' }]) {
    for (const p of ['/tasks.json', '/dashboard/', '/api/memory-manifest']) {
      const r = await request('GET', p, { headers });
      assert.equal(r.status, 403, `${p} ${JSON.stringify(headers)}: ${r.text}`);
      assert.ok(!r.text.includes(token));
    }
  }
  assert.equal((await request('GET', '/tasks.json', { headers: { Host: `localhost:${port}` } })).status, 200);
});

test('GET and OPTIONS carry no CORS headers', async () => {
  const origin = { Origin: `http://127.0.0.1:${port}` };
  for (const [method, p] of [['GET', '/tasks.json'], ['GET', '/api/memory-manifest'], ['GET', '/dashboard/'], ['OPTIONS', '/api/save'], ['OPTIONS', '/api/autorun']]) {
    for (const headers of [{}, origin, { Origin: 'http://evil.example' }]) {
      const r = await request(method, p, { headers });
      assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith('access-control-')), [], `${method} ${p} ${JSON.stringify(headers)}`);
    }
  }
});

const readOrNull = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

test('/api/save refuses anything but the tracker and memory notes, and writes nothing', async () => {
  // path sent -> the file it would land in
  const cases = [
    ['.claude/settings.json', path.join(REPO_ROOT, '.claude/settings.json')],
    ['config.json', path.join(dir, 'config.json')],
    ['memory/../.claude/settings.json', path.join(REPO_ROOT, '.claude/settings.json')],
    ['memory/.hidden.md', path.join(REPO_ROOT, 'memory/.hidden.md')],
    ['serve.js', path.join(REPO_ROOT, 'serve.js')],
  ];
  for (const [relPath, target] of cases) {
    const before = readOrNull(target);
    // The stale baseContent turns a write over an existing file into a 409, should the gate ever let one through.
    const r = await request('POST', '/api/save', {
      headers: { 'Content-Type': 'application/json', 'X-Dashboard-Token': token },
      body: JSON.stringify({ path: relPath, content: '{"refused":true}', baseContent: 'never matches' }),
    });
    assert.equal(r.status, 403, `${relPath}: ${r.text}`);
    assert.match(r.text, /Only tasks\.json/, `${relPath}: refused by the path rule, not the token rule`);
    assert.equal(readOrNull(target), before, `${relPath}: unchanged`);
  }
});

test('hidden files are never served', async () => {
  // .git and .gitignore exist in every checkout; the encoded paths resolve to the real token in CH_HOME.
  for (const p of ['/.git', '/.git/config', '/.gitignore', '/%2Egitignore', '/.claude/settings.local.json', '/.local-token',
    '/config.json%2F..%2F.local-token', '/tasks.json%2F..%2F.local-token']) {
    const r = await request('GET', p);
    assert.notEqual(r.status, 200, p);
    assert.ok(!r.text.includes(token), p);
  }
});

test('the dashboard page, also on a nested route, carries the token script', async () => {
  for (const p of ['/dashboard/', '/dashboard/index.html', '/dashboard/home/map']) {
    const r = await request('GET', p);
    assert.equal(r.status, 200, p);
    assert.ok(r.text.includes(`(${JSON.stringify(token)});</script>`), `${p}: token injected`);
    assert.ok(r.text.includes('X-Dashboard-Token'), p);
  }
});

test('a malformed percent escape is a 400 and the server stays up', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-bad-escape-'));
  fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/tasks.sample.json'), path.join(dir, 'tasks.json'));
  const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const serve = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../serve.js');
  const child = spawn(process.execPath, [serve, String(port)], { env: { ...process.env, CH_HOME: dir }, stdio: 'ignore' });
  const get = (p) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject));
  try {
    for (let i = 0; i < 50; i++) {
      try { await get('/api/memory-manifest'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.equal(await get('/%E0%A4%A'), 400);
    assert.equal(await get('/api/memory-manifest'), 200);
  } finally {
    child.kill();
  }
});
